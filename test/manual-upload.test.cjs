const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const http = require('node:http')

const prefix = '/zzm-junior/'

test('本机人工补传只允许管理来源并实际收件到私有目录', async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'manual-upload-preview-')).replace(/\\/g, '/')
  const markers = path.join(root, 'markers.json')
  fs.writeFileSync(markers, JSON.stringify(['虚构人甲']))
  const old = {root:process.env.MANUAL_UPLOAD_ROOT, markers:process.env.MANUAL_UPLOAD_MARKERS,
    enable:process.env.MANUAL_UPLOAD_ENABLE}
  process.env.MANUAL_UPLOAD_ROOT = root
  process.env.MANUAL_UPLOAD_MARKERS = markers
  process.env.MANUAL_UPLOAD_ENABLE = '1'
  const preview = require('../tools/preview.cjs')
  const verify = async token => token === 'synthetic-session'
  const server = http.createServer(preview.createServer(verify))
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  t.after(() => {
    server.close()
    server.closeAllConnections?.()
    for (const [key, value] of Object.entries(old)) {
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
    fs.rmSync(root, {recursive:true, force:true})
  })
  const origin = 'http://127.0.0.1:' + server.address().port
  const request = (body, headers = {}) => fetch(origin + prefix + 'api/manual-upload', {
    method:'POST', headers:{'Content-Type':'application/octet-stream', ...headers}, body
  })
  let result = await request('synthetic worksheet', {origin:'https://example.org', 'x-homework':'sync'})
  assert.equal(result.status, 403)
  assert.equal(fs.existsSync(path.join(root, 'incoming')), false)

  const managed = {origin, 'x-homework':'sync', 'x-homework-session':'synthetic-session',
    'x-file-name':encodeURIComponent('safe.txt'), 'x-file-subject':encodeURIComponent('数学')}
  result = await request('synthetic worksheet', managed)
  assert.equal(result.status, 200)
  const received = await result.json()
  assert.equal(received.status, 'received_pending_publish')
  assert.equal(received.upload_verified, false)
  assert.equal(received.manifest_published, false)
  assert.equal(received.publish_blocked, 'atomic_manifest_write_not_available')

  result = await request('synthetic worksheet', managed)
  const duplicate = await result.json()
  assert.equal(duplicate.status, 'duplicate')
  assert.equal(duplicate.content_uploaded_bytes, 0)

  const truncated = await new Promise(resolve => {
    const req = http.request(origin + prefix + 'api/manual-upload', {method:'POST', headers:{
      ...managed, 'content-type':'application/octet-stream', 'content-length':'100'}}, res => resolve(res.statusCode))
    req.on('error', () => resolve(0))
    req.end('short')
    req.destroy()
  })
  assert.ok(truncated === 0 || truncated >= 400)
  assert.equal(fs.readdirSync(path.join(root, 'completed')).length, 1)

  result = await request('虚构人甲', managed)
  const rejected = await result.json()
  assert.equal(rejected.status, 'rejected')
  assert.equal(rejected.upload_verified, false)
  assert.equal(rejected.manifest_published, false)
  assert.equal(fs.readdirSync(path.join(root, 'completed')).length, 1)
})

test('PC 提供原生文件提交，小程序只说明受支持的电脑传递方式', () => {
  const pc = fs.readFileSync(require.resolve('../pc/app.js'), 'utf8')
  const mini = fs.readFileSync(require.resolve('../miniprogram/pages/homework/homework.wxml'), 'utf8')
  assert.match(pc, /manual-upload-form/)
  assert.match(pc, /type="file"/)
  assert.match(pc, /api\/manual-upload/)
  assert.match(pc, /autocomplete="username"/)
  assert.match(pc, /autocomplete="current-password"/)
  assert.match(pc, /auth\/v1\/signin/)
  assert.match(pc, /auth\/v1\/user\/signout/)
  assert.doesNotMatch(pc, /localStorage|本机短期会话/)
  assert.match(mini, /人工补传/)
  assert.match(mini, /2026级2班/)
  assert.match(mini, /电脑/)
  assert.doesNotMatch(mini, /chooseMessageFile|uploadFile/)
})
