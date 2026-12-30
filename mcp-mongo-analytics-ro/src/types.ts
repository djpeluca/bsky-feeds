import type { z } from 'zod'
import type { Db } from 'mongodb'
import type { Logger } from 'pino'
import type { AppConfig } from './config.js'
import type { RedactionPolicy } from './security/policy.js'
import type { TokenBucketRateLimiter } from './util/rateLimiter.js'
import type { MetricsRegistry } from './util/metrics.js'
import type { CollectionMetadata, CollectionName } from './mongo/collections.js'

export interface RequestContext {
  logger: Logger
  requestId: string
  rateLimiter: TokenBucketRateLimiter
  metrics: MetricsRegistry
}

export interface ToolRuntimeContext extends RequestContext {
  config: AppConfig
  db: Db
  redactionPolicy?: RedactionPolicy
  collections: Record<CollectionName, CollectionMetadata<any>>
}

export interface ToolAuditInfo {
  queryShape?: Record<string, unknown>
  rowCount?: number
  redactionApplied?: boolean
  extra?: Record<string, unknown>
}

export interface ToolExecutionResult<T> {
  result: T
  audit?: ToolAuditInfo
}

export interface ToolDefinition<I = unknown, O = unknown, Context = ToolRuntimeContext> {
  name: string
  description: string
  inputSchema: z.ZodType<I>
  outputSchema: z.ZodType<O>
  handler: (input: I, context: Context) => Promise<ToolExecutionResult<O>>
}
