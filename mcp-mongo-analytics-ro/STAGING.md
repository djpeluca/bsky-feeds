# Local verification for PR #436

The baseline is [PR #436](https://github.com/djpeluca/bsky-feeds/pull/436) at `14a8b45`, based on `cf07cc7`.

## Findings

- npm returned `ETARGET` for the original `mongodb-memory-server@^9.6.3` range.
- With dependencies available, the original TypeScript project failed with `TS6059`. Tests were included outside the configured source root. Expanding the source root for diagnosis also exposed driver, schema and typing errors.
- The official MCP SDK client timed out while initializing the original emitted JavaScript. The old transport expected `Content-Length` frames. Standard MCP stdio uses newline-delimited JSON-RPC. The replacement uses the SDK transport and routes logs to stderr.
- The initial staging patch built, but its Unix-only test flag stopped MongoDB on Windows. The Dockerfile also tried to copy `mcp.json` from a stage that never received it. Additional checks covered multi-value feed filters, restricted ID lookups, facet limits and write rejection.

## Reproduce

From this directory, run the following with Node.js 20.19 or later.

```sh
npm ci --ignore-scripts
npm run lint
npm run build
npm test
npm run test:smoke
npm audit
```

The test runner uses a temporary MongoDB 7.0.24 instance. The first run downloads the binary if it is missing. On Linux, select a compatible build using `MONGOMS_DISTRO` when needed. Only the fixture setup uses an administrative account in the smoke test. The server receives the temporary reader URI, and the test verifies that the reader cannot insert a document.

## Verified locally

Windows, Node.js 22.4.0 and npm 10.8.1. Source and test type checks passed, as did the build, 18 unit and integration tests, and all 12 SDK tool calls. The SDK check also passed after a separate clean build and `npm prune --omit=dev --ignore-scripts`. The MCP package audit found no reported vulnerabilities in the checked lockfile.

These checks used synthetic data. The Docker image, live feed data and production deployment were outside the verified runtime.
