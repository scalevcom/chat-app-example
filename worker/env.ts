import type { App } from './directory'
import type { RateLimiter } from './rate-limiter'
import type { ChatRoom } from './room'

/** Everything Scalev binds to this app. */
export interface Env {
  /** The App class, which Scalev always binds as APP. Here it's the room directory. */
  APP: DurableObjectNamespace<App>
  /** Declared in scalev.json: one ChatRoom object per room. */
  ROOMS: DurableObjectNamespace<ChatRoom>
  /** Declared in scalev.json: one RateLimiter object per visitor IP address. */
  LIMITS: DurableObjectNamespace<RateLimiter>
  /** The project's private file storage. Preview and Production each have their own. */
  FILES: R2Bucket
  /** A Scalev secret. Optional: without it, /ask explains how to turn Claude on. */
  ANTHROPIC_API_KEY?: string
}
