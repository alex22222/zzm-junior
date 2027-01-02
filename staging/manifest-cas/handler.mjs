import { timingSafeEqual } from 'node:crypto'

const response = (body, status = 200) => Response.json(body, {status, headers:{'Cache-Control':'no-store'}})

function authorized(request, secret) {
  if (typeof secret !== 'string' || !secret) return false
  const supplied = Buffer.from(request.headers.get('authorization') || '')
  const expected = Buffer.from(`Bearer ${secret}`)
  return supplied.length === expected.length && timingSafeEqual(supplied, expected)
}

export function makersRpc(client) {
  return async (name, args) => {
    const {data, error} = await client.rpc(name, args)
    if (error) return {error}
    if (!Array.isArray(data) || data.length !== 1) return {error:{code:'UNEXPECTED_RPC_RESULT'}}
    return {data:data[0]}
  }
}

// Staging only. Compose rpc with a server-side Makers client using the injected
// SECRET_KEY; never instantiate a publishable-key client for these RPCs.
export function manifestHandler({rpc, syncKey}) {
  return async request => {
    try {
      if (request.method === 'GET') {
        const versioned = new URL(request.url).searchParams.get('revision') === '1'
        if (versioned && !authorized(request, syncKey)) return response({error:'unauthorized'}, 401)
        const {data, error} = await rpc('homework_read_manifest')
        if (error) return response({error:'manifest_read_failed'}, 503)
        if (data === null) return response({error:'not_found'}, 404)
        return response(versioned ? data : data.payload)
      }
      // The old unconditional PUT method is disabled, even with valid auth.
      if (request.method !== 'PATCH') return response({error:'method_not_allowed'}, 405)
      if (!authorized(request, syncKey)) return response({error:'unauthorized'}, 401)
      let envelope
      try { envelope = await request.json() } catch { return response({error:'invalid_request'}, 400) }
      const {expected_revision, manifest} = envelope || {}
      if (!(expected_revision === null || (typeof expected_revision === 'string' && /^[1-9][0-9]{0,18}$/.test(expected_revision))) ||
          !manifest || !Array.isArray(manifest.files)) return response({error:'invalid_request'}, 400)
      const {data, error} = await rpc('homework_write_manifest', {expected_revision, manifest})
      if (error?.code === 'PT409') return response({error:'revision_conflict'}, 409)
      if (error?.code === '22023') return response({error:'invalid_manifest'}, 400)
      if (error || typeof data !== 'string') return response({error:'manifest_write_unconfirmed'}, 503)
      return response({revision:data})
    } catch {
      return response({error:'manifest_operation_unconfirmed'}, 503)
    }
  }
}
