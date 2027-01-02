import {createClient} from '@edgeone/makers-pg'
import {makersRpc, manifestHandler} from './handler.mjs'

export function onRequest({request, env}) {
  if (!['GET','PATCH'].includes(request.method)) return Response.json({error:'method_not_allowed'}, {status:405})
  try {
    if (!env?.HOMEWORK_PG_SECRET_KEY?.startsWith('sk_') || !env.DINGTALK_SYNC_KEY ||
        new URL(env.HOMEWORK_PG_URL).protocol !== 'https:') throw new Error('configuration unavailable')
    if (request.method === 'PATCH' && env.HOMEWORK_MANIFEST_WRITES !== 'staging-enabled') {
      return Response.json({error:'manifest_writes_paused'}, {status:503, headers:{'Cache-Control':'no-store'}})
    }
    const rpc = makersRpc(createClient(env.HOMEWORK_PG_URL, env.HOMEWORK_PG_SECRET_KEY))
    return manifestHandler({rpc, syncKey:env.DINGTALK_SYNC_KEY})(request)
  } catch {
    return Response.json({error:'manifest_unavailable'}, {status:503, headers:{'Cache-Control':'no-store'}})
  }
}

export const onRequestGet = onRequest
export const onRequestPatch = onRequest
export const onRequestPut = onRequest
