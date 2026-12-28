import { z } from 'zod'
import { COLLECTIONS } from '../collections.js'
import type { ToolDefinition } from '../../types.js'
import { sanitizeFilter, validatePagination } from '../validators.js'
import { appendRowLevelPredicate } from '../pipelines.js'
import { ValidationError } from '../../util/errors.js'

const collectionsEnum = z.enum(Object.keys(COLLECTIONS) as [string, ...string[]])

const inputSchema = z.object({
  collection: collectionsEnum,
  field: z.string().min(1),
  filter: z.record(z.string(), z.unknown()).optional(),
  maxItems: z.number().int().positive().max(5000).optional(),
})

const outputSchema = z.object({
  field: z.string(),
  values: z.array(z.any()),
  total: z.number(),
})

export const distinctValuesTool: ToolDefinition<
  z.infer<typeof inputSchema>,
  z.infer<typeof outputSchema>
> = {
  name: 'distinct_values',
  description: 'Return distinct values for a given field with optional filter.',
  inputSchema,
  outputSchema,
  handler: async (input, context) => {
    const metadata = COLLECTIONS[input.collection as keyof typeof COLLECTIONS]
    if (!Object.hasOwn(metadata.fields, input.field) || context.redactionPolicy?.[input.collection]?.fields[input.field]) {
      throw new ValidationError(`Field ${input.field} is not available for collection ${input.collection}`)
    }
    const rawFilter = input.filter ?? {}
    const sanitizedFilter = Object.keys(rawFilter).length
      ? sanitizeFilter(rawFilter, metadata)
      : {}
    const effectiveFilter = appendRowLevelPredicate(sanitizedFilter, context.config.rowLevelPredicate)
    const limit = validatePagination(input.maxItems, context.config.maxLimit, context.config.maxLimit)
    const values = await context.db
      .collection(input.collection)
      .distinct(input.field, effectiveFilter ?? {}, { maxTimeMS: context.config.maxTimeMS })

    const limitedValues = values.slice(0, limit)

    return {
      result: {
        field: input.field,
        values: limitedValues,
        total: values.length,
      },
      audit: {
        queryShape: {
          collection: input.collection,
          field: input.field,
          filter: Object.keys(rawFilter),
        },
        rowCount: limitedValues.length,
      },
    }
  },
}
