const { catalog } = require('../../utils/review')

Page({
  data: { subject: null },
  onLoad(query) {
    const subject = catalog[query.id]
    if (!subject || !subject.ready) {
      wx.switchTab({ url: '/pages/homework/homework' })
      return
    }
    this.setData({ subject })
    wx.setNavigationBarTitle({ title: subject.name + '回看' })
  },
  goMath() {
    wx.switchTab({ url: '/pages/math/math' })
  }
})
