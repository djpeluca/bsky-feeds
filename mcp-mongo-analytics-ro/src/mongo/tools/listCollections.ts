import { z } from 'zod'
import { COLLECTIONS } from '../collections.js'
import type { ToolDefinition } from '../../types.js'

const inputSchema = z.object({}).optional().default({})

const fieldSchema = z.object({
  name: z.string(),
  type: z.string(),
  operators: z.array(z.string()),
  sortable: z.boolean().optional(),
  facetable: z.boolean().optional(),
  projectable: z.boolean().optional(),
  description: z.string().optional(),
})

const collectionSchema = z.object({
  name: z.string(),
  description: z.string(),
  allowedSortFields: z.array(z.string()),
  defaultSort: z.record(z.string(), z.number()).optional(),
  indexes: z
    .array(
      z.object({
        name: z.string(),
        key: z.record(z.string(), z.number()),
        description: z.string().optional(),
      }),
    )
    .optional(),
  fields: z.array(fieldSchema),
})

const outputSchema = z.object({
  collections: z.array(collectionSchema),
})

export const listCollectionsTool: ToolDefinition<z.infer<typeof inputSchema>, z.infer<typeof outputSchema>> = {
  name: 'list_collections',
  description: 'List allowed collections and field summaries.',
  inputSchema,
  outputSchema,
  handler: async (_input, context) => {
    const collections = Object.values(COLLECTIONS).map((metadata) => ({
      name: metadata.name,
      description: metadata.description,
      allowedSortFields: metadata.allowedSortFields,
      defaultSort: metadata.defaultSort,
      indexes: metadata.indexes,
      fields: Object.entries(metadata.fields).map(([name, field]) => ({
        name,
        type: field.type,
        operators: field.operators,
        sortable: field.sortable,
        facetable: field.facetable,
        projectable: field.projectable !== false,
        description: field.description,
      })),
    }))
    context.metrics.incrementCounter('tool.listCollections.calls')
    return {
      result: { collections },
      audit: {
        queryShape: {},
        rowCount: collections.length,
      },
    }
  },
}
