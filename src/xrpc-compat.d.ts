// The checked-in lexicon handlers use the pre-0.13 name for the auth result.
import type { AuthResult } from '@atproto/xrpc-server'

declare module '@atproto/xrpc-server' {
  export type HandlerAuth = AuthResult
}
