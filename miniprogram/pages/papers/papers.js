const { math, stats, paperUrl, questionLabel } = require('../../utils/review')

Page({
  data: { stats: {}, papers: [] },
  onLoad() {
    this.setData({
      stats: stats(math),
      papers: math.papers.map(paper => ({
        id: paper.id,
        title: paper.title,
        summary: paper.summary,
        pageCount: paper.pages.length,
        noteCount: paper.notes.length,
        firstQ: paper.notes[0].q,
        notes: paper.notes.map(note => ({
          q: note.q,
          label: questionLabel(note.q)
        }))
      }))
    })
  },
  openPaper(e) {
    wx.navigateTo({ url: paperUrl(e.currentTarget.dataset.id, e.currentTarget.dataset.q) })
  }
})
