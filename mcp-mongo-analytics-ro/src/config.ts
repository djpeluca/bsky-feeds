import dotenv from 'dotenv'
import { z } from 'zod'
import type { Document, ReadPreferenceMode } from 'mongodb'
import { ConfigError } from './util/errors.js'

dotenv.config()

const boolString = z
  .enum(['true', 'false'])
  .default('false')
  .transform((value) => value === 'true')

const readPreferenceEnum = z.enum(['primary', 'primaryPreferred', 'secondary', 'secondaryPreferred', 'nearest'])
const readConcernEnum = z.enum(['local', 'available', 'majority', 'linearizable', 'snapshot'])

const envSchema = z.object({
  MCP_READONLY: z.literal('true'),
  MONGO_URI: z.string().min(1),
  MONGO_DB: z.string().min(1),
  READ_PREFERENCE: readPreferenceEnum.default('secondaryPreferred'),
  READ_CONCERN: readConcernEnum.default('majority'),
  DEFAULT_LIMIT: z.coerce.number().int().positive().default(100),
  MAX_LIMIT: z.coerce.number().int().positive().max(5000).default(5000),
  MAX_TIME_MS: z.coerce.number().int().positive().default(15000),
  ALLOW_DISK_USE: boolString,
  ENABLE_ATLAS_SEARCH: boolString,
  ENABLE_EXPLAIN: boolString.default(true),
  CURSOR_SECRET: z.string().min(16),
  RATE_LIMIT_TOKENS: z.coerce.number().int().positive().default(30),
  RATE_LIMIT_REFILL_MS: z.coerce.number().int().positive().default(60000),
  RATE_LIMIT_REFILL_AMOUNT: z.coerce.number().int().positive().default(30),
  ATLAS_SEARCH_INDEX_NAME: z.string().optional(),
  REDACTION_POLICY_PATH: z.string().optional(),
  ROW_LEVEL_PREDICATE_JSON: z.string().optional(),
  ALLOWED_AGG_STAGES: z.string().optional(),
  MAX_FACET_BRANCHES: z.coerce.number().int().positive().optional(),
  MAX_FACET_PIPELINE_LENGTH: z.coerce.number().int().positive().optional(),
})

export interface AppConfig {
  mongoUri: string
  mongoDb: string
  readPreference: ReadPreferenceMode
  readConcern: z.infer<typeof readConcernEnum>
  defaultLimit: number
  maxLimit: number
  maxTimeMS: number
  allowDiskUse: boolean
  atlasSearchEnabled: boolean
  atlasSearchIndexName?: string
  explainEnabled: boolean
  cursorSecret: string
  redactionPolicyPath?: string
  rowLevelPredicate?: Document
  allowedAggregateStages: Set<string>
  rateLimit: {
    tokens: number
    refillIntervalMs: number
    refillAmount: number
  }
  maxFacetBranches: number
  maxFacetPipelineLength: number
}

const defaultAllowedStages = [
  '$match',
  '$project',
  '$sort',
  '$limit',
  '$skip',
  '$lookup',
  '$group',
  '$facet',
  '$bucket',
  '$bucketAuto',
  '$count',
  '$sortByCount',
  '$addFields',
  '$set',
  '$unwind',
  '$sample',
]

export function loadConfig(): AppConfig {
  const parsed = envSchema.safeParse(process.env)
  if (!parsed.success) {
    throw new ConfigError(parsed.error.message)
  }
  const env = parsed.data
  const allowedStages = parseAllowedStages(env.ALLOWED_AGG_STAGES)
  const stageSet = new Set(allowedStages ?? defaultAllowedStages)
  for (const stage of stageSet) {
    if (!defaultAllowedStages.includes(stage)) {
      throw new ConfigError(`Unsupported read-only aggregation stage: ${stage}`)
    }
  }
  const rowLevelPredicate = parseRowLevelPredicate(env.ROW_LEVEL_PREDICATE_JSON)
  // A lookup reads the joined collection independently of the initial match.
  if (rowLevelPredicate || env.REDACTION_POLICY_PATH) stageSet.delete('$lookup')
  // Top-level redaction cannot follow user expressions that rename or nest fields.
  if (env.REDACTION_POLICY_PATH) {
    const safeStages = new Set(['$match', '$project', '$sort', '$limit', '$skip', '$sample', '$count'])
    for (const stage of stageSet) {
      if (!safeStages.has(stage)) stageSet.delete(stage)
    }
  }
  return {
    mongoUri: env.MONGO_URI,
    mongoDb: env.MONGO_DB,
    readPreference: env.READ_PREFERENCE,
    readConcern: env.READ_CONCERN,
    defaultLimit: Math.min(env.DEFAULT_LIMIT, env.MAX_LIMIT),
    maxLimit: env.MAX_LIMIT,
    maxTimeMS: env.MAX_TIME_MS,
    allowDiskUse: env.ALLOW_DISK_USE,
    atlasSearchEnabled: env.ENABLE_ATLAS_SEARCH,
    explainEnabled: env.ENABLE_EXPLAIN,
    atlasSearchIndexName: env.ATLAS_SEARCH_INDEX_NAME,
    cursorSecret: env.CURSOR_SECRET,
    redactionPolicyPath: env.REDACTION_POLICY_PATH,
    rowLevelPredicate,
    allowedAggregateStages: stageSet,
    rateLimit: {
      tokens: env.RATE_LIMIT_TOKENS,
      refillIntervalMs: env.RATE_LIMIT_REFILL_MS,
      refillAmount: env.RATE_LIMIT_REFILL_AMOUNT,
    },
    maxFacetBranches: env.MAX_FACET_BRANCHES ?? 10,
    maxFacetPipelineLength: env.MAX_FACET_PIPELINE_LENGTH ?? 10,
  }
}

function parseAllowedStages(raw?: string): string[] | undefined {
  if (!raw) return undefined
  try {
    const parsed = JSON.parse(raw)
    if (!Array.isArray(parsed) || parsed.some((stage) => typeof stage !== 'string')) {
      throw new Error('Allowed stages must be an array of strings')
    }
    return parsed
  } catch (err) {
    throw new ConfigError(`Failed to parse ALLOWED_AGG_STAGES: ${(err as Error).message}`)
  }
}

function parseRowLevelPredicate(raw?: string): Document | undefined {
  if (!raw) return undefined
  try {
    const parsed = JSON.parse(raw)
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
      throw new Error('Row level predicate must be an object')
    }
    return parsed as Document
  } catch (err) {
    throw new ConfigError(`Failed to parse ROW_LEVEL_PREDICATE_JSON: ${(err as Error).message}`)
  }
}
