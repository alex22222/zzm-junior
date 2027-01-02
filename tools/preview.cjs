// 仅在本机托管 PC 版，并复用已运行的每日作业服务。
const http = require('node:http')
const fs = require('node:fs/promises')
const path = require('node:path')
const os = require('node:os')
const childProcess = require('node:child_process')
const {randomUUID, randomBytes, timingSafeEqual} = require('node:crypto')
const {pipeline} = require('node:stream/promises')

const prefix = '/zzm-junior/'
let uploadBusy = false
const operatorSession = {generated:null, printed:false}
const sessions = new Map()
function sessionConfigKey() {
  return [
    process.env.MANUAL_UPLOAD_ENABLE || '',
    process.env.MANUAL_UPLOAD_OPERATOR_TOKEN || '',
    process.env.MANUAL_UPLOAD_SESSION_SECONDS || '900'
  ].join('|')
}
function resetManualUploadSession() {
  sessions.clear()
  operatorSession.generated = null
  operatorSession.printed = false
}
function currentSession() {
  if (process.env.MANUAL_UPLOAD_ENABLE !== '1') return null
  let token = process.env.MANUAL_UPLOAD_OPERATOR_TOKEN
  if (!token) {
    if (!operatorSession.generated) operatorSession.generated = randomBytes(32).toString('hex')
    token = operatorSession.generated
    if (!operatorSession.printed) {
      operatorSession.printed = true
      console.log('Manual upload operator token: ' + token)
    }
  }
  const key = sessionConfigKey()
  if (!sessions.has(key)) {
    sessions.set(key, {
      token,
      active: true,
      expiresAt: Date.now() + Number(process.env.MANUAL_UPLOAD_SESSION_SECONDS || 900) * 1000
    })
  }
  return sessions.get(key)
}
function sessionValid(value) {
  const session = currentSession()
  if (!session || !session.active || Date.now() >= session.expiresAt || typeof value !== 'string') return false
  const expected = Buffer.from(session.token)
  const supplied = Buffer.from(value)
  return supplied.length === expected.length && timingSafeEqual(supplied, expected)
}
const archive = 'http://127.0.0.1:8765/'
const types = {html:'text/html; charset=utf-8', css:'text/css', js:'text/javascript', svg:'image/svg+xml', webp:'image/webp', pdf:'application/pdf'}

async function upstream(route, method = 'GET') {
  const res = await fetch(archive + route, {method, redirect:'error', signal:AbortSignal.timeout(30000)})
  if (!res.ok) throw new Error('作业服务不可用')
  return res
}

function status({ok, finished_at, dry_run, syncing}) {
  return {ok, finished_at, dry_run, syncing}
}

// 8765 每次列出文件都会重建同一个清单，同时打开的页面共用这一次读取。
let listing
async function listFiles() {
  const data = await (await upstream('api/files')).json()
  const files = data.files.map(({name, subject, size, mtime, updated_at}) => ({name, subject, size, mtime, updated_at: updated_at || null}))
  // 同步中断时，原服务只更新状态文件，清单仍可能是上一次成功的记录。
  const current = await (await upstream('api/status')).json()
  const last = current.finished_at >= (data.last_sync?.finished_at || '') ? current : data.last_sync
  return {files, syncing:current.syncing, last_sync:last && status(last)}
}

async function manualUpload(req, res, host, fail) {
  if (!sessionValid(req.headers['x-homework-session']) || uploadBusy) return fail(uploadBusy ? 409 : 403)
  uploadBusy = true
  const size = Number(req.headers['content-length'])
  if (req.headers.origin !== 'http://' + host || req.headers['x-homework'] !== 'sync') {
    uploadBusy = false
    return fail(403)
  }
  if (req.headers['content-type'] !== 'application/octet-stream' || !Number.isSafeInteger(size) || size < 1 || size > 32 * 1024 * 1024) {
    uploadBusy = false
    req.resume()
    return fail(400)
  }
  let name, subject
  try {
    name = decodeURIComponent(req.headers['x-file-name'] || '')
    subject = decodeURIComponent(req.headers['x-file-subject'] || '')
  } catch { uploadBusy = false; return fail(400) }
  if (!name || !subject) { uploadBusy = false; return fail(400) }
  const configuredRoot = process.env.MANUAL_UPLOAD_ROOT || path.join(os.homedir(), 'Documents', 'ZZM-Manual-Upload-Sync')
  const markers = process.env.MANUAL_UPLOAD_MARKERS || path.join(__dirname, '..', '.local', 'dingtalk-sync', 'private_names.json')
  const incoming = path.join(configuredRoot, 'incoming')
  await fs.mkdir(incoming, {recursive:true, mode:0o700})
  const root = await fs.realpath(configuredRoot)
  const selected = path.join(incoming, 'upload-' + randomUUID())
  try {
    await pipeline(req, (await fs.open(selected, 'wx', 0o600)).createWriteStream())
    const child = childProcess.spawn('python3', ['-B', path.join(__dirname, 'manual_upload.py'), selected,
      '--root', root, '--name', name, '--subject', subject, '--markers', markers],
      {stdio:['ignore', 'pipe', 'ignore'], timeout:45000})
    let output = ''
    child.stdout.setEncoding('utf8')
    child.stdout.on('data', chunk => { output += chunk })
    await new Promise((resolve, reject) => {
      child.once('error', reject)
      child.once('close', resolve)
    })
    const result = JSON.parse(output)
    const accepted = ['published', 'already_published', 'duplicate', 'received_pending_publish'].includes(result.status)
    res.writeHead(accepted ? 200 : result.status === 'rejected' ? 422 : 502,
      {'Content-Type':'application/json; charset=utf-8'})
    return res.end(JSON.stringify(result))
  } finally {
    uploadBusy = false
    await fs.unlink(selected).catch(() => {})
  }
}

async function preview(req, res) {
  const host = '127.0.0.1:' + req.socket.localPort
  res.setHeader('Cache-Control', 'no-store')
  res.setHeader('X-Content-Type-Options', 'nosniff')
  res.setHeader('X-Frame-Options', 'DENY')
  res.setHeader('Cross-Origin-Resource-Policy', 'same-origin')
  const fail = code => res.writeHead(code).end()
  if (req.headers.host !== host) return fail(403)
  if (!req.url.startsWith('/zzm-junior')) return fail(404)
  const url = new URL(req.url, 'http://' + host)
  if (url.pathname === '/zzm-junior') return res.writeHead(302, {Location:prefix}).end()
  if (!url.pathname.startsWith(prefix)) return fail(404)
  const file = url.pathname.slice(prefix.length) || 'index.html'
  const {method} = req
  try {
    if (/^(?:index\.html|mark\.svg|style\.css|[a-z]+\.js|(?:student|parent)\.pdf|pages\/[a-z0-9]+-\d+\.webp)$/.test(file)) {
      if (method !== 'GET' && method !== 'HEAD') return fail(405)
      const body = await fs.readFile(path.join(__dirname, '..', 'pc', file))
      res.setHeader('Content-Type', types[path.extname(file).slice(1)])
      return res.end(body)
    }
    if (req.headers['sec-fetch-site'] === 'cross-site') return fail(403)
    const json = data => res.writeHead(200, {'Content-Type':'application/json; charset=utf-8'}).end(JSON.stringify(data))
    if (method === 'POST' && file === 'api/sync') {
      if (req.headers.origin !== 'http://' + host || req.headers['x-homework'] !== 'sync') return fail(403)
      const {ok} = await (await upstream(file, method)).json()
      return json({ok})
    }
    if (method === 'POST' && file === 'api/manual-upload') return manualUpload(req, res, host, fail)
    if (method === 'POST' && file === 'api/manual-upload-logout') {
      const session = currentSession()
      if (!sessionValid(req.headers['x-homework-session']) || req.headers.origin !== 'http://' + host) return fail(403)
      session.active = false
      return json({status:'logged_out'})
    }
    if (method !== 'GET') return fail(405)
    if (file === 'api/files') {
      listing ??= listFiles().finally(() => { listing = null })
      return json(await listing)
    }
    if (file === 'api/status') return json(status(await (await upstream(file)).json()))
    if (file === 'download-zip' || /^download\/[^/]+\/[^/]+$/.test(file)) {
      const download = await upstream(file + url.search)
      res.setHeader('Content-Type', file === 'download-zip' ? 'application/zip' : 'application/octet-stream')
      res.setHeader('Content-Disposition', download.headers.get('content-disposition') || 'attachment')
      if (download.headers.has('content-length')) res.setHeader('Content-Length', download.headers.get('content-length'))
      await pipeline(download.body, res)
      return
    }
    fail(404)
  } catch (err) {
    if (!res.headersSent && !res.destroyed) fail(err.code === 'ENOENT' ? 404 : 502)
  }
}

module.exports = preview
module.exports.resetManualUploadSession = resetManualUploadSession
if (require.main === module) {
  currentSession()
  http.createServer(preview).listen(18762, '127.0.0.1', () => console.log('http://127.0.0.1:18762' + prefix))
}
