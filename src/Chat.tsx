import { useEffect, useState, type FormEvent } from 'react'
import { previewOf, ROOM_NAME, type ChatMessage, type RoomSummary } from '../shared/protocol'
import { ago, roomSlug } from './format'
import { Room } from './Room'
import { useDirectory } from './useDirectory'

const NAME_KEY = 'scalev-chat:name'

function roomFromHash(): string {
  const room = decodeURIComponent(location.hash.slice(1))
  return ROOM_NAME.test(room) ? room : 'lobby'
}

export function Chat() {
  const [name, setName] = useState(() => localStorage.getItem(NAME_KEY) ?? '')
  const [room, setRoom] = useState(roomFromHash)
  const [menuOpen, setMenuOpen] = useState(false)
  // The directory hears from rooms every few seconds, so the open room shows its live message.
  const [latest, setLatest] = useState<ChatMessage>()

  useEffect(() => {
    const onHashChange = () => {
      setRoom(roomFromHash())
      setLatest(undefined)
      setMenuOpen(false)
    }
    addEventListener('hashchange', onHashChange)
    return () => removeEventListener('hashchange', onHashChange)
  }, [])

  if (!name) {
    return (
      <NamePrompt
        room={room}
        onDone={(chosen) => {
          localStorage.setItem(NAME_KEY, chosen)
          setName(chosen)
        }}
      />
    )
  }
  return (
    <div className="layout" data-menu={menuOpen}>
      <Sidebar
        current={room}
        latest={latest}
        name={name}
        onRename={() => {
          localStorage.removeItem(NAME_KEY)
          setName('')
        }}
      />
      <button className="scrim" aria-label="Close rooms" onClick={() => setMenuOpen(false)} />
      <Room key={room} room={room} name={name} onLatest={setLatest} onMenu={() => setMenuOpen((open) => !open)} />
    </div>
  )
}

function NamePrompt({ room, onDone }: { room: string; onDone: (name: string) => void }) {
  const [value, setValue] = useState('')
  const name = value.trim().slice(0, 32)
  const submit = (event: FormEvent) => {
    event.preventDefault()
    if (name) onDone(name)
  }
  return (
    <main className="welcome">
      <form onSubmit={submit}>
        <p className="eyebrow">Scalev Apps example</p>
        <h1>Chat</h1>
        <p className="lede">
          Every room is its own Durable Object, with its own database and live connections. Pick a name to join{' '}
          <strong>#{room}</strong>.
        </p>
        <label>
          Your name
          <input autoFocus value={value} maxLength={32} onChange={(event) => setValue(event.target.value)} />
        </label>
        <button className="primary" disabled={!name}>
          Join #{room}
        </button>
      </form>
    </main>
  )
}

function Sidebar({
  current,
  latest,
  name,
  onRename,
}: {
  current: string
  latest?: ChatMessage
  name: string
  onRename: () => void
}) {
  // New rooms and fresh previews arrive over a WebSocket, so the list never needs a refresh.
  const { rooms, state, arrived, settle } = useDirectory()
  const [draft, setDraft] = useState('')
  const slug = roomSlug(draft)

  // Keeps "now" and "5m" up to date between updates.
  const [, setTick] = useState(0)
  useEffect(() => {
    const timer = setInterval(() => setTick((tick) => tick + 1), 30_000)
    return () => clearInterval(timer)
  }, [])

  const live = (room: RoomSummary): RoomSummary =>
    room.name === current && latest ? { ...room, lastAt: latest.at, preview: previewOf(latest) } : room
  const listed = (
    rooms.some((room) => room.name === current) ? rooms : [{ name: current, messages: 0, lastAt: 0, preview: '' }, ...rooms]
  ).map(live)

  const create = (event: FormEvent) => {
    event.preventDefault()
    if (!ROOM_NAME.test(slug)) return
    location.hash = slug
    setDraft('')
  }

  return (
    <aside className="sidebar">
      <header className="brand">
        <span className="brand-mark" aria-hidden>
          #
        </span>
        Rooms
      </header>
      <form className="new-room" onSubmit={create}>
        <input
          value={draft}
          maxLength={40}
          placeholder="Open or create a room"
          aria-label="Room name"
          onChange={(event) => setDraft(event.target.value)}
        />
        <button disabled={!ROOM_NAME.test(slug)}>Go</button>
      </form>
      {state === 'offline' && <p className="sidebar-error">Reconnecting to the room list…</p>}
      <nav aria-label="Rooms">
        <ul>
          {listed.map((room) => (
            <li
              key={room.name}
              className={arrived.has(room.name) ? 'arrived' : undefined}
              onAnimationEnd={() => settle(room.name)}
            >
              <a href={`#${room.name}`} aria-current={room.name === current ? 'page' : undefined}>
                <span className="room-line">
                  <span className="room-name">#{room.name}</span>
                  {room.lastAt > 0 && <time dateTime={new Date(room.lastAt).toISOString()}>{ago(room.lastAt)}</time>}
                </span>
                <span className="room-preview">{room.preview || 'No messages yet'}</span>
              </a>
            </li>
          ))}
        </ul>
      </nav>
      <footer className="me">
        <span>
          Chatting as <strong>{name}</strong>
        </span>
        <button className="link" onClick={onRename}>
          Change
        </button>
      </footer>
    </aside>
  )
}
