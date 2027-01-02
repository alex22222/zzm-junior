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

function selectedFile(data, e) {
  const { list, index } = e.currentTarget.dataset
  return data[list][index]
}

function download(file, done) {
  const fail = () => wx.showToast({ title: '下载失败', icon: 'none' })
  wx.showLoading({ title: '下载中', mask: true })
  wx.downloadFile({
    url: file.url,
    success: res => {
      wx.hideLoading()
      if (res.statusCode !== 200 || !res.tempFilePath) return fail()
      done(res.tempFilePath)
    },
    fail: () => {
      wx.hideLoading()
      fail()
    }
  })
}

function openDocument(filePath, fileType) {
  wx.openDocument({
    filePath,
    fileType,
    showMenu: true,
    fail: () => wx.showToast({ title: '这个文件暂时无法打印', icon: 'none' })
  })
}

function pagePdf(ctx, width, height) {
  const pixels = ctx.getImageData(0, 0, width, height).data
  const length = width * height * 3
  const draw = 'q 595 0 0 ' + height / 2 + ' 0 ' + (842 - height / 2) + ' cm /Photo Do Q'
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Count 1 /Kids [3 0 R] >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /XObject << /Photo 5 0 R >> >> /Contents 4 0 R >>',
    '<< /Length ' + draw.length + ' >>\nstream\n' + draw + '\nendstream',
    '<< /Type /XObject /Subtype /Image /Width ' + width + ' /Height ' + height +
      ' /ColorSpace /DeviceRGB /BitsPerComponent 8 /Length ' + length + ' >>\nstream'
  ]
  let header = '%PDF-1.4\n'
  let xref = 'xref\n0 6\n0000000000 65535 f \n'
  objects.forEach((object, index) => {
    xref += String(header.length).padStart(10, '0') + ' 00000 n \n'
    header += (index + 1) + ' 0 obj\n' + object + (index === 4 ? '\n' : '\nendobj\n')
  })
  const end = '\nendstream\nendobj\n'
  const trailer = end + xref + 'trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n' + (header.length + length + end.length) + '\n%%EOF\n'
  const bytes = new Uint8Array(header.length + length + trailer.length)
  let offset = 0
  for (const char of header) bytes[offset++] = char.charCodeAt(0)
  for (let i = 0; i < pixels.length; i += 4) {
    bytes[offset++] = pixels[i]
    bytes[offset++] = pixels[i + 1]
    bytes[offset++] = pixels[i + 2]
  }
  for (const char of trailer) bytes[offset++] = char.charCodeAt(0)
  return bytes.buffer
}

function printPage(file, imagePath) {
  const fail = () => {
    wx.hideLoading()
    wx.showToast({ title: '生成打印页失败', icon: 'none' })
  }
  wx.showLoading({ title: '生成打印页', mask: true })
  if (!wx.createOffscreenCanvas) return fail()
  const width = 1190
  const height = 1684
  const canvas = wx.createOffscreenCanvas({ type: '2d', width, height })
  const ctx = canvas.getContext('2d')
  ctx.fillStyle = '#fff'
  ctx.fillRect(0, 0, width, height)
  function save(rows) {
    const filePath = wx.env.USER_DATA_PATH + '/homework-print.pdf'
    wx.getFileSystemManager().writeFile({
      filePath,
      data: pagePdf(ctx, width, rows),
      success: () => {
        wx.hideLoading()
        openDocument(filePath, 'pdf')
      },
      fail
    })
  }
  if (imagePath) {
    const image = canvas.createImage()
    image.onload = () => {
      const scale = Math.min((width - 80) / image.width, (height - 80) / image.height)
      const w = image.width * scale
      const h = image.height * scale
      ctx.drawImage(image, (width - w) / 2, (height - h) / 2, w, h)
      save(height)
    }
    image.onerror = fail
    image.src = imagePath
    return
  }
  ctx.fillStyle = '#000'
  ctx.font = '36px sans-serif'
  let y = 130
  for (const value of [file.name, file.subject, file.day]) {
    let line = ''
    for (const char of value) {
      if (ctx.measureText(line + char).width > width - 160) {
        ctx.fillText(line, 80, y)
        y += 54
        line = ''
      }
      line += char
    }
    ctx.fillText(line, 80, y)
    y += 64
  }
  save(Math.min(y, height))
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
      url: base.endsWith('/homework') ? base + '/files.json' : base + '/api/homework/manifest',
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
  shareFile(e) {
    const file = selectedFile(this.data, e)
    if (!file) return
    const fail = error => {
      if (!/cancel/i.test(error.errMsg || '')) wx.showToast({ title: '转发失败，请重试', icon: 'none' })
    }
    download(file, filePath => {
      if (file.kind === 'image' && wx.showShareImageMenu) {
        wx.showShareImageMenu({ path: filePath, fail })
      } else if (wx.shareFileMessage) {
        wx.shareFileMessage({ filePath, fileName: file.name, fail })
      } else {
        wx.showToast({ title: '当前微信版本不支持转发文件', icon: 'none' })
      }
    })
  },
  printFile(e) {
    const file = selectedFile(this.data, e)
    if (!file) return
    if (file.kind === 'audio') return printPage(file)
    if (file.kind === 'html') {
      return wx.setClipboardData({
        data: file.url,
        success: () => wx.showToast({ title: '链接已复制，请在浏览器打开并打印', icon: 'none' }),
        fail: () => wx.showToast({ title: '复制链接失败', icon: 'none' })
      })
    }
    download(file, path => {
      if (file.kind === 'image') printPage(file, path)
      else openDocument(path, extOf(file.name))
    })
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
  goManualUpload() {
    wx.navigateTo({url: '/pages/manual-upload/manual-upload'})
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
