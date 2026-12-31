const { math, paperUrl, questionLabel } = require('../../utils/review')

Page({
  data: { page: 1, total: 0, sheet: null, items: [] },
  onLoad(query) {
    this.loadPage(Number(query.page) || 1)
  },
  loadPage(page) {
    const sheet = math.workbook[page - 1]
    if (!sheet) return
    const items = sheet.items.map((item, index) => {
      const group = math.groups[item[0] - 1]
      const paper = math.papers.find(row => row.id === group.id)
      return {
        index,
        seq: String((page - 1) * 3 + index + 1).padStart(2, '0'),
        prompt: item[1],
        answer: item[2],
        steps: item[3],
        open: false,
        paperId: paper.id,
        q: group.q,
        source: paper.title + ' · ' + questionLabel(group.q)
      }
    })
    this.setData({ page, total: math.workbook.length, sheet, items })
    wx.setNavigationBarTitle({ title: '重练第 ' + page + ' 页' })
  },
  toggle(e) {
    const index = e.currentTarget.dataset.index
    this.setData({ ['items[' + index + '].open']: !this.data.items[index].open })
  },
  openPaper(e) {
    wx.navigateTo({ url: paperUrl(e.currentTarget.dataset.id, e.currentTarget.dataset.q) })
  },
  prev() {
    if (this.data.page > 1) this.loadPage(this.data.page - 1)
  },
  next() {
    if (this.data.page < this.data.total) this.loadPage(this.data.page + 1)
  }
})
