const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')

const root = path.join(__dirname, '..', 'docs')
function read(name, variable) {
  return vm.runInNewContext(fs.readFileSync(path.join(root, name), 'utf8') + '\n' + variable)
}
const papers = read('papers.js', 'papers')
const topics = read('practice.js', 'topics')
const {groups, workbook} = read('workbook.js', ';({groups, workbook})')
const subjects = vm.runInNewContext(
  ['papers.js','practice.js','workbook.js','subjects.js'].map(name => fs.readFileSync(path.join(root, name), 'utf8')).join('\n') + '\nsubjects'
)
const count = {s01:26, s02:29, s03:27, s04:29, s05:27, s07:27, s08:27, s09:28, s10:28, w07:26, mid:28}

for (const p of papers) {
  test(p.id + ' 每道题都能回到题纸和作答', () => {
    const end = Math.max(...p.pages.flatMap(page => Object.keys(page.points).filter(q => q !== '附').map(Number)))
    if (count[p.id]) assert.equal(end, count[p.id])
    for (let q = 1; q <= end; q++) {
      const matches = p.pages.filter(pg => pg.points[q])
      for (const kind of ['题纸', '答题卡']) {
        assert.ok(matches.some(pg => pg.kind === kind || pg.kind === '题答同页'), p.id + ' 第' + q + '题 ' + kind)
      }
    }
    if (p.id === 's04') assert.equal(p.pages.filter(pg => pg.kind === '题纸' && pg.points[26]).length, 2)
    for (const pg of p.pages) {
      for (const [x, y] of Object.values(pg.points)) assert.ok(x > 0 && x <= 100 && y > 0 && y <= 100)
    }
    for (const n of p.notes) assert.ok(p.pages.some(pg => pg.points[n.q]))
  })
}

test('原有测验不丢失，专题、原题与练习相互关联', () => {
  const ids = new Set(papers.map(p => p.id))
  for (const id of Object.keys(count)) assert.ok(ids.has(id))
  assert.equal(ids.size, papers.length)
  assert.equal(new Set(topics.map(t => t.id)).size, topics.length)
  for (const p of papers) {
    assert.match(p.id, /^[a-z][a-z0-9]+$/)
    assert.ok(p.notes.length && p.summary && p.gap)
    assert.equal(new Set(p.notes.map(n => n.q)).size, p.notes.length)
    for (const n of p.notes) {
      assert.ok(n.seen && n.analysis && n.title && topics.some(t => t.id === n.topic))
    }
  }
  for (const t of topics) {
    assert.ok(papers.some(p => p.notes.some(n => n.topic === t.id)))
    assert.ok(t.drills.length)
    for (const [question, answer, steps] of t.drills) assert.ok(question && answer && steps.length >= 2)
  }
  assert.doesNotMatch(JSON.stringify([papers,topics]), /[<>]|https?:|file:|\/Users\/|[\w.-]+@[\w.-]+/)
})

test('周末练习 07 第 23 题保留两处读数，不增加首批测验的抄式与计算复核卷数', () => {
  const context = vm.createContext({
    papers: papers.filter(p => Object.hasOwn(count, p.id)), topics, groups, workbook,
    subjects: subjects.map(s => s.id === 'math' ? { ...s, papers: papers.filter(p => Object.hasOwn(count, p.id)) } : s),
    location: {hash: '#topic/check'},
    document: {querySelector: () => ({querySelector: () => ({}), focus() {}, replaceChildren() {}}), querySelectorAll: () => [], body: {dataset: {}}},
    window: {addEventListener() {}, scrollTo() {}}
  })
  vm.runInContext(fs.readFileSync(path.join(root, 'app.js'), 'utf8'), context)
  assert.equal(vm.runInContext("frequency(topic('check'))", context), 3)
  const bowl = papers.find(p => p.id === 'w07').notes.find(n => n.q === 23)
  assert.equal(bowl.topic, 'check')
  assert.equal(bowl.state, '待核实')
  assert.match(bowl.seen, /21\.6.*27\.6.*勾/)
  assert.match(bowl.analysis, /27\.6/)
})

test('科目目录只把已核对的数学材料标为可回看', () => {
  assert.equal(subjects.map(s => s.id).join(','), 'math,physics,chemistry')
  assert.equal(subjects[0].ready, true)
  assert.equal(subjects[0].papers.length, 11)
  for (const subject of subjects.slice(1)) {
    assert.equal(subject.ready, false)
    assert.equal(subject.papers.length + subject.topics.length + subject.workbook.length + subject.books.length, 0)
  }
  assert.doesNotMatch(JSON.stringify(subjects.map(({papers, topics, groups, workbook, books, ...meta}) => meta)), /[<>]|https?:|file:|\/Users\/|[\w.-]+@[\w.-]+|张梓萌/)
})

test('错题集索引可回到原卷，重练只收录有错答或未完成记录的题目', () => {
  assert.equal(groups.length, 73)
  assert.equal(new Set(groups.map(g => g.id + '/' + g.q)).size, groups.length)
  for (const g of groups) {
    const p = papers.find(p => p.id === g.id)
    assert.ok(p.pages.some(pg => pg.points[g.q]))
    assert.ok(g.title && g.pages && g.solution)
  }
  assert.equal(workbook.length, 8)
  const selected = new Set()
  for (const [i, sheet] of workbook.entries()) {
    assert.equal(sheet.items.length, 3)
    for (const [group, prompt, answer, steps] of sheet.items) {
      const g = groups[group - 1]
      const n = papers.find(p => p.id === g.id).notes.find(n => n.q === g.q)
      assert.equal(n.state, i < 6 ? '错答' : i === 6 ? '卡上留空' : '部分作答')
      assert.ok(prompt && answer && steps.length === 3)
      selected.add(group)
    }
  }
  assert.equal(selected.size, 24)
  assert.doesNotMatch(JSON.stringify([groups, workbook]), /[<>]|https?:|file:|\/Users\/|[\w.-]+@[\w.-]+/)
})

test('两份公开 PDF 与逐页核对过的练习册、核对册一致', () => {
  const approved = {
    'student.pdf': 'c10e5a64e33384c7094185244350dad7336d84cc79e59d699a9c6165e318c053',
    'parent.pdf': 'fe5778ab4eed98b173df2124b5150f6d7a6c2f519085e831e9643ba78733421b'
  }
  for (const [name, digest] of Object.entries(approved)) {
    const file = path.join(root, name)
    assert.ok(fs.lstatSync(file).isFile())
    assert.equal(require('node:crypto').createHash('sha256').update(fs.readFileSync(file)).digest('hex'), digest)
  }
})

test('发布目录白名单与脱敏图引用完全一致，不含原件、旁路图片或额外数据块', () => {
  assert.deepEqual(fs.readdirSync(root).sort(), ['.nojekyll','app.js','homework','index.html','mark.svg','pages','papers.js','parent.pdf','practice.js','student.pdf','style.css','subjects.js','workbook.js'])
  const pages = path.join(root, 'pages')
  const files = Array.from(papers.flatMap(p => p.pages.map((pg,i) => p.id + '-' + (i+1) + '.webp')))
  assert.deepEqual(fs.readdirSync(pages).sort(), files.sort())
  for (const name of files) {
    const file = path.join(pages, name)
    assert.ok(fs.lstatSync(file).isFile())
    const buf = fs.readFileSync(file)
    assert.equal(buf.toString('ascii',0,4), 'RIFF', name)
    assert.equal(buf.readUInt32LE(4)+8, buf.length, name)
    assert.equal(buf.toString('ascii',8,16), 'WEBPVP8 ', name)
    const size = buf.readUInt32LE(16)
    assert.equal(20+size+(size%2), buf.length, name)
    if (size%2) assert.equal(buf.at(-1), 0, name)
  }
})
