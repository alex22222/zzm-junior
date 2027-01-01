const { copyPublicUrl } = require('../../utils/homework')

Page({
  openSite() {
    copyPublicUrl('https://learn.spaceflag.site/')
  },
  openBeian() {
    copyPublicUrl('https://beian.miit.gov.cn/')
  }
})
