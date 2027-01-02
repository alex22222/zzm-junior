function enablePlayback() {
  if (!wx.setInnerAudioOption) return
  wx.setInnerAudioOption({
    obeyMuteSwitch: false,
    speakerOn: true
  })
}

App({
  onLaunch() {
    enablePlayback()
  },
  onShow() {
    enablePlayback()
  },
  onPageNotFound() {
    wx.switchTab({ url: '/pages/homework/homework' })
  },
  globalData: {
    homeworkBase: 'https://learn.spaceflag.site/homework',
    homeworkSubject: ''
  }
})
