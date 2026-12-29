export interface PostEmbed {
  images?: unknown[] | null
  video?: unknown | null
  media?: unknown | null
}

export interface PostDocument {
  _id: string
  uri: string
  cid?: string
  author: string
  replyRoot?: string | null
  replyParent?: string | null
  indexedAt: number
  algoTags: string[]
  labels?: string[] | null
  sort_weight?: number
  likeCount?: number
  repostCount?: number
  replyCount?: number
  quoteCount?: number
  embed?: PostEmbed | null
}

export type Collections = {
  post: PostDocument
}

export type FieldType =
  | 'string'
  | 'number'
  | 'boolean'
  | 'date'
  | 'objectId'
  | 'string[]'
  | 'number[]'

export type FilterOperator =
  | '$eq'
  | '$ne'
  | '$in'
  | '$nin'
  | '$gt'
  | '$gte'
  | '$lt'
  | '$lte'
  | '$exists'
  | '$regex'
  | '$all'

export interface CollectionFieldMetadata {
  type: FieldType
  description?: string
  operators: FilterOperator[]
  sortable?: boolean
  facetable?: boolean
  projectable?: boolean
}

export interface CollectionMetadata<T> {
  name: keyof Collections & string
  description: string
  fields: Record<string, CollectionFieldMetadata>
  analyticsTags?: string[]
  allowedSortFields: (keyof Partial<T> & string)[]
  defaultSort?: Record<string, 1 | -1>
  indexes?: { name: string; key: Record<string, 1 | -1>; description?: string }[]
}

export const COLLECTIONS: Record<CollectionName, CollectionMetadata<Collections[CollectionName]>> = {
  post: {
    name: 'post',
    description: 'Indexed ATProto posts enriched for feed generation and analytics.',
    fields: {
      _id: {
        type: 'objectId',
        description: 'MongoDB document identifier',
        operators: ['$eq'],
        projectable: false,
      },
      uri: {
        type: 'string',
        description: 'ATProto record URI',
        operators: ['$eq', '$in', '$regex'],
        sortable: false,
      },
      cid: {
        type: 'string',
        description: 'Content identifier for the record.',
        operators: ['$eq', '$in'],
        sortable: false,
      },
      author: {
        type: 'string',
        description: 'Author decentralized identifier',
        operators: ['$eq', '$in'],
        sortable: false,
        facetable: true,
      },
      replyRoot: {
        type: 'string',
        description: 'URI of the reply root if the post is a reply.',
        operators: ['$eq', '$in', '$exists'],
      },
      replyParent: {
        type: 'string',
        description: 'URI of the reply parent for nested replies.',
        operators: ['$eq', '$in', '$exists'],
      },
      indexedAt: {
        type: 'number',
        description: 'Ingestion timestamp in epoch milliseconds.',
        operators: ['$eq', '$gt', '$gte', '$lt', '$lte', '$in'],
        sortable: true,
        facetable: true,
      },
      algoTags: {
        type: 'string[]',
        description: 'Feed identifiers assigned to the post.',
        operators: ['$eq', '$in', '$all'],
        facetable: true,
      },
      labels: {
        type: 'string[]',
        description: 'Content labels associated with the post.',
        operators: ['$eq', '$in', '$all', '$exists'],
        facetable: true,
      },
      sort_weight: {
        type: 'number',
        description: 'Pre-computed ranking weight used for feed ordering.',
        operators: ['$eq', '$gt', '$gte', '$lt', '$lte'],
        sortable: true,
      },
      likeCount: {
        type: 'number',
        description: 'Number of likes observed during ingestion snapshot.',
        operators: ['$eq', '$gt', '$gte', '$lt', '$lte'],
        sortable: true,
      },
      repostCount: {
        type: 'number',
        description: 'Number of reposts at ingestion time.',
        operators: ['$eq', '$gt', '$gte', '$lt', '$lte'],
        sortable: true,
      },
      replyCount: {
        type: 'number',
        description: 'Reply count captured during indexing.',
        operators: ['$eq', '$gt', '$gte', '$lt', '$lte'],
        sortable: true,
      },
      quoteCount: {
        type: 'number',
        description: 'Quote count captured during indexing.',
        operators: ['$eq', '$gt', '$gte', '$lt', '$lte'],
        sortable: true,
      },
    },
    analyticsTags: ['postCount', 'uniqueAuthors', 'timeDistribution'],
    allowedSortFields: ['indexedAt', 'sort_weight', 'likeCount', 'repostCount', 'replyCount', 'quoteCount'],
    defaultSort: { indexedAt: -1, cid: -1 },
    indexes: [
      { name: 'algoTags_1_indexedAt_-1_cid_-1', key: { algoTags: 1, indexedAt: -1, cid: -1 } },
      { name: 'algoTags_1_indexedAt_1', key: { algoTags: 1, indexedAt: 1 } },
      { name: 'algoTags_1_indexedAt_1_author_1', key: { algoTags: 1, indexedAt: 1, author: 1 } },
      { name: 'indexedAt_-1_cid_-1', key: { indexedAt: -1, cid: -1 } },
      { name: 'uri_1', key: { uri: 1 } },
    ],
  },
}

export type CollectionName = keyof Collections
