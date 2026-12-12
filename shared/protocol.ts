// Types shared by the browser (src/) and the server (worker/).

/** Room names are short and lowercase, so they're safe in URLs and file keys. */
export const ROOM_NAME = /^[a-z0-9](?:[a-z0-9-]{0,30}[a-z0-9])?$/

export type MessageKind = 'user' | 'assistant' | 'reminder' | 'notice'

export interface ChatMessage {
  id: number
  kind: MessageKind
  author: string
  body: string
  /** A key in the FILES bucket, served from api/files/KEY. */
  file: string | null
  at: number
}

/** What a room sends to its browsers. */
export type ServerEvent =
  | { type: 'history'; messages: ChatMessage[]; people: string[] }
  | { type: 'message'; message: ChatMessage }
  | { type: 'people'; people: string[] }
  | { type: 'assistant'; busy: boolean }
  | { type: 'error'; error: string }

/** What a browser sends to its room. */
export interface ClientEvent {
  type: 'message'
  body: string
  file?: string
}

/** How the room list previews a message. */
export function previewOf(message: Pick<ChatMessage, 'author' | 'body'>): string {
  return `${message.author}: ${message.body || 'sent an image'}`.slice(0, 120)
}

/** One row of the room directory. */
export interface RoomSummary {
  name: string
  messages: number
  lastAt: number
  preview: string
}

/** What the directory sends to every browser's room list. */
export type DirectoryEvent =
  | { type: 'rooms'; rooms: RoomSummary[] }
  | { type: 'room'; room: RoomSummary }
  | { type: 'removed'; name: string }
