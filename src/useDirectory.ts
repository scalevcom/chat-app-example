import { useCallback, useEffect, useRef, useState } from 'react'
import type { DirectoryEvent, RoomSummary } from '../shared/protocol'
import { socketUrl } from './api'
import { keepOpen } from './socket'

export type DirectoryState = 'connecting' | 'open' | 'offline'

const newestFirst = (rooms: RoomSummary[]) => [...rooms].sort((a, b) => b.lastAt - a.lastAt)

/**
 * The room list, kept live over a WebSocket to the directory. New rooms and fresh
 * previews arrive as they happen, without polling. `arrived` names the rooms that opened
 * while this page was showing, so the list can point them out; `settle` clears one.
 */
export function useDirectory() {
  const [rooms, setRooms] = useState<RoomSummary[]>([])
  const [state, setState] = useState<DirectoryState>('connecting')
  const [arrived, setArrived] = useState<ReadonlySet<string>>(() => new Set())
  const known = useRef(new Set<string>())

  useEffect(
    () =>
      keepOpen(socketUrl('rooms'), {
        onOpen: () => setState('open'),
        onDrop: () => setState('offline'),
        onMessage: (data) => {
          const event = data as DirectoryEvent
          if (event.type === 'rooms') {
            known.current = new Set(event.rooms.map((room) => room.name))
            setRooms(newestFirst(event.rooms))
          } else if (event.type === 'room') {
            if (!known.current.has(event.room.name)) {
              known.current.add(event.room.name)
              setArrived((names) => new Set(names).add(event.room.name))
            }
            setRooms((list) => newestFirst([event.room, ...list.filter((room) => room.name !== event.room.name)]))
          } else if (event.type === 'removed') {
            known.current.delete(event.name)
            setRooms((list) => list.filter((room) => room.name !== event.name))
          }
        },
      }),
    [],
  )

  const settle = useCallback(
    (name: string) =>
      setArrived((names) => {
        if (!names.has(name)) return names
        const next = new Set(names)
        next.delete(name)
        return next
      }),
    [],
  )

  return { rooms, state, arrived, settle }
}
