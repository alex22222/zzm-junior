const field = id => document.getElementById(id)
const value = id => field(id).value.trim()
const canvas = document.querySelector('canvas')
const ctx = canvas.getContext('2d', {alpha:false})
const pages = []
const notes = []
const points = {}
let photo

for (const t of topics) field('topic').add(new Option(t.name, t.id))

function validCode() {
  return /^[a-z][a-z0-9]{1,15}$/.test(value('code')) && !papers.some(p => p.id === value('code'))
}

function next() {
  return field('extra').checked ? '附' : String(Number(value('first')) + Object.keys(points).length)
}

function paint() {
  if (!photo) return
  ctx.drawImage(photo, 0, 0)
  field('first').disabled = Object.keys(points).length > 0
  field('prompt').textContent = points['附'] ? '已标到附加题' : '请点第 ' + next() + ' 题，若已点完请下载本图。'
  const size = canvas.width / 55
  ctx.font = 'bold ' + size + 'px sans-serif'
  for (const [q, [x, y]] of Object.entries(points)) {
    ctx.fillStyle = '#105643'
    ctx.fillRect(x*canvas.width/100, y*canvas.height/100 - size, 2*size, 1.25*size)
    ctx.fillStyle = 'white'
    ctx.fillText(q, x*canvas.width/100, y*canvas.height/100)
  }
}

function clearPage() {
  photo?.close()
  photo = null
  canvas.hidden = true
  field('prompt').textContent = ''
  field('review').checked = field('extra').checked = field('first').disabled = false
  for (const q of Object.keys(points)) delete points[q]
}

field('image').onchange = async e => {
  clearPage()
  if (!e.target.files.length) return
  try {
    photo = await createImageBitmap(e.target.files[0])
  } catch {
    return alert('无法打开图片，请用本机工具另存为 PNG 或 JPEG。')
  }
  canvas.width = photo.width
  canvas.height = photo.height
  canvas.hidden = false
  paint()
}
field('first').oninput = field('extra').onchange = paint
field('undo').onclick = () => {
  delete points[Object.keys(points).at(-1)]
  field('extra').checked = false
  paint()
}
canvas.onclick = e => {
  if (points['附']) return
  if (!Number.isInteger(+value('first')) || +value('first') < 1) return alert('请填写正整数首题号。')
  const rect = canvas.getBoundingClientRect()
  const percent = v => Math.max(1, Math.min(100, Math.round(100*v)))
  points[next()] = [percent((e.clientX-rect.left)/rect.width), percent((e.clientY-rect.top)/rect.height)]
  paint()
}

// 只输出单个可见的 VP8 图像块，丢弃附带的数据。
function imageOnly(buffer) {
  const view = new DataView(buffer)
  const read = offset => view.getUint32(offset, true)
  let pos = 12
  while (pos + 8 <= buffer.byteLength) {
    const length = read(pos+4)
    const end = pos + 8 + length + length%2
    if (read(pos) === 0x20385056) {
      const header = buffer.slice(0,12)
      new DataView(header).setUint32(4, 4 + end - pos, true)
      return new Blob([header,buffer.slice(pos,end)], {type:'image/webp'})
    }
    pos = end
  }
}

function addLine(list, text) {
  const line = document.createElement('li')
  line.textContent = text
  field(list).append(line)
  field('output').value = ''
}

field('save').onclick = async () => {
  if (!validCode()) return alert('请填写未使用的编号，以小写字母开头，共 2 至 16 个字母或数字。')
  const keys = Object.keys(points)
  if (!photo || !keys.some(k => k !== '附') || !field('review').checked) return alert('请选图、定位题号并确认已脱敏。')
  const clean = document.createElement('canvas')
  clean.width = photo.width
  clean.height = photo.height
  clean.getContext('2d', {alpha:false}).drawImage(photo,0,0)
  const blob = await new Promise(resolve => clean.toBlob(resolve, 'image/webp', .82))
  const image = blob?.type === 'image/webp' && imageOnly(await blob.arrayBuffer())
  if (!image) return alert('无法生成 WebP，请使用桌面 Chrome。')
  const link = document.createElement('a')
  link.download = value('code') + '-' + (pages.length + 1) + '.webp'
  link.href = URL.createObjectURL(image)
  link.click()
  setTimeout(() => URL.revokeObjectURL(link.href), 10000)
  pages.push({kind:value('kind'),points:{...points}})
  addLine('saved',link.download + '　' + value('kind') + '　' + keys.join('、'))
  field('code').disabled = true
  clearPage()
  field('image').value = ''
}

field('add').onclick = () => {
  const q = Number(value('q'))
  if (!pages.some(pg => pg.points[q]) || notes.some(n => n.q === q)) return alert('请填已定位、尚未录入分析的题号。')
  if (!value('name') || !value('seen') || !value('analysis')) return alert('请填全标题、记录和分析。')
  notes.push(note(q, value('topic'), value('state'), value('name'), value('seen'), value('analysis')))
  addLine('added', q + '　' + value('name'))
  for (const id of ['q','name','seen','analysis']) field(id).value = ''
}
field('remove').onclick = () => {
  notes.pop()
  field('added').lastElementChild?.remove()
  field('output').value = ''
}
field('generate').onclick = () => {
  const record = { id:value('code'), title:value('title'), summary:value('summary'), gap:value('gap'), pages, notes }
  if (!record.title || !record.summary || !record.gap || !notes.length) return alert('请补全卷名、卷评、材料说明和逐题分析。')
  if (/[<>&]/.test(JSON.stringify(record))) return alert('请用全角数学符号，避免输入 HTML 标记。')
  field('output').value = ',\n' + JSON.stringify(record,null,2)
  field('output').select()
}
