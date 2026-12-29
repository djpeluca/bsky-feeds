# Bluesky analytics MCP server

An MCP client launches this Node.js process over [stdio](https://modelcontextprotocol.io/specification/2025-11-25/basic/transports#stdio). It reads the feed generator's MongoDB `post` collection. The feed generator can run independently. The MCP server opens no HTTP port.

## Try it locally

Run these commands in `mcp-mongo-analytics-ro` with Node.js 20.19 or later. Node 22 is used for the container.

```sh
npm ci --ignore-scripts
npm run build
npm run test:smoke
```

The smoke test creates a temporary local database, seeds a synthetic Uruguay post, starts the compiled server with a separate reader account and calls all 12 tools. The first run may download a MongoDB binary. See [verification and test setup](STAGING.md) for details.

## Connect an MCP client

1. Prepare a dedicated sample database with a `post` collection and a user with only the MongoDB `read` role for that database. Keep the feed generator's writer credentials separate.
2. Supply `MCP_READONLY=true`, `MONGO_URI`, `MONGO_DB` and a random `CURSOR_SECRET` through the client's private environment. For a local run, you can also copy `.env.example` to `.env` and fill it in. Generate a cursor secret with `node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"`.
3. Configure a stdio server with command `node`, arguments `["--enable-source-maps", "dist/index.js"]` and working directory set to this package. If your client cannot set a working directory, use the absolute path to `dist/index.js` and set the environment in the client. Start Node directly so stdout contains only MCP messages. Logs go to stderr.

For clients that accept an `mcpServers` object, replace the example directory below with the absolute path to this package. This example reads the private `.env` from that directory.

```json
{
  "mcpServers": {
    "bsky-feeds": {
      "command": "node",
      "cwd": "C:/code/bsky-feeds/mcp-mongo-analytics-ro",
      "args": ["--enable-source-maps", "dist/index.js"]
    }
  }
}
```

After restarting the client, call `ping` and then `list_collections` to inspect fields. To count posts tagged for either regional feed, call `count_documents` with the following arguments.

```json
{
  "collection": "post",
  "filter": { "algoTags": { "$in": ["uruguay", "argentina"] } }
}
```

## Tools

| Use | Tools |
| --- | --- |
| Check connectivity and schema | `ping`, `list_collections`, `get_collection_metadata`, `schema_introspection` |
| Read posts | `find_many`, `find_one_by_id` |
| Summarize activity | `count_documents`, `distinct_values`, `aggregate`, `timeseries_rollup`, `faceted_summary` |
| Inspect query execution | `explain` |

For `find_many`, pass the returned `nextCursor` as `cursor` along with the same collection to fetch the next page. The cursor includes the query and is signed. Treat it as private. Time buckets are UTC and `indexedAt` uses epoch milliseconds.

## Access and cost controls

The dashboard's default week is a reporting window. [BaseFeedManager](../src/algos/BaseFeedManager.ts) removes feed tags after 15 days. [Peñarol](../src/algos/peniarol.ts) and the [external list](../src/algos/externalList.ts) use seven days. A post can remain under another tag. To check older records through MCP, use `find_many` with a single feed's `algoTags`, `indexedAt` filtered by `$lt` with a cutoff in epoch milliseconds, descending `indexedAt` order and a limit of one.

Use this server with one trusted local client. The MongoDB account enforces read-only access. The startup flag alone cannot change that account's privileges. Use data that the client is authorized to read in full. Metadata and execution plans can reveal collection-wide details, and callers can infer information through filters and counts.

- Keep `MAX_TIME_MS` low for interactive queries. `DEFAULT_LIMIT` defaults to 100 and `MAX_LIMIT` to 5,000. These cap results, while aggregations, distinct queries and execution plans can still scan many rows. Set `ENABLE_EXPLAIN=false` to disable execution plans.
- `RATE_LIMIT_TOKENS`, `RATE_LIMIT_REFILL_AMOUNT` and `RATE_LIMIT_REFILL_MS` set a shared per-process request budget. The default is 30 calls per minute.
- `ALLOWED_AGG_STAGES` accepts a JSON array that narrows the supported stages. Writes through `$out` and `$merge` are forbidden. `MAX_FACET_BRANCHES` and `MAX_FACET_PIPELINE_LENGTH` both default to 10.
- `ROW_LEVEL_PREDICATE_JSON` adds a trusted filter such as `{"algoTags":"uruguay"}`. It disables joins. `REDACTION_POLICY_PATH` points to JSON such as `{"post":{"fields":{"author":{"action":"drop"}}}}`. Redaction acts on top-level fields and restricts stages that can rename or nest them.

## Docker

Build from this directory. Keep stdin open and supply private configuration at runtime.

```sh
docker build -t mcp-mongo-analytics-ro .
docker run --rm -i --env-file .env mcp-mongo-analytics-ro
```

The repository's Docker publishing workflow skips the MCP steps unless `MCP_IMAGE_NAME` is configured. It needs no MongoDB credentials to build the image.

## Changing storage later

`src/mcp.ts` handles MCP discovery and calls. `src/index.ts` supplies the MongoDB connection and tool implementations. A lower-cost version could expose feed lists and cached summaries using the existing dashboard routes `/dashboard/api/feeds` and `/dashboard/api/analytics/:feedId`. The dashboard currently reads MongoDB too. Replacing its storage is a separate change, and MongoDB-specific tools such as `explain` need a separate decision.
