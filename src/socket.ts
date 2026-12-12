interface Handlers {
  onOpen: (socket: WebSocket) => void
  onMessage: (data: unknown) => void
  onDrop: () => void
}

/**
 * Keeps a WebSocket open, reconnecting with backoff when it drops: after a deploy, a network
 * change or a laptop waking up. Returns a function that closes it for good.
 */
export function keepOpen(url: string, handlers: Handlers): () => void {
  let stopped = false
  let attempt = 0
  let socket: WebSocket | undefined
  let timer: ReturnType<typeof setTimeout> | undefined

  const connect = () => {
    const ws = new WebSocket(url)
    socket = ws
    ws.onopen = () => {
      attempt = 0
      handlers.onOpen(ws)
    }
    ws.onmessage = (event) => handlers.onMessage(JSON.parse(event.data))
    ws.onclose = () => {
      if (stopped) return
      handlers.onDrop()
      timer = setTimeout(connect, Math.min(30_000, 1000 * 2 ** attempt++))
    }
  }

  connect()
  return () => {
    stopped = true
    clearTimeout(timer)
    socket?.close()
  }
}
