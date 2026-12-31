const { subjects } = require('../data/subjects')

const catalog = Object.fromEntries(subjects.map(item => [item.id, item]))

function questionLabel(q) {
  return String(q) === '附' ? '附加题' : '第 ' + q + ' 题'
}

function notesOf(subject) {
  return subject.papers.flatMap(paper => paper.notes.map(note => ({ ...note, paper })))
}

function topicOf(subject, id) {
  return subject.topics.find(topic => topic.id === id)
}

function references(subject, topic) {
  return notesOf(subject).filter(note => note.topic === topic.id)
}

function problems(subject, topic) {
  return references(subject, topic).filter(note => !['正例', '待核实'].includes(note.state))
}

function frequency(subject, topic) {
  return new Set(problems(subject, topic).map(note => note.paper.id)).size
}

function stats(subject) {
  const notes = notesOf(subject)
  const drills = subject.topics.reduce((sum, topic) => sum + topic.drills.length, 0)
  return {
    papers: subject.papers.length,
    notes: notes.length,
    drills,
    pages: subject.papers.reduce((sum, paper) => sum + paper.pages.length, 0)
  }
}

function badgeClass(state) {
  if (['正例', '待核实', '仅旧册'].includes(state)) return 'neutral'
  if (state === '错答') return 'red'
  return 'amber'
}

function paperUrl(paperId, q) {
  const query = q === undefined || q === null || q === '' ? '' : '&q=' + encodeURIComponent(q)
  return '/pkg-' + paperId + '/pages/paper/paper?id=' + paperId + query
}

function imagePath(paperId, pageIndex) {
  return '/pkg-' + paperId + '/images/' + paperId + '-' + pageIndex + '.jpg'
}

function pageTitle(paper, page) {
  const group = paper.pages.filter(other => other.kind === page.kind)
  return page.kind + (group.length > 1 ? ' ' + (group.indexOf(page) + 1) : '')
}

function findPaper(paperId) {
  return catalog.math.papers.find(paper => paper.id === paperId)
}

module.exports = {
  subjects,
  catalog,
  math: catalog.math,
  questionLabel,
  notesOf,
  topicOf,
  references,
  frequency,
  stats,
  badgeClass,
  paperUrl,
  imagePath,
  pageTitle,
  findPaper
}
