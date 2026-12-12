import { DurableObject } from 'cloudflare:workers'
import { previewOf, ROOM_NAME, type ChatMessage, type ClientEvent, type MessageKind, type ServerEvent } from '../shared/protocol'
import { askClaude } from './assistant'
import type { Env } from './env'

const MINUTE = 60_000
const DAY = 24 * 60 * MINUTE
/** Messages, and the images they carry, are deleted after this long. */
const KEEP_FOR = 30 * DAY
/** After its first message, a busy room tells the directory about new ones at most this often. */
const REPORT_EVERY = 10_000

/** What each WebSocket remembers about its browser. It survives hibernation. */
interface Visitor {
  name: string
  ip: string
}

type MessageRow = { id: number; kind: MessageKind; author: string; body: string; file: string | null; at: number }
type ReminderRow = { id: number; due: number; author: string; body: string }

/**
 * One ChatRoom object per room. Each room has its own SQLite database and holds its own
 * browsers on hibernated WebSockets: the object can sleep between messages without dropping
 * them. Rooms never talk to each other, so a thousand busy rooms run as fast as one.
 */
export class ChatRoom extends DurableObject<Env> {
  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env)
    // Every statement is safe to run again, so the schema can grow with ALTER TABLE later.
    ctx.storage.sql.exec(`
      CREATE TABLE IF NOT EXISTS messages (
        id INTEGER PRIMARY KEY, kind TEXT NOT NULL, author TEXT NOT NULL,
        body TEXT NOT NULL, file TEXT, at INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS reminders (
        id INTEGER PRIMARY KEY, due INTEGER NOT NULL, author TEXT NOT NULL, body TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
    `)
  }

  /** Accepts a browser's WebSocket. The worker forwards /api/rooms/NAME/socket here. */
  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url)
    const room = url.pathname.match(/\/rooms\/([^/]+)\/socket$/)?.[1] ?? ''
    const name = (url.searchParams.get('name') ?? '').trim().slice(0, 32)
    if (request.headers.get('upgrade') !== 'websocket') return new Response('Connect with a WebSocket.', { status: 426 })
    if (!ROOM_NAME.test(room) || !name) return new Response('Choose a room and a name.', { status: 400 })
    // Alarms don't come with a request, so the room keeps its own name.
    this.setMeta('room', room)

    const [browser, server] = Object.values(new WebSocketPair())
    // acceptWebSocket, not accept(): the object can hibernate while the socket stays open.
    this.ctx.acceptWebSocket(server)
    server.serializeAttachment({ name, ip: request.headers.get('cf-connecting-ip') ?? 'unknown' } satisfies Visitor)
    this.send(server, { type: 'history', messages: this.recent(100), people: this.people() })
    this.broadcast({ type: 'people', people: this.people() }, server)
    // A new room shows up in everyone's list as soon as someone opens it.
    if (this.meta('listed') !== '1') await this.report(true)
    return new Response(null, { status: 101, webSocket: browser })
  }

  async webSocketMessage(socket: WebSocket, data: string | ArrayBuffer): Promise<void> {
    const visitor = socket.deserializeAttachment() as Visitor
    let event: ClientEvent
    try {
      event = JSON.parse(typeof data === 'string' ? data : new TextDecoder().decode(data))
    } catch {
      return
    }
    if (event?.type !== 'message') return
    const body = String(event.body ?? '').trim().slice(0, 2000)
    const file = typeof event.file === 'string' ? event.file : null
    if (!body && !file) return
    if (file && !(await this.hasFile(file))) {
      return this.send(socket, { type: 'error', error: 'That image isn’t in this room. Attach it again.' })
    }

    const reminder = /^\/remind\s+(\d{1,3})\s*([mh])\s+(.+)$/is.exec(body)
    if (reminder) {
      const minutes = Number(reminder[1]) * (reminder[2].toLowerCase() === 'h' ? 60 : 1)
      return this.remind(visitor, minutes, reminder[3].trim())
    }
    if (/^\/remind\b/i.test(body)) {
      return this.send(socket, { type: 'error', error: 'Try “/remind 10m stretch your legs” or “/remind 2h check the oven”.' })
    }

    await this.post('user', visitor.name, body, file)
    const question = /^\/ask\s+(.+)$/is.exec(body)?.[1]
    if (question) await this.ask(socket, visitor, question.trim())
  }

  async webSocketClose(socket: WebSocket, code: number): Promise<void> {
    this.broadcast({ type: 'people', people: this.people(socket) }, socket)
    await this.leave(socket)
    try {
      socket.close(code === 1005 ? 1000 : code)
    } catch {
      // Already closed.
    }
  }

  async webSocketError(socket: WebSocket): Promise<void> {
    this.broadcast({ type: 'people', people: this.people(socket) }, socket)
    await this.leave(socket)
  }

  /** A room nobody wrote in leaves the list when its last visitor does. */
  private async leave(socket: WebSocket): Promise<void> {
    const empty = !this.recent(1).length
    const alone = !this.ctx.getWebSockets().some((other) => other !== socket)
    if (empty && alone) await this.report(true, socket)
  }

  /**
   * A Durable Object has one alarm, so it serves three timers here: reminders that are due,
   * a directory report that was held back, and deleting messages after KEEP_FOR.
   */
  async alarm(): Promise<void> {
    const now = Date.now()
    const due = this.ctx.storage.sql
      .exec<ReminderRow>('SELECT * FROM reminders WHERE due <= ? ORDER BY due', now)
      .toArray()
    for (const reminder of due) {
      this.ctx.storage.sql.exec('DELETE FROM reminders WHERE id = ?', reminder.id)
      await this.post('reminder', reminder.author, reminder.body, null)
    }

    const expired = this.ctx.storage.sql
      .exec<{ file: string | null }>('SELECT file FROM messages WHERE at < ?', now - KEEP_FOR)
      .toArray()
    const files = expired.flatMap((row) => (row.file ? [row.file] : []))
    for (let i = 0; i < files.length; i += 1000) await this.env.FILES.delete(files.slice(i, i + 1000))
    this.ctx.storage.sql.exec('DELETE FROM messages WHERE at < ?', now - KEEP_FOR)

    if (expired.length || this.unreported()) await this.report(true)
    await this.schedule()
  }

  private async post(kind: MessageKind, author: string, body: string, file: string | null): Promise<void> {
    const message = this.ctx.storage.sql
      .exec<MessageRow>(
        'INSERT INTO messages (kind, author, body, file, at) VALUES (?, ?, ?, ?, ?) RETURNING *',
        kind, author, body, file, Date.now(),
      )
      .one()
    this.broadcast({ type: 'message', message })
    await this.report()
    await this.schedule()
  }

  private async remind(visitor: Visitor, minutes: number, text: string): Promise<void> {
    const due = Date.now() + minutes * MINUTE
    this.ctx.storage.sql.exec(
      'INSERT INTO reminders (due, author, body) VALUES (?, ?, ?)',
      due, visitor.name, text.slice(0, 500),
    )
    const when = minutes % 60 === 0 ? `${minutes / 60} h` : `${minutes} min`
    await this.post('notice', visitor.name, `${visitor.name} set a reminder for ${when} from now.`, null)
  }

  private async ask(socket: WebSocket, visitor: Visitor, question: string): Promise<void> {
    const apiKey = this.env.ANTHROPIC_API_KEY
    if (!apiKey) {
      return this.send(socket, {
        type: 'error',
        error: 'Claude isn’t set up for this app yet. Add an ANTHROPIC_API_KEY secret to turn on /ask.',
      })
    }
    // RPC to the asker's own RateLimiter object.
    if (!(await this.env.LIMITS.getByName(visitor.ip).take('ask', 5, MINUTE))) {
      return this.send(socket, { type: 'error', error: 'That’s a lot of questions. Try again in a minute.' })
    }
    this.broadcast({ type: 'assistant', busy: true })
    try {
      // Waiting on the network doesn't block the room: other messages keep arriving meanwhile.
      const answer = await askClaude(apiKey, this.recent(30), question)
      await this.post('assistant', 'Claude', answer, null)
    } catch (error) {
      console.error('Claude request failed', error)
      const reason = error instanceof Error ? error.message : 'unknown error'
      await this.post('notice', 'Claude', `Claude couldn’t answer: ${reason}`, null)
    } finally {
      this.broadcast({ type: 'assistant', busy: false })
    }
  }

  /**
   * Sends the room's summary to the directory. The first message goes at once; after that,
   * at most every REPORT_EVERY unless forced. An empty room stays listed while someone is in it.
   */
  private async report(force = false, leaving?: WebSocket): Promise<void> {
    const reportedId = Number(this.meta('reported_id') ?? 0)
    if (!force && reportedId > 0 && Date.now() - Number(this.meta('reported_at') ?? 0) < REPORT_EVERY) return
    const room = this.meta('room')
    if (!room) return
    const { messages, id } = this.ctx.storage.sql
      .exec<{ messages: number; id: number | null }>('SELECT COUNT(*) AS messages, MAX(id) AS id FROM messages')
      .one()
    const directory = this.env.APP.getByName('main')
    const last = this.recent(1)[0]
    const occupied = this.ctx.getWebSockets().some((socket) => socket !== leaving)
    if (last) await directory.report({ name: room, messages, lastAt: last.at, preview: previewOf(last) })
    else if (occupied) await directory.report({ name: room, messages: 0, lastAt: Date.now(), preview: '' })
    else await directory.remove(room)
    this.setMeta('listed', last || occupied ? '1' : '0')
    this.setMeta('reported_at', String(Date.now()))
    this.setMeta('reported_id', String(id ?? 0))
  }

  private unreported(): boolean {
    const { id } = this.ctx.storage.sql.exec<{ id: number | null }>('SELECT MAX(id) AS id FROM messages').one()
    return (id ?? 0) > Number(this.meta('reported_id') ?? 0)
  }

  /** Sets the alarm for the earliest of the three timers, or clears it. */
  private async schedule(): Promise<void> {
    const sql = this.ctx.storage.sql
    const times: number[] = []
    const { due } = sql.exec<{ due: number | null }>('SELECT MIN(due) AS due FROM reminders').one()
    if (due !== null) times.push(due)
    if (this.unreported()) times.push(Number(this.meta('reported_at') ?? 0) + REPORT_EVERY)
    const { at } = sql.exec<{ at: number | null }>('SELECT MIN(at) AS at FROM messages').one()
    if (at !== null) times.push(at + KEEP_FOR)
    // Read alarms through this.ctx.storage each time, rather than a copy kept from the constructor.
    if (times.length) await this.ctx.storage.setAlarm(Math.min(...times))
    else await this.ctx.storage.deleteAlarm()
  }

  private async hasFile(key: string): Promise<boolean> {
    const room = this.meta('room')
    return !!room && key.startsWith(`rooms/${room}/`) && (await this.env.FILES.head(key)) !== null
  }

  private recent(limit: number): ChatMessage[] {
    return this.ctx.storage.sql
      .exec<MessageRow>('SELECT * FROM messages ORDER BY id DESC LIMIT ?', limit)
      .toArray()
      .reverse()
  }

  private people(leaving?: WebSocket): string[] {
    const names = this.ctx
      .getWebSockets()
      .filter((socket) => socket !== leaving)
      .map((socket) => (socket.deserializeAttachment() as Visitor).name)
    return [...new Set(names)].sort((a, b) => a.localeCompare(b))
  }

  private send(socket: WebSocket, event: ServerEvent): void {
    try {
      socket.send(JSON.stringify(event))
    } catch {
      // The browser left while we were working.
    }
  }

  private broadcast(event: ServerEvent, except?: WebSocket): void {
    for (const socket of this.ctx.getWebSockets()) if (socket !== except) this.send(socket, event)
  }

  private meta(key: string): string | undefined {
    return this.ctx.storage.sql.exec<{ value: string }>('SELECT value FROM meta WHERE key = ?', key).toArray()[0]?.value
  }

  private setMeta(key: string, value: string): void {
    this.ctx.storage.sql.exec('INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value', key, value)
  }
}
