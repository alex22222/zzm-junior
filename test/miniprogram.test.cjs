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
  assert.match(app, /https:\/\/learn\.spaceflag\.site\/homework/)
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
  return { page, requests, players }
}

const audioA = { name: 'A.mp3', subject: '英语', kind: 'audio' }
const audioB = { name: 'B.mp3', subject: '英语', kind: 'audio' }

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
