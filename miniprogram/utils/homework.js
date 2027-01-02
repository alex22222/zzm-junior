const SUBJECTS = [
  ['', '全部'],
  ['chinese', '语文'],
  ['math', '数学'],
  ['english', '英语'],
  ['other', '未分类']
]

function extOf(name) {
  const text = String(name || '')
  const index = text.lastIndexOf('.')
  return index >= 0 ? text.slice(index + 1).toLowerCase() : ''
}

function kindOf(name) {
  const ext = extOf(name)
  if (['mp3', 'wav', 'm4a', 'aac'].includes(ext)) return 'audio'
  if (ext === 'html' || ext === 'htm') return 'html'
  if (['jpg', 'jpeg', 'png', 'gif', 'webp', 'bmp'].includes(ext)) return 'image'
  if (['pdf', 'doc', 'docx', 'xls', 'xlsx', 'ppt', 'pptx'].includes(ext)) return 'document'
  return 'other'
}

function actionLabel(kind) {
  if (kind === 'audio') return '播放'
  if (kind === 'html') return '复制链接'
  if (kind === 'image') return '查看'
  return '打印'
}

function shanghaiToday(now) {
  const date = now instanceof Date ? now : new Date()
  const utc = date.getTime() + date.getTimezoneOffset() * 60000
  const shanghai = new Date(utc + 8 * 3600000)
  const pad = n => String(n).padStart(2, '0')
  return shanghai.getFullYear() + '-' + pad(shanghai.getMonth() + 1) + '-' + pad(shanghai.getDate())
}

function latestHomework(files, today) {
  const list = Array.isArray(files) ? files : []
  const day = today || shanghaiToday()
  const todays = list.filter(file => dayOf(file) === day)
  if (todays.length) return { scope: 'today', day, files: todays }
  const days = datesOf(list)
  const latest = days[0] || ''
  return { scope: 'latest', day: latest, files: latest ? list.filter(file => dayOf(file) === latest) : [] }
}

function copyPublicUrl(url) {
  wx.setClipboardData({
    data: url,
    success: () => wx.showToast({ title: '链接已复制，请在浏览器打开', icon: 'none' })
  })
}

function fileUrl(base, file) {
  if (!base.endsWith('/homework')) return file.url
  return base + '/files/' + encodeURIComponent(file.subject) + '/' + encodeURIComponent(file.name)
}

function dayOf(file) {
  return (file.updated_at || '').slice(0, 10)
}

function sizeLabel(size) {
  const n = Number(size) || 0
  if (n < 1024) return n + ' B'
  if (n < 1048576) return (n / 1024).toFixed(1) + ' KB'
  return (n / 1048576).toFixed(1) + ' MB'
}

function filterFiles(files, subject, keyword, date) {
  const q = String(keyword || '').trim().toLowerCase()
  return (files || []).filter(file => {
    const subjectOk = subject === '全部' || file.subject === subject
    const nameOk = !q || String(file.name).toLowerCase().includes(q)
    const dateOk = !date || dayOf(file) === date
    return subjectOk && nameOk && dateOk
  })
}

function subjectTabs(files, selected) {
  const list = files || []
  return SUBJECTS.flatMap(([id, name]) => {
    const count = id ? list.filter(file => file.subject === name).length : list.length
    if (id === 'other' && !count && name !== selected) return []
    return [{ id, name, count }]
  })
}

function datesOf(files) {
  return [...new Set((files || []).map(dayOf).filter(Boolean))].sort().reverse()
}

function publishedLabel(payload) {
  if (payload && payload.published_at) {
    return '上次发布 ' + String(payload.published_at).slice(0, 16).replace('T', ' ')
  }
  const count = payload && payload.files ? payload.files.length : 0
  return count + ' 个文件'
}

function subjectName(id) {
  const found = SUBJECTS.find(([key]) => key === id)
  return found ? found[1] : '全部'
}

module.exports = {
  SUBJECTS,
  extOf,
  kindOf,
  actionLabel,
  shanghaiToday,
  latestHomework,
  copyPublicUrl,
  fileUrl,
  dayOf,
  sizeLabel,
  filterFiles,
  subjectTabs,
  datesOf,
  publishedLabel,
  subjectName
}
