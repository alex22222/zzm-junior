const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')

const vm = require('node:vm')
const http = require('node:http')

const context = vm.createContext({
  location: {hash: '#topics'}, URLSearchParams,
  document: {querySelector: () => ({querySelector: () => ({}), focus() {}, replaceChildren() {}}), body: {dataset: {}}},
  window: {addEventListener() {}, scrollTo() {}}
})
for (const file of ['papers','practice','workbook','subjects','app']) {
  vm.runInContext(fs.readFileSync(require.resolve('../pc/' + file + '.js'), 'utf8'), context)
}

test('作业科目独立于测验，旧数学链接保持原义', () => {
  for (const [hash, section, subject] of [
    ['#homework/math', 'homework', undefined], ['#homework', 'homework', undefined],
    ['#home', 'homework', undefined], ['', 'homework', undefined],
    ['#math', 'home', '数学'], ['#papers', 'papers', '数学'], ['#paper/s04/20', 'paper', '数学'],
    ['#physics', 'homework', undefined], ['#chemistry', 'homework', undefined]
  ]) {
    context.location.hash = hash
    const route = vm.runInContext('parseRoute()', context)
    assert.equal(route.section, section)
    assert.equal(route.subject?.name, subject)
  }
  context.location.hash = '#physics'
  assert.equal(vm.runInContext('parseRoute().subject', context), undefined)
  const page = vm.runInContext('homeworkView.toString()', context)
  assert.match(page, /latest-homework/)
  assert.doesNotMatch(page, /学习总览|物理|化学/)
  const pcApp = fs.readFileSync(require.resolve('../pc/app.js'), 'utf8')
  const docsApp = fs.readFileSync(require.resolve('../docs/app.js'), 'utf8')
  assert.doesNotMatch(pcApp, /总览|总揽/)
  assert.doesNotMatch(docsApp, /总览|总揽/)
  assert.match(pcApp, /\['home', '回看'\]/)
  assert.match(pcApp, /\$\{subject\.name\}回看/)
  assert.match(vm.runInContext('fileRow.toString()', context), /homeworkActions/)
  assert.match(vm.runInContext('renderLatestHomework.toString()', context), /homeworkActions/)
  assert.match(vm.runInContext('homeworkActions.toString()', context), /转发微信/)
  assert.match(vm.runInContext('homeworkActions.toString()', context), /打印/)
  assert.doesNotMatch(vm.runInContext('homeworkActions.toString()', context), /下载|查看|打开/)
  assert.match(vm.runInContext('manualUploadPanel.toString()', context), /人工补传/)
  assert.match(vm.runInContext('manualUploadPanel.toString()', context), /manual-upload-form/)
})

test('作业页优先当天作业，没有当天文件时改用最近一天', () => {
  context.files = [
    {name: 'today.pdf', subject: '语文', updated_at: '2027-01-01T09:00:00+08:00'},
    {name: 'photo.jpg', subject: '数学', updated_at: '2027-01-01T10:00:00+08:00'},
    {name: 'older.pdf', subject: '英语', updated_at: '2026-12-31T10:47:00+08:00'}
  ]
  const today = vm.runInContext("latestHomework(files, '2027-01-01')", context)
  assert.equal(today.scope, 'today')
  assert.deepEqual(Array.from(today.files, file => file.name), ['today.pdf', 'photo.jpg'])
  const latest = vm.runInContext("latestHomework(files, '2027-01-02')", context)
  assert.equal(latest.scope, 'latest')
  assert.equal(latest.day, '2027-01-01')
  assert.equal(vm.runInContext("isHomeworkImage(files[1])", context), true)
  assert.equal(vm.runInContext("isHomeworkImage(files[0])", context), false)
})

test('系统分享只传当前链接，取消不复制，不支持时按复制结果提示', async () => {
  const actions = []
  context.location.href = 'https://example.org/zzm-junior/#homework'
  context.URL = URL
  context.file = { name: 'A + &#1.MP3', subject: '英语' }
  const url = 'https://example.org/zzm-junior/homework/files/' + encodeURIComponent('英语') + '/' + encodeURIComponent(context.file.name)
  context.navigator = {
    share: async data => actions.push(['share', data.title, data.url]),
    clipboard: {writeText: async link => actions.push(['copy', link])}
  }
  context.window.alert = text => actions.push(['alert', text])
  context.window.prompt = (text, value) => actions.push(['prompt', value])
  const share = () => vm.runInContext('shareHomework(file)', context)
  await share()
  assert.deepEqual(actions.pop(), ['share', context.file.name, url])
  context.navigator.share = async () => { throw new DOMException('取消', 'AbortError') }
  await share()
  assert.deepEqual(actions, [])
  delete context.navigator.share
  await share()
  assert.deepEqual(actions.shift(), ['copy', url])
  assert.match(actions.shift()[1], /已复制.*粘贴.*微信/)
  context.navigator.clipboard.writeText = async () => { throw new Error('禁止复制') }
  await share()
  assert.deepEqual(actions, [['prompt', url]])
})

test('没有剪贴板接口时尝试复制，复制被拒时才交给用户手动选择', async () => {
  const actions = []
  context.location.href = 'https://example.org/zzm-junior/#homework'
  context.URL = URL
  context.file = { name: 'A.pdf', subject: '数学' }
  context.navigator = {}
  context.window.alert = text => actions.push(text)
  context.window.prompt = () => actions.push('手动复制')
  const input = {select() { actions.push(this.value) }, remove() {}}
  context.document.createElement = () => input
  context.document.body.append = () => {}
  context.document.execCommand = command => command === 'copy'
  await vm.runInContext('shareHomework(file)', context)
  assert.equal(decodeURIComponent(actions[0]), 'https://example.org/zzm-junior/homework/files/数学/A.pdf')
  assert.match(actions[1], /已复制.*微信/)
  context.document.execCommand = () => false
  await vm.runInContext('shareHomework(file)', context)
  assert.equal(actions.at(-1), '手动复制')
})

test('打印听力仅包含这一条的名称、科目和日期，结束后恢复页面', async () => {
  const body = context.document.body
  const classes = new Set()
  body.classList = {add: key => classes.add(key), remove: key => classes.delete(key)}
  body.append = el => { body.sheet = el }
  context.document.createElement = () => ({
    children: [],
    append(node) { this.children.push(node.textContent) },
    remove() { delete body.sheet }
  })
  context.file = {name: '<听力>.MP3', subject: '英语', updated_at: '2026-12-31T11:22:33', size: 2345}
  let printed
  context.window.print = () => {
    assert.ok(classes.has('printing-homework'))
    printed = body.sheet.children
  }
  await vm.runInContext('printHomework(file)', context)
  assert.deepEqual(printed, ['<听力>.MP3', '英语', '2026-12-31'])
  assert.equal(classes.size, 0)
  assert.equal(body.sheet, undefined)
})

test('列表和打包同时按科目与文件名筛选，保留特殊字符', () => {
  context.files = [
    {name: 'A+B & 1.pdf', subject: '语文'},
    {name: 'a+b & 1.mp3', subject: '英语'},
    {name: 'B.pdf', subject: '英语'}
  ]
  const result = vm.runInContext("homeworkList(files, '英语', '  A+B & 1  ')", context)
  assert.deepEqual(Array.from(result.matches), [context.files[1]])
  const url = new URL(result.zip, 'http://127.0.0.1:18762/zzm-junior/')
  assert.equal(url.pathname, '/zzm-junior/download-zip')
  assert.equal(url.searchParams.get('subject'), '英语')
  assert.equal(url.searchParams.get('q'), 'a+b & 1')
  assert.equal(url.searchParams.get('date'), null)
  assert.equal(vm.runInContext("homeworkList(files, '全部', '').matches.length", context), 3)
  assert.equal(vm.runInContext("homeworkList(files, '数学', '').matches.length", context), 0)
})

test('列表和打包同时按最后更新日期筛选，缺少日期的文件不编造', () => {
  context.files = [
    {name: 'today.pdf', subject: '数学', updated_at: '2026-12-30T15:14:00+08:00'},
    {name: 'older.pdf', subject: '数学', updated_at: '2026-12-28T10:08:00+08:00'},
    {name: 'unknown.pdf', subject: '英语'}
  ]
  const result = vm.runInContext("homeworkList(files, '全部', '', '2026-12-30')", context)
  assert.deepEqual(Array.from(result.matches), [context.files[0]])
  const url = new URL(result.zip, 'http://127.0.0.1:18762/zzm-junior/')
  assert.equal(url.searchParams.get('date'), '2026-12-30')
  assert.equal(vm.runInContext("homeworkList(files, '数学', '', '2026-12-28').matches.length", context), 1)
  assert.equal(vm.runInContext("homeworkList(files, '全部', '', '').matches.length", context), 3)
})

test('本机预览只转发作业接口，隐藏本地路径，拒绝跨站同步', async t => {
  const get = fetch
  const server = http.createServer(require('../tools/preview.cjs'))
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  t.after(() => server.close())
  const requests = []
  t.mock.method(global, 'fetch', async (url, options) => {
    requests.push([String(url), options.method])
    if (url.endsWith('/status')) return Response.json({syncing: false, ok: false, finished_at: '2026-12-31T15:00:00', error: 'private'})
    if (url.endsWith('/sync')) return Response.json({ok:true})
    return Response.json({files: [{name:'a.pdf', subject:'语文', size:1, mtime:'2026-12-31T12:00:00+08:00', updated_at:'2026-12-30T15:14:00+08:00', path:'/private'}], syncing: false, homework_dir: '/private', last_sync: {ok: true, finished_at: '2026-12-30T15:00:00'}})
  })
  const request = (path, options) => get('http://127.0.0.1:' + server.address().port + '/zzm-junior/' + path, options)
  assert.equal((await request('')).status, 200)
  assert.equal((await request('tools/preview.cjs')).status, 404)
  assert.equal((await request('api/sync')).status, 404)
  assert.equal((await request('api/sync', {method:'POST', headers:{origin:'https://example.org'}})).status, 403)
  assert.equal(requests.length, 0)
  const res = await request('api/files')
  assert.equal(res.headers.get('cache-control'), 'no-store')
  const payload = await res.json()
  assert.deepEqual(payload.files, [{name:'a.pdf', subject:'语文', size:1, mtime:'2026-12-31T12:00:00+08:00', updated_at:'2026-12-30T15:14:00+08:00'}])
  assert.equal(payload.last_sync.ok, false, '同步中断时，旧清单里的成功记录不能覆盖更新的失败状态')
  assert.doesNotMatch(JSON.stringify(payload), /private/)
  assert.deepEqual(requests, [['http://127.0.0.1:8765/api/files', 'GET'], ['http://127.0.0.1:8765/api/status', 'GET']])
  const origin = 'http://127.0.0.1:' + server.address().port
  assert.equal((await request('api/sync', {method:'POST', headers:{origin}})).status, 403)
  const sync = await request('api/sync', {method:'POST', headers:{origin, 'X-Homework':'sync'}})
  assert.deepEqual(await sync.json(), {ok:true})
  assert.deepEqual(requests.slice(2), [['http://127.0.0.1:8765/api/sync', 'POST']])
})

test('公开作业清单可下载，且不含本地路径或学生姓名', () => {
  const catalog = JSON.parse(fs.readFileSync(require.resolve('../docs/homework/files.json'), 'utf8'))
  assert.ok(catalog.files.length >= 70)
  assert.equal(catalog.files.length, Object.values(catalog.counts).reduce((sum, n) => sum + n, 0))
  assert.doesNotMatch(JSON.stringify(catalog), /\/Users\/|张梓萌|homework_dir/)
  for (const file of catalog.files) {
    const published = require('node:path').join(__dirname, '..', 'docs', 'homework', 'files', file.subject, file.name)
    assert.ok(fs.lstatSync(published).isFile(), published)
    assert.equal(fs.statSync(published).size, file.size)
  }
  const poetry = require('node:path').join(__dirname, '..', 'docs', 'homework', 'files', '语文', '“奋斗的历程”诗歌集（预备2班）.pdf')
  assert.equal(fs.existsSync(poetry), false)
})
