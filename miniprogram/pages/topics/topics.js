const { math, frequency } = require('../../utils/review')

Page({
  data: { topics: [] },
  onLoad() {
    this.setData({
      topics: math.topics.map((topic, index) => ({
        id: topic.id,
        name: topic.name,
        label: topic.label,
        seq: String(index + 1).padStart(2, '0'),
        info: frequency(math, topic) > 1 ? '跨 ' + frequency(math, topic) + ' 份卷' : '单卷观察'
      }))
    })
  },
  open(e) {
    wx.navigateTo({ url: '/pages/topic/topic?id=' + e.currentTarget.dataset.id })
  }
})
