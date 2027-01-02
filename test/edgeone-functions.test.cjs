const test = require('node:test')
const assert = require('node:assert/strict')

const { cloudbaseRpc } = require('../cloud-functions/_cloudbase.mjs')
const { createHomeworkStore } = require('../cloud-functions/_store.mjs')
const { createUploadGrantHandler } = require('../cloud-functions/api/homework/upload-grants.mjs')
const { createObjectsHandler } = require('../cloud-functions/api/homework/objects.mjs')
const { createManifestHandler } = require('../cloud-functions/api/homework/manifest.mjs')
const { createOperatorHandler } = require('../cloud-functions/api/homework/operator.mjs')

const SHA = 'a'.repeat(64)
const AUTH = { authorization: 'Bearer local-test-token', 'content-type': 'application/json' }
const allowTestOperator = async request => request.headers.get('authorization') === 'Bearer local-test-token'

class FakeStore {
  constructor() {
    this.objects = new Map()
    this.json = new Map()
    this.listCalls = []
    this.grantCalls = []
    this.getCalls = []
  }
  async list(options) {
    this.listCalls.push(options)
    return { blobs: [...this.objects.values()].filter(item => item.key.startsWith(options.prefix)).map(({ key, etag }) => ({ key, etag })) }
  }
  async createUploadUrl(key, options) {
    this.grantCalls.push({ key, options })
    return { url: `https://upload.example/${key}?signature=very-secret`, key, expiresAt: 123456 }
  }
  async get(key, options) {
    this.getCalls.push({ key, options })
    if (options.type === 'json') return this.json.get(key) ?? null
    const object = this.objects.get(key)
    return object ? new Response(object.content).body : null
  }
  async setJSON(key, value) { this.json.set(key, value) }
}

function postGrant(store, body = {}, logger = () => {}) {
  return createUploadGrantHandler({ store, env: {}, logger, verifyOperator: allowTestOperator })(new Request(
    'https://learn.spaceflag.site/api/homework/upload-grants', {
      method: 'POST', headers: AUTH,
      body: JSON.stringify({ sha256: SHA, name: 'probe.txt', size: 4, content_type: 'text/plain', ...body })
    }))
}

test('store is always the strong zzm-homework namespace', () => {
  const calls = []
  createHomeworkStore(options => { calls.push(options); return {} })
  assert.deepEqual(calls, [{ name: 'zzm-homework', consistency: 'strong' }])
})

test('existing object grants return no URL and new objects use one signed PUT', async () => {
  const store = new FakeStore()
  store.objects.set(`objects/${SHA}/probe.txt`, { key: `objects/${SHA}/probe.txt`, etag: 'etag-1' })
  const existing = await (await postGrant(store)).json()
  assert.equal(existing.status, 'exists')
  assert.equal(existing.uploadUrl, null)
  assert.equal(store.grantCalls.length, 0)
  assert.deepEqual(store.listCalls[0], { prefix: `objects/${SHA}/`, consistency: 'strong' })

  store.objects.clear()
  const grant = await (await postGrant(store)).json()
  assert.equal(grant.status, 'upload_required')
  assert.equal(store.grantCalls.length, 1)
  assert.deepEqual(store.grantCalls[0].options, { expireSeconds: 900, contentType: 'text/plain' })
})

test('object metadata and downloads use the queried canonical object', async () => {
  const store = new FakeStore()
  const key = `objects/${SHA}/probe.txt`
  store.objects.set(key, { key, etag: 'etag-1', content: 'probe' })
  const handler = createObjectsHandler({ store, env: { HOMEWORK_PUBLIC_ORIGIN: 'https://learn.spaceflag.site' } })
  const metadataResponse = await handler(new Request(`http://internal.example/api/homework/objects?sha256=${SHA}&metadata=1`, {
    headers: { host: 'untrusted.example', 'x-forwarded-host': 'untrusted.example' }
  }))
  const metadata = await metadataResponse.json()
  assert.equal(metadata.url, `https://learn.spaceflag.site/api/homework/objects?sha256=${SHA}&name=probe.txt`)
  const download = await handler(new Request(metadata.url))
  assert.equal(await download.text(), 'probe')
  assert.deepEqual(store.getCalls[0], { key, options: { type: 'stream' } })
})

test('metadata fails closed without a valid configured HTTPS origin', async () => {
  const store = new FakeStore()
  const key = `objects/${SHA}/probe.txt`
  store.objects.set(key, { key, etag: 'etag-1', content: 'probe' })
  for (const origin of [undefined, 'http://internal.example', 'https://example.test/path', 'https://user@example.test', 'https://example.test/?q=1']) {
    const handler = createObjectsHandler({ store, env: { HOMEWORK_PUBLIC_ORIGIN: origin } })
    const response = await handler(new Request(`http://internal.example/api/homework/objects?sha256=${SHA}&metadata=1`))
    assert.equal(response.status, 503)
  }
})

test('manifest public read, operator read and CAS write use separate credentials', async () => {
  const calls = []
  const current = { revision: '7', payload: { files: [], counts: {}, fingerprint: SHA } }
  const publicRpc = async name => { calls.push(['public', name]); return { data: current } }
  const operatorRpc = async (name, args) => {
    calls.push(['operator', name, args])
    return name === 'homework_read_manifest' ? { data: current } : { data: '8' }
  }
  const handler = createManifestHandler({ env: {}, publicRpc, makeOperatorRpc: () => operatorRpc, verifyOperator: allowTestOperator })
  const publicRead = await handler(new Request('https://learn.spaceflag.site/api/homework/manifest'))
  assert.deepEqual(await publicRead.json(), current.payload)
  assert.equal(publicRead.headers.get('cache-control'), 'no-store')

  const denied = await handler(new Request('https://learn.spaceflag.site/api/homework/manifest?revision=1'))
  assert.equal(denied.status, 401)
  const versioned = await handler(new Request('https://learn.spaceflag.site/api/homework/manifest?revision=1', { headers: AUTH }))
  assert.deepEqual(await versioned.json(), current)

  const manifest = { files: [], counts: {}, fingerprint: SHA }
  const write = await handler(new Request('https://learn.spaceflag.site/api/homework/manifest', {
    method: 'PATCH', headers: AUTH, body: JSON.stringify({ expected_revision: '7', manifest })
  }))
  assert.deepEqual(await write.json(), { revision: '8' })
  assert.deepEqual(calls.at(-1), ['operator', 'homework_write_manifest', { expected_revision: '7', manifest }])

  const legacy = await handler(new Request('https://learn.spaceflag.site/api/homework/manifest', { method: 'PUT', headers: AUTH, body: '{}' }))
  assert.equal(legacy.status, 405)
})

test('manifest maps normalized conflicts and rejects invalid envelopes', async () => {
  for (const [error, status] of [[{ code: 'PT409' }, 409], [{ code: '22023' }, 400]]) {
    const handler = createManifestHandler({
      env: {}, publicRpc: async () => ({ data: null }), makeOperatorRpc: () => async () => ({ error }),
      verifyOperator: allowTestOperator
    })
    const response = await handler(new Request('https://learn.spaceflag.site/api/homework/manifest', {
      method: 'PATCH', headers: AUTH, body: JSON.stringify({ expected_revision: '1', manifest: { files: [] } })
    }))
    assert.equal(response.status, status)
  }
})

test('operator endpoint returns no identity and denies non-operators', async () => {
  const handler = createOperatorHandler({ env: {}, verifyOperator: allowTestOperator })
  const accepted = await handler(new Request('https://learn.spaceflag.site/api/homework/operator', { method: 'POST', headers: AUTH }))
  assert.deepEqual(await accepted.json(), { status: 'operator_verified' })
  const denied = await handler(new Request('https://learn.spaceflag.site/api/homework/operator', { method: 'POST' }))
  assert.equal(denied.status, 401)
  assert.doesNotMatch(JSON.stringify(await denied.json()), /local-test-token|uid/i)
})

test('CloudBase RPC strips the official gateway prefix and validates scalar identity', async () => {
  const calls = []
  const responses = [
    new Response(JSON.stringify({ code: 'DATABASE_PT409', message: 'sensitive detail' }), { status: 409 }),
    new Response(JSON.stringify('operator-123'), { status: 200 })
  ]
  const rpc = cloudbaseRpc({ environment: 'fixture-env', bearer: 'fixture-token', fetcher: async (url, options) => {
    calls.push({ url, options })
    return responses.shift()
  } })
  assert.deepEqual(await rpc('homework_write_manifest', {}), { error: { code: 'PT409' } })
  assert.deepEqual(await rpc('homework_operator_identity'), { data: 'operator-123' })
  assert.equal(calls.length, 2)
  assert.doesNotMatch(JSON.stringify(calls[0].options.body), /fixture-token/)
})

test('write endpoints require an operator and redact signed grants', async () => {
  const store = new FakeStore()
  const upload = createUploadGrantHandler({ store, env: {}, verifyOperator: allowTestOperator })
  const manifest = createManifestHandler({ env: {}, publicRpc: async () => ({ data: null }), verifyOperator: allowTestOperator })
  const unauthorizedUpload = await upload(new Request('https://learn.spaceflag.site/api/homework/upload-grants', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ sha256: SHA, name: 'probe.txt', size: 4, content_type: 'text/plain' })
  }))
  const unauthorizedManifest = await manifest(new Request('https://learn.spaceflag.site/api/homework/manifest', {
    method: 'PATCH', headers: { 'content-type': 'application/json' }, body: '{}'
  }))
  assert.equal(unauthorizedUpload.status, 401)
  assert.equal(unauthorizedManifest.status, 401)
  assert.equal(store.grantCalls.length, 0)
  assert.equal(store.json.size, 0)

  const logs = []
  const response = await postGrant(store, {}, event => logs.push(JSON.stringify(event)))
  const grant = await response.json()
  assert.ok(grant.uploadUrl.includes('signature=very-secret'))
  const logText = logs.join('\n')
  assert.ok(!logText.includes('local-test-token'))
  assert.ok(!logText.includes('authorization'))
  assert.ok(!logText.includes('uploadUrl'))
  assert.ok(!logText.includes('signature=very-secret'))
})
