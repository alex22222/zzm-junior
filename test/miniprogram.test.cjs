const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')

const root = path.join(__dirname, '..')
const homework = require(path.join(root, 'miniprogram', 'utils', 'homework.js'))
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'docs', 'homework', 'files.json'), 'utf8'))

test('小程序绑定已注册的 A 空间打卡 AppID，作业走备案域名', () => {
  const config = JSON.parse(fs.readFileSync(path.join(root, 'miniprogram', 'project.config.json'), 'utf8'))
  const app = fs.readFileSync(path.join(root, 'miniprogram', 'app.js'), 'utf8')
  const appJson = JSON.parse(fs.readFileSync(path.join(root, 'miniprogram', 'app.json'), 'utf8'))
  assert.equal(config.appid, 'wxa3591edcdc8d4551')
  assert.match(app, /homeworkBase: 'https:\/\/learn\.spaceflag\.site'/)
  assert.match(app, /onPageNotFound/)
  assert.equal(appJson.window.navigationBarTitleText, '我的DTC')
  assert.equal(appJson.pages[0], 'pages/homework/homework')
  assert.equal(appJson.tabBar.list[0].pagePath, 'pages/homework/homework')
  assert.equal(appJson.tabBar.list.some(item => item.text === '总览'), false)
  const mathWxml = fs.readFileSync(path.join(root, 'miniprogram', 'pages', 'math', 'math.wxml'), 'utf8')
  const mathJson = JSON.parse(fs.readFileSync(path.join(root, 'miniprogram', 'pages', 'math', 'math.json'), 'utf8'))
  assert.equal(mathWxml.includes('总览') || mathWxml.includes('总揽'), false)
  assert.equal(mathJson.navigationBarTitleText, '数学回看')
  assert.match(mathWxml, /数学回看/)
  assert.match(app, /pages\/homework\/homework/)
  assert.ok(appJson.pages.includes('pages/about/about'))
  assert.equal(appJson.pages.includes('pages/web/web'), false)
  const about = fs.readFileSync(path.join(root, 'miniprogram', 'pages', 'about', 'about.js'), 'utf8')
  const aboutWxml = fs.readFileSync(path.join(root, 'miniprogram', 'pages', 'about', 'about.wxml'), 'utf8')
  const homeworkJs = fs.readFileSync(path.join(root, 'miniprogram', 'pages', 'homework', 'homework.js'), 'utf8')
  const homeworkWxml = fs.readFileSync(path.join(root, 'miniprogram', 'pages', 'homework', 'homework.wxml'), 'utf8')
  const homeJson = JSON.parse(fs.readFileSync(path.join(root, 'miniprogram', 'pages', 'home', 'home.json'), 'utf8'))
  assert.equal(about.includes('web-view') || about.includes('pages/web/web'), false)
  assert.equal(homeworkJs.includes('pages/web/web'), false)
  assert.match(homeworkJs, /copyPublicUrl/)
  assert.match(aboutWxml, /我的DTC/)
  assert.equal(homeJson.navigationBarTitleText, '我的DTC')
  assert.match(homeworkWxml, /请打开手机侧面的静音键/)
  for (const action of ['shareFile', 'printFile']) {
    assert.match(homeworkWxml, new RegExp('<button[^>]*catchtap="' + action + '"'))
  }
  for (const list of ['latestFiles', 'latestPhotos', 'shown']) {
    assert.match(homeworkWxml, new RegExp('fileActions.*' + list))
  }
  assert.match(homeworkWxml, /转发微信/)
  assert.match(homeworkWxml, /人工补传/)
  assert.match(homeworkJs, /pages\/manual-upload\/manual-upload/)
  assert.ok(appJson.pages.includes('pages/manual-upload/manual-upload'))
  assert.match(homeworkJs, /请打开手机静音键/)
  assert.match(app, /obeyMuteSwitch:\s*false/)
  assert.match(app, /speakerOn:\s*true/)
  assert.match(homeworkJs, /setInnerAudioOption/)
  assert.match(homeworkJs, /speakerOn:\s*true/)
  assert.match(homeworkJs, /USER_DATA_PATH/)
  assert.match(homeworkJs, /onPlay/)
  assert.equal(homeworkJs.includes('audio.src = res.tempFilePath'), false)
  assert.equal(app.includes('mixWithOther'), false)
  assert.equal(homeworkJs.includes('mixWithOther'), false)
})

test('小程序作业筛选、日期和文件类型与公开清单一致', () => {
  const files = catalog.files
  assert.equal(homework.filterFiles(files, '全部', '', '').length, files.length)
  assert.equal(homework.filterFiles(files, '英语', '', '').every(file => file.subject === '英语'), true)
  const day = homework.dayOf(files[0])
  assert.ok(homework.filterFiles(files, '全部', '', day).every(file => homework.dayOf(file) === day))
  assert.equal(homework.kindOf('综合练习1.mp3'), 'audio')
  assert.equal(homework.kindOf('综合练习5听力.MP3'), 'audio')
  assert.equal(homework.kindOf('童年人物关系图谱(1).html'), 'html')
  assert.equal(homework.kindOf('六上数学期末计算通关卷.pdf'), 'document')
  assert.equal(homework.kindOf('作业照片.JPG'), 'image')
  assert.equal(homework.actionLabel('audio'), '播放')
  assert.equal(homework.actionLabel('html'), '复制链接')
  assert.equal(homework.actionLabel('image'), '查看')
  assert.equal(homework.actionLabel('document'), '打印')
  const latestToday = homework.latestHomework([
    {name: 'today.pdf', updated_at: '2027-01-01T09:00:00+08:00'},
    {name: 'older.pdf', updated_at: '2026-12-31T10:47:00+08:00'}
  ], '2027-01-01')
  assert.equal(latestToday.scope, 'today')
  assert.equal(latestToday.files.length, 1)
  const latestFallback = homework.latestHomework([
    {name: 'today.pdf', updated_at: '2027-01-01T09:00:00+08:00'},
    {name: 'older.pdf', updated_at: '2026-12-31T10:47:00+08:00'}
  ], '2027-01-02')
  assert.equal(latestFallback.scope, 'latest')
  assert.equal(latestFallback.day, '2027-01-01')
  const homeworkWxml = fs.readFileSync(path.join(root, 'miniprogram', 'pages', 'homework', 'homework.wxml'), 'utf8')
  const homeworkPageJs = fs.readFileSync(path.join(root, 'miniprogram', 'pages', 'homework', 'homework.js'), 'utf8')
  const homeJs = fs.readFileSync(path.join(root, 'miniprogram', 'pages', 'home', 'home.js'), 'utf8')
  assert.match(homeworkWxml, /latestTitle/)
  assert.match(homeworkPageJs, /latestHomework/)
  assert.match(homeJs, /pages\/homework\/homework/)
  assert.equal(homeworkPageJs.includes('尚未收录测验'), false)
  const tabs = homework.subjectTabs(files, '全部')
  assert.equal(tabs.some(tab => tab.name === '未分类'), catalog.counts['未分类'] > 0)
  assert.match(homework.fileUrl('https://learn.spaceflag.site/homework', files[0]), /^https:\/\/learn\.spaceflag\.site\/homework\/files\//)
})

test('小程序卷面包都带整卷索引', () => {
  const papers = require(path.join(root, 'miniprogram', 'data', 'papers.js')).papers
  for (const paper of papers) {
    const wxml = fs.readFileSync(path.join(root, 'miniprogram', 'pkg-' + paper.id, 'pages', 'paper', 'paper.wxml'), 'utf8')
    const js = fs.readFileSync(path.join(root, 'miniprogram', 'pkg-' + paper.id, 'pages', 'paper', 'paper.js'), 'utf8')
    assert.match(wxml, /整卷索引/)
    assert.match(js, /openDirectory/)
  }
})

function audioPage() {
  let definition
  const requests = []
  const players = []
  const wx = {
    env: { USER_DATA_PATH: '/tmp' },
    setInnerAudioOption(options) { options.complete() },
    showToast() {},
    showLoading() {},
    hideLoading() {},
    downloadFile(options) { requests.push(options) },
    getFileSystemManager() {
      return { copyFile(options) { options.success() } }
    },
    createInnerAudioContext() {
      const callbacks = {}
      const player = {
        callbacks,
        playCount: 0,
        onPlay(fn) { callbacks.play = fn },
        onEnded(fn) { callbacks.ended = fn },
        onError(fn) { callbacks.error = fn },
        play() { this.playCount++; callbacks.play() },
        stop() {},
        destroy() {}
      }
      players.push(player)
      return player
    }
  }
  vm.runInNewContext(fs.readFileSync(path.join(root, 'miniprogram', 'pages', 'homework', 'homework.js'), 'utf8'), {
    wx,
    require(id) { return id === '../../utils/homework' ? homework : require(id) },
    Page(value) { definition = value },
    getApp() { return { globalData: { homeworkBase: 'https://learn.spaceflag.site/homework', homeworkSubject: '' } } }
  })
  const page = {
    ...definition,
    data: JSON.parse(JSON.stringify(definition.data)),
    setData(update) { Object.assign(this.data, update) }
  }
  return { page, requests, players, wx }
}

const audioA = { name: 'A.mp3', subject: '英语', kind: 'audio' }
const audioB = { name: 'B.mp3', subject: '英语', kind: 'audio' }

function homeworkPage() {
  const result = audioPage()
  const day = '2026-12-31T10:47:00+08:00'
  const files = [
    { name: 'A + B.pdf', subject: '数学', updated_at: day },
    { name: '听力.MP3', subject: '英语', updated_at: day },
    { name: '照片.JPG', subject: '语文', updated_at: day },
    { name: '昨天.docx', subject: '数学', updated_at: '2026-12-30T10:47:00+08:00' }
  ]
  result.wx.request = options => options.success({ statusCode: 200, data: { files, published_at: day } })
  result.page.load()
  result.page.onKeyword({ detail: { value: '昨天' } })
  return result
}

const tap = (list, index) => ({ currentTarget: { dataset: { list, index } } })

test('转发按点击的列表和行下载文件，不打开文档或播放，失败不转发', () => {
  const { page, wx, requests, players } = homeworkPage()
  const shared = []
  wx.shareFileMessage = options => shared.push([options.fileName, options.filePath])
  wx.showShareImageMenu = options => shared.push(['图片', options.path])
  assert.equal(requests.length, 0)
  page.shareFile(tap('latestFiles', 0))
  page.shareFile(tap('latestFiles', 1))
  page.shareFile(tap('latestPhotos', 0))
  page.shareFile(tap('shown', 0))
  page.shareFile(tap('shown', 0))
  assert.equal(shared.length, 0)
  for (const [index, file] of page.data.files.entries()) {
    assert.equal(requests[index].url, homework.fileUrl('https://learn.spaceflag.site/homework', file))
    requests[index].success({ statusCode: 200, tempFilePath: '/tmp/' + index })
  }
  requests[4].success({ statusCode: 404 })
  assert.deepEqual(shared, [['A + B.pdf', '/tmp/0'], ['听力.MP3', '/tmp/1'], ['图片', '/tmp/2'], ['昨天.docx', '/tmp/3']])
  assert.equal(players.length, 0)
})

test('打印只打开所选文档的微信菜单，听力与照片生成单页 PDF', () => {
  const { page, wx, requests, players } = homeworkPage()
  const opened = []
  const text = []
  const images = []
  wx.openDocument = options => opened.push([options.fileType, options.filePath, options.showMenu])
  wx.createOffscreenCanvas = ({ width, height }) => ({
    width, height,
    createImage() { return { width: 800, height: 600, set src(path) { images.push(path); this.onload() } } },
    getContext() {
      return {
        fillRect() {}, drawImage() {},
        fillText(line) { text.push(line) },
        measureText(line) { return { width: line.length * 30 } },
        getImageData(x, y, w, h) { return { data: new Uint8ClampedArray(w * h * 4) } }
      }
    }
  })
  wx.getFileSystemManager = () => ({
    writeFile({ filePath, data, success }) {
      const pdf = Buffer.from(data).toString('latin1')
      assert.match(pdf.slice(0, 200), /^%PDF-[\s\S]*\/Count 1\b/)
      const [, offset] = pdf.slice(-60).match(/startxref\n(\d+)\n%%EOF/)
      assert.equal(pdf.slice(+offset, +offset + 4), 'xref')
      success()
    }
  })
  page.printFile(tap('shown', 0))
  requests[0].success({ statusCode: 200, tempFilePath: '/tmp/昨天' })
  page.printFile(tap('latestFiles', 1))
  assert.equal(requests.length, 1)
  assert.equal(players.length, 0)
  assert.deepEqual(text, ['听力.MP3', '英语', '2026-12-31'])
  page.printFile(tap('latestPhotos', 0))
  requests[1].success({ statusCode: 200, tempFilePath: '/tmp/照片' })
  assert.deepEqual(images, ['/tmp/照片'])
  assert.equal(opened.length, 3)
  assert.deepEqual(opened[0], ['docx', '/tmp/昨天', true])
  for (const [type, path, menu] of opened.slice(1)) {
    assert.equal(type, 'pdf')
    assert.match(path, /\.pdf$/)
    assert.equal(menu, true)
  }
})

test('较慢的旧听力下载不会覆盖最后选择的听力', () => {
  const { page, requests } = audioPage()
  page.playAudio(audioA)
  page.playAudio(audioB)
  requests[1].success({ statusCode: 200, tempFilePath: '/tmp/b' })
  requests[0].success({ statusCode: 200, tempFilePath: '/tmp/a' })
  assert.equal(page.data.playing, 'B.mp3')
})

for (const lifecycle of ['onHide', 'onUnload']) {
  test('加载听力时 ' + lifecycle + ' 不会在回调后恢复播放', () => {
    const { page, requests, players } = audioPage()
    page.playAudio(audioA)
    page[lifecycle]()
    requests[0].success({ statusCode: 200, tempFilePath: '/tmp/a' })
    assert.equal(page.data.playing, '')
    assert.equal(players.length, 0)
  })
}
