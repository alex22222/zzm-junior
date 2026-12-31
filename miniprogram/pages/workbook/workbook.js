const { math } = require('../../utils/review')

Page({
  data: { sheets: [], books: math.books },
  onShow() {
    this.setData({
      sheets: math.workbook.map((sheet, index) => ({
        page: index + 1,
        seq: String(index + 1).padStart(2, '0'),
        title: sheet.title,
        tip: sheet.tip
      }))
    })
  },
  openSheet(e) {
    wx.navigateTo({ url: '/pages/sheet/sheet?page=' + e.currentTarget.dataset.page })
  },
  openLookup() {
    wx.navigateTo({ url: '/pages/lookup/lookup' })
  },
  openBooks() {
    wx.navigateTo({ url: '/pkg-books/pages/books/books' })
  }
})
