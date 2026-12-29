import type { AppContext } from '../config'
import type { QueryParams } from '../lexicon/types/app/bsky/feed/getFeedSkeleton'

export function feedHandler(tag: string) {
  return ({ db }: AppContext, { limit, cursor }: QueryParams) =>
    db.getFeedPage({ tag, limit, cursor })
}
