const subjects = ['全部', '语文', '数学', '英语', '未分类']

function dayOf(file) {
  return (file.updated_at || '').slice(0, 10)
}

function fileUrl(base, file) {
  return base + '/files/' + encodeURIComponent(file.subject) + '/' + encodeURIComponent(file.name)
}

Page({
  data: {
    subjects,
    subject: '全部',
    keyword: '',
    files: [],
    shown: [],
    status: '正在读取作业…',
    counts: {}
  },
  onShow() {
    this.load()
  },
  load() {
    const base = getApp().globalData.homeworkBase
    this.setData({ status: '正在读取作业…' })
    wx.request({
      url: base + '/files.json',
      timeout: 12000,
      success: res => {
        const files = (res.data && res.data.files) || []
        this.setData({
          files,
          counts: (res.data && res.data.counts) || {},
          status: files.length + ' 个文件'
        })
        this.apply()
      },
      fail: () => {
        this.setData({
          files: [],
          shown: [],
          status: '暂时无法读取公开作业。请检查网络后重试。'
        })
      }
    })
  },
  onKeyword(e) {
    this.setData({ keyword: e.detail.value })
    this.apply()
  },
  pick(e) {
    this.setData({ subject: e.currentTarget.dataset.subject })
    this.apply()
  },
  apply() {
    const keyword = (this.data.keyword || '').trim().toLowerCase()
    const subject = this.data.subject
    const shown = this.data.files.filter(file => {
      const subjectOk = subject === '全部' || file.subject === subject
      const nameOk = !keyword || String(file.name).toLowerCase().includes(keyword)
      return subjectOk && nameOk
    }).map(file => ({
      ...file,
      day: dayOf(file),
      sizeLabel: file.size > 1024 * 1024 ? (file.size / 1024 / 1024).toFixed(1) + ' MB' : Math.max(1, Math.round(file.size / 1024)) + ' KB'
    }))
    this.setData({ shown })
  },
  openFile(e) {
    const file = this.data.shown[e.currentTarget.dataset.index]
    const base = getApp().globalData.homeworkBase
    wx.showLoading({ title: '打开中' })
    wx.downloadFile({
      url: fileUrl(base, file),
      success: res => {
        wx.openDocument({
          filePath: res.tempFilePath,
          showMenu: true,
          fail: () => wx.showToast({ title: '这个文件暂时打不开', icon: 'none' })
        })
      },
      fail: () => wx.showToast({ title: '下载失败', icon: 'none' }),
      complete: () => wx.hideLoading()
    })
  }
})
