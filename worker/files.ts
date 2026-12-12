import type { Env } from './env'

const IMAGE_TYPES: Record<string, string> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/gif': 'gif',
  'image/webp': 'webp',
}
const MAX_BYTES = 5 * 1024 * 1024
const KEY = /^rooms\/[a-z0-9-]+\/[0-9a-f-]{36}\.(?:png|jpg|gif|webp)$/

/** Stores an image in FILES and returns its key. The browser then sends the key in a message. */
export async function uploadFile(request: Request, env: Env, room: string): Promise<Response> {
  const type = (request.headers.get('content-type') ?? '').split(';')[0].trim().toLowerCase()
  const extension = IMAGE_TYPES[type]
  if (!extension) return Response.json({ error: 'Send a PNG, JPEG, GIF or WebP image.' }, { status: 415 })
  if (Number(request.headers.get('content-length') ?? 0) > MAX_BYTES) {
    return Response.json({ error: 'Images can be up to 5 MB.' }, { status: 413 })
  }
  const visitor = request.headers.get('cf-connecting-ip') ?? 'unknown'
  if (!(await env.LIMITS.getByName(visitor).take('upload', 20, 10 * 60_000))) {
    return Response.json({ error: 'Too many uploads. Try again in a few minutes.' }, { status: 429 })
  }
  const body = await request.arrayBuffer()
  if (body.byteLength === 0 || body.byteLength > MAX_BYTES) {
    return Response.json({ error: 'Images can be up to 5 MB.' }, { status: 413 })
  }
  // A new key for every upload, so a cached copy can never show the wrong image.
  const key = `rooms/${room}/${crypto.randomUUID()}.${extension}`
  await env.FILES.put(key, body, { httpMetadata: { contentType: type } })
  return Response.json({ key }, { status: 201 })
}

/**
 * Serves an image with its real type, an ETag and a public Cache-Control header. On
 * Production, Scalev then lets browsers keep it for a day and may serve repeat requests from
 * its shared cache without running this code.
 */
export async function serveFile(request: Request, env: Env, key: string): Promise<Response> {
  if (!KEY.test(key)) return Response.json({ error: 'Not found' }, { status: 404 })
  const object = await env.FILES.get(key)
  if (!object) return Response.json({ error: 'Not found' }, { status: 404 })
  const headers = new Headers({
    'content-type': object.httpMetadata?.contentType ?? 'application/octet-stream',
    'cache-control': 'public, max-age=86400',
    'x-content-type-options': 'nosniff',
    etag: object.httpEtag,
  })
  if (request.headers.get('if-none-match') === object.httpEtag) {
    await object.body.cancel()
    return new Response(null, { status: 304, headers })
  }
  return new Response(object.body, { headers })
}
