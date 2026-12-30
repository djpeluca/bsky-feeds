import { Server } from '@modelcontextprotocol/sdk/server/index.js'
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js'
import { randomUUID } from 'crypto'
import { schemaToJson } from './util/jsonschema.js'
import { createRequestLogger } from './logger.js'
import type { RequestContext, ToolDefinition } from './types.js'
import { CursorError, RateLimitError, ValidationError } from './util/errors.js'

function fail(text: string) {
  return { content: [{ type: 'text' as const, text }], isError: true as const }
}

export function createServer<Context extends RequestContext>(
  definitions: readonly ToolDefinition<any, unknown, Context>[],
  makeContext: (requestId: string, logger: RequestContext['logger']) => Context,
): Server {
  const tools = new Map(definitions.map((tool) => [tool.name, tool]))
  const server = new Server(
    { name: 'mcp-mongo-analytics-ro', version: '1.0.0' },
    { capabilities: { tools: {} } },
  )
  const catalog = definitions.map((tool) => ({
    name: tool.name,
    description: tool.description,
    inputSchema: { ...schemaToJson(tool.inputSchema), type: 'object' as const },
    annotations: { readOnlyHint: true },
  }))
  server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: catalog }))
  server.setRequestHandler(CallToolRequestSchema, async ({ params }) => {
    const tool = tools.get(params.name)
    if (!tool) return fail('Unknown tool')
    const requestId = randomUUID()
    const childLogger = createRequestLogger(requestId).child({ tool: tool.name })
    const context = makeContext(requestId, childLogger)
    try {
      context.rateLimiter.tryConsume('local-stdio')
      const parsed = tool.inputSchema.safeParse(params.arguments ?? {})
      if (!parsed.success) {
        return fail('Invalid tool arguments: ' + parsed.error.issues.map((issue) => issue.message).join(', '))
      }
      const start = Date.now()
      const execution = await tool.handler(parsed.data, context)
      const result = tool.outputSchema.parse(execution.result)
      const duration = Date.now() - start
      context.metrics.incrementCounter(`tool.${tool.name}.calls`)
      context.metrics.recordHistogram(`tool.${tool.name}.latency`, duration)
      childLogger.info({ durationMs: duration, audit: execution.audit }, 'Tool executed successfully')
      return { content: [{ type: 'text' as const, text: JSON.stringify(result) }] }
    } catch (err) {
      if (err instanceof ValidationError || err instanceof RateLimitError || err instanceof CursorError) {
        return fail(err.message)
      }
      childLogger.error({ err }, 'Internal tool error')
      return fail('Internal tool error')
    }
  })
  return server
}
