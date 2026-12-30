import { describe, expect, test } from 'vitest'
import { COLLECTIONS } from '../../src/mongo/collections.js'
import {
  sanitizeFilter,
  validateAggregatePipeline,
} from '../../src/mongo/validators.js'
import { ValidationError } from '../../src/util/errors.js'

const metadata = COLLECTIONS.post
const allowedCollections = new Set(Object.keys(COLLECTIONS))
const allowedStages = new Set(['$match', '$project', '$sort', '$limit', '$lookup'])

describe('validator guardrails', () => {
  test('keeps list values, scalar feed tags and date ranges in MongoDB query form', () => {
    const filter = {
      author: { $in: ['did:example:1', 'did:example:2'] },
      algoTags: { $all: ['uruguay', 'riodelaplata'] },
      $or: [{ indexedAt: { $in: [1, 2] } }, { indexedAt: { $gte: 10, $lt: 20 } }],
    }
    expect(sanitizeFilter(filter, metadata)).toEqual(filter)
    expect(sanitizeFilter({ algoTags: 'uruguay' }, metadata)).toEqual({ algoTags: 'uruguay' })
    expect(() => sanitizeFilter({ algoTags: { $in: [1] } }, metadata)).toThrow(ValidationError)
  })

  test.each(['$out', '$merge'])('forbids %s even in a nested facet or expanded stage set', (stage) => {
    const stages = new Set(['$facet', stage])
    const limits = { maxFacets: 5, maxFacetPipelineLength: 5 }
    const write = { [stage]: 'other' }
    for (const pipeline of [[write], [{ $facet: { a: [write] } }]]) {
      expect(() => validateAggregatePipeline(pipeline, metadata, stages, allowedCollections, limits))
        .toThrow(ValidationError)
    }
  })

  test('rejects malformed and excessive facet branches', () => {
    const stages = new Set(['$facet', '$limit'])
    const limits = { maxFacets: 1, maxFacetPipelineLength: 1 }
    for (const body of [{ first: [], second: [] }, { a: [{}] }, { a: [{ $limit: 2 }, { $limit: 1 }] }]) {
      expect(() => validateAggregatePipeline([{ $facet: body }], metadata, stages, allowedCollections, limits))
        .toThrow(ValidationError)
    }
  })

  test('rejects filters for unknown fields', () => {
    expect(() => sanitizeFilter({ unknown: 'value' }, metadata)).toThrow(ValidationError)
  })

  test('rejects disallowed aggregation stages', () => {
    expect(() =>
      validateAggregatePipeline(
        [{ $out: 'forbidden' }],
        metadata,
        allowedStages,
        allowedCollections,
        { maxFacets: 5, maxFacetPipelineLength: 5 },
      ),
    ).toThrow(ValidationError)
  })

  test('requires $match when present to be first stage', () => {
    expect(() =>
      validateAggregatePipeline(
        [{ $sort: { indexedAt: -1 } }, { $match: { indexedAt: { $gt: 0 } } }],
        metadata,
        new Set(['$match', '$sort']),
        allowedCollections,
        { maxFacets: 5, maxFacetPipelineLength: 5 },
      ),
    ).toThrow(ValidationError)
  })

  test('lookup only allowed collections', () => {
    expect(() =>
      validateAggregatePipeline(
        [
          { $match: { algoTags: 'feed' } },
          { $lookup: { from: 'forbidden', localField: 'uri', foreignField: 'uri', as: 'match' } },
        ],
        metadata,
        new Set(['$match', '$lookup']),
        allowedCollections,
        { maxFacets: 5, maxFacetPipelineLength: 5 },
      ),
    ).toThrow(ValidationError)
  })
})
