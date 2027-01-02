const main = document.querySelector('main')
const dialog = document.querySelector('dialog')
const subjectNav = document.querySelector('.subjects')
const sectionNav = document.querySelector('.sections')
const catalog = Object.fromEntries(subjects.map(s => [s.id, s]))
const math = catalog.math
const arrow = '<span aria-hidden="true">→</span>'
const number = n => String(n).padStart(2, '0')
const question = q => q === '附' ? '附加题' : '第 ' + q + ' 题'
const sections = [
  ['home', '回看'],
  ['papers', '测验档案'],
  ['topics', '薄弱点'],
  ['practice', '变式练习'],
  ['workbook', '错题集']
]

function notesOf(subject) {
  return subject.papers.flatMap(p => p.notes.map(n => ({ ...n, paper: p })))
}
function topicOf(subject, id) {
  return subject.topics.find(t => t.id === id)
}
function references(subject, t) {
  return notesOf(subject).filter(n => n.topic === t.id)
}
function problems(subject, t) {
  return references(subject, t).filter(n => !['正例', '待核实'].includes(n.state))
}
function frequency(t, subject = math) {
  return new Set(problems(subject, t).map(n => n.paper.id)).size
}
function topic(id) {
  return topicOf(math, id)
}
function href(subject, ...bits) {
  if (!subject || subject.id === 'hub') return '#homework'
  if (subject.id === 'math') {
    if (!bits.length || bits[0] === 'home') return '#math'
    return '#' + bits.map(encodeURIComponent).join('/')
  }
  return '#' + [subject.id, ...bits].map(encodeURIComponent).join('/')
}
function paperLink(p, q = p.notes[0]?.q, subject = math) {
  return href(subject, 'paper', p.id, q)
}
function imagePath(p, page) {
  return './pages/' + p.id + '-' + (p.pages.indexOf(page) + 1) + '.webp'
}
function back(route, title) {
  return `<a class="back" href="${route}">← ${title}</a>`
}

function badge(n) {
  const style = ['正例','待核实'].includes(n.state) ? 'neutral' : n.state === '错答' ? 'red' : 'amber'
  return `<span class="badge ${style}">${n.state}</span>`
}

function parseRoute() {
  const parts = location.hash.slice(1).split('/').filter(Boolean).map(decodeURIComponent)
  if (!parts.length || parts[0] === 'home' || parts[0] === 'homework') {
    return { section: 'homework', id: parts[0] === 'homework' ? parts[1] : undefined }
  }
  const named = catalog[parts[0]]
  if (named) {
    if (!named.ready) return { section: 'homework' }
    const rest = parts.slice(1)
    if (!rest.length || rest[0] === 'home') return { subject: named, section: 'home' }
    return { subject: named, section: rest[0], id: rest[1], key: rest[2] }
  }
  return { subject: math, section: parts[0], id: parts[1], key: parts[2] }
}

function stats(subject) {
  const notes = notesOf(subject)
  const drills = subject.topics.reduce((sum, t) => sum + t.drills.length, 0)
  return { papers: subject.papers.length, notes: notes.length, drills, pages: subject.papers.reduce((sum, p) => sum + p.pages.length, 0) }
}

function item(subject, t, i, practice = false) {
  const count = frequency(t, subject)
  const info = practice ? t.drills.length + ' 道变式' : count > 1 ? '跨 ' + count + ' 份卷' : '单卷观察'
  return `<a class="topic-row" href="${href(subject, practice ? 'drill' : 'topic', t.id)}">
    <span class="sequence">${number(i + 1)}</span>
    <div><h3>${t.name}</h3><p>${t.label}</p></div><span class="count">${info}</span>${arrow}
  </a>`
}

const localPreview = location.origin === 'http://127.0.0.1:18762'
const homeworkBase = 'https://learn.spaceflag.site'
const cloudbaseEnvironment = 'new-eel-d6g0v34v0367c5227'
const homeworkSubjects = [['chinese','语文'], ['math','数学'], ['english','英语'], ['other','未分类']]
const visibleSubjects = subjects.filter(subject => subject.ready)

function icon(name) {
  const paths = {
    math: 'M3 20 20 3v17z M10 17l7-7v7z M7 16l1.5 1.5 M11 12l1.5 1.5 M15 8l1.5 1.5',
    physics: 'M12 11v2M5 5c-5 5 9 19 14 14S10 0 5 5zm0 14C0 14 14 0 19 5S10 24 5 19z',
    chemistry: 'M9 3h6m-5 0v6L4 19a1.5 1.5 0 0 0 1.5 2h13a1.5 1.5 0 0 0 1.5-2L14 9V3M7 14q3-2 5 0t5 0m-7 3h.1',
    papers: 'M6 2h9l5 5v15H6z M15 2v6h5 M10 12h6m-6 4h4',
    topics: 'M3 21V4m0 17h18M7 16l5-6 3 3 6-8m-5 0h5v5',
    practice: 'm4 16 13-13 4 4-13 13-5 1z M14 6l4 4 M13 21h8',
    workbook: 'M12 6Q6 3 2 5v15q4-2 10 1 6-3 10-1V5q-4-2-10 1v15M17 4v8l2-2 2 2V5',
    clock: 'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0M12 6v6l4 2',
    download: 'M12 3v12M7 10l5 5 5-5M3 15v5h18v-5',
    search: 'M17 10A7 7 0 1 1 3 10a7 7 0 1 1 14 0m-2 5 6 6',
    sync: 'M21 10a9 9 0 0 0-16-4L3 9m0-6v6h6m-6 5a9 9 0 0 0 16 4l2-3m0 6v-6h-6'
  }
  return `<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${paths[name]}"/></svg>`
}

async function archiveRequest(name, options) {
  if (!localPreview) {
    if (name !== 'files') throw new Error('公开页面不能同步')
    const url = homeworkBase ? homeworkBase + '/api/homework/manifest' : './homework/files.json'
    const res = await fetch(url, {cache:'no-store', redirect:'error', credentials:'omit'})
    if (!res.ok) throw new Error('作业清单暂时无法读取')
    return res.json()
  }
  const res = await fetch('./api/' + name, options)
  if (!res.ok) throw new Error('作业站暂时无法连接')
  return res.json()
}

function homeworkHref(file) {
  if (localPreview) return './download/' + [file.subject, file.name].map(encodeURIComponent).join('/')
  if (homeworkBase && file.url) return file.url
  return './homework/files/' + [file.subject, file.name].map(encodeURIComponent).join('/')
}

const crcTable = (() => {
  const table = new Uint32Array(256)
  for (let i = 0; i < 256; i++) {
    let c = i
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    table[i] = c >>> 0
  }
  return table
})()

function crc32(buf) {
  let c = 0xffffffff
  for (let i = 0; i < buf.length; i++) c = crcTable[(c ^ buf[i]) & 0xff] ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}

function zipStore(entries) {
  const encoder = new TextEncoder()
  const locals = []
  const centrals = []
  let offset = 0
  for (const entry of entries) {
    const name = encoder.encode(entry.name)
    const crc = crc32(entry.data)
    const local = new Uint8Array(30 + name.length)
    const view = new DataView(local.buffer)
    view.setUint32(0, 0x04034b50, true)
    view.setUint16(4, 20, true)
    view.setUint16(6, 0x0800, true)
    view.setUint16(8, 0, true)
    view.setUint32(14, crc, true)
    view.setUint32(18, entry.data.length, true)
    view.setUint32(22, entry.data.length, true)
    view.setUint16(26, name.length, true)
    local.set(name, 30)
    const central = new Uint8Array(46 + name.length)
    const cview = new DataView(central.buffer)
    cview.setUint32(0, 0x02014b50, true)
    cview.setUint16(4, 20, true)
    cview.setUint16(6, 20, true)
    cview.setUint16(8, 0x0800, true)
    cview.setUint16(10, 0, true)
    cview.setUint32(16, crc, true)
    cview.setUint32(20, entry.data.length, true)
    cview.setUint32(24, entry.data.length, true)
    cview.setUint16(28, name.length, true)
    cview.setUint32(42, offset, true)
    central.set(name, 46)
    locals.push(local, entry.data)
    centrals.push(central)
    offset += local.length + entry.data.length
  }
  const centralSize = centrals.reduce((sum, part) => sum + part.length, 0)
  const end = new Uint8Array(22)
  const eview = new DataView(end.buffer)
  eview.setUint32(0, 0x06054b50, true)
  eview.setUint16(8, entries.length, true)
  eview.setUint16(10, entries.length, true)
  eview.setUint32(12, centralSize, true)
  eview.setUint32(16, offset, true)
  const out = new Uint8Array(offset + centralSize + 22)
  let cursor = 0
  for (const part of locals) { out.set(part, cursor); cursor += part.length }
  for (const part of centrals) { out.set(part, cursor); cursor += part.length }
  out.set(end, cursor)
  return out
}

async function downloadPublicZip(matches, label) {
  const entries = []
  for (const file of matches) {
    const res = await fetch(homeworkHref(file))
    if (!res.ok) throw new Error('打包下载失败')
    entries.push({name: file.subject + '/' + file.name, data: new Uint8Array(await res.arrayBuffer())})
  }
  const blob = new Blob([zipStore(entries)], {type: 'application/zip'})
  const link = document.createElement('a')
  link.href = URL.createObjectURL(blob)
  link.download = label
  link.click()
  URL.revokeObjectURL(link.href)
}

function syncLabel(last, syncing) {
  if (syncing) return '正在同步作业…'
  if (!last?.finished_at) return '暂无同步记录'
  const label = last.dry_run ? '上次清点' : last.ok === false ? '上次同步未完成' : '上次同步'
  return label + ' ' + last.finished_at.slice(0,16).replace('T',' ')
}

function homeworkDay(file) {
  return (file.updated_at || '').slice(0, 10)
}

function shanghaiToday() {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date())
}

function isHomeworkImage(file) {
  return /\.(jpe?g|png|gif|webp|bmp)$/i.test(file?.name || '')
}

async function shareHomework(file) {
  const url = new URL(homeworkHref(file), location.href).href
  const data = {title: file.name, url}
  try {
    if (navigator.share && (!navigator.canShare || navigator.canShare(data))) {
      await navigator.share(data)
      return
    }
  } catch (error) {
    if (error.name === 'AbortError') return
  }
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(url)
    } else {
      const input = document.createElement('textarea')
      input.value = url
      input.readOnly = true
      document.body.append(input)
      try {
        input.select()
        if (!document.execCommand('copy')) throw new Error('复制失败')
      } finally {
        input.remove()
      }
    }
  } catch {
    window.prompt('请复制此链接，粘贴到微信', url)
    return
  }
  window.alert('这条作业的链接已复制，可粘贴到微信。')
}

async function printHomework(file) {
  const url = homeworkHref(file)
  const image = isHomeworkImage(file)
  if (image || /\.(mp3|wav|m4a|aac)$/i.test(file.name)) {
    const sheet = document.createElement('section')
    sheet.className = 'homework-print'
    if (image) {
      const img = document.createElement('img')
      img.src = url
      try {
        await img.decode()
      } catch {
        window.alert('图片加载失败，请重试。')
        return
      }
      sheet.append(img)
    } else {
      for (const value of [file.name, file.subject, homeworkDay(file)]) {
        const line = document.createElement('p')
        line.textContent = value
        sheet.append(line)
      }
    }
    document.body.append(sheet)
    document.body.classList.add('printing-homework')
    try {
      window.print()
    } finally {
      document.body.classList.remove('printing-homework')
      sheet.remove()
    }
    return
  }
  const pdf = /\.pdf$/i.test(file.name)
  const html = /\.html?$/i.test(file.name) && !localPreview
  if (!html && (!pdf || navigator.pdfViewerEnabled === false)) {
    const link = document.createElement('a')
    link.href = url
    link.download = file.name
    link.click()
    window.alert('请用对应应用打开下载的「' + file.name + '」并打印。')
    return
  }
  const viewer = window.open('', '_blank')
  if (!viewer) {
    window.alert('请允许打开新窗口，或下载此文件后打印。')
    return
  }
  viewer.opener = null
  let target = new URL(url, location.href).href
  if (localPreview) {
    try {
      const res = await fetch(url)
      if (!res.ok) throw new Error('下载失败')
      const blob = await res.blob()
      if (viewer.closed) return
      target = URL.createObjectURL(blob.slice(0, blob.size, 'application/pdf'))
    } catch {
      viewer.close()
      window.alert('无法下载这份 PDF，请重试。')
      return
    }
  }
  viewer.location.replace(target)
  const deadline = Date.now() + 15000
  function stopWaiting() {
    clearInterval(timer)
    if (localPreview) URL.revokeObjectURL(target)
  }
  const timer = setInterval(() => {
    if (viewer.closed) return stopWaiting()
    if (Date.now() > deadline) {
      stopWaiting()
      window.alert('请从文件预览窗口的菜单打印，或下载该文件后打印。')
      return
    }
    try {
      if (viewer.location.href !== target || viewer.document.readyState !== 'complete') return
      stopWaiting()
      if (pdf && viewer.document.contentType !== 'application/pdf') {
        window.alert('未能读取 PDF，请检查该文件。')
        return
      }
      viewer.print()
    } catch {
      stopWaiting()
      window.alert('请从文件预览窗口的菜单打印。')
    }
  }, 150)
}

function homeworkActions(file) {
  const actions = document.createElement('div')
  actions.className = 'homework-actions'
  for (const [label, action] of [['转发微信', shareHomework], ['打印', printHomework]]) {
    const button = document.createElement('button')
    button.type = 'button'
    button.textContent = label
    button.setAttribute('aria-label', label + ' ' + file.name)
    button.onclick = () => action(file)
    actions.append(button)
  }
  return actions
}

function latestHomework(files, today = shanghaiToday()) {
  const list = Array.isArray(files) ? files : []
  const todays = list.filter(file => homeworkDay(file) === today)
  if (todays.length) return { scope: 'today', day: today, files: todays }
  const days = [...new Set(list.map(homeworkDay).filter(Boolean))].sort().reverse()
  const day = days[0] || ''
  return { scope: 'latest', day, files: day ? list.filter(file => homeworkDay(file) === day) : [] }
}

function renderLatestHomework(files) {
  const title = main.querySelector('#latest-title')
  const status = main.querySelector('#latest-status')
  const photos = main.querySelector('#latest-photos')
  const list = main.querySelector('#latest-files')
  if (!title || !status || !photos || !list) return
  const latest = latestHomework(files)
  title.textContent = latest.scope === 'today' ? '当天作业' : '最新作业'
  if (!latest.files.length) {
    status.textContent = '还没有可展示的作业文件或照片。'
    photos.hidden = true
    photos.replaceChildren()
    list.replaceChildren()
    return
  }
  status.textContent = (latest.day || '') + ' · ' + latest.files.length + ' 个'
  const images = latest.files.filter(isHomeworkImage)
  photos.hidden = !images.length
  photos.replaceChildren(...images.map(file => {
    const link = document.createElement('a')
    link.href = homeworkHref(file)
    link.target = '_blank'
    link.rel = 'noopener'
    const img = document.createElement('img')
    img.src = homeworkHref(file)
    img.alt = file.name
    link.append(img)
    const caption = document.createElement('span')
    caption.textContent = file.name
    link.append(caption)
    const photo = document.createElement('div')
    photo.append(link, homeworkActions(file))
    return photo
  }))
  list.replaceChildren(...latest.files.map(file => {
    const row = document.createElement('li')
    const name = document.createElement('b')
    name.textContent = file.name
    const meta = document.createElement('span')
    meta.textContent = file.subject + (isHomeworkImage(file) ? ' · 照片' : '')
    meta.dataset.subject = file.subject
    row.append(name, meta, homeworkActions(file))
    return row
  }))
}

function homeworkList(files, subject, query, date = '') {
  const q = query.trim().toLowerCase()
  const matches = files.filter(f => (subject === '全部' || f.subject === subject) && f.name.toLowerCase().includes(q) && (!date || homeworkDay(f) === date))
  const params = {subject, q}
  if (date) params.date = date
  return {matches, zip:'./download-zip?' + new URLSearchParams(params)}
}

function fileRow(file) {
  const row = document.createElement('li')
  row.innerHTML = `<span class="file-type"></span><b></b><span class="badge"></span><time></time>
    <small></small>`
  const [type,name,subject,time,size] = row.children
  const ext = file.name.split('.').at(-1).toUpperCase()
  type.textContent = ext.slice(0,4)
  type.dataset.ext = ext
  name.textContent = file.name
  subject.textContent = file.subject
  subject.dataset.subject = file.subject
  if (file.updated_at) {
    time.dateTime = file.updated_at
    time.textContent = file.updated_at.slice(0,16).replace('T',' ')
  } else {
    time.removeAttribute('datetime')
    time.textContent = '—'
  }
  size.textContent = file.size < 1024 ? file.size + ' B' : file.size < 1048576 ?
    (file.size / 1024).toFixed(1) + ' KB' : (file.size / 1048576).toFixed(1) + ' MB'
  row.append(homeworkActions(file))
  return row
}

function manualUploadPanel() {
  if (!localPreview) {
    return `<section class="manual-upload panel" aria-labelledby="manual-upload-title">
    <h2 id="manual-upload-title">人工补传</h2>
    <p>钉钉群文件没有自动同步下来时，先在电脑钉钉「2026级2班」手动下载，再在本机作业页提交。公开页不接收上传。</p>
    <p class="caption">请在运行本机作业预览的电脑浏览器打开每日作业，滚动到“人工补传”。小程序只说明步骤，不在手机里选择文件。</p>
  </section>`
  }
  return `<section class="manual-upload panel" aria-labelledby="manual-upload-title">
    <h2 id="manual-upload-title">人工补传</h2>
    <p>先在钉钉「2026级2班」手动下载到这台电脑，再选择文件。本机管理入口会先做隐私和完整性检查，图片、视频及无法校验的文件只留在本机隔离区。</p>
    <form id="manual-upload-form" action="/zzm-junior/api/manual-upload" method="post">
      <div class="upload-field"><label for="manual-file">选择已下载文件</label>
        <input id="manual-file" name="file" type="file" required></div>
      <div class="upload-field"><label for="manual-subject">科目</label>
        <select id="manual-subject" name="subject">
          <option value="语文">语文</option><option value="数学" selected>数学</option>
          <option value="英语">英语</option><option value="未分类">未分类</option>
        </select></div>
      <div class="upload-field"><label for="operator-username">专用操作者账号</label>
        <input id="operator-username" name="username" type="text" autocomplete="username" autocorrect="off" autocapitalize="none" spellcheck="false" enterkeyhint="next" required></div>
      <div class="upload-field"><label for="operator-password">操作者密码</label>
        <input id="operator-password" name="password" type="password" autocomplete="current-password" enterkeyhint="done" required></div>
      <button class="button" type="submit">登录并提交补传</button>
    </form>
    <p class="caption" role="status" aria-live="polite"></p>
    <small>账号只用于本次 CloudBase 操作者验证；提交结束后自动退出，不在浏览器保存会话。</small>
  </section>`
}

function bindManualUpload() {
  const form = main.querySelector('#manual-upload-form')
  if (!form) return
  const status = main.querySelector('.manual-upload [role=status]')
  const authOrigin = `https://${cloudbaseEnvironment}.api.tcloudbasegateway.com`
  form.addEventListener('submit', async event => {
    event.preventDefault()
    const input = form.elements.file
    if (!input.files.length) return
    const button = form.querySelector('button[type=submit]')
    button.disabled = true
    let operatorToken = null
    try {
      status.textContent = '正在验证专用操作者…'
      const loginResponse = await fetch(authOrigin + '/auth/v1/signin', {
        method:'POST', redirect:'error', credentials:'omit',
        headers:{'Content-Type':'application/json'},
        body:JSON.stringify({username:form.elements.username.value, password:form.elements.password.value})
      })
      form.elements.password.value = ''
      const login = await loginResponse.json()
      if (!loginResponse.ok || typeof login.access_token !== 'string' || !login.access_token) {
        status.textContent = '操作者登录失败，请核对专用账号。'
        return
      }
      operatorToken = login.access_token
      status.textContent = '正在本机收件、检查并发布…'
      const file = input.files[0]
      const response = await fetch(form.action, {method:'POST', body:file, redirect:'error', credentials:'omit', headers:{
        'Content-Type':'application/octet-stream', 'X-Homework':'sync', 'X-Homework-Session':operatorToken,
        'X-File-Name':encodeURIComponent(file.name), 'X-File-Subject':encodeURIComponent(form.elements.subject.value)
      }})
      if (response.status === 403) {
        status.textContent = '该账号不在补传操作者白名单或会话已失效。'
        return
      }
      const result = await response.json()
      const messages = {
        received_pending_publish:'已收件到本机私有待发布区，尚未上传或公开。',
        published:'上传并核验通过，清单发布通过。',
        already_published:'内容已存在，清单已发布，未重复上传。',
        duplicate:'内容已存在，未重复上传。',
        rejected:'隐私或完整性检查未通过，仅保留在本机隔离区。'
      }
      if (result.status === 'publish_failed') {
        status.textContent = result.upload_verified ? '上传已核验，但清单发布未确认成功。' : '上传或清单发布未确认成功。'
      } else {
        status.textContent = messages[result.status] || '提交结果未确认，未公开。'
      }
    } catch {
      status.textContent = '登录或提交未完成，未公开。请检查网络与本机作业预览服务。'
    } finally {
      form.elements.password.value = ''
      if (operatorToken) {
        try {
          const logout = await fetch(authOrigin + '/auth/v1/user/signout', {
            method:'POST', redirect:'error', credentials:'omit',
            headers:{Authorization:'Bearer ' + operatorToken}
          })
          if (logout.status !== 200) status.textContent += ' 云端退出未确认。'
        } catch {
          status.textContent += ' 云端退出未确认。'
        }
      }
      button.disabled = false
    }
  })
}

function homeworkView(id) {
  main.innerHTML = `<div class="heading title archive-title"><h1>每日作业</h1>
      <button class="sync" ${localPreview ? 'disabled' : 'hidden'}>${icon('sync')}立即同步</button></div>
    <section class="panel latest-homework" aria-live="polite">
      <div class="heading"><h2 id="latest-title">最新作业</h2></div>
      <p class="caption" id="latest-status">正在读取作业…</p>
      <div class="latest-photos" id="latest-photos" hidden></div>
      <ul class="latest-files" id="latest-files"></ul>
    </section>
    <p class="caption">${localPreview ? '每天 21:00 自动同步' : '公开下载，每天同步后更新'}　<span role="status">${localPreview ? '正在读取本机作业…' : '正在读取作业…'}</span></p>
    <button class="retry" hidden>重新读取</button>
    <section class="archive" hidden>
      <div class="filters">
        <div class="file-tabs" role="group" aria-label="按科目筛选"></div>
        <label class="date-filter">最后更新
          <select aria-label="按最后更新日期筛选"><option value="">全部日期</option></select>
        </label>
        <label class="search">${icon('search')}<input type="search" aria-label="搜索文件名" placeholder="搜索文件名"></label>
      </div>
      <div class="results"><span aria-live="polite"></span>
        <a class="button" download>${icon('download')}打包下载当前列表</a></div>
      <div class="panel file-panel">
        <div class="file-head"><span>文件名</span><span>科目</span><span>最后更新</span><span>大小</span><span>操作</span></div>
        <ul aria-label="作业文件"></ul>
        <p class="no-files" hidden>没有符合条件的文件。<button>清除筛选</button></p>
      </div>
    </section>${manualUploadPanel()}`
  const el = selector => main.querySelector(selector)
  const archive = el('.archive')
  const status = el('[role="status"]')
  const sync = el('.sync')
  const retry = el('.retry')
  const search = el('input[type=search]')
  const date = el('select')
  const tabs = el('.file-tabs')
  const zip = el('.results a')
  let files, timer
  let selected = homeworkSubjects.find(([key]) => key === id)?.[1] || '全部'
  function fillDates() {
    const days = [...new Set(files.map(homeworkDay).filter(Boolean))].sort().reverse()
    const current = date.value
    date.replaceChildren()
    const all = document.createElement('option')
    all.value = ''
    all.textContent = '全部日期'
    date.append(all)
    for (const day of days) {
      const option = document.createElement('option')
      option.value = day
      option.textContent = day
      date.append(option)
    }
    date.value = days.includes(current) ? current : ''
  }
  function update() {
    const {matches, zip:href} = homeworkList(files, selected, search.value, date.value)
    for (const button of tabs.children) button.setAttribute('aria-pressed', button.dataset.name === selected)
    el('.results span').textContent = selected + ' · ' + matches.length + ' 个文件'
    el('.file-panel ul').replaceChildren(...matches.map(fileRow))
    el('.no-files').hidden = matches.length > 0
    zip.hidden = !matches.length
    zip.href = localPreview ? href : '#'
    zip.onclick = localPreview ? null : async event => {
      event.preventDefault()
      zip.setAttribute('aria-busy', 'true')
      try {
        await downloadPublicZip(matches, selected === '全部' ? '每日作业.zip' : selected + '作业.zip')
      } catch {
        status.textContent = '打包下载失败，请改用单个文件下载。'
      } finally {
        zip.removeAttribute('aria-busy')
      }
    }
  }
  function choose(button) {
    selected = button.dataset.name
    history.replaceState(null, '', '#homework' + (button.dataset.id ? '/' + button.dataset.id : ''))
    update()
  }
  search.oninput = update
  date.onchange = update
  el('.no-files button').onclick = () => {
    search.value = ''
    date.value = ''
    choose(tabs.firstElementChild)
    search.focus()
  }
  function failed() {
    status.textContent = localPreview ? '无法连接本机作业站，请检查 8765 服务。' : '无法读取公开作业清单。'
    const latestStatus = el('#latest-status')
    if (latestStatus) latestStatus.textContent = localPreview ? '暂时无法读取本机作业' : '暂时无法读取公开作业'
    retry.hidden = false
    archive.hidden = true
    sync.disabled = true
  }
  async function load() {
    retry.hidden = true
    status.textContent = localPreview ? '正在读取本机作业…' : '正在读取作业…'
    try {
      const data = await archiveRequest('files')
      if (!archive.isConnected) return
      files = data.files
      renderLatestHomework(files)
      fillDates()
      tabs.replaceChildren()
      for (const [key,name] of [['','全部'], ...homeworkSubjects]) {
        const count = key ? files.filter(f => f.subject === name).length : files.length
        if (key === 'other' && !count && name !== selected) continue
        const button = document.createElement('button')
        button.dataset.name = name
        button.dataset.id = key
        button.innerHTML = `${name} <b>${count}</b>`
        button.onclick = () => choose(button)
        tabs.append(button)
      }
      update()
      archive.hidden = false
      status.textContent = localPreview ? syncLabel(data.last_sync, data.syncing) : (data.published_at ? '上次发布 ' + data.published_at.slice(0,16).replace('T',' ') : '可下载')
      sync.disabled = !localPreview || data.syncing
      if (localPreview && data.syncing) waitForSync()
    } catch {
      failed()
    }
  }
  function waitForSync() {
    if (!archive.isConnected) return
    timer = setTimeout(async () => {
      try {
        const state = await archiveRequest('status')
        if (!archive.isConnected) return
        if (state.syncing) waitForSync()
        else {
          await load()
          if (!archive.hidden) status.textContent = syncLabel(state, state.syncing)
        }
      } catch {
        failed()
      }
    }, 2000)
  }
  sync.onclick = async () => {
    if (!confirm('将使用本机钉钉同步班级群作业，已有的同名文件会跳过。现在开始吗？')) return
    sync.disabled = true
    try {
      const result = await archiveRequest('sync', {method:'POST', headers:{'X-Homework':'sync'}})
      status.textContent = result.ok ? '已请求同步，正在检查进度…' : '已有同步任务，正在检查进度…'
      waitForSync()
    } catch {
      failed()
    }
  }
  retry.onclick = load
  bindManualUpload()
  load()
  return () => clearTimeout(timer)
}

function emptyBlock(subject, title, text) {
  return `<section class="empty panel">
    <div class="kicker">${subject.name}　/　${subject.term}</div>
    <h1>${title}</h1>
    <p>${text}</p>
    <div class="actions"><a class="button" href="#homework">回到作业 ${arrow}</a>
    <a href="${href(math, 'home')}">先看数学 ${arrow}</a></div>
  </section>`
}

function subjectHome(subject) {
  if (!subject.ready) {
    return emptyBlock(subject, subject.name + '回看', '本科目还没有脱敏后的测验、复盘或练习。有材料后，会按数学同样的方式加入档案、薄弱点和错题重练。现在不展示推测内容。')
  }
  const n = stats(subject)
  const top = subject.topics[0]
  return `
    <div class="intro"><h1>${subject.name}回看</h1><p>${n.papers} 份测验　/　${n.notes} 条复盘　/　${n.drills} 道变式</p>
      <a href="#homework/math">数学作业 ${arrow}</a></div>
    <section class="hero">
      <div class="pitch">
        <div class="eyebrow"><i></i> 优先练习　·　${frequency(top, subject)} 份卷出现符号错误</div>
        <h2>去掉绝对值，<br>别漏了<span>负号</span>。</h2>
        <p>${top.why}</p>
        <div class="actions"><a class="button gold" href="${href(subject, 'drill', top.id)}">练 ${top.drills.length} 道变式 ${arrow}</a>
        <a class="light" href="${href(subject, 'topic', top.id)}">看原题与分析 ${arrow}</a></div>
      </div>
      <a class="board" href="${paperLink(subject.papers.find(p => p.id === 's04'), 20, subject)}" aria-label="打开第 04 套第 20 题，查看原题与作答">
        <div>第 04 套　/　第 20 题 <span>↗</span></div>
        <svg viewBox="0 0 380 194" role="img" aria-label="数轴上 a 在负一和零之间，绝对值 a 等于负 a">
          <g fill="none" stroke="#acd7c6" stroke-width="1.6" stroke-linecap="round">
            <path d="M15 76H363l-10-5m10 5-10 5M36 70v12m111-12v12m111-12v12M86 70v12m217-12v12m30-12v12"/>
            <path d="M87 61Q110 23 146 61l-9-2m9 2-2-8" stroke="#ffd477" stroke-width="2.5"/>
          </g>
          <g fill="#f5faf5" text-anchor="middle" font-family="Georgia,serif" font-size="20">
            <text x="36" y="106">−1</text><text x="147" y="106">0</text><text x="258" y="106">1</text>
            <g font-style="italic"><text x="303" y="106">b</text><text x="333" y="106">c</text>
            <text x="86" y="107" fill="#ffda7c" font-size="25">a</text>
            <text x="190" y="163" font-size="39">| a | = <tspan fill="#ffda7c">−a</tspan></text></g>
          </g>
          <circle cx="86" cy="76" fill="#ffda7c" r="5"/>
          <path d="M205 176q27-6 49-3" stroke="#ffce68" fill="none" stroke-width="3" stroke-linecap="round"/>
        </svg>
      </a>
    </section>
    <div class="columns">
      <section>
        <div class="heading"><h2>接下来练什么</h2><a href="${href(subject, 'topics')}">全部专题 ${arrow}</a></div>
        <div class="panel">${subject.topics.slice(1,4).map((t,i) => item(subject, t, i+1)).join('')}</div>
      </section>
      <section>
        <div class="heading"><h2>按卷回看</h2><a href="${href(subject, 'papers')}">测验档案 ${arrow}</a></div>
        <div class="panel quick">
          <div class="tiles">${subject.papers.map(p => `<a href="${paperLink(p, p.notes[0].q, subject)}">${p.title}</a>`).join('')}</div>
          <p>按卷名排列 · 未收录第 06 套</p>
        </div>
      </section>
    </div>`
}

function books(subject) {
  if (!subject.ready || !subject.workbook.length) {
    return emptyBlock(subject, '错题集', '本科目还没有可打印的错题册，也没有按页重练。有核对过的错答后，再放入学生练习和家长核对材料。')
  }
  return `<div class="heading title"><h1>错题集</h1><a href="${href(subject, 'workbook', 'index')}">查题号与原卷 ${arrow}</a></div>
    <p class="lead">先做学生册，再用家长册核对。整册可打开 PDF 打印，单页可在下方选题练习。</p>
    <div class="books">
      ${subject.books.map(([id,title,pages,desc]) =>
        `<section class="panel book ${id}">
          <div class="kicker">A4　/　${pages}</div><h2>${title}</h2><p>${desc}</p>
          <div class="actions"><a class="button ${id==='student'?'gold':''}" href="./${id}.pdf" target="_blank" rel="noopener" aria-label="查看并打印${title}">查看与打印 ↗</a>
            <a href="./${id}.pdf" download="${title}.pdf" aria-label="下载${title} PDF">下载 PDF</a></div>
        </section>`).join('')}
    </div>
    <div class="heading"><h2>按页重练</h2><small>18 道错答 · 6 道补答</small></div>
    <div class="topic-list panel">${subject.workbook.map((s,i)=>`<a class="topic-row" href="${href(subject, 'workbook', i+1)}">
      <span class="sequence">${number(i+1)}</span>
      <div><h3>${s.title}</h3><p>${s.tip}</p></div>${arrow}</a>`).join('')}</div>`
}

function worksheet(subject, page) {
  const sheet = subject.workbook[page-1]
  return `<div class="sheet">
    <div class="row sheet-tools">${back(href(subject, 'workbook'),'错题集')}<button class="button" id="print-sheet">打印本页（无答案）</button></div>
    <div class="kicker">错题重练　/　第 ${page} 页</div>
    <h1>${sheet.title}</h1><p class="lead">${sheet.tip}</p>
    ${sheet.items.map(([group,prompt,answer,steps],i)=>{
      const g = subject.groups[group-1]
      const p = subject.papers.find(p=>p.id===g.id)
      return `<article class="panel drill">
        <div class="row"><b class="badge">${number((page-1)*3+i+1)}</b>
          <a href="${paperLink(p,g.q,subject)}">${p.title} · ${question(g.q)} ↗</a></div>
        <h2>${prompt}</h2>
        <details><summary>答案与分步讲解</summary>
          <div class="solution"><b>${answer}</b><ol>${steps.map(s=>`<li>${s}</li>`).join('')}</ol></div>
        </details>
        <div class="writing">答　_________________________________　　　 □ 独立完成　□ 再练</div>
      </article>`
    }).join('')}
    <div class="heading">
      ${page>1?back(href(subject, 'workbook', page-1),'上一页'):back(href(subject, 'workbook'),'全部练习')}
      ${page<subject.workbook.length?`<a href="${href(subject, 'workbook', page+1)}">下一页 ${arrow}</a>`:`<a href="${href(subject, 'workbook')}">回到错题集</a>`}
    </div></div>`
}

function bookIndex(subject) {
  const records = new Map(notesOf(subject).map(n=>[n.paper.id+'/'+n.q, n]))
  const rows = subject.groups.map((g,i)=>{
    const key = g.id+'/'+g.q
    const n = records.get(key)
    records.delete(key)
    const index = subject.workbook.findIndex(s=>s.items.some(([group])=>group===i+1))
    return { ...g, paper:subject.papers.find(p=>p.id===g.id), group:number(i+1), sheet:index+1,
      state:n?.state || '仅旧册', topic:n?.topic }
  }).concat([...records.values()])
  const filters = {
    '全部':()=>true,
    '本册':r=>r.sheet,
    '错答':r=>r.state==='错答',
    '待补':r=>['卡上留空','部分作答'].includes(r.state),
    '待核实':r=>r.state==='待核实',
    '正例':r=>r.state==='正例',
    '仅旧册':r=>r.state==='仅旧册'
  }
  main.innerHTML = `${back(href(subject, 'workbook'),'错题集')}<h1>选题索引</h1>
    <p class="lead">按题号回看原卷。旧册页码供查阅原来的纸质资料，仅旧册收录的题不判定为错答。</p>
    <div class="lookup">
      <input type="search" aria-label="搜索题目" placeholder="输入知识点、题号或旧册组号">
      <select aria-label="按卷筛选"><option value="">全部测验</option>${subject.papers.map(p=>`<option value="${p.id}">${p.title}</option>`).join('')}</select>
      <select aria-label="按状态筛选">${Object.entries(filters).map(([label,f])=>`<option value="${label}">${label} · ${rows.filter(f).length}</option>`).join('')}</select>
    </div><p class="caption" aria-live="polite"></p><div class="panel matches"></div>`
  const search = main.querySelector('input')
  const [paper,kind] = main.querySelectorAll('select')
  function update() {
    const term = search.value.replaceAll(' ','')
    const matches = rows.filter(r=>{
      const text = [r.paper.title, question(r.q), r.title, topicOf(subject, r.topic)?.name, r.group?'旧册'+r.group+'组':'']
      return (!paper.value || r.paper.id===paper.value) && filters[kind.value](r) && text.join('').replaceAll(' ','').includes(term)
    })
    main.querySelector('.caption').textContent = matches.length ? '找到 '+matches.length+' 条记录' : '没有匹配的题目，试试其他关键词或筛选条件。'
    main.querySelector('.matches').innerHTML = matches.map(r=>`<article class="source">
      <div><div class="row">${badge(r)}<b>${r.paper.title} · ${question(r.q)}</b></div>
      <h3>${r.title}</h3>${r.group?`<small>旧册 ${r.group} 组　练习 ${r.pages} 页　解析 ${r.solution} 页</small>`:''}</div>
      <div class="links">${r.sheet?`<a href="${href(subject, 'workbook', r.sheet)}">重练第 ${r.sheet} 页</a>`:''}
        <a href="${paperLink(r.paper,r.q,subject)}">看原卷</a>${r.topic?`<a href="${href(subject, 'drill', r.topic)}">同类练习</a>`:''}
      </div></article>`).join('')
  }
  search.oninput = paper.onchange = kind.onchange = update
  update()
}

function catalogView(subject) {
  if (!subject.papers.length) return emptyBlock(subject, '测验档案', '本科目还没有可回看的试卷。收到脱敏材料并核对题号后，才会出现在这里。')
  const n = stats(subject)
  return `<h1>测验档案</h1>
    <p class="lead">共 ${n.papers} 份卷、${n.pages} 张脱敏图。按卷名排列，测验日期待核实。未收到第 06 套材料。</p>
    <div class="paper-list">${subject.papers.map(p => `<article class="panel">
      <a class="paper-title" href="${paperLink(p, p.notes[0].q, subject)}"><h2>${p.title}</h2>${arrow}</a>
      <small>${p.pages.length} 张图　·　${p.notes.length} 条复盘</small>
      <p>${p.summary}</p>
      <div class="links">${p.notes.map(n => `<a title="${n.title}" href="${paperLink(p,n.q,subject)}">${question(n.q)}</a>`).join('')}</div>
    </article>`).join('')}</div>`
}

function topicList(subject, practice) {
  if (!subject.topics.length) {
    return emptyBlock(subject, practice ? '变式练习' : '薄弱点', practice
      ? '本科目还没有核对过的变式题。有复盘结论后，再按专题补练习和分步讲解。'
      : '本科目还没有跨卷分析。没有卷面证据时，不列出薄弱点。')
  }
  return `<h1>${practice ? '变式练习' : '薄弱点'}</h1>
    <p class="lead">${practice ? '选一个专题，先在纸上作答，再展开分步讲解。' : '按练习建议排列。份数只计有问题记录的不同卷，含未完成项，不含正例和待核实项。'}</p>
    <div class="topic-list panel">${subject.topics.map((t,i) => item(subject, t, i, practice)).join('')}</div>`
}

function topicView(subject, t) {
  const refs = references(subject, t)
  return `${back(href(subject, 'topics'),'全部薄弱点')}
    <section class="overview panel">
      <div class="kicker">AI 跨卷分析 · ${frequency(t, subject)} 份卷有需复核的表现</div>
      <h1>${t.name}</h1>
      <p>${t.why}</p>
      <h3>${t.label}</h3><p>${t.method}</p>
      <a class="button" href="${href(subject, 'drill', t.id)}">练 ${t.drills.length} 道变式 ${arrow}</a>
    </section>
    <div class="heading"><h2>回到卷面</h2><small>含对照例题</small></div>
    <div class="panel">${refs.map(n => `<a class="source" href="${paperLink(n.paper,n.q,subject)}">
      <div><div class="row">${badge(n)} <b>${n.paper.title} · ${question(n.q)}</b></div>
      <h3>${n.title}</h3><p>${n.seen}</p></div>${arrow}</a>`).join('')}</div>`
}

function exercises(subject, t) {
  return `${back(href(subject, 'practice'),'全部变式练习')}
    <h1>${t.name}</h1><p class="lead">${t.label} · 先独立写下步骤，再核对答案。</p>
    ${t.drills.map(([prompt, answer, steps], i) => `<article class="panel drill">
      <div class="kicker">变式 ${number(i + 1)} / ${number(t.drills.length)}</div>
      <h2>${prompt}</h2>
      <details><summary>答案与分步讲解</summary>
        <div class="solution"><b>${answer}</b><ol>${steps.map(step => `<li>${step}</li>`).join('')}</ol></div>
      </details>
    </article>`).join('')}
    <div class="heading"><a href="${href(subject, 'topic', t.id)}">回看原题与分析 ${arrow}</a>
      <a href="${href(subject, 'practice')}">换个专题 ${arrow}</a></div>`
}

function analysis(subject, n) {
  if (!n) return `<section class="panel review"><h2>本题可查阅卷面</h2><p>尚未收录这道题的单独分析。没有记录的题目不推定为正确。</p></section>`
  const t = topicOf(subject, n.topic)
  return `<section class="panel review">
    <div class="row">${badge(n)}<a href="${href(subject, 'topic', t.id)}">${t.name} ↗</a></div>
    <h2>${n.title}</h2>
    <h3>卷面记录</h3><p>${n.seen}</p>
    <h3>AI 分析</h3><p>${n.analysis}</p>
    <div class="actions"><a class="button" href="${href(subject, 'drill', t.id)}">练同类题 ${arrow}</a>
    <a href="${href(subject, 'topic', t.id)}">跨卷对照</a></div>
  </section>`
}

function pageTitle(p, pg) {
  const group = p.pages.filter(other => other.kind === pg.kind)
  return pg.kind + (group.length > 1 ? ' ' + (group.indexOf(pg) + 1) : '')
}

function paperView(subject, p, q) {
  const questions = [...new Set(p.pages.flatMap(pg => Object.keys(pg.points)))]
  if (!questions.includes(q)) q = String(p.notes[0].q)
  const n = p.notes.find(row => String(row.q) === q)
  return `${back(href(subject, 'papers'),'测验档案')}
    <div class="heading title"><h1>${p.title}</h1>
      <select aria-label="切换测验" id="paper">${subject.papers.map(o => `<option value="${paperLink(o, o.notes[0].q, subject)}" ${p === o ? 'selected' : ''}>${o.title}</option>`).join('')}</select>
    </div>
    <p class="lead"><b>AI 卷评　</b>${p.summary}</p>
    <div class="toolbar">
      <select id="question" aria-label="定位题号">${questions.map(k => `<option value="${paperLink(p,k,subject)}" ${q === k ? 'selected' : ''}>${question(k)}</option>`).join('')}</select>
      <div class="links">${p.notes.map(o => `<a class="${o === n ? 'active' : ''}" title="${o.title}" href="${paperLink(p,o.q,subject)}">${o.q} 题</a>`).join('')}</div>
    </div>
    <div class="paper-view">
      <section>
        <div class="panel viewer"></div>
        <p class="caption">${p.gap}</p>
        <details class="directory">
          <summary>整卷索引 · ${p.pages.length} 张图</summary>
          ${p.pages.map((pg,i) => {
            const keys = Object.keys(pg.points).filter(k => k !== '附')
            return `<button data-sheet="${i}">${pageTitle(p,pg)}　${keys[0]}–${keys.at(-1)} 题${pg.points['附'] ? ' 及附加题' : ''} ↗</button>`
          }).join('')}
        </details>
      </section>
      ${analysis(subject, n)}
    </div>
    <div class="heading"><h2>本卷复盘</h2><small>${p.notes.length} 条</small></div>
    <div class="panel">${p.notes.map(o => `<a class="source ${o === n ? 'selected' : ''}" href="${paperLink(p,o.q,subject)}">
      <div class="row">${badge(o)}<b>${question(o.q)}</b>${o.title}</div>${arrow}</a>`).join('')}</div>`
}

function viewer(container, p, q, start, full = false) {
  const sheets = q ? p.pages.filter(pg => pg.points[q]) : p.pages
  let current = start || sheets[0]
  let zoom
  const title = q ? question(q) : '整卷'
  container.innerHTML = `<div class="controls">
    <b>${title}</b>
    <div class="switch">${sheets.map(pg => `<button>${pageTitle(p, pg)}</button>`).join('')}</div>
    <button class="toggle">${full ? '关闭 ×' : '放大 ↗'}</button>
    </div>
    <div class="viewport" tabindex="0" aria-label="卷面，可滚动查看"><img draggable="false" alt=""></div>
    <div class="tools">
      <button class="fit">整图</button>${q ? '<button class="locate">定位本题</button>' : ''}
      <button aria-label="缩小" class="minus">−</button>
      <button aria-label="放大一级" class="plus">＋</button>
    </div>`
  const el = name => container.querySelector('.' + name)
  const viewport = el('viewport')
  const img = viewport.querySelector('img')
  const tabs = [...container.querySelectorAll('.switch button')]
  function setSize(value, target) {
    const x = target ? target[0]/100 : (viewport.scrollLeft + viewport.clientWidth/2) / img.width
    const y = target ? target[1]/100 : (viewport.scrollTop + viewport.clientHeight/2) / img.height
    const fit = Math.min(viewport.clientWidth, viewport.clientHeight * img.naturalWidth / img.naturalHeight)
    zoom = Math.max(1, Math.min(9, value))
    img.style.width = Math.round(zoom * fit) + 'px'
    viewport.scrollLeft = x * img.width - viewport.clientWidth/2
    viewport.scrollTop = y * img.height - viewport.clientHeight/2
    el('minus').disabled = zoom === 1
    el('plus').disabled = zoom === 9
  }
  function locate() {
    if (!img.naturalWidth) return
    const ratio = img.naturalWidth / img.naturalHeight
    const width = Math.min(viewport.clientWidth, viewport.clientHeight * ratio)
    const factor = ratio < 1 ? 1.16 : current.kind === '答题卡' ? 2.8 : 1.94
    const scale = full && viewport.clientWidth < 760 ? 1.65 : 1
    const [x, y] = current.points[q] || [50,50]
    const leftShift = 50 * (1 - 1/scale) / factor
    setSize(q ? factor * scale * viewport.clientWidth / width : 1, [x - leftShift,y])
  }
  function show(pg) {
    current = pg
    tabs.forEach((tab,i) => tab.setAttribute('aria-pressed', sheets[i] === pg))
    img.alt = p.title + ' · ' + title + ' · ' + pageTitle(p,pg)
    img.onload = locate
    img.src = imagePath(p,pg)
  }
  tabs.forEach((tab,i) => { tab.onclick = () => show(sheets[i]) })
  el('toggle').onclick = () => {
    if (full) return dialog.close()
    dialog.showModal()
    closeViewer = viewer(dialog,p,q,current,true)
  }
  el('fit').onclick = () => setSize(1,[50,50])
  if (q) el('locate').onclick = locate
  el('minus').onclick = () => setSize(zoom/1.45)
  el('plus').onclick = () => setSize(zoom*1.45)
  viewport.onpointerdown = e => {
    if (e.pointerType !== 'mouse') return
    viewport.setPointerCapture(e.pointerId)
    const x = viewport.scrollLeft + e.clientX
    const y = viewport.scrollTop + e.clientY
    viewport.onpointermove = move => viewport.scrollTo(x - move.clientX, y - move.clientY)
    viewport.onlostpointercapture = () => { viewport.onpointermove = null }
  }
  const resize = new ResizeObserver(locate)
  resize.observe(viewport)
  show(current)
  return () => resize.disconnect()
}

let dispose
let closeViewer
if (dialog) {
  dialog.onclose = () => {
    closeViewer?.()
    dialog.replaceChildren()
  }
}

function paintChrome(route) {
  const active = route.subject?.id || 'homework'
  if (document.body) document.body.dataset.subject = active
  if (subjectNav) {
    const links = [{id:'homework', name:'每日作业'}, ...visibleSubjects]
    subjectNav.innerHTML = links.map(s => `<a href="#${s.id}"${active === s.id ? ' aria-current="page"' : ''}>${s.name}</a>`).join('')
  }
  if (sectionNav) {
    if (!route.subject) {
      sectionNav.hidden = true
      sectionNav.replaceChildren()
    } else {
      sectionNav.hidden = false
      const current = ['paper'].includes(route.section) ? 'papers'
        : ['topic'].includes(route.section) ? 'topics'
        : ['drill'].includes(route.section) ? 'practice'
        : route.section
      sectionNav.innerHTML = sections.map(([id, label]) => `<a href="${href(route.subject, id)}"${current === id ? ' aria-current="page"' : ''}>${label}</a>`).join('')
    }
  }
}

function render() {
  if (dialog?.open) dialog.close()
  dispose?.()
  dispose = null
  const route = parseRoute()
  const subject = route.subject
  const q = route.key
  const p = subject?.papers.find(o => o.id === route.id)
  const t = subject && topicOf(subject, route.id)
  paintChrome(route)
  if (!subject && route.section === 'homework') {
    dispose = homeworkView(route.id)
  } else if (route.section === 'paper' && p) {
    main.innerHTML = paperView(subject, p, q)
    const selected = decodeURIComponent(main.querySelector('#question').selectedOptions[0].value.split('/').at(-1))
    dispose = viewer(main.querySelector('.viewer'), p, selected)
    main.querySelectorAll('select').forEach(select => { select.onchange = () => { location.hash = select.value } })
    main.querySelectorAll('[data-sheet]').forEach(button => {
      button.onclick = () => {
        dialog.showModal()
        closeViewer = viewer(dialog, p, null, p.pages[button.dataset.sheet], true)
      }
    })
  } else if (route.section === 'workbook') {
    if (!subject.ready) main.innerHTML = books(subject)
    else if (route.id === 'index') bookIndex(subject)
    else if (Number.isInteger(+route.id) && subject.workbook[route.id-1]) {
      main.innerHTML = worksheet(subject, +route.id)
      main.querySelector('#print-sheet').onclick = () => window.print()
    } else main.innerHTML = books(subject)
  } else if (route.section === 'papers') {
    main.innerHTML = catalogView(subject)
  } else if (route.section === 'topic' && t) {
    main.innerHTML = topicView(subject, t)
  } else if (route.section === 'drill' && t) {
    main.innerHTML = exercises(subject, t)
  } else if (route.section === 'topics' || route.section === 'practice') {
    main.innerHTML = topicList(subject, route.section === 'practice')
  } else if (subject) {
    main.innerHTML = subjectHome(subject)
  } else {
    dispose = homeworkView()
  }
  const heading = main.querySelector('h1')
  document.title = (heading?.textContent || '每日作业') + ' · 学习回看'
  main.focus?.({ preventScroll:true })
  window.scrollTo(0,0)
}

document.querySelector('.skip')?.addEventListener?.('click', event => {
  event.preventDefault()
  main.focus()
})
window.addEventListener('hashchange', render)
render()
