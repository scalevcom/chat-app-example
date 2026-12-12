import { DurableObject } from 'cloudflare:workers'
import type { Env } from './env'

const HOUR = 60 * 60_000

/**
 * One RateLimiter object per visitor IP address: millions of tiny objects, each with its
 * own SQLite table. An object that sees no traffic for an hour deletes its own data.
 */
export class RateLimiter extends DurableObject<Env> {
  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env)
    ctx.storage.sql.exec('CREATE TABLE IF NOT EXISTS hits (action TEXT NOT NULL, at INTEGER NOT NULL)')
  }

  /** Records an action and says whether it's allowed: at most `limit` per `windowMs`. */
  async take(action: string, limit: number, windowMs: number): Promise<boolean> {
    const now = Date.now()
    const sql = this.ctx.storage.sql
    sql.exec('DELETE FROM hits WHERE action = ? AND at <= ?', action, now - windowMs)
    const { count } = sql.exec<{ count: number }>('SELECT COUNT(*) AS count FROM hits WHERE action = ?', action).one()
    if (count >= limit) return false
    sql.exec('INSERT INTO hits (action, at) VALUES (?, ?)', action, now)
    await this.ctx.storage.setAlarm(now + HOUR)
    return true
  }

  async alarm(): Promise<void> {
    await this.ctx.storage.deleteAll()
  }
}
