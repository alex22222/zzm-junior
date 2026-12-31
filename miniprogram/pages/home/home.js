const { subjects, math, stats, frequency, paperUrl } = require('../../utils/review')

Page({
  data: {
    subjects: [],
    mathStats: {},
    topWhy: '',
    drillCount: 0,
    freq: 0
  },
  onShow() {
    const top = math.topics[0]
    this.setData({
      subjects: subjects.map(subject => {
        const n = stats(subject)
        return {
          ...subject,
          summary: subject.ready ? n.papers + ' 份测验 · ' + n.notes + ' 条复盘' : '尚未收录测验'
        }
      }),
      mathStats: stats(math),
      topWhy: top.why,
      drillCount: top.drills.length,
      freq: frequency(math, top)
    })
  },
  openSubject(e) {
    const id = e.currentTarget.dataset.id
    if (id === 'math') {
      wx.switchTab({ url: '/pages/math/math' })
      return
    }
    wx.navigateTo({ url: '/pages/subject/subject?id=' + id })
  },
  go(e) {
    wx.navigateTo({ url: e.currentTarget.dataset.url })
  },
  openSignPaper() {
    wx.navigateTo({ url: paperUrl('s04', 20) })
  }
})
