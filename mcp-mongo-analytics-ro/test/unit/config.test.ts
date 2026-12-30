import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { loadConfig } from '../../src/config.js'
import { ConfigError } from '../../src/util/errors.js'

describe('read-only configuration', () => {
  beforeEach(() => {
    vi.stubEnv('MCP_READONLY', 'true')
    vi.stubEnv('MONGO_URI', 'mongodb://127.0.0.1')
    vi.stubEnv('MONGO_DB', 'fixtures')
    vi.stubEnv('CURSOR_SECRET', 'fixture-secret-for-tests')
    vi.stubEnv('ALLOWED_AGG_STAGES', '')
    vi.stubEnv('ROW_LEVEL_PREDICATE_JSON', '')
    vi.stubEnv('REDACTION_POLICY_PATH', '')
  })

  afterEach(() => { vi.unstubAllEnvs() })

  test('requires explicit read-only mode', () => {
    vi.stubEnv('MCP_READONLY', 'false')
    expect(loadConfig).toThrow(ConfigError)
  })

  test('does not let stage configuration enable writes', () => {
    vi.stubEnv('ALLOWED_AGG_STAGES', '["$match", "$out"]')
    expect(loadConfig).toThrow(ConfigError)
  })

  test('limits custom aggregation expressions when redacting fields', () => {
    vi.stubEnv('REDACTION_POLICY_PATH', 'policy.json')
    const { allowedAggregateStages } = loadConfig()
    expect(allowedAggregateStages.has('$match')).toBe(true)
    for (const stage of ['$lookup', '$facet', '$group', '$set']) {
      expect(allowedAggregateStages.has(stage)).toBe(false)
    }
  })

  test('prevents unfiltered joins with a row predicate and honors a low row limit', () => {
    vi.stubEnv('ROW_LEVEL_PREDICATE_JSON', '{"algoTags":"uruguay"}')
    vi.stubEnv('MAX_LIMIT', '5')
    vi.stubEnv('DEFAULT_LIMIT', '100')
    const config = loadConfig()
    expect(config.allowedAggregateStages.has('$lookup')).toBe(false)
    expect(config.defaultLimit).toBe(5)
  })
})
