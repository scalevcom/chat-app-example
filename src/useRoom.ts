import { useCallback, useEffect, useRef, useState } from 'react'
import type { ChatMessage, ClientEvent, ServerEvent } from '../shared/protocol'
import { socketUrl } from './api'
import { keepOpen } from './socket'

export type Connection = 'connecting' | 'open' | 'offline'

/** One live room: its messages, who's here, and a way to send. */
export function useRoom(room: string, name: string) {
  const [messages, setMessages] = useState<ChatMessage[]>([])
  const [people, setPeople] = useState<string[]>([])
  const [connection, setConnection] = useState<Connection>('connecting')
  const [assistantBusy, setAssistantBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const socket = useRef<WebSocket | null>(null)

  useEffect(() => {
    setMessages([])
    setPeople([])
    setError(null)
    setAssistantBusy(false)
    setConnection('connecting')

    const stop = keepOpen(socketUrl(`rooms/${room}/socket`, { name }), {
      onOpen: (ws) => {
        socket.current = ws
        setConnection('open')
      },
      onDrop: () => {
        socket.current = null
        setConnection('offline')
        setAssistantBusy(false)
      },
      onMessage: (data) => {
        const event = data as ServerEvent
        if (event.type === 'history') {
          setMessages(event.messages)
          setPeople(event.people)
        } else if (event.type === 'message') {
          setMessages((current) => [...current, event.message].slice(-500))
        } else if (event.type === 'people') {
          setPeople(event.people)
        } else if (event.type === 'assistant') {
          setAssistantBusy(event.busy)
        } else if (event.type === 'error') {
          setError(event.error)
        }
      },
    })
    return () => {
      socket.current = null
      stop()
    }
  }, [room, name])

  const send = useCallback((event: ClientEvent) => {
    if (socket.current?.readyState !== WebSocket.OPEN) {
      setError('You’re offline, so the message wasn’t sent.')
      return false
    }
    socket.current.send(JSON.stringify(event))
    setError(null)
    return true
  }, [])

  return { messages, people, connection, assistantBusy, error, setError, send }
}
