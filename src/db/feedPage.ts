import { InvalidRequestError } from '@atproto/xrpc-server'
import { ObjectId, type Collection, type Document } from 'mongodb'

export interface FeedPageOptions {
  tag: string
  limit?: number
  cursor?: string
  mediaOnly?: boolean
  nsfwOnly?: boolean
  excludeNSFW?: boolean
  sortOrder?: 1 | -1
}

type Row = { _id: ObjectId; indexedAt: number; cid: string; uri: string }
const adultLabels = ['porn', 'nudity', 'sexual', 'underwear']

function parseCursor(cursor: string) {
  const match = /^(\d{1,16})::([a-zA-Z0-9_-]+)(?:::([a-fA-F0-9]{24}))?$/.exec(cursor)
  if (!match || Number(match[1]) > 8640000000000000 || match[2] === 'null' ||
      (match[2] === 'undefined' && match[3])) {
    throw new InvalidRequestError('malformed cursor')
  }
  return {
    indexedAt: Number(match[1]),
    cid: match[2],
    id: match[3] ? new ObjectId(match[3]) : undefined,
  }
}

export async function readFeedPage(posts: Collection, options: FeedPageOptions) {
  const { tag, cursor, limit = 50, sortOrder = -1 } = options
  if (!Number.isInteger(limit) || limit < 1 || limit > 100) {
    throw new InvalidRequestError('invalid limit')
  }
  const filters: Document[] = [{
    algoTags: tag,
    indexedAt: { $gte: 0, $lte: 8640000000000000 },
    $expr: { $eq: ['$indexedAt', { $convert: {
      input: '$indexedAt', to: 'long', onError: null, onNull: null,
    } }] },
    cid: { $regex: /^[a-zA-Z0-9_-]+$/, $nin: ['undefined', 'null'], $not: { $type: 'array' } },
    uri: { $type: 'string', $ne: '', $not: { $type: 'array' } },
  }]
  if (options.mediaOnly) {
    filters.push({ $or: ['images', 'video', 'media'].map(key => ({
      [`embed.${key}`]: { $ne: null },
    })) })
  }
  if (options.nsfwOnly) filters.push({ labels: { $in: adultLabels, $ne: null } })
  if (options.excludeNSFW) filters.push({ labels: { $nin: adultLabels, $ne: null } })

  const after = cursor === undefined ? undefined : parseCursor(cursor)
  const pageFilters = [...filters]
  if (after) {
    const { indexedAt, cid, id } = after
    const next: Document[] = [{ indexedAt: { [sortOrder === 1 ? '$gt' : '$lt']: indexedAt } }]
    // Old clients received timestamp::undefined. Resume beyond that millisecond.
    if (cid !== 'undefined') next.push({ indexedAt, cid: { $lt: cid } })
    if (id) next.push({ indexedAt, cid, _id: { $lt: id } })
    pageFilters.push({ $or: next })
  }

  const projection = { _id: 1, uri: 1, indexedAt: 1, cid: 1 }
  const rows = await posts.find<Row>({ $and: pageFilters }, { projection })
    .sort({ indexedAt: sortOrder, cid: -1 })
    .limit(limit + 1)
    .toArray()

  const extra = rows[limit]
  let nextCursor: string | undefined
  if (extra) {
    const { indexedAt, cid } = rows[limit - 1]
    rows.pop()
    nextCursor = `${indexedAt}::${cid}`
    if (extra.indexedAt === indexedAt && extra.cid === cid) {
      // Only sort the split tie by ID. The normal page stays on the feed index.
      const start = rows.findIndex(row => row.indexedAt === indexedAt && row.cid === cid)
      const tie: Document = { indexedAt, cid }
      if (after?.id && after.indexedAt === indexedAt && after.cid === cid) {
        tie._id = { $lt: after.id }
      }
      const tied = await posts.find<Row>({ $and: [...filters, tie] }, { projection })
        .sort({ _id: -1 }).limit(limit - start).toArray()
      rows.splice(start, limit - start, ...tied)
      const last = rows.at(-1)
      nextCursor = last && `${last.indexedAt}::${last.cid}::${last._id}`
    }
  }
  return { feed: rows.map(row => ({ post: row.uri })), cursor: nextCursor }
}
