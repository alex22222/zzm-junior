const { subjects, math, stats, frequency, paperUrl } = require('../../utils/review')
const { publishedLabel } = require('../../utils/homework')

Page({
  data: {
    subjects: [],
    mathStats: {},
    topWhy: '',
    drillCount: 0,
    freq: 0,
    homeworkStatus: '正在读取公开作业…',
    homeworkCount: 0,
    chineseCount: 0,
    mathCount: 0,
    englishCount: 0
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
    this.loadHomework()
  },
  loadHomework() {
    wx.request({
      url: getApp().globalData.homeworkBase + '/files.json',
      timeout: 12000,
      success: res => {
        if (res.statusCode !== 200 || !res.data || !Array.isArray(res.data.files)) {
          this.setData({ homeworkStatus: '暂时无法读取公开作业' })
          return
        }
        const counts = res.data.counts || {}
        this.setData({
          homeworkStatus: publishedLabel(res.data),
          homeworkCount: res.data.files.length,
          chineseCount: counts['语文'] || 0,
          mathCount: counts['数学'] || 0,
          englishCount: counts['英语'] || 0
        })
      },
      fail: () => this.setData({ homeworkStatus: '暂时无法读取公开作业' })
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
  openHomework(e) {
    const subject = e.currentTarget.dataset.subject || ''
    getApp().globalData.homeworkSubject = subject
    wx.switchTab({ url: '/pages/homework/homework' })
  },
  openAbout() {
    wx.navigateTo({ url: '/pages/about/about' })
  },
  openSignPaper() {
    wx.navigateTo({ url: paperUrl('s04', 20) })
  }
})
