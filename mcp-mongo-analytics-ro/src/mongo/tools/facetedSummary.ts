import { z } from 'zod'
import { COLLECTIONS } from '../collections.js'
import type { ToolDefinition } from '../../types.js'
import {
  sanitizeFilter,
  normalizeSort,
  validateAggregatePipeline,
  validatePagination,
} from '../validators.js'
import { appendRowLevelPredicate, buildFacetedSummaryPipeline } from '../pipelines.js'
import { ValidationError } from '../../util/errors.js'
import { redactDocuments } from '../../security/policy.js'

const collectionsEnum = z.enum(Object.keys(COLLECTIONS) as [string, ...string[]])

const facetSchema = z.object({
  name: z.string().min(1),
  filter: z.record(z.string(), z.unknown()).optional(),
  pipeline: z.array(z.record(z.string(), z.any())).optional(),
  sort: z.record(z.string(), z.unknown()).optional(),
  limit: z.number().int().positive().max(5000).optional(),
})

const inputSchema = z.object({
  collection: collectionsEnum,
  baseFilter: z.record(z.string(), z.unknown()).optional(),
  facets: z.array(facetSchema).min(1),
})

const outputSchema = z.object({
  facets: z.record(z.string(), z.array(z.record(z.string(), z.any()))),
})

export const facetedSummaryTool: ToolDefinition<
  z.infer<typeof inputSchema>,
  z.infer<typeof outputSchema>
> = {
  name: 'faceted_summary',
  description: 'Execute validated $facet aggregations for summarising data.',
  inputSchema,
  outputSchema,
  handler: async (input, context) => {
    const metadata = COLLECTIONS[input.collection as keyof typeof COLLECTIONS]
    if (input.facets.length > context.config.maxFacetBranches) {
      throw new ValidationError(
        `Too many facets requested (${input.facets.length}); max is ${context.config.maxFacetBranches}`,
      )
    }
    const allowedCollections = new Set(Object.keys(COLLECTIONS))
    const allowedStages = new Set(context.config.allowedAggregateStages)
    allowedStages.delete('$facet')
    const baseFilter = input.baseFilter ? sanitizeFilter(input.baseFilter, metadata) : {}
    const effectiveBaseFilter = appendRowLevelPredicate(baseFilter, context.config.rowLevelPredicate) ?? {}

    const facets = input.facets.map((facet) => {
      if ((facet.pipeline?.length ?? 0) > context.config.maxFacetPipelineLength) {
        throw new ValidationError('Facet pipeline is too long')
      }
      const match = facet.filter ? sanitizeFilter(facet.filter, metadata) : undefined
      const sanitizedLimit = validatePagination(facet.limit, context.config.maxLimit, context.config.defaultLimit)
      const sanitizedSort = facet.sort ? normalizeSort(facet.sort, metadata) : undefined
      const sanitizedPipeline = facet.pipeline
        ? validateAggregatePipeline(
            facet.pipeline,
            metadata,
            allowedStages,
            allowedCollections,
            {
              maxFacets: context.config.maxFacetBranches,
              maxFacetPipelineLength: context.config.maxFacetPipelineLength,
            },
          )
        : undefined
      return {
        name: facet.name,
        match,
        pipeline: sanitizedPipeline,
        sort: sanitizedSort,
        limit: sanitizedLimit,
      }
    })

    const summaryPipeline = buildFacetedSummaryPipeline({ baseFilter: effectiveBaseFilter, facets })

    const cursor = context.db.collection(input.collection).aggregate(summaryPipeline, {
      maxTimeMS: context.config.maxTimeMS,
      allowDiskUse: context.config.allowDiskUse,
    })

    const [doc] = await cursor.toArray()
    const facetsResult = Object.fromEntries(
      Object.entries(doc ?? {}).map(([name, rows]) => [
        name, redactDocuments(input.collection, rows, context.redactionPolicy),
      ]),
    )

    return {
      result: {
        facets: facetsResult,
      },
      audit: {
        queryShape: {
          collection: input.collection,
          facets: facets.map((facet) => facet.name),
        },
        rowCount: Object.keys(facetsResult).length,
      },
    }
  },
}
