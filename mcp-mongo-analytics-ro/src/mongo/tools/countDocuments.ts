import { z } from 'zod'
import { COLLECTIONS } from '../collections.js'
import type { ToolDefinition } from '../../types.js'
import { sanitizeFilter } from '../validators.js'
import { appendRowLevelPredicate } from '../pipelines.js'

const collectionsEnum = z.enum(Object.keys(COLLECTIONS) as [string, ...string[]])

const inputSchema = z.object({
  collection: collectionsEnum,
  filter: z.record(z.string(), z.unknown()).optional(),
})

const outputSchema = z.object({
  collection: z.string(),
  count: z.number(),
})

export const countDocumentsTool: ToolDefinition<
  z.infer<typeof inputSchema>,
  z.infer<typeof outputSchema>
> = {
  name: 'count_documents',
  description: 'Count documents in a collection with an optional validated filter.',
  inputSchema,
  outputSchema,
  handler: async (input, context) => {
    const metadata = COLLECTIONS[input.collection as keyof typeof COLLECTIONS]
    const filter = input.filter ? sanitizeFilter(input.filter, metadata) : {}
    const effectiveFilter = appendRowLevelPredicate(filter, context.config.rowLevelPredicate)
    context.metrics.incrementCounter('tool.countDocuments.calls')
    const count = await context.db
      .collection(input.collection)
      .countDocuments(effectiveFilter ?? {}, { maxTimeMS: context.config.maxTimeMS })

    return {
      result: {
        collection: input.collection,
        count,
      },
      audit: {
        queryShape: { collection: input.collection, filter: summarizeFilter(filter) },
        rowCount: count,
      },
    }
  },
}

function summarizeFilter(filter: Record<string, unknown>): Record<string, unknown> {
  const summary: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(filter)) {
    if (typeof value === 'object' && value !== null) {
      summary[key] = Object.keys(value)
    } else {
      summary[key] = 'scalar'
    }
  }
  return summary
}
