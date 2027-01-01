const { math, findPaper, questionLabel, badgeClass, imagePath, pageTitle, paperUrl } = require('../../../utils/review')

Page({
  data: {
    paper: null,
    papers: [],
    paperIndex: 0,
    questions: [],
    questionIndex: 0,
    note: null,
    sheets: [],
    sheetIndex: 0,
    directory: [],
    image: '',
    pinX: 50,
    pinY: 50,
    showPin: false
  },
  onLoad(query) {
    this.openPaper(query.id, query.q ? decodeURIComponent(query.q) : '')
  },
  openPaper(id, q) {
    const paper = findPaper(id)
    if (!paper) return
    const questions = [...new Set(paper.pages.flatMap(page => Object.keys(page.points)))]
    if (!questions.includes(String(q))) q = String(paper.notes[0].q)
    const paperIndex = math.papers.findIndex(item => item.id === paper.id)
    this.paper = paper
    this.q = String(q)
    this.setData({
      papers: math.papers.map(item => item.title),
      paperIndex,
      questions: questions.map(item => questionLabel(item)),
      questionKeys: questions,
      questionIndex: Math.max(0, questions.indexOf(String(q)))
    })
    this.renderQuestion(String(q))
    wx.setNavigationBarTitle({ title: paper.title })
  },
  renderQuestion(q) {
    const paper = this.paper
    const note = paper.notes.find(item => String(item.q) === String(q)) || null
    const sheets = paper.pages
      .map((page, index) => ({ page, index }))
      .filter(item => item.page.points[q])
    const current = sheets[0] || { page: paper.pages[0], index: 0 }
    this.q = String(q)
    this.setData({
      paper: {
        id: paper.id,
        title: paper.title,
        summary: paper.summary,
        gap: paper.gap,
        notes: paper.notes.map(item => ({
          q: item.q,
          label: questionLabel(item.q),
          title: item.title,
          state: item.state,
          badge: badgeClass(item.state),
          active: String(item.q) === String(q)
        }))
      },
      note: note ? {
        ...note,
        badge: badgeClass(note.state),
        topicName: (math.topics.find(topic => topic.id === note.topic) || {}).name || ''
      } : null,
      sheets: sheets.map(item => pageTitle(paper, item.page)),
      sheetIndex: 0,
      directory: paper.pages.map((page, index) => {
        const keys = Object.keys(page.points).filter(key => key !== '附')
        const range = keys.length ? keys[0] + '–' + keys[keys.length - 1] + ' 题' : ''
        return pageTitle(paper, page) + (range ? '  ' + range : '') + (page.points['附'] ? ' 及附加题' : '')
      }),
      questionIndex: Math.max(0, (this.data.questionKeys || []).indexOf(String(q)))
    })
    this.showSheet(0, sheets)
  },
  showSheet(sheetIndex, sheets) {
    const list = sheets || this.paper.pages
      .map((page, index) => ({ page, index }))
      .filter(item => item.page.points[this.q])
    const current = list[sheetIndex] || list[0]
    if (!current) return
    const point = current.page.points[this.q] || [50, 50]
    this.setData({
      sheetIndex,
      image: imagePath(this.paper.id, current.index + 1),
      pinX: point[0],
      pinY: point[1],
      showPin: true,
      sheetTitle: pageTitle(this.paper, current.page)
    })
  },
  onPaper(e) {
    const index = Number(e.detail.value)
    const paper = math.papers[index]
    wx.redirectTo({ url: paperUrl(paper.id, paper.notes[0].q) })
  },
  onQuestion(e) {
    const index = Number(e.detail.value)
    this.renderQuestion(this.data.questionKeys[index])
  },
  pickNote(e) {
    this.renderQuestion(e.currentTarget.dataset.q)
  },
  pickSheet(e) {
    this.showSheet(Number(e.currentTarget.dataset.index))
  },
  openDirectory(e) {
    const index = Number(e.currentTarget.dataset.index)
    const page = this.paper.pages[index]
    if (!page) return
    const point = page.points[this.q] || [50, 50]
    const image = imagePath(this.paper.id, index + 1)
    this.setData({
      image,
      pinX: point[0],
      pinY: point[1],
      showPin: Boolean(page.points[this.q]),
      sheetTitle: pageTitle(this.paper, page)
    })
    wx.previewImage({ urls: [image], current: image })
  },
  preview() {
    wx.previewImage({ urls: [this.data.image], current: this.data.image })
  },
  openTopic() {
    if (!this.data.note) return
    wx.navigateTo({ url: '/pages/topic/topic?id=' + this.data.note.topic })
  },
  openDrill() {
    if (!this.data.note) return
    wx.navigateTo({ url: '/pages/drill/drill?id=' + this.data.note.topic })
  }
})
