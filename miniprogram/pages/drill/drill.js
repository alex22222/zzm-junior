const { math, topicOf } = require('../../utils/review')

Page({
  data: { topic: null, drills: [] },
  onLoad(query) {
    const topic = topicOf(math, query.id || 'sign')
    if (!topic) return
    this.setData({
      topic,
      drills: topic.drills.map((item, index) => ({
        index,
        seq: String(index + 1).padStart(2, '0'),
        total: String(topic.drills.length).padStart(2, '0'),
        prompt: item[0],
        answer: item[1],
        steps: item[2],
        open: false
      }))
    })
    wx.setNavigationBarTitle({ title: topic.name })
  },
  toggle(e) {
    const index = e.currentTarget.dataset.index
    const key = 'drills[' + index + '].open'
    this.setData({ [key]: !this.data.drills[index].open })
  },
  openTopic() {
    wx.navigateTo({ url: '/pages/topic/topic?id=' + this.data.topic.id })
  },
  openPractice() {
    wx.navigateTo({ url: '/pages/practice/practice' })
  }
})
