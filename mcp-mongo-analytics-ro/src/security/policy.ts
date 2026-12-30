import { readFileSync, existsSync } from 'fs'
import { createHash } from 'crypto'
import { z } from 'zod'

export type RedactionAction = 'drop' | 'redact' | 'hash'

export interface FieldRedactionRule {
  action: RedactionAction
  replacement?: string
}

export interface CollectionRedactionPolicy {
  fields: Record<string, FieldRedactionRule>
}

export type RedactionPolicy = Record<string, CollectionRedactionPolicy>

const redactionSchema = z.record(
  z.string(),
  z.object({
    fields: z.record(
      z.string(),
      z.object({
        action: z.enum(['drop', 'redact', 'hash']),
        replacement: z.string().optional(),
      }),
    ),
  }),
)

export function loadRedactionPolicy(policyPath?: string): RedactionPolicy | undefined {
  if (!policyPath) return undefined
  if (!existsSync(policyPath)) {
    throw new Error(`Redaction policy not found at ${policyPath}`)
  }
  const contents = readFileSync(policyPath, 'utf8')
  const json = JSON.parse(contents)
  return redactionSchema.parse(json)
}

export function redactDocument<T extends Record<string, unknown>>(
  collection: string,
  document: T,
  policy?: RedactionPolicy,
): T {
  if (!policy) return document
  const collectionPolicy = policy[collection]
  if (!collectionPolicy) return document
  // Rules replace top-level fields. Keep BSON values such as ObjectId intact.
  const clone = { ...document }
  for (const [field, rule] of Object.entries(collectionPolicy.fields)) {
    if (!(field in clone)) continue
    if (rule.action === 'drop') {
      delete (clone as Record<string, unknown>)[field]
    } else if (rule.action === 'redact') {
      ;(clone as Record<string, unknown>)[field] = rule.replacement ?? 'REDACTED'
    } else if (rule.action === 'hash') {
      const value = (clone as Record<string, unknown>)[field]
      ;(clone as Record<string, unknown>)[field] = hashValue(value)
    }
  }
  return clone
}

export function redactDocuments<T extends Record<string, unknown>>(
  collection: string,
  documents: T[],
  policy?: RedactionPolicy,
): T[] {
  return documents.map((doc) => redactDocument(collection, doc, policy))
}

function hashValue(value: unknown): string {
  const payload = typeof value === 'string' ? value : JSON.stringify(value)
  return createHash('sha256').update(payload).digest('hex')
}
