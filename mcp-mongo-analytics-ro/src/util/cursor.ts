import { createHmac, createHash, timingSafeEqual as cryptoTimingSafeEqual } from 'crypto'
import { CursorError } from './errors.js'

export interface CursorPayload {
  collection: string
  offset: number
  limit: number
  filter: Record<string, unknown>
  sort?: Record<string, unknown>
  projection?: Record<string, unknown>
  createdAt: number
  requestId?: string
}

const CURSOR_VERSION = 1

function signPayload(encodedPayload: string, secret: string): string {
  return createHmac('sha256', secret).update(encodedPayload).digest('base64url')
}

export function fingerprint(value: unknown): string {
  const normalized = stableStringify(value)
  return createHash('sha256').update(normalized).digest('hex')
}

export function createCursorToken(payload: CursorPayload, secret: string): string {
  const envelope = { v: CURSOR_VERSION, payload }
  const encodedPayload = Buffer.from(JSON.stringify(envelope)).toString('base64url')
  const signature = signPayload(encodedPayload, secret)
  return `${encodedPayload}.${signature}`
}

export function parseCursorToken(token: string, secret: string): CursorPayload {
  const parts = token.split('.')
  if (parts.length !== 2) {
    throw new CursorError('Malformed cursor token')
  }
  const [encodedPayload, signature] = parts
  const expectedSignature = signPayload(encodedPayload, secret)
  if (!timingSafeEqual(signature, expectedSignature)) {
    throw new CursorError('Invalid cursor signature')
  }
  let decoded: { v: number; payload: CursorPayload }
  try {
    decoded = JSON.parse(Buffer.from(encodedPayload, 'base64url').toString('utf8'))
  } catch (err) {
    throw new CursorError('Failed to decode cursor payload')
  }
  if (decoded.v !== CURSOR_VERSION) {
    throw new CursorError('Unsupported cursor version')
  }
  return decoded.payload
}

function timingSafeEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a)
  const bufB = Buffer.from(b)
  if (bufA.length !== bufB.length) return false
  return cryptoTimingSafeEqual(bufA, bufB)
}

function stableStringify(value: unknown): string {
  if (value === null || typeof value !== 'object') {
    return JSON.stringify(value)
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => stableStringify(item)).join(',')}]`
  }
  const entries = Object.entries(value as Record<string, unknown>).sort(([a], [b]) =>
    a.localeCompare(b),
  )
  return `{${entries.map(([key, val]) => `${JSON.stringify(key)}:${stableStringify(val)}`).join(',')}}`
}
