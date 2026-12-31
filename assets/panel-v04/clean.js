/* ============================================================================
   CLEAN LAYER · 回到「清楚 + 好看 + 能滚」
   - 只保留：全幅铺开、金色大字、总览 GLSL 大球、页内分页、本地轻量动效（无外部动画库）。
   - 不移动现有模块、不嵌套滚动陷阱、不用 Lenis 劫持滚轮。
   - 底层仍是 v04 原脚本与真实数据；这里只加样式和分页壳。
   ========================================================================== */
const V = window.__V04 || {}
const C = V.cards || {}
const fmt = (n) => Number(n || 0).toLocaleString('en-US')
const reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches

/* 本地小动效：不引 GSAP，避免产品里多一条外部依赖 */
const easeOut = (t, p = 2) => 1 - Math.pow(1 - t, p)
function tw(obj, to, { duration = 0.8, delay = 0, ease = 'power2.out', onUpdate, onComplete } = {}) {
  const from = {}
  for (const k in to) from[k] = obj[k]
  const p = /power3/.test(ease) ? 3 : 2
  const t0 = performance.now() + delay * 1000
  function step(now) {
    const raw = Math.max(0, Math.min(1, (now - t0) / (duration * 1000)))
    const e = easeOut(raw, p)
    for (const k in to) obj[k] = from[k] + (to[k] - from[k]) * e
    if (onUpdate) onUpdate()
    if (raw < 1) requestAnimationFrame(step)
    else if (onComplete) onComplete()
  }
  requestAnimationFrame(step)
}
function enter(els, { y = 12, duration = 0.46, stagger = 0.045, delay = 0 } = {}) {
  els.forEach((el, i) => {
    el.style.transition = 'none'
    el.style.opacity = '0'
    el.style.transform = `translateY(${y}px)`
    setTimeout(() => {
      el.style.transition = `opacity ${duration}s cubic-bezier(.22,.61,.36,1), transform ${duration}s cubic-bezier(.22,.61,.36,1)`
      el.style.opacity = '1'
      el.style.transform = 'translateY(0)'
      setTimeout(() => { el.style.transition = ''; el.style.opacity = ''; el.style.transform = '' }, Math.round(duration * 1000) + 60)
    }, Math.round((delay + i * stagger) * 1000))
  })
}
const $ = (s, r = document) => r.querySelector(s)
const $$ = (s, r = document) => [...r.querySelectorAll(s)]

{
  const link = document.createElement('link')
  link.rel = 'stylesheet'
  link.href = './clean.css?v=1'
  document.head.appendChild(link)
  const link2 = document.createElement('link')
  link2.rel = 'stylesheet'
  link2.href = './calm.css?v=1'
  document.head.appendChild(link2)
}

/* ---------- 1) 总览：HUD 数字轻轻滚到位（真值来自快照） ---------- */
let ovDone = false
function setupOverview() {
  const page = document.getElementById('v-overview')
  if (!page || ovDone) return
  ovDone = true
  // 总览只留：大球 hero → 账带 → 她记得你什么 → 识胎/三守恒两条入口摘要
  // 详细预览仍保留在各自页面；这里用真实数据做轻量摘要，避免三块大面板堆一起。
  const grid = page.querySelector('.wrap .grid')
  if (grid && !page.querySelector('.st-preview-row')) {
    const S = V.SHITAI || {}
    const idj = S.identity || {}
    const ident = V.IDENT || {}
    const name = idj.name || ident.name || '未写'
    const role = idj.relationship || ident.role || '关系未写'
    const version = idj.version || String(ident.version || '').replace(/^v/, '') || '—'
    const selfN = (S.counts && S.counts.selfVersions) || (S.self || []).length || 0
    const eps = (S.counts && S.counts.episodes) || C.episodes || 0
    const fields = [idj.name || ident.name, idj.address || (S.identity && S.identity.address), idj.relationship || ident.role, (idj.boundaries || ident.boundaries || []).length, (idj.goals || ident.goals || []).length, (idj.projects || ident.projects || []).length].filter((x) => x && !(Array.isArray(x) && !x.length)).length
    // 三守恒三个当前值直接从已渲染的仪表上读（与详情页一致）
    const gvs = $$('#v-overview .cons-card .gauge .gv b, #v-overview .gauge .gv b', page).map((e) => e.textContent.trim()).filter(Boolean)
    const c = V.CONS || []
    const v1 = fields ? fields + '/6' : (gvs[0] || (c[0] && c[0].gv) || '—')
    const v2 = gvs[1] || (c[1] && c[1].gv) || '—'
    const v3 = gvs[2] || (c[2] && c[2].gv) || '—'
    const row = document.createElement('div')
    row.className = 'st-preview-row'
    row.innerHTML = `
      <button type="button" class="st-prev-card" data-go="identity">
        <span class="k">识胎 · 谁在说</span>
        <span class="v">${name} <em>${role}</em></span>
        <span class="s">身份档 v${version} · 现行自述 ${fmt(selfN)} 版 · 身份字段 ${fields}/6 · 对话流水 ${fmt(eps)} 条</span>
        <span class="go">看识胎 →</span>
      </button>
      <button type="button" class="st-prev-card" data-go="conservation">
        <span class="k">三守恒 · 什么算数</span>
        <span class="v">身份 ${v1} <em>·</em> 记忆 ${v2} <em>·</em> 情绪 ${v3}</span>
        <span class="s">三本账 · 离线判据就绪 · 不拿测试数冒充实时</span>
        <span class="go">看三守恒 →</span>
      </button>`
    const sub = page.querySelector('.wrap .subnav')
    if (sub && sub.parentNode) sub.parentNode.insertBefore(row, sub)
    else if (grid && grid.parentNode) grid.parentNode.appendChild(row)
  }
  const hud = page.querySelector('.cine-hud')
  if (hud && !reduce) {
    const vals = [C.alive, C.evidence, C.edges]
    const suffix = [' 条活着', ' 条带原话', ' 条联系']
    $$('.cine-hud-i b', hud).forEach((el, i) => {
      if (vals[i] == null) return
      const o = { v: 0 }
      tw(o, { v: vals[i] }, { duration: 1.1 + i * 0.12, ease: 'power2.out', delay: 0.2, onUpdate() { el.textContent = fmt(Math.round(o.v)) + suffix[i] }, onComplete() { el.textContent = fmt(vals[i]) + suffix[i] } })
    })
  }
}

/* ---------- 2) 识海：卡片分页（9 张/页），不靠内滚 ---------- */
const PAGE_SIZE = 9
let memPage = 0
let lastSig = ''
function memPagerEl() {
  const page = document.getElementById('pageMemory')
  if (!page) return null
  let p = page.querySelector('#stMemPager')
  if (!p) {
    p = document.createElement('div')
    p.id = 'stMemPager'
    p.className = 'st-pager'
    const grid = page.querySelector('#memGrid')
    if (grid && grid.parentNode) grid.parentNode.insertBefore(p, grid.nextSibling)
  }
  return p
}
let memSigTimer = 0
function applyMemPager(reset = false) {
  const page = document.getElementById('pageMemory')
  if (!page) return
  const grid = page.querySelector('#memGrid')
  const pager = memPagerEl()
  if (!grid || !pager) return
  // 时间轴视图：是另一套 DOM，交给原逻辑，分页条收起
  const tl = page.querySelector('.v04mem-tlwrap')
  const tlVisible = tl && !tl.classList.contains('v04mem-hidden')
  const gridVisible = grid.offsetParent !== null && getComputedStyle(grid).display !== 'none'
  if (tlVisible || !gridVisible) { pager.style.display = 'none'; return }
  const cards = $$('.mcard', grid)
  if (!cards.length) {
    const empty = grid.querySelector('.empty')
    pager.style.display = empty ? 'none' : 'flex'
    pager.innerHTML = ''
    return
  }
  const sig = cards.map((c) => c.dataset.id || '').join(',')
  if (sig !== lastSig) { lastSig = sig; memPage = 0 }
  if (reset) memPage = 0
  const pages = Math.max(1, Math.ceil(cards.length / PAGE_SIZE))
  memPage = Math.max(0, Math.min(pages - 1, memPage))
  const start = memPage * PAGE_SIZE, end = Math.min(cards.length, start + PAGE_SIZE)
  cards.forEach((c, i) => c.classList.toggle('st-hide', i < start || i >= end))
  pager.style.display = 'flex'
  const dots = Array.from({ length: pages }, (_, i) => `<button type="button" class="st-pg-dot ${i === memPage ? 'on' : ''}" data-pg="${i}" aria-label="第 ${i + 1} 页">${i + 1}</button>`).join('')
  pager.innerHTML = `
    <div class="st-pg-info"><b>${start + 1}–${end}</b> / ${cards.length} 张 · 第 ${memPage + 1} / ${pages} 页</div>
    <div class="st-pg-nav">
      <button type="button" class="st-pg-btn" data-pg="${memPage - 1}" ${memPage === 0 ? 'disabled' : ''}>← 上一页</button>
      <span class="st-pg-dots">${dots}</span>
      <button type="button" class="st-pg-btn" data-pg="${memPage + 1}" ${memPage >= pages - 1 ? 'disabled' : ''}>下一页 →</button>
    </div>`
  $$('button[data-pg]', pager).forEach((b) => b.addEventListener('click', () => {
    const p = Number(b.dataset.pg)
    if (!Number.isFinite(p) || p < 0 || p >= pages || p === memPage) return
    memPage = p
    applyMemPager(false)
    const top = page.querySelector('.mem-controls') || grid
    if (top) top.scrollIntoView({ block: 'start', behavior: reduce ? 'auto' : 'smooth' })
  }))
}
function setupMemory() {
  const page = document.getElementById('pageMemory')
  if (!page) return
  if (page.dataset.stMem !== '1') {
    page.dataset.stMem = '1'
    // 切页签 / 搜索：回第一页
    page.addEventListener('click', (e) => {
      if (e.target.closest('#memTabs .tab') || e.target.closest('.v04mem-vbtn')) { memPage = 0; lastSig = '' }
    }, true)
    const mi = page.querySelector('#memSearch')
    if (mi) mi.addEventListener('input', () => { memPage = 0; lastSig = '' }, true)
    const grid = page.querySelector('#memGrid')
    if (grid) new MutationObserver(() => { clearTimeout(memSigTimer); memSigTimer = setTimeout(() => applyMemPager(false), 50) }).observe(grid, { childList: true })
    const bar = page.querySelector('.v04mem-viewbar') || page.querySelector('.v04mem-tlwrap')
    if (bar) new MutationObserver(() => setTimeout(() => applyMemPager(false), 60)).observe(page, { subtree: true, attributes: true, attributeFilter: ['class'] })
  }
  requestAnimationFrame(() => applyMemPager(false))
  setTimeout(() => applyMemPager(false), 180)
}

/* ---------- 3) 三守恒：量表轻轻扫到真值 ---------- */
let consDone = false
function setupConservation() {
  const page = document.getElementById('pageConservation')
  if (!page || consDone) return
  consDone = true
  if (reduce) return
  $$('.gauge', page).forEach((g, i) => {
    const target = Number(String(getComputedStyle(g).getPropertyValue('--p') || '').replace(/[^\d.]/g, '')) || 0
    if (!target) return
    const o = { v: 0 }
    tw(o, { v: target }, { duration: 1.15, ease: 'power3.out', delay: 0.18 + i * 0.1, onUpdate() { g.style.setProperty('--p', o.v.toFixed(1)) }, onComplete() { g.style.setProperty('--p', target) } })
  })
}

/* ---------- 4) 页面进入：短促、克制；不改变布局 ---------- */
let lastView = ''
function reveal(name) {
  if (reduce) return
  const v = document.getElementById('v-' + name)
  if (!v) return
  const head = $$('.page-hero .copy > *, .hero-copy > *', v)
  if (head.length) enter(head, { y: 12, duration: 0.46, stagger: 0.045 })
  const blocks = $$('.page-wrap > .glass, .page-wrap > .panel, .cons-card, .tstep, .mem-sum, .wrap .panel', v)
  if (blocks.length) enter(blocks, { y: 10, duration: 0.42, stagger: 0.025, delay: 0.04 })
}

/* ---------- 5) 观察器 ---------- */
let t = 0
let lastSetup = ''
function sync(forceReveal = false) {
  const on = document.querySelector('.view.on')
  const name = on ? String(on.id || '').replace(/^v-/, '') : ''
  if (!name) return
  if (name === 'overview') setupOverview()
  else if (name === 'memory') setupMemory()
  else if (name === 'conservation') setupConservation()
  else if (name === 'identity') { /* 原模块，不动 */ }
  else if (name === 'turn') { /* 原模块，不动 */ }
  if (lastSetup !== name || forceReveal) { lastSetup = name; reveal(name) }
}
new MutationObserver(() => { clearTimeout(t); t = setTimeout(() => sync(false), 80) })
  .observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['class'] })
document.addEventListener('click', (e) => { if (e.target && e.target.closest && e.target.closest('[data-view]')) setTimeout(() => sync(true), 30) }, true)
window.addEventListener('hashchange', () => setTimeout(() => sync(true), 50))
setTimeout(() => sync(true), 180)
setTimeout(() => sync(false), 900)
