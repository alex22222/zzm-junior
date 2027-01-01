const { math, stats, frequency, paperUrl, questionLabel } = require('../../utils/review')

Page({
  data: { stats: {}, top: {}, freq: 0, topics: [], papers: [] },
  onShow() {
    const top = math.topics[0]
    this.setData({
      stats: stats(math),
      top,
      freq: frequency(math, top),
      topics: math.topics.slice(1, 4).map((topic, index) => ({
        ...topic,
        seq: String(index + 2).padStart(2, '0'),
        info: frequency(math, topic) > 1 ? '跨 ' + frequency(math, topic) + ' 份卷' : '单卷观察'
      })),
      papers: math.papers.map(paper => ({
        id: paper.id,
        title: paper.title,
        q: paper.notes[0].q,
        label: questionLabel(paper.notes[0].q)
      }))
    })
  },
  go(e) {
    const url = e.currentTarget.dataset.url
    if (url === '/pages/workbook/workbook') {
      wx.switchTab({ url })
      return
    }
    wx.navigateTo({ url })
  },
  openPaper(e) {
    wx.navigateTo({ url: paperUrl(e.currentTarget.dataset.id, e.currentTarget.dataset.q) })
  },
  openSign() {
    wx.navigateTo({ url: paperUrl('s04', 20) })
  },
  openHomework() {
    getApp().globalData.homeworkSubject = '数学'
    wx.switchTab({ url: '/pages/homework/homework' })
  }
})
