import type { Document } from 'mongodb'
import type { CollectionMetadata } from './collections.js'
import { ValidationError } from '../util/errors.js'

type Granularity = 'minute' | 'hour' | 'day' | 'week' | 'month'

export interface TimeseriesRollupOptions {
  timeField: string
  start: Date
  end: Date
  granularity: Granularity
  metrics: Array<{
    field: string
    operator: 'sum' | 'avg' | 'min' | 'max' | 'count'
    as?: string
  }>
  groupBy?: string[]
  filter?: Document
}

export interface FacetedSummaryFacet {
  name: string
  match?: Document
  pipeline?: Document[]
  limit: number
  sort?: Document
}

export interface FacetedSummaryOptions {
  baseFilter?: Document
  facets: FacetedSummaryFacet[]
}

export function appendRowLevelPredicate(filter: Document | undefined, predicate?: Document): Document | undefined {
  if (!predicate) return filter
  if (!filter || Object.keys(filter).length === 0) return predicate
  return { $and: [filter, predicate] }
}

export function buildTimeseriesRollupPipeline(
  metadata: CollectionMetadata<any>,
  options: TimeseriesRollupOptions,
  rowPredicate?: Document,
): Document[] {
  assertFieldExists(metadata, options.timeField)
  for (const metric of options.metrics) {
    assertFieldExists(metadata, metric.field)
  }
  const baseFilter = appendRowLevelPredicate(options.filter, rowPredicate)
  const matchFilter = appendRowLevelPredicate(baseFilter, {
    [options.timeField]: {
      $gte: options.start.getTime(),
      $lte: options.end.getTime(),
    },
  })

  const bucketExpression: Document = {
    $dateTrunc: {
      date: { $toDate: `$${options.timeField}` },
      unit: options.granularity,
      binSize: 1,
      timezone: 'UTC',
    },
  }

  const groupId: Document = { bucket: bucketExpression }
  if (options.groupBy) {
    for (const field of options.groupBy) {
      assertFieldExists(metadata, field)
      groupId[field] = `$${field}`
    }
  }

  const accumulators: Document = {}
  for (const metric of options.metrics) {
    const alias = metric.as ?? `${metric.operator}_${metric.field}`
    accumulators[alias] = buildAccumulator(metric)
  }

  const pipeline: Document[] = []
  if (matchFilter) {
    pipeline.push({ $match: matchFilter })
  }
  pipeline.push(
    {
      $group: {
        _id: groupId,
        ...accumulators,
      },
    },
    {
      $project: {
        _id: 0,
        bucket: '$_id.bucket',
        group: buildGroupProjection(options.groupBy),
        metrics: buildMetricsProjection(accumulators),
      },
    },
    { $sort: { bucket: 1 } },
  )

  return pipeline
}

function buildAccumulator(metric: TimeseriesRollupOptions['metrics'][number]): Document {
  switch (metric.operator) {
    case 'sum':
      return { $sum: `$${metric.field}` }
    case 'avg':
      return { $avg: `$${metric.field}` }
    case 'min':
      return { $min: `$${metric.field}` }
    case 'max':
      return { $max: `$${metric.field}` }
    case 'count':
      return { $sum: 1 }
    default:
      throw new ValidationError(`Unsupported accumulator: ${metric.operator}`)
  }
}

function buildGroupProjection(groupBy?: string[]): Document | null {
  if (!groupBy || groupBy.length === 0) {
    return null
  }
  const projection: Record<string, unknown> = {}
  for (const field of groupBy) {
    projection[field] = `$_id.${field}`
  }
  return projection
}

function buildMetricsProjection(accumulators: Document): Document {
  const projection: Record<string, unknown> = {}
  for (const key of Object.keys(accumulators)) {
    projection[key] = `$${key}`
  }
  return projection
}

function assertFieldExists(metadata: CollectionMetadata<any>, field: string) {
  if (!Object.hasOwn(metadata.fields, field)) {
    throw new ValidationError(`Field ${field} is not available in collection ${metadata.name}`)
  }
}

export function buildFacetedSummaryPipeline(options: FacetedSummaryOptions): Document[] {
  const pipeline: Document[] = []
  if (options.baseFilter && Object.keys(options.baseFilter).length > 0) {
    pipeline.push({ $match: options.baseFilter })
  }

  const facetStages: Record<string, Document[]> = {}

  for (const facet of options.facets) {
    const facetPipeline: Document[] = []
    if (facet.match) {
      facetPipeline.push({ $match: facet.match })
    }
    if (facet.pipeline) {
      facetPipeline.push(...facet.pipeline)
    }
    if (facet.sort) {
      facetPipeline.push({ $sort: facet.sort })
    }
    facetPipeline.push({ $limit: facet.limit })
    facetStages[facet.name] = facetPipeline
  }

  pipeline.push({ $facet: facetStages })
  return pipeline
}
