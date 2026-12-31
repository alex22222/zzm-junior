const { math, notesOf, topicOf, questionLabel, badgeClass, paperUrl } = require('../../utils/review')

const filters = {
  全部: () => true,
  本册: row => row.sheet,
  错答: row => row.state === '错答',
  待补: row => ['卡上留空', '部分作答'].includes(row.state),
  待核实: row => row.state === '待核实',
  正例: row => row.state === '正例',
  仅旧册: row => row.state === '仅旧册'
}

function buildRows() {
  const records = new Map(notesOf(math).map(note => [note.paper.id + '/' + note.q, note]))
  const rows = math.groups.map((group, index) => {
    const key = group.id + '/' + group.q
    const note = records.get(key)
    records.delete(key)
    const sheet = math.workbook.findIndex(item => item.items.some(([gid]) => gid === index + 1))
    return {
      id: group.id,
      q: group.q,
      title: group.title,
      paperTitle: math.papers.find(paper => paper.id === group.id).title,
      group: String(index + 1).padStart(2, '0'),
      pages: group.pages,
      solution: group.solution,
      sheet: sheet + 1,
      state: note ? note.state : '仅旧册',
      topic: note ? note.topic : '',
      topicName: note ? (topicOf(math, note.topic) || {}).name || '' : ''
    }
  })
  records.forEach(note => {
    rows.push({
      id: note.paper.id,
      q: note.q,
      title: note.title,
      paperTitle: note.paper.title,
      group: '',
      pages: '',
      solution: '',
      sheet: 0,
      state: note.state,
      topic: note.topic,
      topicName: (topicOf(math, note.topic) || {}).name || ''
    })
  })
  return rows.map(row => ({
    ...row,
    badge: badgeClass(row.state),
    label: row.paperTitle + ' · ' + questionLabel(row.q)
  }))
}

Page({
  data: {
    keyword: '',
    paperIndex: 0,
    stateIndex: 0,
    papers: ['全部测验'],
    states: Object.keys(filters),
    matches: [],
    summary: ''
  },
  onLoad() {
    this.rows = buildRows()
    this.setData({
      papers: ['全部测验'].concat(math.papers.map(paper => paper.title)),
      paperIds: [''].concat(math.papers.map(paper => paper.id))
    })
    this.apply()
  },
  onKeyword(e) {
    this.setData({ keyword: e.detail.value })
    this.apply()
  },
  onPaper(e) {
    this.setData({ paperIndex: Number(e.detail.value) })
    this.apply()
  },
  onState(e) {
    this.setData({ stateIndex: Number(e.detail.value) })
    this.apply()
  },
  apply() {
    const paperId = (this.data.paperIds || [''])[this.data.paperIndex] || ''
    const state = this.data.states[this.data.stateIndex]
    const term = (this.data.keyword || '').replace(/\s/g, '')
    const matches = this.rows.filter(row => {
      const text = [row.paperTitle, questionLabel(row.q), row.title, row.topicName, row.group ? '旧册' + row.group + '组' : ''].join('').replace(/\s/g, '')
      return (!paperId || row.id === paperId) && filters[state](row) && text.includes(term)
    })
    this.setData({
      matches,
      summary: matches.length ? '找到 ' + matches.length + ' 条记录' : '没有匹配的题目，试试其他关键词或筛选条件。'
    })
  },
  openPaper(e) {
    wx.navigateTo({ url: paperUrl(e.currentTarget.dataset.id, e.currentTarget.dataset.q) })
  },
  openSheet(e) {
    wx.navigateTo({ url: '/pages/sheet/sheet?page=' + e.currentTarget.dataset.page })
  },
  openDrill(e) {
    wx.navigateTo({ url: '/pages/drill/drill?id=' + e.currentTarget.dataset.id })
  }
})
