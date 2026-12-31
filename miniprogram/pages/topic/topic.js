const { math, topicOf, references, frequency, badgeClass, paperUrl, questionLabel } = require('../../utils/review')

Page({
  data: { topic: null, refs: [], freq: 0 },
  onLoad(query) {
    const topic = topicOf(math, query.id)
    if (!topic) return
    this.setData({
      topic,
      freq: frequency(math, topic),
      refs: references(math, topic).map(note => ({
        paperId: note.paper.id,
        q: note.q,
        title: note.title,
        seen: note.seen,
        state: note.state,
        badge: badgeClass(note.state),
        label: note.paper.title + ' · ' + questionLabel(note.q)
      }))
    })
    wx.setNavigationBarTitle({ title: topic.name })
  },
  openDrill() {
    wx.navigateTo({ url: '/pages/drill/drill?id=' + this.data.topic.id })
  },
  openPaper(e) {
    wx.navigateTo({ url: paperUrl(e.currentTarget.dataset.id, e.currentTarget.dataset.q) })
  }
})
