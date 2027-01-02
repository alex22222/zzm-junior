const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const http = require('node:http')
const {EventEmitter} = require('node:events')

async function fixture(t, seconds = 900) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'manual-upload-auth-')).replace(/\\/g, '/')
  const markers = path.join(root, 'markers.json')
  fs.writeFileSync(markers, JSON.stringify(['虚构人甲']))
  const previous = {}
  for (const key of ['MANUAL_UPLOAD_ROOT','MANUAL_UPLOAD_MARKERS','MANUAL_UPLOAD_ENABLE',
    'MANUAL_UPLOAD_OPERATOR_TOKEN','MANUAL_UPLOAD_SESSION_SECONDS']) previous[key] = process.env[key]
  Object.assign(process.env, {MANUAL_UPLOAD_ROOT:root, MANUAL_UPLOAD_MARKERS:markers,
    MANUAL_UPLOAD_ENABLE:'1', MANUAL_UPLOAD_OPERATOR_TOKEN:'synthetic-session',
    MANUAL_UPLOAD_SESSION_SECONDS:String(seconds)})
  const preview = require('../tools/preview.cjs')
  preview.resetManualUploadSession()
  const server = http.createServer(preview)
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  const origin = 'http://127.0.0.1:' + server.address().port
  t.after(() => {
    server.close()
    server.closeAllConnections?.()
    for (const [key,value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
    fs.rmSync(root, {recursive:true, force:true})
  })
  const headers = {origin, 'content-type':'application/octet-stream', 'x-homework':'sync',
    'x-homework-session':'synthetic-session', 'x-file-name':encodeURIComponent('safe.txt'),
    'x-file-subject':encodeURIComponent('数学')}
  return {root, origin, headers}
}

async function call(origin, pathName, headers, body = 'synthetic worksheet') {
  return fetch(origin + '/zzm-junior/' + pathName, {method:'POST', headers, body})
}

test('固定头和同源不是身份，默认关闭且退出后无临时文件', async t => {
  const {root, origin, headers} = await fixture(t)
  let result = await call(origin, 'api/manual-upload', {...headers, 'x-homework-session':undefined})
  assert.equal(result.status, 403)
  assert.equal(fs.existsSync(path.join(root, 'incoming')), false)
  result = await call(origin, 'api/manual-upload-logout', headers)
  assert.equal(result.status, 200)
  result = await call(origin, 'api/manual-upload', headers)
  assert.equal(result.status, 403)
  assert.equal(fs.existsSync(path.join(root, 'incoming')), false)
})

test('短期会话过期后拒绝且不创建输入', async t => {
  const {root, origin, headers} = await fixture(t, 0)
  const result = await call(origin, 'api/manual-upload', headers)
  assert.equal(result.status, 403)
  assert.equal(fs.existsSync(path.join(root, 'incoming')), false)
})

test('路径、大小和并发守卫不会留下第二份输入', async t => {
  const {root, origin, headers} = await fixture(t)
  const oversized = await new Promise(resolve => {
    const req = http.request(origin + '/zzm-junior/api/manual-upload', {method:'POST', headers:{
      ...headers, 'content-length':String(32 * 1024 * 1024 + 1)}}, res => resolve(res.statusCode))
    req.on('error', () => resolve(0))
    req.end()
  })
  assert.equal(oversized, 400)
  let result = await call(origin, 'api/manual-upload', {...headers, 'x-file-name':encodeURIComponent('../escape.txt')})
  assert.equal(result.status, 422)
  assert.equal(fs.existsSync(path.join(root, 'completed', 'escape.txt')), false)
  assert.equal(fs.existsSync(path.join(root, 'incoming', 'upload-escape')), false)
})

test('并发上传只允许一个操作者请求', async t => {
  const childProcess = require('node:child_process')
  const original = childProcess.spawn
  const pending = []
  childProcess.spawn = () => {
    const child = new EventEmitter()
    child.stdout = new EventEmitter()
    child.stdout.setEncoding = () => {}
    pending.push(child)
    return child
  }
  t.after(() => { childProcess.spawn = original })
  const {origin, headers} = await fixture(t)
  const first = call(origin, 'api/manual-upload', headers)
  for (let i = 0; i < 50 && pending.length === 0; i++) {
    await new Promise(resolve => setTimeout(resolve, 10))
  }
  const second = await call(origin, 'api/manual-upload', headers)
  assert.equal(second.status, 409)
  assert.equal(pending.length, 1)
  pending[0].stdout.emit('data', JSON.stringify({status:'received_pending_publish'}))
  pending[0].emit('close', 0)
  assert.equal((await first).status, 200)
})

test('小程序有可点击的独立说明页且不提供手机本机地址或文件上传', () => {
  const app = JSON.parse(fs.readFileSync(require.resolve('../miniprogram/app.json'), 'utf8'))
  assert.ok(app.pages.includes('pages/manual-upload/manual-upload'))
  const page = fs.readFileSync(require.resolve('../miniprogram/pages/manual-upload/manual-upload.wxml'), 'utf8')
  const source = fs.readFileSync(require.resolve('../miniprogram/pages/manual-upload/manual-upload.js'), 'utf8')
  assert.match(page, /人工补传|操作步骤/)
  assert.doesNotMatch(page + source, /127\.0\.0\.1|uploadFile|chooseMessageFile/)
  const homework = fs.readFileSync(require.resolve('../miniprogram/pages/homework/homework.js'), 'utf8')
  assert.match(homework, /navigateTo[\s\S]*pages\/manual-upload\/manual-upload/)
})
