import { z } from 'zod'
import { COLLECTIONS } from '../collections.js'
import type { ToolDefinition } from '../../types.js'
import { allowDiskUseSchema, validateAggregatePipeline } from '../validators.js'
import { appendRowLevelPredicate } from '../pipelines.js'
import { redactDocuments } from '../../security/policy.js'
import { ValidationError } from '../../util/errors.js'

const collections = Object.keys(COLLECTIONS) as [string, ...string[]]
const collectionsEnum = z.enum(collections)

const inputSchema = z.object({
  collection: collectionsEnum,
  pipeline: z.array(z.record(z.string(), z.any())).min(1),
  allowDiskUse: allowDiskUseSchema.optional(),
})

const outputSchema = z.object({
  items: z.array(z.record(z.string(), z.any())),
  returnedCount: z.number(),
})

export const aggregateTool: ToolDefinition<z.infer<typeof inputSchema>, z.infer<typeof outputSchema>> = {
  name: 'aggregate',
  description: 'Run validated aggregation pipelines with read-only guardrails.',
  inputSchema,
  outputSchema,
  handler: async (input, context) => {
    const metadata = COLLECTIONS[input.collection as keyof typeof COLLECTIONS]
    const allowedCollections = new Set(collections)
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

    const rowPredicate = context.config.rowLevelPredicate
    if (rowPredicate) {
      if (pipeline.length > 0 && '$match' in pipeline[0]) {
        const matchStage = pipeline[0] as Record<string, unknown>
        const currentFilter = matchStage.$match as Record<string, unknown>
        pipeline[0] = {
          $match: appendRowLevelPredicate(currentFilter, rowPredicate) ?? {},
        }
      } else {
        pipeline.unshift({ $match: rowPredicate })
      }
    }

    const allowDiskUse = input.allowDiskUse ?? context.config.allowDiskUse
    if (allowDiskUse && !context.config.allowDiskUse) {
      throw new ValidationError('allowDiskUse is disabled by server policy')
    }

    pipeline.push({ $limit: context.config.maxLimit })
    const cursor = context.db.collection(input.collection).aggregate(pipeline, {
      allowDiskUse,
      maxTimeMS: context.config.maxTimeMS,
    })

    const documents = await cursor.toArray()
    const redacted = redactDocuments(
      input.collection,
      documents,
      context.redactionPolicy,
    )

    return {
      result: {
        items: redacted,
        returnedCount: redacted.length,
      },
      audit: {
        queryShape: {
          collection: input.collection,
          stages: pipeline.map((stage) => Object.keys(stage)[0]),
        },
        rowCount: redacted.length,
        redactionApplied: Boolean(context.redactionPolicy),
      },
    }
  },
}
