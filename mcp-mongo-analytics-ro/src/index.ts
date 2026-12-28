import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'
import { loadConfig } from './config.js'
import { createServer } from './mcp.js'
import { logger } from './logger.js'
import { getDb, closeMongoClient } from './mongo/client.js'
import { COLLECTIONS } from './mongo/collections.js'
import { mongoTools } from './mongo/tools/index.js'
import { loadRedactionPolicy } from './security/policy.js'
import { TokenBucketRateLimiter } from './util/rateLimiter.js'
import { metricsRegistry } from './util/metrics.js'

async function main() {
  try {
    const config = loadConfig()
    const redactionPolicy = loadRedactionPolicy(config.redactionPolicyPath)
    const rateLimiter = new TokenBucketRateLimiter(config.rateLimit)
    const db = await getDb(config)
    const server = createServer(mongoTools, (requestId, requestLogger) => ({
      config, db, requestId, logger: requestLogger, redactionPolicy, rateLimiter,
      metrics: metricsRegistry, collections: COLLECTIONS,
    }))
    server.onclose = () => {
      void closeMongoClient().catch((err) => logger.error({ err }, 'Failed to close MongoDB client'))
    }
    const shutdown = () => {
      void server.close().catch((err) => logger.error({ err }, 'Failed to close MCP server'))
    }
    process.stdin.once('end', shutdown)
    process.once('SIGINT', shutdown)
    process.once('SIGTERM', shutdown)
    await server.connect(new StdioServerTransport())
  } catch (err) {
    logger.error({ err }, 'Failed to start MCP server')
    process.exit(1)
  }
}

main()
