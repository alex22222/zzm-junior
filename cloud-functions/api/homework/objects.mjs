import { createHomeworkStore, findObject, jsonResponse, validSha256 } from '../../_store.mjs'

function configuredOrigin(value) {
  if (typeof value !== 'string') return null
  try {
    const url = new URL(value)
    return url.protocol === 'https:' && (value === url.origin || value === `${url.origin}/`)
      ? url.origin : null
  } catch {
    return null
  }
}

export function createObjectsHandler({ store, env }) {
  return async function handle(request) {
    if (request.method !== 'GET') return jsonResponse({ error: 'method_not_allowed' }, 405)
    const url = new URL(request.url)
    const sha256 = url.searchParams.get('sha256')
    if (!validSha256(sha256)) return jsonResponse({ error: 'invalid_sha256' }, 400)
    const wantsMetadata = url.searchParams.get('metadata') === '1'
    const origin = wantsMetadata ? configuredOrigin(env?.HOMEWORK_PUBLIC_ORIGIN) : null
    if (wantsMetadata && !origin) return jsonResponse({ error: 'public_origin_unavailable' }, 503)
    const object = await findObject(store, sha256)
    if (!object) return jsonResponse({ error: 'not_found' }, 404)
    if (wantsMetadata) {
      const objectUrl = new URL('/api/homework/objects', origin)
      objectUrl.searchParams.set('sha256', sha256)
      objectUrl.searchParams.set('name', object.key.split('/').pop())
      return jsonResponse({ key: object.key, etag: object.etag, url: objectUrl.toString() })
    }
    const stream = await store.get(object.key, { type: 'stream' })
    if (!stream) return jsonResponse({ error: 'not_found' }, 404)
    return new Response(stream, {
      headers: {
        'content-type': 'application/octet-stream',
        'cache-control': 'public, max-age=31536000, immutable',
        etag: object.etag
      }
    })
  }
}

export async function onRequest(context) {
  return createObjectsHandler({ store: createHomeworkStore(), env: context.env })(context.request)
}

export const onRequestGet = onRequest
