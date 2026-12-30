import { z } from 'zod'
import { COLLECTIONS } from '../collections.js'
import type { ToolDefinition } from '../../types.js'
import { sanitizeFilter } from '../validators.js'
import { appendRowLevelPredicate } from '../pipelines.js'

const collectionsEnum = z.enum(Object.keys(COLLECTIONS) as [string, ...string[]])

const inputSchema = z.object({
  collection: collectionsEnum,
  sampleSize: z.number().int().positive().max(200).default(100),
  filter: z.record(z.string(), z.unknown()).optional(),
})

const fieldProfileSchema = z.object({
  path: z.string(),
  occurrences: z.number(),
  presence: z.number(),
  types: z.array(z.string()),
})

const outputSchema = z.object({
  collection: z.string(),
  sampleSize: z.number(),
  fields: z.array(fieldProfileSchema),
})

export const schemaIntrospectionTool: ToolDefinition<
  z.infer<typeof inputSchema>,
  z.infer<typeof outputSchema>
> = {
  name: 'schema_introspection',
  description: 'Sample documents to infer field presence and value types.',
  inputSchema,
  outputSchema,
  handler: async (input, context) => {
    const metadata = COLLECTIONS[input.collection as keyof typeof COLLECTIONS]
    const rawFilter = input.filter ?? {}
    const sanitizedFilter = Object.keys(rawFilter).length
      ? sanitizeFilter(rawFilter, metadata)
      : {}

    const effectiveFilter = appendRowLevelPredicate(sanitizedFilter, context.config.rowLevelPredicate)
    const pipeline: Record<string, unknown>[] = []
    if (effectiveFilter && Object.keys(effectiveFilter).length > 0) {
      pipeline.push({ $match: effectiveFilter })
    }
    pipeline.push({ $sample: { size: input.sampleSize } })

    const docs = await context.db
      .collection(input.collection)
      .aggregate(pipeline, { maxTimeMS: context.config.maxTimeMS })
      .toArray()

    const profiles = buildProfiles(docs)

    return {
      result: {
        collection: input.collection,
        sampleSize: docs.length,
        fields: profiles,
      },
      audit: {
        queryShape: {
          collection: input.collection,
          sampleSize: input.sampleSize,
        },
        rowCount: docs.length,
      },
    }
  },
}

type ProfileEntry = {
  occurrences: number
  types: Set<string>
}

function buildProfiles(docs: Record<string, unknown>[]): z.infer<typeof fieldProfileSchema>[] {
  const profileMap = new Map<string, ProfileEntry>()
  for (const doc of docs) {
    traverseDocument(doc, '', profileMap)
  }
  const total = docs.length || 1
  const profiles = Array.from(profileMap.entries()).map(([path, entry]) => ({
    path,
    occurrences: entry.occurrences,
    presence: Number((entry.occurrences / total).toFixed(3)),
    types: Array.from(entry.types).sort(),
  }))
  profiles.sort((a, b) => a.path.localeCompare(b.path))
  return profiles
}

function traverseDocument(
  value: unknown,
  prefix: string,
  profileMap: Map<string, ProfileEntry>,
): void {
  if (value === null || value === undefined) return
  if (Array.isArray(value)) {
    recordEntry(prefix, 'array', profileMap)
    value.forEach((item, index) => traverseDocument(item, `${prefix}[${index}]`, profileMap))
    return
  }
  if (typeof value !== 'object') {
    recordEntry(prefix, typeof value, profileMap)
    return
  }
  for (const [key, val] of Object.entries(value as Record<string, unknown>)) {
    const path = prefix ? `${prefix}.${key}` : key
    if (val === null) {
      recordEntry(path, 'null', profileMap)
      continue
    }
    if (Array.isArray(val)) {
      recordEntry(path, 'array', profileMap)
      val.forEach((item) => traverseDocument(item, `${path}[]`, profileMap))
      continue
    }
    if (typeof val === 'object') {
      recordEntry(path, 'object', profileMap)
      traverseDocument(val, path, profileMap)
      continue
    }
    recordEntry(path, typeof val, profileMap)
  }
}

function recordEntry(path: string, type: string, profileMap: Map<string, ProfileEntry>) {
  if (!path) return
  const existing = profileMap.get(path) ?? { occurrences: 0, types: new Set<string>() }
  existing.occurrences += 1
  existing.types.add(type)
  profileMap.set(path, existing)
}
