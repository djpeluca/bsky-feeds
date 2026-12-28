import { ObjectId } from 'mongodb'
import { z } from 'zod'
import { COLLECTIONS } from '../collections.js'
import type { ToolDefinition } from '../../types.js'
import { redactDocument } from '../../security/policy.js'
import { appendRowLevelPredicate } from '../pipelines.js'

const collectionsEnum = z.enum(Object.keys(COLLECTIONS) as [string, ...string[]])

const inputSchema = z.object({
  collection: collectionsEnum,
  id: z.string().min(1),
})

const outputSchema = z.object({
  item: z.record(z.string(), z.any()).nullable(),
})

export const findOneByIdTool: ToolDefinition<
  z.infer<typeof inputSchema>,
  z.infer<typeof outputSchema>
> = {
  name: 'find_one_by_id',
  description: 'Fetch a single document by its identifier.',
  inputSchema,
  outputSchema,
  handler: async (input, context) => {
    const collection = context.db.collection<{ _id: ObjectId | string }>(input.collection)
    let id: ObjectId | string
    try {
      id = new ObjectId(input.id)
    } catch (err) {
      id = input.id
    }

    const filter = appendRowLevelPredicate({ _id: id }, context.config.rowLevelPredicate)
    const document = await collection.findOne(filter ?? { _id: id }, { maxTimeMS: context.config.maxTimeMS })
    const item = document
      ? redactDocument(input.collection, document as Record<string, unknown>, context.redactionPolicy)
      : null

    return {
      result: { item },
      audit: {
        queryShape: { collection: input.collection, lookup: '_id' },
        rowCount: item ? 1 : 0,
      },
    }
  },
}
