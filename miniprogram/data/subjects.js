const { papers } = require('./papers')
const { topics } = require('./practice')
const { groups, workbook } = require('./workbook')

const subjects = [
  {
    id: 'math', name: '数学', mark: '数', tone: 'math', term: '六年级上', ready: true,
    blurb: '已收录测验、复盘、变式和错题重练。',
    papers, topics, groups, workbook,
    books: [
      ['student', '学生练习册', '8 页', '每页 3 题，留出演算区和复练记录。'],
      ['parent', '家长核对册', '9 页', '卷面记录、分步讲解和待核实清单。']
    ]
  },
  {
    id: 'physics', name: '物理', mark: '物', tone: 'physics', term: '尚未收录', ready: false,
    blurb: '还没有可公开的测验材料。',
    papers: [], topics: [], groups: [], workbook: [], books: []
  },
  {
    id: 'chemistry', name: '化学', mark: '化', tone: 'chemistry', term: '尚未收录', ready: false,
    blurb: '还没有可公开的测验材料。',
    papers: [], topics: [], groups: [], workbook: [], books: []
  }
]

module.exports = { subjects }
