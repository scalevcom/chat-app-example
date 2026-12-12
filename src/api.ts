// Every URL is relative to document.baseURI, so one build works on Preview,
// Production and a custom domain.
export const apiUrl = (path: string) => new URL(`api/${path}`, document.baseURI)

export function socketUrl(path: string, params: Record<string, string> = {}): string {
  const url = apiUrl(path)
  url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:'
  for (const [key, value] of Object.entries(params)) url.searchParams.set(key, value)
  return url.href
}

export const fileUrl = (key: string) => apiUrl(`files/${key}`).href

export async function uploadImage(room: string, file: File): Promise<string> {
  const response = await fetch(apiUrl(`rooms/${room}/files`), {
    method: 'POST',
    headers: { 'content-type': file.type },
    body: file,
  })
  const data = (await response.json().catch(() => ({}))) as { key?: string; error?: string }
  if (!response.ok || !data.key) throw new Error(data.error ?? `Upload failed (HTTP ${response.status}).`)
  return data.key
}
