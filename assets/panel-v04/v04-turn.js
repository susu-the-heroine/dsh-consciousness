/* v04-turn.js — 运行态真账（2026-12-28 最后加载）
 * 把 pick-log（答法/核心/相关分）+ inject.log（入上下文/命中词）+ audit.log（写入/写入闸）
 * + audit.jsonl（写回收据）接进「这一轮」页与三守恒页；缺的项照旧写“未单记”，不补。
 */
(() => {
  if (window.__v04TurnLoaded) return
  window.__v04TurnLoaded = true
  const doc = document
  const V = window.__V04 || {}
  const R = V.TURN_REAL || null
  const $ = (s, r = doc) => r.querySelector(s)
  const $$ = (s, r = doc) => [...r.querySelectorAll(s)]
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]))
  const T = (el, t) => { if (el) el.textContent = t }
  const fmtN = (n) => Number(n || 0).toLocaleString()
  const pad = (n) => String(n).padStart(2, '0')

  function buildTrace() {
    if (!R) return (V.TRACE || [])
    const last = R.recentWrites && R.recentWrites[0]
    const st06 = last ? `写回可查 · 共 ${R.totals.write} 条` : '未记到'
    const d06 = R.writes.n ? `本轮新记 ${R.writes.n} 条 · 收据 ${R.writes.receipts} 条` : `本轮新记 0 条 · 最近写回 ${last ? last.at : '未记'}`
    return (V.TRACE || []).map((s) => {
      if (s.n === '04') return { ...s, d: `${R.rows.length} 条入上下文${R.cap && R.cap.truncated ? ` · 截断掉 ${R.cap.dropped} 条` : ''}`, st: R.rows.length ? 'inject.log 有记' : '没记到', cls: R.rows.length ? 'ok' : 'gap' }
      if (s.n === '06') return { ...s, d: d06, st: st06, cls: last ? 'ok' : 'gap' }
      return s
    })
  }
  function rowHtml(r) {
    const title = (V.TITLES && V.TITLES[String(r.id)]) || ('#' + r.id)
    const w = (r.w || []).map((x) => `<span>${esc(x)}</span>`).join('')
    const kind = r.kind ? `<span class="chip" style="margin-left:6px">${esc(r.kind)}${r.score ? ' · ' + r.score.toFixed(1) : ''}</span>` : ''
    const sc = r.score ? `<span>相关分 ${r.score.toFixed(1)}</span>` : ''
    return `<div class="trow" data-id="${r.id}"><span class="ord">${esc(r.ord)}</span><div class="main"><div class="ttl">#${r.id} · ${esc(title)}<span class="evmark ${r.ev ? 'on' : 'off'}">${r.ev ? '原话' : '无原话'}</span>${kind}</div><div class="whyline">${w}${sc}</div></div><span style="color:#5d6469;font-size:11px;padding-top:2px">↗</span></div>`
  }
  function renderTurn() {
    const pg = doc.getElementById('pageTurn')
    if (!pg || !R) return
    if (R.blank) {
      const stamps = $('.page-hero .stamps', pg)
      if (stamps) { stamps.style.display = ''; stamps.innerHTML = '<span class="stamp">白板起步</span><span class="stamp">本海独立</span><span class="stamp">未接本海轮次</span>' }
      const q = $('.tr-query-card .q', pg); if (q) T(q, '（这个海还没有自己的轮次记录；白板起步）')
      const timeChip = $('.tr-query-card .qline .chip', pg); if (timeChip) T(timeChip, '不读别的海')
      const meta = $('.tr-query-card .meta', pg); if (meta) meta.innerHTML = '<span class="chip">白板起步</span><span class="chip">0 条入上下文</span><span class="chip">本海独立</span>'
      const trace = $('.trace', pg)
      if (trace) trace.innerHTML = (V.TRACE || []).map((s) => `<div class="tstep" style="--c:${s.c}"><div class="no">${s.n}<i></i></div><b>${esc(s.t)}</b><span>${esc(s.d)}</span><span class="st ${s.cls}">${esc(s.st)}</span></div>`).join('')
      const rowsEl = $('.tr-panel .trow', pg)?.parentNode
      if (rowsEl) { $$('.trow', rowsEl).forEach((n) => n.remove()); const note = $('.log-note', rowsEl); const em = doc.createElement('div'); em.className = 'empty'; em.textContent = '这个海是独立白板：还没有自己的注入/轮次记录。接上本海日志后才显示，不会读别的海。'; if (note) rowsEl.insertBefore(em, note); else rowsEl.appendChild(em) }
      const rb = $('.receiptbox', pg); if (rb) rb.innerHTML = '<span>新记：<b>0 条</b></span><span>自动写回执：<b>无</b></span><span>写回收据：<b>0 条</b></span><span>身份改动：<b>0</b></span>'
      const oldD = $('#v04TurnWrites', pg); if (oldD) oldD.textContent = '这个海还没有自己的写入/心跳/轮次记录；白板起步。'
      const gap = $('.tr-grid .gapbox', pg); if (gap) T(gap, '这个海是独立白板：现在只有本海自己的数据；心跳、写入、轮次接上后才亮，别人的数据不会进来。')
      const lis = $$('.tr-panel .dlist .li', pg)
      const put = (k, val) => { const li = lis.find((x) => (x.querySelector('span')?.textContent || '').trim() === k); if (li && li.querySelector('b')) T(li.querySelector('b'), val) }
      put('用了哪几条', '本海未接轮次'); put('为什么', '未接'); put('三守恒', '白板起步'); put('写回', '本海未接')
      const foot = $('.page-foot', pg); if (foot) foot.innerHTML = `<span>本海独立白板；未接本海轮次/写入/心跳，不读别的海</span><span>只读快照 · ${esc(V.asOf || '')}</span>`
      return
    }
    // 顶部章
    const stamps = $('.page-hero .stamps', pg)
    if (stamps) {
      stamps.style.display = ''
      stamps.innerHTML = `<span class="stamp">答法：${esc(R.apLabel)}</span><span class="stamp">${R.rows.length} 条进上下文</span><span class="stamp ${R.writes.n ? 'cyan' : ''}">本轮新记 ${R.writes.n} 条</span><span class="stamp">源：pick-log + inject.log</span>`
    }
    // 问句与 meta
    const q = $('.tr-query-card .q', pg); if (q) T(q, R.q || '（空问句）')
    const timeChip = $('.tr-query-card .qline .chip', pg); if (timeChip) T(timeChip, `${R.atText} · 最近一次注入`)
    const meta = $('.tr-query-card .meta', pg)
    if (meta) meta.innerHTML = `<span class="chip">答法：${esc(R.apLabel)}</span><span class="chip">${R.rows.length} 条入上下文</span><span class="chip">核心 ${R.core.length} · 相关 ${R.rel.length}</span><span class="chip">源：pick-log + inject.log</span>`
    // 追踪
    const trace = $('.trace', pg)
    if (trace) {
      trace.innerHTML = buildTrace().map((s) => `<div class="tstep" style="--c:${s.c}"><div class="no">${s.n}<i></i></div><b>${esc(s.t)}</b><span>${esc(s.d)}</span><span class="st ${s.cls}">${esc(s.st)}</span></div>`).join('')
    }
    // 用了哪几条：整组重建，避免多次运行叠行
    const rowsEl = $('.tr-panel .trow', pg)?.parentNode
    if (rowsEl && R.rows.length) {
      $$('.trow', rowsEl).forEach((n) => n.remove())
      const holder = doc.createElement('div')
      holder.innerHTML = R.rows.map(rowHtml).join('')
      const frag = doc.createDocumentFragment()
      while (holder.firstChild) frag.appendChild(holder.firstChild)
      const note = $('.log-note', rowsEl)
      if (note) rowsEl.insertBefore(frag, note); else rowsEl.appendChild(frag)
      $$('.trow', rowsEl).forEach((n) => n.addEventListener('click', () => { try { openCard && openCard(n.dataset.id) } catch {} }))
    }
    // 写回
    const rb = $('.receiptbox', pg)
    if (rb) {
      const autoN = R.writes.auto.reduce((a, x) => a + (x.n || 0), 0)
      rb.innerHTML = `<span>新记：<b>${R.writes.n} 条</b></span><span>自动写回执：<b>${autoN ? autoN + ' 条' : R.writes.auto.length ? R.writes.auto.length + ' 次' : '无'}</b></span><span>写回收据：<b>${R.writes.receipts} 条</b></span><span>身份改动：<b>0</b></span>`
      let detail = $('#v04TurnWrites', pg)
      if (!detail) {
        detail = doc.createElement('div'); detail.id = 'v04TurnWrites'; detail.className = 'dlist'; detail.style.marginTop = '10px'
        rb.parentNode.insertBefore(detail, rb.nextSibling)
      }
      const items = []
      for (const w of R.writes.items) items.push(`<div class="li"><span>本轮写入</span><b>${esc(w.title)}${w.kind ? ' · ' + esc(w.kind) : ''}${w.mood ? ' · ' + esc(w.mood) : ''}</b></div>`)
      for (const g of R.writes.gate) items.push(`<div class="li"><span>写入闸</span><b>${g.title ? esc(g.title) + ' · ' : ''}score ${g.sc}</b></div>`)
      for (const f of R.writes.flat) items.push(`<div class="li"><span>人味分</span><b>#${f.id} · human ${f.human}</b></div>`)
      if (R.recentWrites.length) items.push(`<div class="li"><span>最近一次写回</span><b>${esc(R.recentWrites[0].title)} · ${esc(R.recentWrites[0].at)}</b></div>`)
      items.push(`<div class="li"><span>写回总账</span><b>write ${R.totals.write} 条 · auto-extract ${R.totals.auto} 条 · 收据 ${R.totals.receipts} 条</b></div>`)
      detail.innerHTML = items.join('')
    }
    // 缺口
    const gap = $('.tr-grid .gapbox', pg) || $('.padding', pg)
    if (gap) {
      const cap = R.cap && R.cap.truncated ? ` 注入截断：used ${R.cap.used} / dropped ${R.cap.dropped}。` : ''
      T(gap, `本轮能查到的：pick-log 答法与候选分、inject.log 入上下文、audit.log 写入/写入闸、audit.jsonl 写回收据。${cap} 未单记：${R.missing.join('；')}。`)
    }
    // 怎么读
    const lis = $$('.tr-panel .dlist .li', pg)
    const put = (k, val) => { const li = lis.find((x) => (x.querySelector('span')?.textContent || '').trim() === k); if (li && li.querySelector('b')) T(li.querySelector('b'), val) }
    put('用了哪几条', 'pick-log 核心/相关 + inject.log')
    put('为什么', '注入行命中词 + 相关分')
    put('三守恒', '情绪心跳在线；判据未逐轮落账')
    put('写回', `本轮新记 ${R.writes.n} 条 · 收据 ${R.writes.receipts} 条`)
    // 脚
    const foot = $('.page-foot', pg)
    if (foot) foot.innerHTML = `<span>数据来自 pick-log + inject.log + audit.log + audit.jsonl；缺项明写“未单记”</span><span>只读快照 · 不会改动任何记录 · 快照 ${esc(V.asOf || '')}</span>`
  }

  function renderRuntimeNotes() {
    if (!R) return
    const blank = !!(V.HEART && V.HEART.blank)
    if (blank) {
      const cf0 = $('#v-overview .cons-foot')
      if (cf0) T(cf0, '这个海是独立白板：本海离线账可查；心跳 / 轮次 / 写入还没接，不读别的海。')
      const pc0 = doc.getElementById('pageConservation')
      if (pc0) {
        const stamps0 = $('.page-hero .stamps', pc0)
        if (stamps0) stamps0.innerHTML = '<span class="stamp">离线账可用</span><span class="stamp">白板起步</span><span class="stamp">本海独立</span><span class="stamp">未接本海心跳/写回</span>'
        const ars0 = $$('.audit-rail .ar', pc0)
        if (ars0[0]) {
          T($('small', ars0[0]), `${V.asOf || ''} · 本海快照`); T($('b', ars0[0]), '最近一次快照')
          T($('span', ars0[0]), `记忆 ${fmtN(V.cards.alive)} 活着 / 原话 ${fmtN(V.cards.evidence)} / 待复核 ${fmtN(V.cards.review)}；身份档 ${V.IDENT.version}；这个海的心跳 / 写入 / 轮次还没接（白板起步），不读别的海。`)
        }
        if (ars0[3]) { T($('small', ars0[3]), '下一步'); T($('b', ars0[3]), '接本海运行态'); T($('span', ars0[3]), '给这个海接自己的心跳、写入与轮次；别人海的数据不进本海。') }
        const gap0 = $('.gapbox', pc0); if (gap0) T(gap0, '这个海是独立白板：现在只有本海自己的记忆与身份；心跳、写入、轮次接上后才亮，别人的数据不会进来。')
        const pfoot0 = $('.page-foot', pc0); if (pfoot0) pfoot0.innerHTML = `<span>本海独立白板；未接本海运行态，不读别的海</span><span>只读快照 · 不写 live · ${esc(V.asOf || '')}</span>`
        const note0 = $('.judgebox .sub', pc0); if (note0) T(note0, '离线可算的三条判据；本海心跳/写入/轮次未接，不读别的海')
      }
      return
    }
    const totals = R.totals, last = R.recentWrites && R.recentWrites[0]
    // 总览三守恒脚注
    const cf = $('#v-overview .cons-foot')
    if (cf) T(cf, `离线账可查 · 情绪心跳在线 · 写回日志可查（write ${totals.write} 条，最近 ${last ? last.at : '未记'}，收据 ${totals.receipts} 条）；三守恒判据未逐轮落账。`)
    // 三守恒页章
    const pc = doc.getElementById('pageConservation')
    if (pc) {
      const stamps = $('.page-hero .stamps', pc)
      if (stamps) stamps.innerHTML = `<span class="stamp">离线账可用</span><span class="stamp cyan">情绪心跳在线</span><span class="stamp cyan">写回日志可查</span><span class="stamp">每轮判据未落账</span>`
      const ars = $$('.audit-rail .ar', pc)
      if (ars[0]) {
        T($('small', ars[0]), `${V.asOf || ''} · 本机快照`)
        T($('b', ars[0]), '最近一次快照')
        T($('span', ars[0]), `记忆 ${fmtN(V.cards.alive)} 活着 / 原话 ${fmtN(V.cards.evidence)} / 待复核 ${fmtN(V.cards.review)}；身份档 ${V.IDENT.version}；情绪心跳在线；write ${totals.write} 条（最近 ${last ? last.at : '未记'}）；写回收据 ${totals.receipts} 条。每轮三守恒判据未落账。`)
      }
      if (ars[1]) {
        T($('small', ars[1]), '身份档 · 最近更新')
        T($('b', ars[1]), '身份档 ' + V.IDENT.version)
        T($('span', ars[1]), `最近更新 ${V.IDENT.updated}；关系与边界以 identity.json 为准，未写的照写“待补”，不自动填。`)
      }
      if (ars[2]) {
        T($('small', ars[2]), '离线判据')
        T($('b', ars[2]), '离线判据就绪')
        T($('span', ars[2]), '身份 / 记忆 / 情绪三本账的离线判据在库；每轮实时判据还没逐轮落账。')
      }
      if (ars[3]) {
        T($('small', ars[3]), '下一步')
        T($('b', ars[3]), '运行态补齐')
        T($('span', ars[3]), '写回与审计日志已可查；还缺：每轮三守恒判据、身份 load、宿主模型 provider 单记。')
      }
      const gap = $('.gapbox', pc)
      if (gap) T(gap, `现在能说的是：情绪心跳在线、写入/审计日志可查（write ${totals.write} 条、收据 ${totals.receipts} 条、最近写回 ${last ? last.at : '未记'}）；还不能说的是：每轮三守恒判据“实时通过”。`)
      const pfoot = $('.page-foot', pc)
      if (pfoot) pfoot.innerHTML = `<span>三守恒页：离线账 + 心跳 + 写入/审计日志；每轮判据未逐轮落账</span><span>只读快照 · 不写 live · ${esc(V.asOf || '')}</span>`
      const note = $('.judgebox .sub', pc)
      if (note) T(note, '离线可算的三条判据；每轮实时判据未落账，只报离线账与日志')
    }
  }

  // C12c（H148）：这一轮页「记忆来源条」——本轮用了哪几条/为什么/事件日/记于/旧值 + 一键「不对」。
  async function renderSourceBar() {
    const pg = doc.getElementById('pageTurn'); if (!pg) return
    let host = pg.querySelector('#v04SourceBar')
    if (!host) {
      host = doc.createElement('div'); host.id = 'v04SourceBar'
      host.style.cssText = 'margin:10px 0;padding:9px 11px;border:1px solid rgba(217,182,117,.25);border-radius:10px;font-size:11px;line-height:1.9;color:#cfc6b4;background:rgba(217,182,117,.04)'
      const anchor = pg.querySelector('.tr-grid') || pg.querySelector('.tr-panel') || pg
      anchor.parentNode.insertBefore(host, anchor)
    }
    try {
      const sea = encodeURIComponent(String((V && V.sea) || new URLSearchParams(location.search).get('sea') || 'main'))
      const r = await fetch('/consciousness/source-bar?sea=' + sea, { cache: 'no-store' }); const j = await r.json()
      if (!j || !j.ok) { host.innerHTML = ''; return }
      if (!j.sources || !j.sources.length) { host.innerHTML = '<span style="opacity:.7">〔记忆来源：本轮未用记忆〕</span>'; return }
      host.innerHTML = '<b style="color:#d9b675">记忆来源</b> · 本轮用了 ' + Number(j.used || j.sources.length) + ' 条：' + j.sources.map((s) => {
        const bits = []
        if (s.why) bits.push(esc(s.why))
        if (s.eventDate) bits.push('事件日 ' + esc(s.eventDate))
        if (s.recorded) bits.push('记于 ' + esc(s.recorded))
        if (s.oldValue) bits.push('旧值→#' + esc(s.supersededBy || '?'))
        if (s.flagged) bits.push('已标不对')
        return '<span style="display:inline-block;margin:2px 8px 2px 0">#' + esc(s.id) + ' ' + esc(s.title) + (bits.length ? ' <small style="opacity:.75">' + bits.join('；') + '</small>' : '')
          + (s.hasQuote ? ' <button data-quote="' + esc(s.id) + '" style="font-size:10px;border:1px solid rgba(217,182,117,.4);background:none;color:#d9b675;border-radius:4px;padding:1px 5px;cursor:pointer">原话</button>' : '')
          + ' <button data-wrong="' + esc(s.id) + '" style="font-size:10px;border:1px solid rgba(217,152,152,.4);background:none;color:#d99898;border-radius:4px;padding:1px 5px;cursor:pointer">不对</button></span>'
      }).join('')
    } catch { host.innerHTML = '' }
  }
  function run() { renderTurn(); renderRuntimeNotes(); setTimeout(renderSourceBar, 80); setTimeout(renderReviewBox, 120) }
  // H228（R-P1-17）：待办清单——待复核（确认/隔离）、隔离（放回）、修复账未结、认识、沉淀候选、自动卡待验收
  async function renderReviewBox() {
    const pg = doc.getElementById('pageTurn'); if (!pg) return
    let host = pg.querySelector('#v04ReviewBox')
    if (!host) {
      host = doc.createElement('div'); host.id = 'v04ReviewBox'
      host.style.cssText = 'margin:10px 0;padding:9px 11px;border:1px solid rgba(120,180,240,.22);border-radius:10px;font-size:11px;line-height:1.9;color:#b9c7d8'
      const anchor = pg.querySelector('#v04SourceBar') || pg.querySelector('.tr-grid') || pg.querySelector('.tr-panel') || pg
      anchor.parentNode.insertBefore(host, anchor)
    }
    try {
      const sea = encodeURIComponent(String((V && V.sea) || new URLSearchParams(location.search).get('sea') || 'main'))
      const r = await fetch('/consciousness/review-list?sea=' + sea, { cache: 'no-store' }); const j = await r.json()
      if (!j || !j.ok) { host.innerHTML = ''; return }
      const parts = []
      const _mb = (x) => x.muted ? ' <button data-rv="unmute" data-id="' + esc(x.id) + '" style="font-size:10px;border:1px solid rgba(160,210,160,.4);background:none;color:#9ccf9c;border-radius:4px;padding:1px 5px;cursor:pointer">恢复</button>' : ' <button data-rv="mute" data-id="' + esc(x.id) + '" style="font-size:10px;border:1px solid rgba(180,160,220,.4);background:none;color:#b9a3d9;border-radius:4px;padding:1px 5px;cursor:pointer">停提</button>'
      if (j.needsReview && j.needsReview.length) parts.push('<b style="color:#e0b267">待复核</b> ' + j.needsReview.map((x) => '#' + esc(x.id) + ' ' + esc(x.title) + ' <button data-rv="confirm" data-id="' + esc(x.id) + '" style="font-size:10px;border:1px solid rgba(160,210,160,.4);background:none;color:#9ccf9c;border-radius:4px;padding:1px 5px;cursor:pointer">确认</button> <button data-rv="quarantine" data-id="' + esc(x.id) + '" style="font-size:10px;border:1px solid rgba(217,182,117,.4);background:none;color:#d9b675;border-radius:4px;padding:1px 5px;cursor:pointer">隔离</button>' + _mb(x)).join('　'))
      if (j.quarantined && j.quarantined.length) parts.push('<b style="color:#d9b675">隔离</b> ' + j.quarantined.map((x) => '#' + esc(x.id) + ' ' + esc(x.title) + ' <button data-rv="release" data-id="' + esc(x.id) + '" style="font-size:10px;border:1px solid rgba(160,210,160,.4);background:none;color:#9ccf9c;border-radius:4px;padding:1px 5px;cursor:pointer">放回</button>').join('　'))
      if (j.repairOpen && j.repairOpen.length) parts.push('<b style="color:#c9a5e8">修复账未结</b> ' + j.repairOpen.map((e) => '#' + esc(e.oldId) + '→#' + esc(e.newId) + '（' + esc(e.kind) + '） <button data-rv="confirm" data-id="' + esc(e.newId) + '" style="font-size:10px;border:1px solid rgba(160,210,160,.4);background:none;color:#9ccf9c;border-radius:4px;padding:1px 5px;cursor:pointer">确认修复</button>').join('；'))
      if (j.insights && j.insights.length) parts.push('<b style="color:#9fc7e8">认识</b> ' + j.insights.map((x) => '#' + esc(x.id) + '[' + esc(x.status) + '] ' + esc(x.claim) + _mb(x)).join('；'))
      if (j.muted && j.muted.length) parts.push('<b style="color:#b9a3d9">已停提</b> ' + j.muted.map((id) => '#' + esc(id) + ' <button data-rv="unmute" data-id="' + esc(id) + '" style="font-size:10px;border:1px solid rgba(160,210,160,.4);background:none;color:#9ccf9c;border-radius:4px;padding:1px 5px;cursor:pointer">恢复</button>').join('　'))
      if (j.candidateList && j.candidateList.length) parts.push('<b style="color:#9fc7e8">沉淀候选（够格）</b> ' + j.candidateList.map((c) => esc(c.hint || '') + ' <button data-rv="propose-insight" data-ev="' + esc((c.evidenceIds || []).join(',')) + '" style="font-size:10px;border:1px solid rgba(160,210,160,.4);background:none;color:#9ccf9c;border-radius:4px;padding:1px 5px;cursor:pointer">写成认识</button>').join('　'))
      else if (j.candidates && j.candidates.n) parts.push('<b style="color:#9fc7e8">沉淀候选</b> ' + esc(j.candidates.promotable) + '/' + esc(j.candidates.n) + ' 组够格')
      if (j.autoCards && j.autoCards.length) parts.push('<b style="color:#9fc7e8">自动卡待验收</b> ' + j.autoCards.map((x) => '#' + esc(x.id) + ' ' + esc(x.title) + ' <button data-rv="confirm" data-id="' + esc(x.id) + '" style="font-size:10px;border:1px solid rgba(160,210,160,.4);background:none;color:#9ccf9c;border-radius:4px;padding:1px 5px;cursor:pointer">确认</button> <button data-rv="delete" data-id="' + esc(x.id) + '" style="font-size:10px;border:1px solid rgba(217,152,152,.4);background:none;color:#d99898;border-radius:4px;padding:1px 5px;cursor:pointer">撤销</button>' + _mb(x)).join('　'))
      else if (j.autoPending) parts.push('<b style="color:#9fc7e8">自动卡待验收</b> ' + esc(j.autoPending) + ' 张')
      const _delNote = '<div style="margin-top:5px;opacity:.72"><button id="v04-doctor-btn" style="font-size:10px;border:1px solid rgba(160,210,160,.45);background:none;color:#9ccf9c;border-radius:4px;padding:1px 5px;cursor:pointer">体检</button> <button data-rv="forget-plan" data-id="0" style="font-size:10px;border:1px solid rgba(217,152,152,.45);background:none;color:#d9a0a0;border-radius:4px;padding:1px 5px;cursor:pointer">真删计划（只读）</button> 真删：先停 DSH，再跑 <code>node scripts/forget-execute.mjs --id &lt;id&gt; --emit-manifest</code> → <code>--apply --confirm "FORGET &lt;manifestId&gt;"</code> → <code>forget-audit --verify</code>；面板“删”只沉底 data.json，≠真删（宿主层 6 项未覆盖，见 docs/停机真删清单.md）。</div>'
      const _fr = (j.forget && Array.isArray(j.forget.items) && j.forget.items.length)
        ? '<div style="margin-top:5px;opacity:.82"><b style="color:#c9a5e8">最近真删回执</b>（只读）：' + j.forget.items.map((x) => '#' + esc(x.manifestId) + ' 卡#' + esc(x.id) + ' ' + (x.allClear ? '复扫全清' : '未全清/有残留') + ' · 宿主层未覆盖 ' + esc(x.hostUncovered.length) + ' 项').join('；') + '</div>'
        : ''
      const _af = j.autoFail ? '<div style="margin-top:5px;color:#d99898">自动写上次没成：' + esc(j.autoFail.why) + '（可手动说“记一下…”补）</div>' : ''
      host.innerHTML = (parts.length ? '<b style="color:#d9b675">这一轮的待办</b> · ' + parts.join('　|　') : '<span style="opacity:.65">没有待复核/隔离/修复账/认识待办。</span>') + _af + _fr + _delNote
    } catch { host.innerHTML = '' }
  }
  doc.addEventListener('click', (e) => {
    const b = e.target && e.target.closest && e.target.closest('button[data-rv]')
    if (!b) return
    const id = Number(b.getAttribute('data-id')), action = String(b.getAttribute('data-rv') || '')
    const sea = String((V && V.sea) || new URLSearchParams(location.search).get('sea') || 'main')
    const _payload = { sea, id, action }
    if (action === 'propose-insight') {
      const claim = window.prompt('写成一句认识（我推的，不是原话）：')
      if (!claim || claim.trim().length < 4) return
      const fals = window.prompt('怎么算错（必填）：出现什么情况就说明这条不成立？')
      if (!fals || fals.trim().length < 4) { window.alert('得写清怎么算错，才能落成认识（先只是猜，不能当结论）'); return }
      _payload.claim = claim.trim(); _payload.falsifier = fals.trim()
      _payload.evidenceIds = String(b.getAttribute('data-ev') || '').split(',').map(Number).filter((x) => x > 0)
    }
    if (action === 'forget-plan') {
      const idStr = window.prompt('要真删哪条？给编号（先出计划，不会删；真正 apply 要停写后按命令来）：')
      if (!idStr || !Number(idStr)) { return }
      _payload.id = Number(idStr)
    }
    b.disabled = true; b.textContent = '…'
    fetch('/consciousness/card-action', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(_payload) })
      .then((r) => r.json()).then((jj) => {
        if (!jj || !jj.ok) { b.disabled = false; b.textContent = '失败'; return }
        if (action === 'forget-plan') {
          const lines = ['计划 manifestId：' + (jj.manifestId || '?'), '现在能删吗：' + (jj.canApply ? '可以（仍需停写后确认）' : '不能（有阻断）')]
          for (const x of (jj.blockers || []).slice(0, 5)) lines.push('· ' + x.code + '：' + x.detail)
          lines.push('宿主层未覆盖：' + ((jj.hostUncovered || []).length) + ' 项（永不在删除范围）')
          lines.push('停写后执行：', jj.command || '')
          lines.push('删完跑 forget-audit --verify 和 forget-verify，别只看回执。')
          window.alert(lines.join('\n'))
          b.disabled = false; b.textContent = '真删计划（只读）'
          return
        }
        setTimeout(() => { renderReviewBox(); renderSourceBar() }, 100)
      })
      .catch(() => { b.disabled = false; b.textContent = '失败' })
  }, true)
  // H278（T-P1-17）：一键体检——读 /consciousness/doctor，弹摘要；诊断包（脱敏 JSON）可下载发群
  doc.addEventListener('click', (e) => {
    const b = e.target && e.target.closest && e.target.closest('#v04-doctor-btn')
    if (!b) return
    b.disabled = true; b.textContent = '体检中…'
    fetch('/consciousness/doctor', { method: 'GET' })
      .then((r) => r.json()).then((j) => {
        b.disabled = false; b.textContent = '体检'
        if (!j || !j.ok) { window.alert('体检没跑成：' + ((j && j.error) || '未知')); return }
        const lines = ['体检：' + j.summary.ok + ' 过 / ' + j.summary.warn + ' 提醒 / ' + j.summary.fail + ' 不过']
        for (const c of (j.checks || [])) if (c.level !== 'ok') lines.push((c.level === 'fail' ? '✗ ' : '! ') + c.label + '：' + c.detail)
        lines.push('诊断包已下载（脱敏，可发群里）。')
        window.alert(lines.join('\n'))
        try {
          const blob = new Blob([JSON.stringify(j.report || j, null, 2)], { type: 'application/json' })
          const a = document.createElement('a'); a.href = URL.createObjectURL(blob)
          a.download = 'doctor-' + new Date().toISOString().slice(0, 10) + '.json'
          document.body.appendChild(a); a.click()
          setTimeout(() => { try { URL.revokeObjectURL(a.href); a.remove() } catch {} }, 1000)
        } catch {}
      })
      .catch(() => { b.disabled = false; b.textContent = '体检'; window.alert('体检接口没通（重启加载新代码后再试）。') })
  }, true)
  if (doc.readyState === 'loading') doc.addEventListener('DOMContentLoaded', () => setTimeout(run, 60))
  else setTimeout(run, 60)
  setTimeout(run, 400)
  window.addEventListener('hashchange', () => setTimeout(run, 120))
  doc.addEventListener('click', (e) => {
    if (e.target && e.target.closest && e.target.closest('.mainnav button[data-view="turn"], [data-view="turn"], [data-v04fin-go="turn"], [data-go="turn"]')) setTimeout(run, 160)
  }, true)
  // C12c：来源条上的「不对」→ POST /consciousness/wrong（写 root 数据层存疑；不删卡）。
  // H224（T-P1-01）：「原话」一键展开——读 /consciousness/evidence，原样显示 raw 原文（逐字）+ 谁说的 + 文件行号。
  doc.addEventListener('click', (e) => {
    const qb = e.target && e.target.closest && e.target.closest('button[data-quote]')
    if (!qb) return
    const id = Number(qb.getAttribute('data-quote'))
    const sea = String((V && V.sea) || new URLSearchParams(location.search).get('sea') || 'main')
    const host = doc.getElementById('v04SourceBar')
    let box = host && host.querySelector('#v04QuoteBox')
    if (host && !box) {
      box = doc.createElement('div'); box.id = 'v04QuoteBox'
      box.style.cssText = 'margin-top:6px;padding-top:6px;border-top:1px dashed rgba(217,182,117,.25);white-space:pre-wrap;line-height:1.7'
      host.appendChild(box)
    }
    if (box) box.textContent = '原话读取中…'
    fetch('/consciousness/evidence?sea=' + encodeURIComponent(sea) + '&id=' + id, { cache: 'no-store' })
      .then((r) => r.json()).then((j) => {
        if (!box) return
        if (!j || !j.ok) { box.textContent = '没查到 #' + id + ' 的证据'; return }
        if (!j.raw) { box.textContent = '#' + id + ' 没绑到原话' + (j.evidenceRef ? '（指针：' + (j.evidenceRef.file || '?') + ' 第 ' + (j.evidenceRef.line || '?') + ' 行，没读到）' : '') + '。'; return }
        const who = String(j.raw.who || '?')
        box.textContent = '#' + id + ' 原话（' + (who === 'user' ? '你说的' : '不是你说的，who=' + who) + '）：\n' + String(j.raw.text || '') + '\n（' + String(j.evidenceRef.file || '?') + ' 第 ' + Number(j.evidenceRef.line || 0) + ' 行）'
      }).catch(() => { if (box) box.textContent = '原话读取失败' })
  }, true)
  doc.addEventListener('click', (e) => {
    const wb = e.target && e.target.closest && e.target.closest('button[data-wrong]')
    if (!wb) return
    const id = Number(wb.getAttribute('data-wrong'))
    const sea = String((V && V.sea) || new URLSearchParams(location.search).get('sea') || 'main')
    wb.disabled = true; wb.textContent = '提交中…'
    fetch('/consciousness/wrong', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ sea, id, why: '来源条：这条不对' }) })
      .then((r) => r.json()).then((jj) => { wb.textContent = jj && jj.ok ? '已标不对' : '失败'; if (jj && jj.ok) setTimeout(renderSourceBar, 200) })
      .catch(() => { wb.disabled = false; wb.textContent = '不对' })
  }, true)
})()
