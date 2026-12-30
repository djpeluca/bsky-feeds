import assert from 'node:assert/strict'
import { once } from 'node:events'
import { createServer as createHttpServer } from 'node:http'
import express from 'express'
import { createRequire } from 'node:module'
import { after, before, test } from 'node:test'

// Reuse the MCP suite's isolated test database without adding a runtime dependency.
const requireTest = createRequire(new URL('../mcp-mongo-analytics-ro/package.json', import.meta.url))
const { MongoMemoryServer } = requireTest('mongodb-memory-server')
let server, db, posts, algos
const row = (uri, indexedAt, cid, tag = 'test') => ({
  uri: 'at://fixture/' + uri, indexedAt, cid, algoTags: [tag], author: 'did:example:fixture',
})

before(async () => {
  server = await MongoMemoryServer.create({
    binary: { version: process.env.MONGOMS_VERSION || '7.0.24' },
    instance: { args: process.platform === 'win32' ? [] : ['--nounixsocket'] },
  })
  // Set the connection before importing any module with the DB singleton.
  process.env.FEEDGEN_MONGODB_CONNECTION_STRING = server.getUri('feed_tests')
  process.env.SECRET_NAME = 'external'
  process.env.RATE_LIMIT_MAX_RETRIES = '0'
  db = (await import('../dist/db/dbClient.js')).default
  await db.init()
  posts = db.client.db().collection('post')
  algos = (await import('../dist/algos/index.js')).default
})

after(async () => {
  await db?.client?.close()
  await server?.stop()
})

test('startup creates only required feed indexes and preserves existing indexes', async () => {
  const names = async () => (await posts.indexes()).map(index => index.name).sort()
  const expected = ['_id_', 'algoTags_1_indexedAt_-1_cid_-1', 'indexedAt_-1_cid_-1', 'uri_1']
  assert.deepEqual(await names(), expected)
  await posts.createIndex({ algoTags: 1 })
  await posts.createIndex({ author: 1 })
  await db.init()
  assert.deepEqual(await names(), [...expected, 'algoTags_1', 'author_1'].sort())
})

test('every registered feed excludes legacy stubs and returns a usable timestamp/CID cursor', async () => {
  assert.equal(Object.keys(algos).length, 9)
  for (const [tag, { handler }] of Object.entries(algos)) {
    const first = row(tag + '/1', 200, 'bafy2', tag)
    const second = row(tag + '/2', 100, 'bafy1', tag)
    const stub = { uri: 'at://old/' + tag, algoTags: [tag] }
    await posts.insertMany([first, second, stub, row('empty', 300, '', tag),
      row('null', 500, null, tag), row('invalid', 'yesterday', 'bafy3', tag),
      row('fraction', 400.5, 'bafy3', tag), row('broken', 500, 'a::b', tag),
      { ...row('array', 500, 'bafy4', tag), uri: ['at://fixture/array'] },
      { indexedAt: 600, cid: 'bafy4', algoTags: [tag] }])
    const page = (limit, cursor) => handler({ db }, { limit, cursor })
    const a = await page(1)
    assert.equal(a.cursor, '200::bafy2')
    assert.deepEqual(a.feed, [{ post: first.uri }])
    const b = await page(1, a.cursor)
    assert.deepEqual(b.feed, [{ post: second.uri }])
    assert.equal(b.cursor, undefined)
    assert.deepEqual((await page(50)).feed, [...a.feed, ...b.feed])
    assert.deepEqual((await page(1, '200::undefined')).feed, b.feed)
    assert.equal(await posts.countDocuments({ _id: stub._id }), 1)
  }
})

test('timestamp and CID ties cross pages without skipping or repeating rows', async () => {
  const rows = [row('first', 300, 'z'), row('middle', 200, 'z'),
    ...Array.from({ length: 7 }, (_, i) => row('tie' + i, 200, 'b')),
    row('after', 200, 'a'), row('older', 100, 'b')]
  await posts.insertMany(rows)
  for (const sortOrder of [-1, 1]) {
    for (const limit of [1, 2, 3, 5, 10]) {
      const seen = []
      let cursor
      do {
        const result = await db.getFeedPage({ tag: 'test', limit, cursor, sortOrder })
        seen.push(...result.feed.map(item => item.post))
        assert.ok(seen.length <= rows.length)
        cursor = result.cursor
      } while (cursor)
      assert.deepEqual([...seen].sort(), rows.map(r => r.uri).sort())
      assert.equal(seen[0], sortOrder === -1 ? rows[0].uri : rows.at(-1).uri)
    }
  }
})

test('filters apply on subsequent pages and malformed cursors fail closed', async () => {
  const page = options => db.getFeedPage({ tag: 'filtered', limit: 1, ...options })
  assert.deepEqual((await page({})).feed, [])
  for (const cursor of ['', 'NaN::undefined', '12x::b', '9::', '12::b::bad', '9999999999999999::b']) {
    await assert.rejects(page({ cursor }), /malformed cursor/)
  }
  const image = { embed: { images: [{}] } }
  await posts.insertMany([
    { ...row('safe1', 4, 'c', 'filtered'), ...image, labels: [] },
    { ...row('adult', 3, 'b', 'filtered'), ...image, labels: ['porn'] },
    row('plain', 2, 'a', 'filtered'),
    { ...row('safe2', 1, 'a', 'filtered'), ...image, labels: [] },
  ])
  const filter = { mediaOnly: true, excludeNSFW: true }
  const first = await page(filter)
  assert.equal(first.cursor, '4::c')
  assert.equal((await page({ ...filter, cursor: first.cursor })).feed[0].post, 'at://fixture/safe2')
  assert.equal((await page({ nsfwOnly: true })).feed[0].post, 'at://fixture/adult')
})

test('Jetstream-style bulk writes and feed HTTP pagination work together', async t => {
  const { createServer } = await import('../dist/lexicon/index.js')
  const { default: register } = await import('../dist/methods/feed-generation.js')
  const { DidResolver, MemoryCache } = await import('@atproto/identity')
  const rpc = createServer({ validateResponse: true })
  register(rpc, { db, didResolver: new DidResolver({ didCache: new MemoryCache() }) })
  const http = express().use(rpc.xrpc.router).listen(0, '127.0.0.1')
  t.after(() => http.close())
  await once(http, 'listening')
  const uri = 'at://did:example:fixture/app.bsky.feed.post/http'
  const filter = { uri }
  const update = { $set: { indexedAt: 1000, cid: 'bafyhttp', algoTags: ['ai'] } }
  const secondUri = uri + '2'
  await db.bulkWrite('post', [
    { updateOne: { filter, update, upsert: true } },
    { insertOne: { document: { ...update.$set, uri: secondUri, indexedAt: 900 } } },
  ])
  const params = new URLSearchParams({
    feed: 'at://did:example:fixture/app.bsky.feed.generator/ai', limit: '1',
  })
  const page = async () => {
    const response = await fetch(
      `http://127.0.0.1:${http.address().port}/xrpc/app.bsky.feed.getFeedSkeleton?${params}`,
    )
    const body = await response.json()
    assert.equal(response.status, 200, JSON.stringify(body))
    return body
  }
  const first = await page()
  assert.equal(first.feed[0].post, uri)
  params.set('cursor', first.cursor)
  assert.equal((await page()).feed[0].post, secondUri)
  await db.bulkWrite('post', [{ deleteOne: { filter } }])
  assert.equal(await db.getPostForURI(uri), null)
})

test('Jetstream errors leave the subscription available for reconnect', async t => {
  const { StreamSubscription } = await import('../dist/subscription.js')
  const stream = new StreamSubscription(db)
  const log = t.mock.method(console, 'error', () => {})
  stream.jetstream.emit('error', new Error('offline'))
  stream.jetstream.emit('error', undefined)
  assert.equal(log.mock.callCount(), 2)
  assert.equal(stream.consecutiveErrors, 2)
})

test('Jetstream create, replay and delete reach all nine XRPC feeds', async t => {
  const { StreamSubscription } = await import('../dist/subscription.js')
  const { createServer } = await import('../dist/lexicon/index.js')
  const { default: register } = await import('../dist/methods/feed-generation.js')
  const rpc = createServer({ validateResponse: true })
  register(rpc, { db })
  const http = express().use(rpc.xrpc.router).listen(0, '127.0.0.1')
  t.after(() => http.close())
  await once(http, 'listening')

  // Capture the actual callbacks without opening the firehose or starting background jobs.
  const callbacks = {}
  const collection = 'app.bsky.feed.post'
  const stream = new StreamSubscription(db)
  stream.jetstream = {
    onCreate: (type, fn) => { callbacks['create:' + type] = fn },
    onDelete: (type, fn) => { callbacks['delete:' + type] = fn },
  }
  const tags = Object.keys(algos)
  assert.equal(tags.length, 9)
  const did = 'did:plc:abcdefghijklmnopqrstuvwx'
  assert.equal(stream.algoManagers.length, 9)
  for (const manager of stream.algoManagers) {
    manager.ready = async () => true
    manager.authorSet?.add(did)
    if (manager.name === 'external') manager.follows = [did]
  }
  stream.registerPostHandlers()
  const event = { did, commit: { collection, rkey: 'sample', cid: 'bafysample',
    record: { text: 'Washington Aguerre', createdAt: '2025-01-01T00:00:00Z' } } }
  const uri = `at://${did}/${collection}/sample`
  await callbacks['create:' + collection](event)
  await callbacks['create:' + collection](event)
  assert.equal(await posts.countDocuments({ uri }), 1)
  assert.deepEqual((await db.getPostForURI(uri)).algoTags, tags)
  for (const tag of tags) {
    const params = new URLSearchParams({
      feed: 'at://did:example:fixture/app.bsky.feed.generator/' + tag, limit: '1',
    })
    const url = `http://127.0.0.1:${http.address().port}/xrpc/app.bsky.feed.getFeedSkeleton`
    const response = await fetch(url + '?' + params)
    assert.equal(response.status, 200, tag)
    assert.deepEqual((await response.json()).feed, [{ post: uri }], tag)
    params.set('limit', '101')
    assert.equal((await fetch(url + '?' + params)).status, 400, tag)
  }
  await callbacks['delete:' + collection](event)
  assert.equal(await db.getPostForURI(uri), null)
  event.commit.rkey = 'reply'
  event.commit.record.reply = { root: { uri }, parent: { uri } }
  await callbacks['create:' + collection](event)
  const reply = await db.getPostForURI(`at://${did}/${collection}/reply`)
  assert.equal(reply.replyRoot, uri)
  assert.ok(!reply.algoTags.includes('external'))
})

test('webhook payload includes SDK image views and ignores other embed types', async () => {
  const { getPostAsWebhookPayload } = await import('../dist/addn/getPostAsWebhookPayload.js')
  const uri = 'at://did:example:owner/app.bsky.feed.post/sample'
  const image = { alt: 'example', fullsize: 'https://example.com/image.jpg' }
  const post = { author: { did: 'did:example:owner' }, record: { text: 'sample' },
    embed: { $type: 'app.bsky.embed.images#view', images: [image] } }
  const agent = { app: { bsky: { feed: { getPosts: async () => ({ data: { posts: [post] } }) } } } }
  const payload = await getPostAsWebhookPayload(uri, agent)
  assert.equal(payload.embeds[1].image.url, image.fullsize)
  post.embed = { $type: 'app.bsky.embed.video#view' }
  assert.equal((await getPostAsWebhookPayload(uri, agent)).embeds.length, 1)
})

test('Bluesky agent validates paginated list membership and rejects malformed posts', async t => {
  const { BskyAgent } = await import('@atproto/api')
  const { getListMembers } = await import('../dist/addn/getListMembers.js')
  const creator = { did: 'did:example:owner', handle: 'owner.example.com' }
  const uri = 'at://did:example:owner/app.bsky.graph.list/members'
  const list = { uri, cid: 'bafyreiaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
    creator, name: 'Test', purpose: 'app.bsky.graph.defs#curatelist',
    indexedAt: '2025-01-01T00:00:00Z' }
  const cursors = []
  const http = createHttpServer((req, res) => {
    const url = new URL(req.url, 'http://localhost')
    res.setHeader('content-type', 'application/json')
    if (url.pathname === '/xrpc/app.bsky.feed.getPosts') {
      return res.end(JSON.stringify({ posts: 123 }))
    }
    if (url.pathname !== '/xrpc/app.bsky.graph.getList' || url.searchParams.get('list') !== uri) {
      res.statusCode = 400
      return res.end('{}')
    }
    cursors.push(url.searchParams.get('cursor'))
    const n = cursors.length
    const subject = { did: 'did:example:user' + n, handle: 'user' + n + '.example.com' }
    const items = [{ uri: 'at://did:example:owner/app.bsky.graph.listitem/' + n, subject }]
    res.end(JSON.stringify({ list, items, cursor: n === 1 ? 'next' : undefined }))
  }).listen(0, '127.0.0.1')
  t.after(() => http.close())
  await once(http, 'listening')
  const agent = new BskyAgent({ service: `http://127.0.0.1:${http.address().port}` })
  assert.deepEqual(await getListMembers(uri, agent), ['did:example:user1', 'did:example:user2'])
  assert.deepEqual(cursors, [null, 'next'])
  await assert.rejects(agent.getPosts({ uris: ['at://did:example:owner/app.bsky.feed.post/test'] }),
    /invalid response/i)
})
