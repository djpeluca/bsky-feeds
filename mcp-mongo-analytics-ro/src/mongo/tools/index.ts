import type { ToolDefinition } from '../../types.js'
import { pingTool } from './ping.js'
import { listCollectionsTool } from './listCollections.js'
import { getCollectionMetadataTool } from './getCollectionMetadata.js'
import { countDocumentsTool } from './countDocuments.js'
import { findManyTool } from './findMany.js'
import { findOneByIdTool } from './findOneById.js'
import { distinctValuesTool } from './distinctValues.js'
import { aggregateTool } from './aggregate.js'
import { timeseriesRollupTool } from './timeseriesRollup.js'
import { facetedSummaryTool } from './facetedSummary.js'
import { schemaIntrospectionTool } from './schemaIntrospection.js'
import { explainTool } from './explain.js'

export const mongoTools: ToolDefinition<any, unknown>[] = [
  pingTool,
  listCollectionsTool,
  getCollectionMetadataTool,
  countDocumentsTool,
  findManyTool,
  findOneByIdTool,
  distinctValuesTool,
  aggregateTool,
  timeseriesRollupTool,
  facetedSummaryTool,
  schemaIntrospectionTool,
  explainTool,
]
