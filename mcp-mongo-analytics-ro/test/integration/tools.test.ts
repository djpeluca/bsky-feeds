import { beforeAll, afterAll, describe, expect, test } from 'vitest'
import { MongoMemoryServer } from 'mongodb-memory-server'
import { MongoClient } from 'mongodb'
import { loadConfig } from '../../src/config.js'
import { TokenBucketRateLimiter } from '../../src/util/rateLimiter.js'
import { metricsRegistry } from '../../src/util/metrics.js'
import { COLLECTIONS } from '../../src/mongo/collections.js'
import { findManyTool } from '../../src/mongo/tools/findMany.js'
import { findOneByIdTool } from '../../src/mongo/tools/findOneById.js'
import { countDocumentsTool } from '../../src/mongo/tools/countDocuments.js'
import { facetedSummaryTool } from '../../src/mongo/tools/facetedSummary.js'
import { aggregateTool } from '../../src/mongo/tools/aggregate.js'
import { explainTool } from '../../src/mongo/tools/explain.js'
import { schemaIntrospectionTool } from '../../src/mongo/tools/schemaIntrospection.js'
import { CursorError } from '../../src/util/errors.js'
import type { ToolRuntimeContext } from '../../src/types.js'

let memoryServer: MongoMemoryServer
let client: MongoClient
let context: ToolRuntimeContext
let config: ReturnType<typeof loadConfig>

describe('Mongo MCP tools integration', () => {
  beforeAll(async () => {
    memoryServer = await MongoMemoryServer.create({
      instance: { args: process.platform === 'win32' ? [] : ['--nounixsocket'] },
    })
    const uri = memoryServer.getUri()
    process.env.MCP_READONLY = 'true'
    process.env.MONGO_URI = uri
    process.env.MONGO_DB = 'test'
    process.env.CURSOR_SECRET = 'integration-secret-1234567890'
    process.env.READ_PREFERENCE = 'secondaryPreferred'
    process.env.READ_CONCERN = 'majority'
    process.env.DEFAULT_LIMIT = '2'
    process.env.MAX_LIMIT = '5'
    process.env.MAX_TIME_MS = '5000'
    process.env.ALLOW_DISK_USE = 'false'
    process.env.ENABLE_ATLAS_SEARCH = 'false'
    process.env.ENABLE_EXPLAIN = 'true'

    config = loadConfig()
    client = new MongoClient(uri)
    await client.connect()
    const db = client.db(config.mongoDb)
    await db.collection('post').createIndex({ indexedAt: -1, cid: -1 })
    await db.collection('post').createIndex({ algoTags: 1, indexedAt: -1, cid: -1 })
    await db.collection('post').insertMany([
      {
        uri: 'at://example/1',
        indexedAt: Date.now() - 1_000,
        algoTags: ['feed'],
        author: 'did:example:1',
        sort_weight: 1,
      },
      {
        uri: 'at://example/2',
        indexedAt: Date.now() - 500,
        algoTags: ['feed'],
        author: 'did:example:2',
        sort_weight: 2,
      },
      {
        uri: 'at://example/3',
        indexedAt: Date.now() - 100,
        algoTags: ['feed'],
        author: 'did:example:3',
        sort_weight: 3,
      },
    ])

    context = {
      config,
      db,
      logger: console as any,
      requestId: 'test-request',
      redactionPolicy: undefined,
      rateLimiter: new TokenBucketRateLimiter(config.rateLimit),
      metrics: metricsRegistry,
      collections: COLLECTIONS,
    }
  })

  afterAll(async () => {
    await client?.close()
    await memoryServer?.stop()
  })

  test('accepts the compound pagination index and rejects retired or malformed hints', async () => {
    const query = { collection: 'post', filter: { algoTags: 'feed' } }
    const hint = 'algoTags_1_indexedAt_-1_cid_-1'
    const page = await findManyTool.handler({ ...query, hint }, context)
    expect(page.result.items).toHaveLength(2)
    for (const bad of ['algoTags_1', 'author_1', 'indexedAt  _1_author_1']) {
      await expect(findManyTool.handler({ ...query, hint: bad }, context)).rejects.toThrow('Unknown index hint')
    }
  })

  test('find_many paginates with cursor tokens', async () => {
    const first = await findManyTool.handler(
      {
        collection: 'post',
        filter: { algoTags: 'feed' },
        limit: 2,
        sort: { indexedAt: -1 },
        hint: 'indexedAt_-1_cid_-1',
      },
      context,
    )
    expect(first.result.items).toHaveLength(2)
    expect(first.result.nextCursor).toBeDefined()

    const second = await findManyTool.handler(
      {
        collection: 'post',
        cursor: first.result.nextCursor,
      },
      context,
    )
    expect(second.result.items).toHaveLength(1)
    expect(second.result.nextCursor).toBeUndefined()
    await expect(findManyTool.handler({
      collection: 'post', cursor: first.result.nextCursor + 'x',
    }, context)).rejects.toThrow(CursorError)
  })

  test('matches feed tags and a subset of authors', async () => {
    const { result } = await countDocumentsTool.handler({
      collection: 'post',
      filter: { algoTags: { $in: ['feed'] }, author: { $in: ['did:example:1', 'did:example:3'] } },
    }, context)
    expect(result.count).toBe(2)
  })

  test('applies row restrictions to direct ID lookups', async () => {
    const doc = await context.db.collection('post').findOne({ author: 'did:example:1' })
    const args = { collection: 'post', id: doc!._id.toHexString() }
    const restricted = { ...context, config: { ...config, rowLevelPredicate: { author: 'did:example:2' } } }
    expect((await findOneByIdTool.handler(args, restricted)).result.item).toBeNull()
    expect((await findOneByIdTool.handler(args, context)).result.item?.author).toBe('did:example:1')
  })

  test('limits aggregation rows and applies facet limits separately from the number of branches', async () => {
    const restricted: ToolRuntimeContext = {
      ...context,
      config: { ...config, defaultLimit: 1, maxLimit: 2, maxFacetBranches: 1 },
      redactionPolicy: { post: { fields: { author: { action: 'drop' } } } },
    }
    const args = { collection: 'post', pipeline: [{ $match: { algoTags: 'feed' } }] }
    expect((await aggregateTool.handler(args, restricted)).result.returnedCount).toBe(2)
    const summary = (limit?: number) => facetedSummaryTool.handler({
      collection: 'post', facets: [{ name: 'recent', limit }],
    }, restricted)
    const { result } = await summary(2)
    expect(result.facets.recent).toHaveLength(2)
    expect(result.facets.recent[0]).not.toHaveProperty('author')
    expect((await summary()).result.facets.recent).toHaveLength(1)
  })

  test('explain returns execution stats for find', async () => {
    const result = await explainTool.handler(
      {
        collection: 'post',
        operation: 'find',
        filter: { algoTags: 'feed' },
      },
      context,
    )
    expect(result.result.explanation).toHaveProperty('executionStats')
  })

  test('schema introspection caps sample size', async () => {
    const result = await schemaIntrospectionTool.handler(
      {
        collection: 'post',
        sampleSize: 200,
      },
      context,
    )
    expect(result.result.sampleSize).toBeLessThanOrEqual(200)
    expect(result.result.fields.length).toBeGreaterThan(0)
  })
})
