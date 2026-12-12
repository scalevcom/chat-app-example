import { ROOM_NAME } from '../shared/protocol'
import type { Env } from './env'
import { serveFile, uploadFile } from './files'

// Scalev binds each exported class that scalev.json declares, plus App.
export { App } from './directory'
export { RateLimiter } from './rate-limiter'
export { ChatRoom } from './room'

/**
 * The stateless entry. With "handler": "worker" in scalev.json, every request that isn't a
 * file from the build comes here. It holds no state, so it runs wherever the visitor is and
 * scales without limit. It sends each request to the object that owns the data.
 */
export default {
  async fetch(request, env): Promise<Response> {
    const path = new URL(request.url).pathname.match(/\/api\/(.+)$/)?.[1] ?? ''
    const [resource, room, action] = path.split('/')

    if (path === 'rooms' && request.method === 'GET') {
      const directory = env.APP.getByName('main')
      // A WebSocket gets the list and then every change; a plain GET gets the list once.
      if (request.headers.get('upgrade') === 'websocket') return directory.fetch(request)
      // RPC: call the directory's method as if it were local.
      return Response.json(await directory.rooms())
    }
    if (resource === 'rooms' && ROOM_NAME.test(room ?? '')) {
      // getByName returns the room's object, creating it on first use. The WebSocket
      // handshake goes to the room, which keeps the connection.
      if (action === 'socket') return env.ROOMS.getByName(room).fetch(request)
      if (action === 'files' && request.method === 'POST') return uploadFile(request, env, room)
    }
    if (resource === 'files' && request.method === 'GET') {
      return serveFile(request, env, path.slice('files/'.length))
    }
    return Response.json({ error: 'Not found' }, { status: 404 })
  },
} satisfies ExportedHandler<Env>
