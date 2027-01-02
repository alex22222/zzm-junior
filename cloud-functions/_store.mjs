import { getStore } from '@edgeone/pages-blob'

export function createHomeworkStore(factory = getStore) {
  return factory({ name: 'zzm-homework', consistency: 'strong' })
}

export function jsonResponse(value, status = 200) {
  return new Response(JSON.stringify(value), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8' }
  })
}

export function validSha256(value) {
  return typeof value === 'string' && /^[0-9a-f]{64}$/.test(value)
}

export function safeFileName(value) {
  if (typeof value !== 'string') return null
  const name = value.normalize('NFC')
  if (!name || name === '.' || name === '..' || name.length > 180) return null
  if (/[/\\\0-\x1f\x7f]/.test(name)) return null
  return name
}

export async function findObject(store, sha256) {
  const { blobs } = await store.list({ prefix: `objects/${sha256}/`, consistency: 'strong' })
  return blobs[0] ?? null
}

export function emitLog(logger, event, fields = {}) {
  if (!logger) return
  const safe = { event }
  for (const field of ['key', 'status', 'bytes']) {
    if (fields[field] !== undefined) safe[field] = fields[field]
  }
  logger(safe)
}
