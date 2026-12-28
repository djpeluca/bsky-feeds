import pino from 'pino'

export const logger = pino({
  level: process.env.LOG_LEVEL ?? 'info',
  redact: {
    paths: ['config.mongoUri', 'config.cursorSecret'],
    remove: true,
  },
  base: {
    service: 'mcp-mongo-analytics-ro',
  },
  timestamp: pino.stdTimeFunctions.isoTime,
}, process.stderr)

export function createRequestLogger(requestId: string) {
  return logger.child({ requestId })
}
