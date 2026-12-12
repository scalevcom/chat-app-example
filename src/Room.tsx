import { useEffect, useRef, useState, type CSSProperties, type FormEvent } from 'react'
import type { ChatMessage, ClientEvent } from '../shared/protocol'
import { fileUrl, uploadImage } from './api'
import { clock, hue, initials } from './format'
import { CloseIcon, ImageIcon, MenuIcon, SendIcon } from './icons'
import { useRoom } from './useRoom'

const GROUP_WITHIN = 5 * 60_000

export function Room({
  room,
  name,
  onLatest,
  onMenu,
}: {
  room: string
  name: string
  onLatest: (message?: ChatMessage) => void
  onMenu: () => void
}) {
  const { messages, people, connection, assistantBusy, error, setError, send } = useRoom(room, name)
  const end = useRef<HTMLDivElement>(null)
  const last = messages.at(-1)

  useEffect(() => {
    if (last && last.kind !== 'notice') onLatest(last)
  }, [last, onLatest])

  useEffect(() => {
    end.current?.scrollIntoView({ block: 'end' })
  }, [messages.length, assistantBusy])

  return (
    <main className="room">
      <header className="room-header">
        <button className="icon-button menu" aria-label="Show rooms" onClick={onMenu}>
          <MenuIcon />
        </button>
        <h1>#{room}</h1>
        <Presence people={people} connection={connection} />
      </header>

      <div className="messages" aria-live="polite">
        {connection === 'open' && messages.length === 0 && (
          <div className="empty">
            <h2>Welcome to #{room}</h2>
            <p>
              Say hello. Ask Claude with <code>/ask what's a good team lunch?</code>, or set a reminder with{' '}
              <code>/remind 10m stretch</code>.
            </p>
          </div>
        )}
        <ol>
          {messages.map((message, index) => (
            <Message key={message.id} message={message} previous={messages[index - 1]} mine={message.author === name} />
          ))}
          {assistantBusy && (
            <li className="typing">
              <span className="dots" aria-hidden>
                <i />
                <i />
                <i />
              </span>
              Claude is thinking
            </li>
          )}
        </ol>
        <div ref={end} />
      </div>

      {error && (
        <p className="error" role="alert">
          {error}
          <button className="icon-button" aria-label="Dismiss" onClick={() => setError(null)}>
            <CloseIcon />
          </button>
        </p>
      )}
      <Composer room={room} disabled={connection !== 'open'} onSend={send} onError={setError} />
    </main>
  )
}

function Presence({ people, connection }: { people: string[]; connection: string }) {
  if (connection !== 'open') {
    return <span className="status">{connection === 'connecting' ? 'Connecting…' : 'Offline. Reconnecting…'}</span>
  }
  return (
    <div className="presence" title={people.join(', ')}>
      <span className="avatars">
        {people.slice(0, 4).map((person) => (
          <span key={person} className="avatar small" style={{ '--hue': hue(person) } as CSSProperties}>
            {initials(person)}
          </span>
        ))}
      </span>
      <span className="status online">{people.length} here</span>
    </div>
  )
}

function Message({ message, previous, mine }: { message: ChatMessage; previous?: ChatMessage; mine: boolean }) {
  if (message.kind === 'notice') {
    return <li className="notice">{message.body}</li>
  }
  if (message.kind === 'reminder') {
    return (
      <li className="reminder">
        <strong>Reminder for {message.author}</strong>
        <span>{message.body}</span>
        <time>{clock(message.at)}</time>
      </li>
    )
  }
  const grouped =
    previous !== undefined &&
    previous.author === message.author &&
    previous.kind === message.kind &&
    message.at - previous.at < GROUP_WITHIN
  return (
    <li className={`message ${message.kind}${mine ? ' mine' : ''}${grouped ? ' grouped' : ''}`}>
      {grouped ? (
        <span className="gutter" />
      ) : (
        <span className="avatar" style={{ '--hue': hue(message.author) } as CSSProperties} aria-hidden>
          {message.kind === 'assistant' ? '✳' : initials(message.author)}
        </span>
      )}
      <div className="message-body">
        {!grouped && (
          <p className="byline">
            <strong>{message.author}</strong>
            <time dateTime={new Date(message.at).toISOString()}>{clock(message.at)}</time>
          </p>
        )}
        {message.body && <p className="text">{message.body}</p>}
        {message.file && (
          <a href={fileUrl(message.file)} target="_blank" rel="noreferrer">
            <img className="photo" src={fileUrl(message.file)} alt={`Image from ${message.author}`} loading="lazy" />
          </a>
        )}
      </div>
    </li>
  )
}

function Composer({
  room,
  disabled,
  onSend,
  onError,
}: {
  room: string
  disabled: boolean
  onSend: (event: ClientEvent) => boolean
  onError: (error: string | null) => void
}) {
  const [text, setText] = useState('')
  const [image, setImage] = useState<{ file: File; preview: string } | null>(null)
  const [sending, setSending] = useState(false)
  const picker = useRef<HTMLInputElement>(null)
  const ready = !disabled && !sending && (text.trim() !== '' || image !== null)

  useEffect(() => {
    if (!image) return
    return () => URL.revokeObjectURL(image.preview)
  }, [image])

  const submit = async (event?: FormEvent) => {
    event?.preventDefault()
    if (!ready) return
    setSending(true)
    try {
      // Upload when the message is sent, so abandoned attachments never reach storage.
      const file = image ? await uploadImage(room, image.file) : undefined
      if (onSend({ type: 'message', body: text.trim(), file })) {
        setText('')
        setImage(null)
      }
    } catch (failure) {
      onError(failure instanceof Error ? failure.message : 'The image couldn’t be uploaded.')
    } finally {
      setSending(false)
    }
  }

  const pick = (file?: File) => {
    if (picker.current) picker.current.value = ''
    if (!file) return
    if (file.size > 5 * 1024 * 1024) return onError('Images can be up to 5 MB.')
    setImage({ file, preview: URL.createObjectURL(file) })
  }

  return (
    <form className="composer" onSubmit={submit}>
      {image && (
        <div className="attachment">
          <img src={image.preview} alt="" />
          <span>{image.file.name}</span>
          <button type="button" className="icon-button" aria-label="Remove image" onClick={() => setImage(null)}>
            <CloseIcon />
          </button>
        </div>
      )}
      <div className="composer-row">
        <button
          type="button"
          className="icon-button"
          aria-label="Attach an image"
          disabled={disabled || sending}
          onClick={() => picker.current?.click()}
        >
          <ImageIcon />
        </button>
        <input
          ref={picker}
          type="file"
          accept="image/png,image/jpeg,image/gif,image/webp"
          hidden
          onChange={(event) => pick(event.target.files?.[0])}
        />
        <textarea
          value={text}
          rows={1}
          maxLength={2000}
          placeholder={`Message #${room}`}
          aria-label={`Message #${room}`}
          onChange={(event) => setText(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
              event.preventDefault()
              void submit()
            }
          }}
        />
        <button className="send" aria-label="Send" disabled={!ready}>
          <SendIcon />
        </button>
      </div>
    </form>
  )
}
