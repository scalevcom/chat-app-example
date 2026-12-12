import { DurableObject } from 'cloudflare:workers'
import type { DirectoryEvent, RoomSummary } from '../shared/protocol'
import type { Env } from './env'

type Row = { name: string; messages: number; last_at: number; preview: string }

/**
 * The room directory. Scalev binds the class named App as env.APP, and this app keeps one
 * App object, "main", that lists every room.
 *
 * Every browser keeps a hibernated WebSocket open to it, and it pushes each change: a room
 * that opens, a fresh preview, a room that closes. One object handles about 1,000 requests a
 * second, so it stays off the hot path: rooms report to it when they open and on their first
 * message, then at most every 10 seconds.
 */
export class App extends DurableObject<Env> {
  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env)
    ctx.storage.sql.exec(`CREATE TABLE IF NOT EXISTS rooms (
      name TEXT PRIMARY KEY,
      messages INTEGER NOT NULL,
      last_at INTEGER NOT NULL,
      preview TEXT NOT NULL
    )`)
  }

  /** Accepts a browser's WebSocket for the live room list. The worker forwards /api/rooms here. */
  async fetch(request: Request): Promise<Response> {
    if (request.headers.get('upgrade') !== 'websocket') return new Response('Connect with a WebSocket.', { status: 426 })
    const [browser, server] = Object.values(new WebSocketPair())
    // acceptWebSocket, not accept(): the directory can sleep while every browser stays connected.
    this.ctx.acceptWebSocket(server)
    this.send(server, { type: 'rooms', rooms: this.rooms() })
    return new Response(null, { status: 101, webSocket: browser })
  }

  /** Browsers only listen on this socket. */
  async webSocketMessage(): Promise<void> {}

  async webSocketClose(socket: WebSocket, code: number): Promise<void> {
    try {
      socket.close(code === 1005 ? 1000 : code)
    } catch {
      // Already closed.
    }
  }

  report(room: RoomSummary): void {
    this.ctx.storage.sql.exec(
      `INSERT INTO rooms (name, messages, last_at, preview) VALUES (?, ?, ?, ?)
       ON CONFLICT (name) DO UPDATE SET messages = excluded.messages, last_at = excluded.last_at, preview = excluded.preview`,
      room.name, room.messages, room.lastAt, room.preview,
    )
    this.broadcast({ type: 'room', room })
  }

  remove(name: string): void {
    const removed = this.ctx.storage.sql.exec('DELETE FROM rooms WHERE name = ? RETURNING name', name).toArray()
    if (removed.length) this.broadcast({ type: 'removed', name })
  }

  rooms(): RoomSummary[] {
    return this.ctx.storage.sql
      .exec<Row>('SELECT name, messages, last_at, preview FROM rooms ORDER BY last_at DESC LIMIT 100')
      .toArray()
      .map((row) => ({ name: row.name, messages: row.messages, lastAt: row.last_at, preview: row.preview }))
  }

  private send(socket: WebSocket, event: DirectoryEvent): void {
    try {
      socket.send(JSON.stringify(event))
    } catch {
      // The browser left.
    }
  }

  private broadcast(event: DirectoryEvent): void {
    for (const socket of this.ctx.getWebSockets()) this.send(socket, event)
  }
}
