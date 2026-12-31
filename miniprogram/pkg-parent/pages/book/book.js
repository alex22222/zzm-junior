const pages = [1, 2, 3, 4, 5, 6, 7, 8, 9].map(n => '/pkg-parent/images/parent-' + n + '.jpg')

Page({
  data: { pages },
  preview(e) {
    wx.previewImage({
      current: e.currentTarget.dataset.src,
      urls: pages
    })
  }
})
