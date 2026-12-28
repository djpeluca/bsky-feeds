import { z } from 'zod'

export function schemaToJson(schema: z.ZodType) {
  return z.toJSONSchema(schema, { io: 'input', target: 'draft-7' })
}
