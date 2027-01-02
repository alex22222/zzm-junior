const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const crypto = require('node:crypto')

const root = path.join(__dirname, '..')
const read = (...parts) => fs.readFileSync(path.join(root, ...parts))
const hash = buf => crypto.createHash('sha256').update(buf).digest('hex')
const sharedData = ['papers.js', 'practice.js', 'workbook.js', 'subjects.js']
const sharedAssets = ['mark.svg', 'student.pdf', 'parent.pdf']
const publish = ['.nojekyll', 'app.js', 'homework', 'index.html', 'mark.svg', 'pages', 'papers.js', 'parent.pdf', 'practice.js', 'student.pdf', 'style.css', 'subjects.js', 'workbook.js']

test('生产部署只接受主目录 main，并拒绝隔离工作区', () => {
  const script = fs.readFileSync(path.join(root, 'tools', 'assert_release_source.py'), 'utf8')
  const deploy = fs.readFileSync(path.join(root, 'tools', 'deploy_edgeone.py'), 'utf8')
  assert.match(script, /\/Users\/henry\/projects\/zzm-junior/)
  assert.match(script, /origin\/main/)
  assert.match(deploy, /assert_release_source\.py/)
})

test('仓库按共用内容、PC 版和小程序分开', () => {
  for (const name of ['shared', 'pc', 'miniprogram', 'docs', 'tools', 'test']) {
    assert.ok(fs.statSync(path.join(root, name)).isDirectory(), name)
  }
  assert.ok(fs.existsSync(path.join(root, 'pc', 'index.html')))
  assert.ok(fs.existsSync(path.join(root, 'miniprogram', 'app.json')))
  assert.ok(fs.existsSync(path.join(root, 'shared', 'papers.js')))
})

test('PC 源码、发布目录与共用内容保持一致', () => {
  for (const name of sharedData.concat(sharedAssets)) {
    assert.equal(hash(read('shared', name)), hash(read('pc', name)), name)
    assert.equal(hash(read('pc', name)), hash(read('docs', name)), name)
  }
  const pages = fs.readdirSync(path.join(root, 'shared', 'pages')).sort()
  assert.deepEqual(fs.readdirSync(path.join(root, 'pc', 'pages')).sort(), pages)
  assert.deepEqual(fs.readdirSync(path.join(root, 'docs', 'pages')).sort(), pages)
  for (const name of pages) {
    assert.equal(hash(read('shared', 'pages', name)), hash(read('docs', 'pages', name)), name)
  }
  assert.deepEqual(fs.readdirSync(path.join(root, 'docs')).sort(), publish)
  for (const name of ['app.js', 'index.html', 'style.css']) {
    assert.equal(hash(read('pc', name)), hash(read('docs', name)), name)
  }
})

test('小程序数据与共用记录一致，且不含 WebP 或 PDF', () => {
  const papers = vm.runInNewContext(read('shared', 'papers.js').toString() + '\npapers')
  const mpPapers = require(path.join(root, 'miniprogram', 'data', 'papers.js')).papers
  const mpTopics = require(path.join(root, 'miniprogram', 'data', 'practice.js')).topics
  const mpWorkbook = require(path.join(root, 'miniprogram', 'data', 'workbook.js'))
  const mpSubjects = require(path.join(root, 'miniprogram', 'data', 'subjects.js')).subjects
  assert.equal(JSON.stringify(mpPapers), JSON.stringify(papers))
  assert.equal(mpTopics.length, 8)
  assert.equal(mpWorkbook.groups.length, 73)
  assert.equal(mpSubjects[0].papers.length, papers.length)
  const walk = dir => fs.readdirSync(dir, {withFileTypes: true}).flatMap(entry => {
    const file = path.join(dir, entry.name)
    return entry.isDirectory() ? walk(file) : [file]
  })
  for (const file of walk(path.join(root, 'miniprogram'))) {
    assert.doesNotMatch(file, /\.(webp|pdf)$/i)
  }
  for (const paper of papers) {
    paper.pages.forEach((_, i) => {
      const image = path.join(root, 'miniprogram', 'pkg-' + paper.id, 'images', paper.id + '-' + (i + 1) + '.jpg')
      assert.ok(fs.lstatSync(image).isFile(), image)
    })
  }
  for (const [name, count] of [['student', 8], ['parent', 9]]) {
    for (let i = 1; i <= count; i++) {
      assert.ok(fs.lstatSync(path.join(root, 'miniprogram', 'pkg-' + name, 'images', name + '-' + i + '.jpg')).isFile())
    }
  }
})
