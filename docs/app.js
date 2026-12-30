const main = document.querySelector('main')
const dialog = document.querySelector('dialog')
const entries = papers.flatMap(p => p.notes.map(n => ({ ...n, paper: p })))
const references = t => entries.filter(n => n.topic === t.id)
const problems = t => references(t).filter(n => !['正例', '待核实'].includes(n.state))
const frequency = t => new Set(problems(t).map(n => n.paper.id)).size
const question = q => q === '附' ? '附加题' : '第 ' + q + ' 题'
const paperLink = (p, q = p.notes[0].q) => '#paper/' + p.id + '/' + encodeURIComponent(q)
const topic = id => topics.find(t => t.id === id)
const arrow = '<span aria-hidden="true">→</span>'
const back = (route, title) => `<a class="back" href="#${route}">← ${title}</a>`
const number = n => String(n).padStart(2, '0')
const imagePath = (p, page) => './pages/' + p.id + '-' + (p.pages.indexOf(page) + 1) + '.webp'

function badge(n) {
  const style = ['正例','待核实'].includes(n.state) ? 'neutral' : n.state === '错答' ? 'red' : 'amber'
  return `<span class="badge ${style}">${n.state}</span>`
}

function item(t, i, practice = false) {
  const count = frequency(t)
  const info = practice ? t.drills.length + ' 道变式' : count > 1 ? '跨 ' + count + ' 份卷' : '单卷观察'
  return `<a class="topic-row" href="#${practice ? 'drill' : 'topic'}/${t.id}">
    <span class="sequence">${number(i + 1)}</span>
    <div><h3>${t.name}</h3><p>${t.label}</p></div><span class="count">${info}</span>${arrow}
  </a>`
}

function home() {
  const top = topics[0]
  return `
    <div class="intro"><h1>学习总览</h1><p>${papers.length} 份测验　/　${entries.length} 条复盘　/　${topics.reduce((sum,t) => sum + t.drills.length, 0)} 道变式</p></div>
    <section class="hero">
      <div class="pitch">
        <div class="eyebrow"><i></i> 优先练习　·　${frequency(top)} 份卷出现符号错误</div>
        <h2>去掉绝对值，<br>别漏了<span>负号</span>。</h2>
        <p>${top.why}</p>
        <div class="actions"><a class="button gold" href="#drill/sign">练 ${top.drills.length} 道变式 ${arrow}</a>
        <a class="light" href="#topic/sign">看原题与分析 ${arrow}</a></div>
      </div>
      <a class="board" href="#paper/s04/20" aria-label="打开第 04 套第 20 题，查看原题与作答">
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
        <div class="heading"><h2>接下来练什么</h2><a href="#topics">全部专题 ${arrow}</a></div>
        <div class="panel">${topics.slice(1,4).map((t,i) => item(t,i+1)).join('')}</div>
      </section>
      <section>
        <div class="heading"><h2>按卷回看</h2><a href="#papers">测验档案 ${arrow}</a></div>
        <div class="panel quick">
          <div class="tiles">${papers.map(p => `<a href="${paperLink(p)}">${p.title}</a>`).join('')}</div>
          <p>按卷名排列 · 未收录第 06 套</p>
        </div>
      </section>
    </div>`
}

function catalog() {
  return `<h1>测验档案</h1>
    <p class="lead">共 ${papers.length} 份卷、${papers.reduce((sum,p) => sum + p.pages.length, 0)} 张脱敏图。按卷名排列，测验日期待核实。未收到第 06 套材料。</p>
    <div class="paper-list">${papers.map(p => `<article class="panel">
      <a class="paper-title" href="${paperLink(p)}"><h2>${p.title}</h2>${arrow}</a>
      <small>${p.pages.length} 张图　·　${p.notes.length} 条复盘</small>
      <p>${p.summary}</p>
      <div class="links">${p.notes.map(n => `<a title="${n.title}" href="${paperLink(p,n.q)}">${question(n.q)}</a>`).join('')}</div>
    </article>`).join('')}</div>`
}

function topicList(practice) {
  return `<h1>${practice ? '变式练习' : '薄弱点'}</h1>
    <p class="lead">${practice ? '选一个专题，先在纸上作答，再展开分步讲解。' : '按练习建议排列。份数只计有问题记录的不同卷，含未完成项，不含正例和待核实项。'}</p>
    <div class="topic-list panel">${topics.map((t,i) => item(t,i,practice)).join('')}</div>`
}

function topicView(t) {
  const refs = references(t)
  return `${back('topics','全部薄弱点')}
    <section class="overview panel">
      <div class="kicker">AI 跨卷分析 · ${frequency(t)} 份卷有需复核的表现</div>
      <h1>${t.name}</h1>
      <p>${t.why}</p>
      <h3>${t.label}</h3><p>${t.method}</p>
      <a class="button" href="#drill/${t.id}">练 ${t.drills.length} 道变式 ${arrow}</a>
    </section>
    <div class="heading"><h2>回到卷面</h2><small>含对照例题</small></div>
    <div class="panel">${refs.map(n => `<a class="source" href="${paperLink(n.paper,n.q)}">
      <div><div class="row">${badge(n)} <b>${n.paper.title} · ${question(n.q)}</b></div>
      <h3>${n.title}</h3><p>${n.seen}</p></div>${arrow}</a>`).join('')}</div>`
}

function exercises(t) {
  return `${back('practice','全部变式练习')}
    <h1>${t.name}</h1><p class="lead">${t.label} · 先独立写下步骤，再核对答案。</p>
    ${t.drills.map(([prompt, answer, steps], i) => `<article class="panel drill">
      <div class="kicker">变式 ${number(i + 1)} / ${number(t.drills.length)}</div>
      <h2>${prompt}</h2>
      <details><summary>答案与分步讲解</summary>
        <div class="solution"><b>${answer}</b><ol>${steps.map(step => `<li>${step}</li>`).join('')}</ol></div>
      </details>
    </article>`).join('')}
    <div class="heading"><a href="#topic/${t.id}">回看原题与分析 ${arrow}</a>
      <a href="#practice">换个专题 ${arrow}</a></div>`
}

function analysis(n) {
  if (!n) return `<section class="panel review"><h2>本题可查阅卷面</h2><p>尚未收录这道题的单独分析。没有记录的题目不推定为正确。</p></section>`
  const t = topic(n.topic)
  return `<section class="panel review">
    <div class="row">${badge(n)}<a href="#topic/${t.id}">${t.name} ↗</a></div>
    <h2>${n.title}</h2>
    <h3>卷面记录</h3><p>${n.seen}</p>
    <h3>AI 分析</h3><p>${n.analysis}</p>
    <div class="actions"><a class="button" href="#drill/${t.id}">练同类题 ${arrow}</a>
    <a href="#topic/${t.id}">跨卷对照</a></div>
  </section>`
}

function pageTitle(p, pg) {
  const group = p.pages.filter(other => other.kind === pg.kind)
  return pg.kind + (group.length > 1 ? ' ' + (group.indexOf(pg) + 1) : '')
}

function paper(p, q) {
  const questions = [...new Set(p.pages.flatMap(pg => Object.keys(pg.points)))]
  if (!questions.includes(q)) q = String(p.notes[0].q)
  const n = p.notes.find(row => String(row.q) === q)
  return `${back('papers','测验档案')}
    <div class="heading title"><h1>${p.title}</h1>
      <select aria-label="切换测验" id="paper">${papers.map(o => `<option value="${paperLink(o)}" ${p === o ? 'selected' : ''}>${o.title}</option>`).join('')}</select>
    </div>
    <p class="lead"><b>AI 卷评　</b>${p.summary}</p>
    <div class="toolbar">
      <select id="question" aria-label="定位题号">${questions.map(k => `<option value="${paperLink(p,k)}" ${q === k ? 'selected' : ''}>${question(k)}</option>`).join('')}</select>
      <div class="links">${p.notes.map(o => `<a class="${o === n ? 'active' : ''}" title="${o.title}" href="${paperLink(p,o.q)}">${o.q} 题</a>`).join('')}</div>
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
      ${analysis(n)}
    </div>
    <div class="heading"><h2>本卷复盘</h2><small>${p.notes.length} 条</small></div>
    <div class="panel">${p.notes.map(o => `<a class="source ${o === n ? 'selected' : ''}" href="${paperLink(p,o.q)}">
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
    // 全屏放大时保持题号所在的左边缘，右侧可滑动阅读。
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
dialog.onclose = () => {
  closeViewer?.()
  dialog.replaceChildren()
}

function render() {
  if (dialog.open) dialog.close()
  dispose?.()
  const [route, id, key] = location.hash.slice(1).split('/')
  const q = key === encodeURIComponent('附') ? '附' : key
  const p = papers.find(o => o.id === id)
  const t = topic(id)
  let section = 'home'
  if (route === 'paper' && p) {
    section = 'papers'
    main.innerHTML = paper(p, q)
    const selected = main.querySelector('#question').selectedOptions[0].value.split('/').at(-1)
    dispose = viewer(main.querySelector('.viewer'),p,decodeURIComponent(selected))
    main.querySelectorAll('select').forEach(select => { select.onchange = () => { location.hash = select.value } })
    main.querySelectorAll('[data-sheet]').forEach(button => {
      button.onclick = () => {
        dialog.showModal()
        closeViewer = viewer(dialog,p,null,p.pages[button.dataset.sheet],true)
      }
    })
  } else if (route === 'papers') {
    section = route
    main.innerHTML = catalog()
  } else if (route === 'topic' && t) {
    section = 'topics'
    main.innerHTML = topicView(t)
  } else if (route === 'drill' && t) {
    section = 'practice'
    main.innerHTML = exercises(t)
  } else if (route === 'topics' || route === 'practice') {
    section = route
    main.innerHTML = topicList(route === 'practice')
  } else {
    main.innerHTML = home()
  }
  document.querySelectorAll('nav a').forEach(a => {
    if (a.hash === '#' + section) a.setAttribute('aria-current','page')
    else a.removeAttribute('aria-current')
  })
  document.title = main.querySelector('h1').textContent + ' · 数学回看'
  main.focus({ preventScroll:true })
  window.scrollTo(0,0)
}

window.addEventListener('hashchange',render)
render()
