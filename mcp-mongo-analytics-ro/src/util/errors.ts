export class ConfigError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'ConfigError'
  }
}

export class ValidationError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'ValidationError'
  }
}

export class ForbiddenOperationError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'ForbiddenOperationError'
  }
}

export class RateLimitError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'RateLimitError'
  }
}

export class CursorError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'CursorError'
  }
}

export class AtlasSearchDisabledError extends Error {
  constructor() {
    super('Atlas Search is disabled for this server')
    this.name = 'AtlasSearchDisabledError'
  }
}
