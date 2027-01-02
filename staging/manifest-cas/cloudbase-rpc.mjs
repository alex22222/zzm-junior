// Only an injected fetch may perform I/O; no runtime or production entry imports this module.
export function cloudbaseRpc({environment, bearer, fetcher}) {
  if (typeof environment !== 'string' || !/^[a-z0-9][a-z0-9-]{1,62}$/.test(environment) ||
      typeof bearer !== 'string' || !bearer || /\s/.test(bearer) || typeof fetcher !== 'function') {
    throw new Error('invalid CloudBase RPC configuration')
  }
  const origin = `https://${environment}.api.tcloudbasegateway.com`
  return async (name, args = {}) => {
    if (!['homework_read_manifest', 'homework_write_manifest'].includes(name)) {
      return {error:{code:'UNKNOWN_RPC'}}
    }
    try {
      const response = await fetcher(`${origin}/v1/rdb/rest/rpc/${name}`, {
        method:'POST', redirect:'error', cache:'no-store',
        headers:{Authorization:`Bearer ${bearer}`, 'Content-Type':'application/json', 'Cache-Control':'no-store'},
        body:JSON.stringify(args)
      })
      if (response.redirected || (response.url && new URL(response.url).origin !== origin)) {
        return {error:{code:'RPC_UNCONFIRMED'}}
      }
      const result = await response.json()
      if (!response.ok) {
        const allowed = new Map([[409,'PT409'], [400,'22023'], [401,'42501'], [403,'42501']])
        const code = allowed.get(response.status)
        const rawCode = result?.code
        const normalized = typeof rawCode === 'string' && rawCode.startsWith('DATABASE_')
          ? rawCode.slice('DATABASE_'.length) : rawCode
        return {error:{code:code && normalized === code ? code : 'RPC_UNCONFIRMED'}}
      }
      const valid = name === 'homework_write_manifest'
        ? typeof result === 'string' && /^[1-9][0-9]{0,18}$/.test(result)
        : result === null || (typeof result?.revision === 'string' && /^[1-9][0-9]{0,18}$/.test(result.revision) &&
            result.payload && typeof result.payload === 'object' && !Array.isArray(result.payload))
      return valid ? {data:result} : {error:{code:'RPC_UNCONFIRMED'}}
    } catch {
      return {error:{code:'RPC_UNCONFIRMED'}}
    }
  }
}
