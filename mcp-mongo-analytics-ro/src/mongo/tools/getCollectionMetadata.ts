import { z } from 'zod'
import { runReadCommand } from '../client.js'
import { COLLECTIONS } from '../collections.js'
import type { ToolDefinition } from '../../types.js'

const collectionsEnum = z.enum(Object.keys(COLLECTIONS) as [string, ...string[]])

const inputSchema = z.object({
  collection: collectionsEnum,
})

const outputSchema = z.object({
  collection: z.string(),
  indexes: z.array(
    z.object({
      name: z.string(),
      key: z.record(z.string(), z.union([z.literal(1), z.literal(-1), z.number()])),
      unique: z.boolean().optional(),
      sparse: z.boolean().optional(),
    }),
  ),
  stats: z.object({
    documentCount: z.number(),
    avgDocumentSize: z.number().nullable(),
    storageSize: z.number(),
    totalIndexSize: z.number(),
    capped: z.boolean().optional(),
  }),
  validationRules: z
    .object({
      validator: z.record(z.string(), z.any()).nullable(),
      validationLevel: z.string().nullable(),
      validationAction: z.string().nullable(),
    })
    .optional(),
})

export const getCollectionMetadataTool: ToolDefinition<
  z.infer<typeof inputSchema>,
  z.infer<typeof outputSchema>
> = {
  name: 'get_collection_metadata',
  description: 'Retrieve read-only metadata, indexes, and validation rules for a collection.',
  inputSchema,
  outputSchema,
  handler: async (input, context) => {
    const collection = context.db.collection(input.collection)
    const [indexes, stats, collectionInfo] = await Promise.all([
      collection.indexes(),
      runReadCommand(context.db, { collStats: input.collection, scale: 1 }),
      context.db.listCollections({ name: input.collection }, { nameOnly: false }).toArray(),
    ])
    const validation = collectionInfo[0]?.options

    context.metrics.incrementCounter('tool.getCollectionMetadata.calls')

    return {
      result: {
        collection: input.collection,
        indexes: indexes.flatMap((idx) => idx.name ? [{
          name: idx.name,
          key: idx.key as Record<string, number>,
          unique: idx.unique,
          sparse: idx.sparse,
        }] : []),
        stats: {
          documentCount: stats.count,
          avgDocumentSize: stats.avgObjSize ?? null,
          storageSize: stats.storageSize,
          totalIndexSize: stats.totalIndexSize,
          capped: stats.capped,
        },
        validationRules: validation
          ? {
              validator: validation.validator ?? null,
              validationLevel: validation.validationLevel ?? null,
              validationAction: validation.validationAction ?? null,
            }
          : undefined,
      },
      audit: {
        queryShape: { collection: input.collection },
        rowCount: indexes.length,
      },
    }
  },
}
