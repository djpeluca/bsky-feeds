import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import { MongoMemoryServer } from 'mongodb-memory-server'
import { MongoClient } from 'mongodb'

const dbName = 'smoke'
const name = 'smoke_reader'
const password = randomBytes(18).toString('hex')
const rootPassword = randomBytes(18).toString('hex')
const mongo = await MongoMemoryServer.create({
  instance: { args: process.platform === 'win32' ? [] : ['--nounixsocket'] },
  auth: { enable: true, customRootName: 'smoke_root', customRootPwd: rootPassword },
})
const uriWithCredentials = (db, user, pass, source) => {
  const url = new URL(mongo.getUri(db))
  url.username = user
  url.password = pass
  url.searchParams.set('authSource', source)
  return url.href
}
const admin = new MongoClient(uriWithCredentials(dbName, 'smoke_root', rootPassword, 'admin'))
const client = new Client({ name: 'bluesky-mcp-smoke', version: '1.0.0' })
const protocolErrors = []
client.onerror = (err) => protocolErrors.push(err.message)
const readerUri = uriWithCredentials(dbName, name, password, dbName)
const reader = new MongoClient(readerUri)
try {
  const db = admin.db(dbName)
  await db.command({ createUser: name, pwd: password, roles: [{ role: 'read', db: dbName }] })
  const post = db.collection('post')
  const { insertedId } = await post.insertOne({
    uri: 'at://did:example:test/app.bsky.feed.post/one', indexedAt: Date.now(),
    algoTags: ['uruguay'], author: 'did:example:test', sort_weight: 1,
  })
  await assert.rejects(reader.db(dbName).collection('post').insertOne({ fixture: true }), { code: 13 })
  const transport = new StdioClientTransport({
    command: process.execPath, args: ['dist/index.js'], stderr: 'pipe',
    env: { MCP_READONLY: 'true', MONGO_URI: readerUri, MONGO_DB: dbName,
      CURSOR_SECRET: randomBytes(32).toString('hex'), LOG_LEVEL: 'info' },
  })
  let logged = false
  transport.stderr.on('data', () => { logged = true })
  await client.connect(transport, { timeout: 5000 })
  assert.equal(client.getServerVersion()?.name, 'mcp-mongo-analytics-ro')
  const { tools } = await client.listTools({}, { timeout: 5000 })
  assert.equal(tools.length, 12)
  assert.ok(tools.every(tool => tool.inputSchema.type === 'object' && tool.annotations?.readOnlyHint))
  assert.ok(tools.find(tool => tool.name === 'count_documents').inputSchema.required.includes('collection'))
  const call = async (name, args) => {
    const r = await client.callTool({ name, arguments: args }, undefined, { timeout: 5000 })
    assert.notEqual(r.isError, true, JSON.stringify(r))
    return JSON.parse(r.content[0].text)
  }
  assert.equal((await call('ping', {})).status, 'ok')
  assert.equal((await call('count_documents', { collection: 'post', filter: { algoTags: 'uruguay' } })).count, 1)
  assert.equal((await call('find_many', { collection: 'post', filter: { algoTags: 'uruguay' } })).items[0].author, 'did:example:test')
  assert.equal((await call('find_one_by_id', { collection: 'post', id: insertedId.toHexString() })).item.author, 'did:example:test')
  assert.equal((await call('list_collections', {})).collections[0].name, 'post')
  assert.equal((await call('get_collection_metadata', { collection: 'post' })).stats.documentCount, 1)
  assert.deepEqual((await call('distinct_values', { collection: 'post', field: 'author' })).values, ['did:example:test'])
  assert.equal((await call('aggregate', { collection: 'post', pipeline: [{ $match: { algoTags: 'uruguay' } }] })).returnedCount, 1)
  assert.equal((await call('faceted_summary', { collection: 'post', facets: [{ name: 'recent', limit: 1 }] })).facets.recent.length, 1)
  assert.ok((await call('schema_introspection', { collection: 'post' })).fields.length > 0)
  assert.ok((await call('explain', { collection: 'post', operation: 'find', filter: { algoTags: 'uruguay' } })).explanation.executionStats)
  assert.equal((await call('timeseries_rollup', {
    collection: 'post', timeField: 'indexedAt', range: { start: Date.now() - 60000, end: Date.now() + 60000 },
    granularity: 'day', metrics: [{ field: 'indexedAt', operator: 'count', as: 'posts' }],
  })).buckets[0].metrics.posts, 1)
  for (const request of [
    { name: 'count_documents', arguments: { collection: 'not_a_collection' } },
    { name: 'aggregate', arguments: { collection: 'post', pipeline: [{ $out: 'other' }] } },
    { name: 'aggregate', arguments: { collection: 'post', pipeline: [{ $merge: 'other' }] } },
  ]) {
    const bad = await client.callTool(request, undefined, { timeout: 5000 })
    assert.equal(bad.isError, true)
    assert.match(bad.content[0].text, /Invalid tool arguments|not allowed/)
  }
  assert.ok(logged, 'Expected server logs on stderr')
  assert.deepEqual(protocolErrors, [])
  console.log('PASS: official MCP client handshake, 12 tools, clean stdio, input validation and read-only role')
} finally {
  await client.close()
  await reader.close()
  await admin.close()
  await mongo.stop()
}
