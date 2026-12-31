const { math } = require('../../utils/review')

Page({
  data: { topics: [] },
  onLoad() {
    this.setData({
      topics: math.topics.map((topic, index) => ({
        id: topic.id,
        name: topic.name,
        label: topic.label,
        seq: String(index + 1).padStart(2, '0'),
        info: topic.drills.length + ' 道变式'
      }))
    })
  },
  open(e) {
    wx.navigateTo({ url: '/pages/drill/drill?id=' + e.currentTarget.dataset.id })
  }
})
