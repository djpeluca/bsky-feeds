import { z } from 'zod'
import { COLLECTIONS } from '../collections.js'
import type { ToolDefinition } from '../../types.js'
import {
  sanitizeFilter,
  normalizeSort,
  validateAggregatePipeline,
  validatePagination,
} from '../validators.js'
import { appendRowLevelPredicate } from '../pipelines.js'
import { ValidationError } from '../../util/errors.js'

const collectionsEnum = z.enum(Object.keys(COLLECTIONS) as [string, ...string[]])

const inputSchema = z
  .object({
    collection: collectionsEnum,
    operation: z.enum(['find', 'aggregate']),
    filter: z.record(z.string(), z.unknown()).optional(),
    sort: z.record(z.string(), z.unknown()).optional(),
    limit: z.number().int().positive().max(5000).optional(),
    pipeline: z.array(z.record(z.string(), z.any())).optional(),
  })
  .refine((value) => {
    if (value.operation === 'find') {
      return value.filter !== undefined
    }
    if (value.operation === 'aggregate') {
      return Array.isArray(value.pipeline)
    }
    return false
  }, 'Invalid explain payload')

const outputSchema = z.object({
  explanation: z.record(z.string(), z.any()),
})

export const explainTool: ToolDefinition<z.infer<typeof inputSchema>, z.infer<typeof outputSchema>> = {
  name: 'explain',
  description: 'Return execution statistics for validated find or aggregate operations.',
  inputSchema,
  outputSchema,
  handler: async (input, context) => {
    if (!context.config.explainEnabled) {
      throw new ValidationError('Explain is disabled on this server')
    }
    const metadata = COLLECTIONS[input.collection as keyof typeof COLLECTIONS]

    if (input.operation === 'find') {
      const filter = sanitizeFilter(input.filter ?? {}, metadata)
      const normalizedSort = input.sort ? normalizeSort(input.sort, metadata) : undefined
      const limit = validatePagination(input.limit, context.config.maxLimit, context.config.defaultLimit)
      const effectiveFilter = appendRowLevelPredicate(filter, context.config.rowLevelPredicate) ?? {}
      const cursor = context.db.collection(input.collection).find(effectiveFilter, {
        sort: normalizedSort ?? undefined,
        limit,
        maxTimeMS: context.config.maxTimeMS,
      })
      const explanation = await cursor.explain('executionStats')
      return {
        result: { explanation },
        audit: {
          queryShape: {
            collection: input.collection,
            operation: 'find',
          },
        },
      }
    }

    const allowedCollections = new Set(Object.keys(COLLECTIONS))
    const pipeline = validateAggregatePipeline(
      input.pipeline,
      metadata,
      context.config.allowedAggregateStages,
      allowedCollections,
      {
        maxFacets: context.config.maxFacetBranches,
        maxRows: context.config.maxLimit,
        maxFacetPipelineLength: context.config.maxFacetPipelineLength,
      },
    )

    if (context.config.rowLevelPredicate) {
      if (pipeline.length > 0 && '$match' in pipeline[0]) {
        const matchStage = pipeline[0] as Record<string, unknown>
        const existing = matchStage.$match as Record<string, unknown>
        pipeline[0] = {
          $match: appendRowLevelPredicate(existing, context.config.rowLevelPredicate) ?? {},
        }
      } else {
        pipeline.unshift({ $match: context.config.rowLevelPredicate })
      }
    }

    const explanation = await context.db
      .collection(input.collection)
      .aggregate(pipeline, {
        allowDiskUse: context.config.allowDiskUse,
        maxTimeMS: context.config.maxTimeMS,
      })
      .explain('executionStats')

    return {
      result: { explanation },
      audit: {
        queryShape: {
          collection: input.collection,
          operation: 'aggregate',
          stages: pipeline.map((stage) => Object.keys(stage)[0]),
        },
      },
    }
  },
}
