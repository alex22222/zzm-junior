import { operatorAuthorized } from '../../_cloudbase.mjs'
import {
  createHomeworkStore,
  emitLog,
  findObject,
  jsonResponse,
  safeFileName,
  validSha256
} from '../../_store.mjs'

export function createUploadGrantHandler({ store, env, logger, verifyOperator }) {
  const allowed = verifyOperator || operatorAuthorized
  return async function handle(request) {
    if (request.method !== 'POST') return jsonResponse({ error: 'method_not_allowed' }, 405)
    if (!await allowed(request, env)) return jsonResponse({ error: 'unauthorized' }, 401)
    let input
    try {
      input = await request.json()
    } catch {
      return jsonResponse({ error: 'invalid_json' }, 400)
    }
    const name = safeFileName(input.name)
    if (!validSha256(input.sha256) || !name || !Number.isSafeInteger(input.size) || input.size < 0) {
      return jsonResponse({ error: 'invalid_object_metadata' }, 400)
    }
    const contentType = typeof input.content_type === 'string' && input.content_type
      ? input.content_type
      : 'application/octet-stream'
    const existing = await findObject(store, input.sha256)
    if (existing) {
      emitLog(logger, 'upload_grant', { key: existing.key, status: 'exists', bytes: 0 })
      return jsonResponse({ status: 'exists', uploadUrl: null, key: existing.key, expiresAt: null })
    }

    const key = `objects/${input.sha256}/${name}`
    const grant = await store.createUploadUrl(key, { expireSeconds: 900, contentType })
    emitLog(logger, 'upload_grant', { key, status: 'upload_required', bytes: input.size })
    return jsonResponse({
      status: 'upload_required',
      uploadUrl: grant.url,
      key: grant.key,
      expiresAt: grant.expiresAt
    })
  }
}

export async function onRequest(context) {
  return createUploadGrantHandler({
    store: createHomeworkStore(),
    env: context.env,
    logger: event => console.log(JSON.stringify(event))
  })(context.request)
}

export const onRequestPost = onRequest
