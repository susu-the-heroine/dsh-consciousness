/* v04-search.js — 面板真搜索（2026-12-28 最后加载）
 * 原来的 #search / #memSearch 只搜页面展示的 26 张卡、只做字面包含；
 * 「我生过什么病」对不上库里的「哮喘」「阑尾炎」。
 * 这里改为请求 /api/search（全库 alive + 意图/领域扩展），结果仍用现有卡片渲染与抽屉；
 * 回车/清空/标签/双视图都保留。
 */
(() => {
  if (window.__v04SearchLoaded) return
  window.__v04SearchLoaded = true
  const doc = document
  const V = window.__V04 || {}
  const sea = String(V.sea || new URLSearchParams(location.search).get('sea') || 'main')
  const api = (/^\/consciousness\/home/.test(location.pathname) ? '/consciousness/home/api/search' : '/api/search') + '?sea=' + encodeURIComponent(sea) + '&q='
  const notes = new Map()
  let seq = 0
  let timer = 0

  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]))
  const style = doc.createElement('style')
  style.textContent = `
  .v04s-note{display:flex;flex-wrap:wrap;align-items:center;gap:6px 10px;margin:8px 0 12px;padding:9px 12px;border:1px solid color-mix(in srgb,var(--sea-accent,#d9b675) 26%,transparent);border-radius:10px;background:color-mix(in srgb,var(--sea-accent,#d9b675) 6%,transparent);font-size:11.5px;line-height:1.6;color:#cfc8b9}
  .v04s-note b{color:var(--sea-accent-hi,#f6e3bc);font-weight:500}
  .v04s-note .ex{color:#9e988b}
  .v04s-note .v04s-q{color:#8b867a}
  .v04s-note.err{border-color:rgba(224,122,138,.4);background:rgba(224,122,138,.07)}
  .v04s-loading{opacity:.65}
  `
  doc.head.appendChild(style)

  function ensureCardVisible(c) {
    try {
      if (typeof CARDS !== 'undefined' && Array.isArray(CARDS) && !CARDS.some((x) => Number(x.id) === Number(c.id))) CARDS.push(c)
    } catch {}
  }
  function setNote(where, html, isErr) {
    const host = where === 'hero' ? doc.getElementById('memory') : doc.getElementById('pageMemory')
    if (!host) return null
    let el = notes.get(where)
    if (!el || !el.isConnected) {
      el = doc.createElement('div')
      el.className = 'v04s-note' + (isErr ? ' err' : '')
      el.setAttribute('data-v04s-note', where)
      const anchor = where === 'hero' ? doc.getElementById('memoryList') : doc.getElementById('memGrid')
      if (anchor && anchor.parentNode) anchor.parentNode.insertBefore(el, anchor)
      else host.appendChild(el)
      notes.set(where, el)
    }
    el.className = 'v04s-note' + (isErr ? ' err' : '')
    el.innerHTML = html || ''
    el.style.display = html ? '' : 'none'
    return el
  }
  function clearNote(where) { const el = notes.get(where); if (el) { el.innerHTML = ''; el.style.display = 'none' } }
  function flowView(where) {
    const root = where === 'hero' ? doc.getElementById('memory') : doc.getElementById('pageMemory')
    if (!root) return
    const b = root.querySelector('[data-v04mem-view="flow"]')
    if (b && b.getAttribute('aria-pressed') !== 'true') { try { b.click() } catch {} }
  }
  function noteHtml(r) {
    const n = (r.results || []).length
    const bits = [`语义搜到 <b>${n}</b> 条`, `已搜全库 <b>${Number(r.alive || 0).toLocaleString()}</b> 条`]
    if (r.intentLabel) bits.push(`懂你在问「${esc(r.intentLabel)}」`)
    let h = `<span>${bits.join(' · ')}</span>`
    if (r.expanded && r.expanded.length) h += `<span class="ex">扩展：${r.expanded.slice(0, 5).map(esc).join('、')}</span>`
    h += `<span class="v04s-q">不是只翻这一页；问法不同也能撞上</span>`
    return h
  }
  function localFallback(q) {
    try {
      const all = []
      for (const name of ['CARDS', 'RULES', 'PROMISES', 'CLOSED_PROMISES', 'REVIEWS', 'OLDS']) {
        try { const a = eval(name); if (Array.isArray(a)) all.push(...a) } catch {}
      }
      return all.filter((c) => (c.title + c.body + c.tag).toLowerCase().includes(q.toLowerCase()))
    } catch { return [] }
  }
  function renderHero(r, q, err) {
    flowView('hero')
    const mem = doc.getElementById('memory')
    if (mem) mem.classList.add('v04s-hasq')
    if (err) {
      const hit = localFallback(q)
      if (typeof renderCards === 'function') renderCards(hit, `搜索服务没应；先按字面翻本页 ${hit.length} 条`)
      setNote('hero', `<span>语义搜索暂时没应，先按字面找本页。</span>`, true)
      return
    }
    for (const c of (r.results || [])) ensureCardVisible(c)
    if (typeof renderCards === 'function') renderCards(r.results || [], '')
    setNote('hero', noteHtml(r))
  }
  function renderMem(r, q, err) {
    flowView('memory')
    const grid = doc.getElementById('memGrid')
    if (!grid) return
    let list = err ? localFallback(q) : (r.results || [])
    for (const c of list) ensureCardVisible(c)
    if (err) { setNote('mem', '<span>语义搜索暂时没应，先按字面找本页。</span>', true); return }
    setNote('mem', noteHtml(r))
    if (!list.length) {
      grid.innerHTML = '<div class="empty">没翻到对得上的记忆——没记到就说没记到；换个问法，比如「我生过什么病」「我答应过什么」。</div>'
      return
    }
    if (typeof cardHTML === 'function') {
      grid.innerHTML = list.map((c) => cardHTML(c)).join('')
      if (typeof attachCardClicks === 'function') attachCardClicks(grid)
      else grid.querySelectorAll('.mcard').forEach((n) => n.addEventListener('click', () => { try { openCard && openCard(n.dataset.id) } catch {} }))
    }
  }
  async function run(where, q) {
    const my = ++seq
    q = String(q || '').trim()
    if (where === 'hero') flowView('hero'); else flowView('memory')
    if (!q) {
      clearNote(where)
      const mem = doc.getElementById('memory')
      if (mem) mem.classList.remove('v04s-hasq')
      if (where === 'hero') {
        if (typeof renderCards === 'function') renderCards((typeof CARDS !== 'undefined' ? CARDS : []), (V.cards ? `${V.cards.alive || 0} 条活着 · 全库 ${V.cards.total || 0} 条` : ''))
      } else {
        const on = doc.querySelector('#memTabs .tab.on')
        if (on) on.click()
      }
      return
    }
    setNote(where, '<span>正在翻全库……</span>')
    try {
      const res = await fetch(api + encodeURIComponent(q), { cache: 'no-store' })
      const r = await res.json()
      if (my !== seq) return
      if (!res.ok || !r || r.ok === false) throw new Error('bad response')
      if (where === 'hero') renderHero(r, q, false); else renderMem(r, q, false)
    } catch (e) {
      if (my !== seq) return
      if (where === 'hero') renderHero(null, q, true); else renderMem(null, q, true)
    }
  }
  function schedule(where, q) {
    clearTimeout(timer)
    timer = setTimeout(() => run(where, q), 180)
  }
  doc.addEventListener('input', (e) => {
    const t = e.target
    if (!t || (t.id !== 'search' && t.id !== 'memSearch')) return
    e.stopImmediatePropagation()
    schedule(t.id === 'search' ? 'hero' : 'mem', t.value)
  }, true)
  // 清空/重新搜索时，原有标签筛选别把结果盖回去：点击标签时清掉提示
  doc.addEventListener('click', (e) => {
    const t = e.target && e.target.closest && e.target.closest('#tabs .tab,#memTabs .tab,[data-v04mem-view]')
    if (!t) return
    const where = t.closest('#pageMemory') ? 'mem' : 'hero'
    clearNote(where)
  }, true)
})()
