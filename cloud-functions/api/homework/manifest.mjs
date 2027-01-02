import { operatorAuthorized, operatorRpc, publicManifestRpc } from '../../_cloudbase.mjs'
import { jsonResponse } from '../../_store.mjs'

function manifestResponse(value, status = 200) {
  const response = jsonResponse(value, status)
  response.headers.set('cache-control', 'no-store')
  return response
}

export function createManifestHandler({ env, publicRpc, makeOperatorRpc, verifyOperator }) {
  const readPublic = publicRpc
  const forOperator = makeOperatorRpc || operatorRpc
  const allowed = verifyOperator || operatorAuthorized
  return async function handle(request) {
    try {
      if (!['GET', 'PATCH'].includes(request.method)) {
        return manifestResponse({ error: 'method_not_allowed' }, 405)
      }
      const versioned = request.method === 'GET' &&
        new URL(request.url).searchParams.get('revision') === '1'
      let rpc = readPublic || publicManifestRpc(env)
      if (request.method === 'PATCH' || versioned) {
        if (!await allowed(request, env)) return manifestResponse({ error: 'unauthorized' }, 401)
        rpc = forOperator(request, env)
      }
      if (request.method === 'GET') {
        const { data, error } = await rpc('homework_read_manifest')
        if (error) return manifestResponse({ error: 'manifest_read_failed' }, 503)
        if (data === null) return manifestResponse({ error: 'not_found' }, 404)
        return manifestResponse(versioned ? data : data.payload)
      }
      let envelope
      try { envelope = await request.json() } catch {
        return manifestResponse({ error: 'invalid_request' }, 400)
      }
      const { expected_revision, manifest } = envelope || {}
      if (!(expected_revision === null ||
            (typeof expected_revision === 'string' && /^[1-9][0-9]{0,18}$/.test(expected_revision))) ||
          !manifest || !Array.isArray(manifest.files)) {
        return manifestResponse({ error: 'invalid_request' }, 400)
      }
      const { data, error } = await rpc('homework_write_manifest', { expected_revision, manifest })
      if (error?.code === 'PT409') return manifestResponse({ error: 'revision_conflict' }, 409)
      if (error?.code === '22023') return manifestResponse({ error: 'invalid_manifest' }, 400)
      if (error || typeof data !== 'string') {
        return manifestResponse({ error: 'manifest_write_unconfirmed' }, 503)
      }
      return manifestResponse({ revision: data })
    } catch {
      return manifestResponse({ error: 'manifest_unavailable' }, 503)
    }
  }
}

export async function onRequest(context) {
  return createManifestHandler({ env: context.env })(context.request)
}

export const onRequestGet = onRequest
export const onRequestPatch = onRequest
export const onRequestPut = onRequest
