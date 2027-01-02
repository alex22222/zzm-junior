const RPC_NAMES = new Set([
  'homework_read_manifest',
  'homework_write_manifest',
  'homework_operator_identity'
])

export function operatorBearer(request) {
  const authorization = request.headers.get('authorization') || ''
  if (!authorization.startsWith('Bearer ')) return null
  const token = authorization.slice(7)
  return token && !/\s/.test(token) ? token : null
}

export function cloudbaseRpc({ environment, bearer, fetcher = fetch }) {
  if (typeof environment !== 'string' || !/^[a-z0-9][a-z0-9-]{1,62}$/.test(environment) ||
      typeof bearer !== 'string' || !bearer || /\s/.test(bearer)) {
    throw new Error('invalid CloudBase RPC configuration')
  }
  const origin = `https://${environment}.api.tcloudbasegateway.com`
  return async (name, args = {}) => {
    if (!RPC_NAMES.has(name)) return { error: { code: 'UNKNOWN_RPC' } }
    try {
      const response = await fetcher(`${origin}/v1/rdb/rest/rpc/${name}`, {
        method: 'POST', redirect: 'error', cache: 'no-store',
        headers: { Authorization: `Bearer ${bearer}`, 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
        body: JSON.stringify(args)
      })
      if (response.redirected || (response.url && new URL(response.url).origin !== origin)) {
        return { error: { code: 'RPC_UNCONFIRMED' } }
      }
      const result = await response.json()
      if (!response.ok) {
        const allowed = new Map([[409, 'PT409'], [400, '22023'], [401, '42501'], [403, '42501']])
        const expected = allowed.get(response.status)
        const rawCode = result?.code
        const code = typeof rawCode === 'string' && rawCode.startsWith('DATABASE_')
          ? rawCode.slice('DATABASE_'.length) : rawCode
        return { error: { code: expected && code === expected ? code : 'RPC_UNCONFIRMED' } }
      }
      const valid = name === 'homework_read_manifest'
        ? result === null || (typeof result?.revision === 'string' && /^[1-9][0-9]{0,18}$/.test(result.revision) &&
            result.payload && typeof result.payload === 'object' && !Array.isArray(result.payload))
        : name === 'homework_operator_identity'
          ? typeof result === 'string' && result.length > 0 && result.length <= 128 && !/\s/.test(result)
          : typeof result === 'string' && /^[1-9][0-9]{0,18}$/.test(result)
      return valid ? { data: result } : { error: { code: 'RPC_UNCONFIRMED' } }
    } catch {
      return { error: { code: 'RPC_UNCONFIRMED' } }
    }
  }
}

export function publicManifestRpc(env) {
  return cloudbaseRpc({
    environment: env?.CLOUDBASE_ENV_ID,
    bearer: env?.CLOUDBASE_PUBLISHABLE_KEY
  })
}

export function operatorRpc(request, env) {
  const bearer = operatorBearer(request)
  return bearer ? cloudbaseRpc({ environment: env?.CLOUDBASE_ENV_ID, bearer }) : null
}

export async function operatorAuthorized(request, env) {
  try {
    const rpc = operatorRpc(request, env)
    if (!rpc) return false
    const { data, error } = await rpc('homework_operator_identity')
    return !error && typeof data === 'string'
  } catch {
    return false
  }
}
