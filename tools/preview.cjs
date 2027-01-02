// 仅在本机托管 PC 版，并复用已运行的每日作业服务。
const http = require('node:http')
const fs = require('node:fs/promises')
const path = require('node:path')
const os = require('node:os')
const childProcess = require('node:child_process')
const {randomUUID} = require('node:crypto')
const {pipeline} = require('node:stream/promises')

const prefix = '/zzm-junior/'
let uploadBusy = false
async function operatorValid(token) {
  if (process.env.MANUAL_UPLOAD_ENABLE !== '1' || typeof token !== 'string' || !token || /\s/.test(token)) return false
  try {
    const base = new URL(process.env.MANUAL_UPLOAD_BASE_URL || '')
    if (base.protocol !== 'https:' || base.origin !== base.toString().replace(/\/$/, '')) return false
    const response = await fetch(base.origin + '/api/homework/operator', {
      method:'POST', redirect:'error', credentials:'omit', signal:AbortSignal.timeout(10000),
      headers:{Authorization:'Bearer ' + token}
    })
    const result = await response.json()
    return response.status === 200 && result?.status === 'operator_verified'
  } catch {
    return false
  }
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

async function manualUpload(req, res, host, fail, verifyOperator) {
  const operatorToken = req.headers['x-homework-session']
  if (uploadBusy) return fail(409)
  if (!await verifyOperator(operatorToken)) return fail(403)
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
    const publish = process.env.MANUAL_UPLOAD_PUBLISH === '1'
    const args = ['-B', path.join(__dirname, 'manual_upload.py'), selected,
      '--root', root, '--name', name, '--subject', subject, '--markers', markers]
    if (publish) args.push('--publish')
    const child = childProcess.spawn('python3', args,
      {stdio:[publish ? 'pipe' : 'ignore', 'pipe', 'ignore'], timeout:120000})
    if (publish) child.stdin.end(operatorToken + '\n')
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

async function preview(req, res, verifyOperator = operatorValid) {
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
    if (method === 'POST' && file === 'api/manual-upload') return manualUpload(req, res, host, fail, verifyOperator)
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
module.exports.createServer = verifyOperator => (req, res) => preview(req, res, verifyOperator)
if (require.main === module) {
  http.createServer(preview).listen(18762, '127.0.0.1', () => console.log('http://127.0.0.1:18762' + prefix))
}
