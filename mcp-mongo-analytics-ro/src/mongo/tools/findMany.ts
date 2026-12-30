import { z } from 'zod'
import { COLLECTIONS } from '../collections.js'
import type { ToolDefinition } from '../../types.js'
import {
  sanitizeFilter,
  normalizeProjection,
  normalizeSort,
  validatePagination,
  validateSkip,
} from '../validators.js'
import { appendRowLevelPredicate } from '../pipelines.js'
import { createCursorToken, parseCursorToken, fingerprint } from '../../util/cursor.js'
import { redactDocuments } from '../../security/policy.js'
import { ValidationError } from '../../util/errors.js'

const collectionsEnum = z.enum(Object.keys(COLLECTIONS) as [string, ...string[]])

const inputSchema = z.object({
  collection: collectionsEnum,
  filter: z.record(z.string(), z.unknown()).optional(),
  projection: z.record(z.string(), z.unknown()).optional(),
  sort: z.record(z.string(), z.unknown()).optional(),
  limit: z.number().int().positive().max(5000).optional(),
  skip: z.number().int().min(0).optional(),
  cursor: z.string().optional(),
  hint: z.string().optional(),
})

const outputSchema = z.object({
  items: z.array(z.record(z.string(), z.any())),
  nextCursor: z.string().optional(),
  limit: z.number(),
  returnedCount: z.number(),
})

export const findManyTool: ToolDefinition<z.infer<typeof inputSchema>, z.infer<typeof outputSchema>> = {
  name: 'find_many',
  description: 'Query documents with validated filters, pagination, and projection.',
  inputSchema,
  outputSchema,
  handler: async (input, context) => {
    const metadata = COLLECTIONS[input.collection as keyof typeof COLLECTIONS]
    if (input.hint !== undefined && !metadata.indexes?.some(index => index.name === input.hint)) {
      throw new ValidationError('Unknown index hint')
    }

    let rawFilter = input.filter ?? {}
    let rawSort = input.sort
    let rawProjection = input.projection
    let skip = input.skip ?? 0
    let limit = input.limit

    if (input.cursor) {
      const payload = parseCursorToken(input.cursor, context.config.cursorSecret)
      if (payload.collection !== input.collection) {
        throw new ValidationError('Cursor collection mismatch')
      }
      rawFilter = payload.filter
      rawSort = payload.sort
      rawProjection = payload.projection
      skip = payload.offset
      limit = payload.limit
    }

    const sanitizedFilter = Object.keys(rawFilter).length
      ? sanitizeFilter(rawFilter, metadata)
      : {}
    const normalizedSort = rawSort ? normalizeSort(rawSort, metadata) : metadata.defaultSort
    const normalizedProjection = rawProjection ? normalizeProjection(rawProjection, metadata) : undefined

    limit = validatePagination(limit, context.config.maxLimit, context.config.defaultLimit)
    skip = validateSkip(skip)

    const effectiveFilter = appendRowLevelPredicate(sanitizedFilter, context.config.rowLevelPredicate) ?? {}
    const fetchLimit = Math.min(limit + 1, context.config.maxLimit + 1)

    const cursor = context.db
      .collection(input.collection)
      .find(effectiveFilter, {
        projection: normalizedProjection,
        sort: normalizedSort ?? undefined,
        skip,
        limit: fetchLimit,
        maxTimeMS: context.config.maxTimeMS,
        hint: input.hint,
      })

    const documents = await cursor.toArray()
    const hasNext = documents.length > limit
    const items = documents.slice(0, limit)
    const redactedItems = redactDocuments(
      input.collection,
      items as Record<string, unknown>[],
      context.redactionPolicy,
    )

    let nextCursor: string | undefined
    if (hasNext) {
      const nextPayload = {
        collection: input.collection,
        offset: skip + limit,
        limit,
        filter: rawFilter,
        sort: rawSort,
        projection: rawProjection,
        createdAt: Date.now(),
        requestId: context.requestId,
      }
      nextCursor = createCursorToken(nextPayload, context.config.cursorSecret)
    }

    const queryShape = {
      filter: fingerprint(rawFilter),
      sort: rawSort ? fingerprint(rawSort) : undefined,
      projection: rawProjection ? Object.keys(rawProjection as Record<string, unknown>) : undefined,
      limit,
      skip,
    }

    context.metrics.incrementCounter('tool.findMany.calls')
    context.metrics.recordHistogram('tool.findMany.rows', items.length)

    return {
      result: {
        items: redactedItems,
        nextCursor,
        limit,
        returnedCount: items.length,
      },
      audit: {
        queryShape,
        rowCount: items.length,
        redactionApplied: context.redactionPolicy ? true : false,
      },
    }
  },
}
