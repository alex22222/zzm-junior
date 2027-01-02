import { operatorAuthorized } from '../../_cloudbase.mjs'
import { jsonResponse } from '../../_store.mjs'

export function createOperatorHandler({ env, verifyOperator }) {
  const allowed = verifyOperator || operatorAuthorized
  return async request => {
    const response = request.method !== 'POST'
      ? jsonResponse({ error: 'method_not_allowed' }, 405)
      : await allowed(request, env)
        ? jsonResponse({ status: 'operator_verified' })
        : jsonResponse({ error: 'unauthorized' }, 401)
    response.headers.set('cache-control', 'no-store')
    return response
  }
}

export async function onRequest(context) {
  return createOperatorHandler({ env: context.env })(context.request)
}

export const onRequestPost = onRequest
