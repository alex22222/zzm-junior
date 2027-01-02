const {
  kindOf,
  actionLabel,
  fileUrl,
  dayOf,
  sizeLabel,
  filterFiles,
  subjectTabs,
  datesOf,
  publishedLabel,
  extOf,
  copyPublicUrl,
  latestHomework
} = require('../../utils/homework')

function decorateFile(file, base) {
  const kind = kindOf(file.name)
  return {
    ...file,
    day: dayOf(file),
    sizeLabel: sizeLabel(file.size),
    kind,
    action: actionLabel(kind),
    url: fileUrl(base, file)
  }
}

Page({
  data: {
    tabs: [{ id: '', name: '全部', count: 0 }],
    subject: '全部',
    keyword: '',
    dates: ['全部日期'],
    dateIndex: 0,
    files: [],
    shown: [],
    status: '正在读取作业…',
    failed: false,
    playing: '',
    paused: false,
    latestTitle: '最新作业',
    latestStatus: '正在读取作业…',
    latestFiles: [],
    latestPhotos: []
  },
  onShow() {
    this.enableSpeaker()
    const app = getApp()
    const pending = app.globalData.homeworkSubject
    if (pending) {
      app.globalData.homeworkSubject = ''
      this.setData({ subject: pending, keyword: '', dateIndex: 0 })
    }
    this.load()
  },
  enableSpeaker(done) {
    if (!wx.setInnerAudioOption) {
      if (done) done()
      return
    }
    wx.setInnerAudioOption({
      obeyMuteSwitch: false,
      speakerOn: true,
      complete: () => {
        if (done) done()
      }
    })
  },
  onUnload() {
    this.stopAudio()
    if (this.audio) {
      this.audio.destroy()
      this.audio = null
    }
  },
  onHide() {
    if (this.audio && this.data.playing && !this.data.paused) {
      this.audio.pause()
      this.setData({ paused: true })
    } else if (!this.data.playing) {
      this.stopAudio()
    }
  },
  load() {
    const base = getApp().globalData.homeworkBase
    this.setData({ status: '正在读取作业…', failed: false })
    wx.request({
      url: base + '/files.json',
      timeout: 12000,
      success: res => {
        if (res.statusCode !== 200 || !res.data || !Array.isArray(res.data.files)) {
          this.fail()
          return
        }
        const files = res.data.files
        const dates = ['全部日期'].concat(datesOf(files))
        const dateIndex = Math.min(this.data.dateIndex, dates.length - 1)
        const latest = latestHomework(files)
        const latestFiles = latest.files.map(file => decorateFile(file, base))
        this.setData({
          files,
          dates,
          dateIndex: dateIndex < 0 ? 0 : dateIndex,
          tabs: subjectTabs(files, this.data.subject),
          status: publishedLabel(res.data),
          failed: false,
          latestTitle: latest.scope === 'today' ? '当天作业' : '最新作业',
          latestStatus: latest.files.length ? latest.day + ' · ' + latest.files.length + ' 个' : '还没有可展示的作业文件或照片。',
          latestFiles,
          latestPhotos: latestFiles.filter(file => file.kind === 'image')
        })
        this.apply()
      },
      fail: () => this.fail()
    })
  },
  fail() {
    this.setData({
      files: [],
      shown: [],
      tabs: subjectTabs([], this.data.subject),
      status: '暂时无法读取公开作业。请检查网络后重试。',
      failed: true,
      latestStatus: '暂时无法读取公开作业。请检查网络后重试。',
      latestFiles: [],
      latestPhotos: []
    })
  },
  onKeyword(e) {
    this.setData({ keyword: e.detail.value })
    this.apply()
  },
  onDate(e) {
    this.setData({ dateIndex: Number(e.detail.value) })
    this.apply()
  },
  pick(e) {
    this.setData({ subject: e.currentTarget.dataset.subject })
    this.apply()
  },
  clearFilters() {
    this.setData({ subject: '全部', keyword: '', dateIndex: 0 })
    this.apply()
  },
  apply() {
    const date = this.data.dateIndex > 0 ? this.data.dates[this.data.dateIndex] : ''
    const base = getApp().globalData.homeworkBase
    const shown = filterFiles(this.data.files, this.data.subject, this.data.keyword, date).map(file => decorateFile(file, base))
    this.setData({
      shown,
      tabs: subjectTabs(this.data.files, this.data.subject)
    })
  },
  previewLatest(e) {
    const url = e.currentTarget.dataset.url
    const urls = this.data.latestPhotos.map(file => file.url)
    if (!url || !urls.length) return
    wx.previewImage({ current: url, urls })
  },
  openLatest(e) {
    const file = this.data.latestFiles[e.currentTarget.dataset.index]
    if (!file) return
    this.openHomeworkFile(file, this.data.latestFiles)
  },
  openFile(e) {
    const file = this.data.shown[e.currentTarget.dataset.index]
    if (!file) return
    this.openHomeworkFile(file, this.data.shown)
  },
  openHomeworkFile(file, list) {
    if (file.kind === 'audio') {
      wx.showToast({ title: '请打开手机静音键', icon: 'none' })
      this.playAudio(file)
      return
    }
    const url = fileUrl(getApp().globalData.homeworkBase, file)
    if (file.kind === 'html') {
      copyPublicUrl(url)
      return
    }
    if (file.kind === 'image') {
      const urls = (list || []).filter(item => item.kind === 'image').map(item => item.url || fileUrl(getApp().globalData.homeworkBase, item))
      wx.previewImage({ current: url, urls: urls.length ? urls : [url] })
      return
    }
    wx.showLoading({ title: '准备打印' })
    wx.downloadFile({
      url,
      success: res => {
        if (res.statusCode !== 200) {
          wx.showToast({ title: '下载失败', icon: 'none' })
          return
        }
        wx.openDocument({
          filePath: res.tempFilePath,
          fileType: extOf(file.name),
          showMenu: true,
          fail: () => wx.showToast({ title: '这个文件暂时无法打印', icon: 'none' })
        })
      },
      fail: () => wx.showToast({ title: '下载失败', icon: 'none' }),
      complete: () => wx.hideLoading()
    })
  },
  openAbout() {
    wx.navigateTo({ url: '/pages/about/about' })
  },
  toggleAudio() {
    if (!this.audio || !this.data.playing) return
    if (this.data.paused) {
      this.enableSpeaker(() => {
        if (!this.audio) return
        this.audio.play()
        this.setData({ paused: false })
      })
    } else {
      this.audio.pause()
      this.setData({ paused: true })
    }
  },
  localAudioPath(file) {
    return wx.env.USER_DATA_PATH + '/homework-audio.' + (extOf(file.name) || 'mp3')
  },
  ensureAudio() {
    if (this.audio) return this.audio
    const audio = wx.createInnerAudioContext({ useWebAudioImplement: false })
    audio.volume = 1
    audio.onPlay(() => {
      if (this.pendingRequest !== this.audioRequestId) return
      wx.hideLoading()
      if (this.pendingFile) this.setData({ playing: this.pendingFile, paused: false })
    })
    audio.onEnded(() => {
      if (this.pendingRequest !== this.audioRequestId) return
      this.pendingFile = ''
      this.pendingRequest = 0
      this.setData({ playing: '', paused: false })
    })
    audio.onError(() => {
      if (this.pendingRequest !== this.audioRequestId) return
      const fallback = this.audioFallback
      this.audioFallback = null
      if (typeof fallback === 'function') {
        fallback()
        return
      }
      wx.hideLoading()
      wx.showToast({ title: '听力播放失败', icon: 'none' })
      this.stopAudio()
    })
    this.audio = audio
    return audio
  },
  startPlayer(src, file, fallback, requestId) {
    if (requestId !== this.audioRequestId) return
    this.enableSpeaker(() => {
      if (requestId !== this.audioRequestId) return
      const audio = this.ensureAudio()
      this.pendingRequest = 0
      audio.stop()
      if (requestId !== this.audioRequestId) return
      this.pendingFile = file.name
      this.pendingRequest = requestId
      this.audioFallback = fallback || null
      audio.src = src
      audio.play()
    })
  },
  playAudio(file) {
    if (this.data.playing === file.name && this.audio) {
      this.toggleAudio()
      return
    }
    this.stopAudio()
    const requestId = this.audioRequestId
    const url = fileUrl(getApp().globalData.homeworkBase, file)
    wx.showLoading({ title: '加载听力' })
    this.enableSpeaker(() => {
      if (requestId !== this.audioRequestId) return
      wx.downloadFile({
        url,
        timeout: 60000,
        success: res => {
          if (requestId !== this.audioRequestId) return
          if (res.statusCode !== 200) {
            wx.hideLoading()
            wx.showToast({ title: '听力下载失败', icon: 'none' })
            return
          }
          const dest = this.localAudioPath(file)
          wx.getFileSystemManager().copyFile({
            srcPath: res.tempFilePath,
            destPath: dest,
            success: () => this.startPlayer(dest, file, () => this.startPlayer(url, file, null, requestId), requestId),
            fail: () => this.startPlayer(url, file, () => this.startPlayer(res.tempFilePath, file, null, requestId), requestId)
          })
        },
        fail: () => {
          if (requestId !== this.audioRequestId) return
          wx.hideLoading()
          wx.showToast({ title: '听力下载失败', icon: 'none' })
        }
      })
    })
  },
  stopAudio() {
    this.audioRequestId = (this.audioRequestId || 0) + 1
    this.audioFallback = null
    this.pendingFile = ''
    this.pendingRequest = 0
    if (this.audio) this.audio.stop()
    wx.hideLoading()
    if (this.data.playing || this.data.paused) this.setData({ playing: '', paused: false })
  }
})
