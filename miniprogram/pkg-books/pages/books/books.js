Page({
  open(e) {
    const name = e.currentTarget.dataset.name
    wx.navigateTo({ url: '/pkg-' + name + '/pages/book/book' })
  }
})
