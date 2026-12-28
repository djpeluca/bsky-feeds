import { performance } from 'perf_hooks'
import { z } from 'zod'
import type { ToolDefinition } from '../../types.js'

const inputSchema = z.object({}).optional().default({})
const outputSchema = z.object({
  status: z.literal('ok'),
  latencyMs: z.number(),
  timestamp: z.string(),
})

export const pingTool: ToolDefinition<z.infer<typeof inputSchema>, z.infer<typeof outputSchema>> = {
  name: 'ping',
  description: 'Health check for the MongoDB analytics MCP server.',
  inputSchema,
  outputSchema,
  handler: async (_input, context) => {
    const start = performance.now()
    await context.db.command({ ping: 1 })
    const latency = performance.now() - start
    return {
      result: {
        status: 'ok',
        latencyMs: Math.round(latency),
        timestamp: new Date().toISOString(),
      },
    }
  },
}
