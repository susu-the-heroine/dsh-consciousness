/* v04-finale.js — 收尾（2026-12-28 最后加载）
 * 1) 触控区：标签/页签/更多入口抬到 40px；行内小链接用透明热区扩到 ≥40px，不撑高版面。
 * 2) 整页高度：总览默认只露 2 张卡（搜索时自动恢复全部结果）；识胎对话流水限高可滚，不再把整页拉长。
 * 3) 计数：chip/页脚都按「最终 DOM 里实际可见的卡」写（默认 2 张写 2；改 4 张自动写 4）。
 */
(() => {
  if (window.__v04FinaleLoaded) return
  window.__v04FinaleLoaded = true
  const doc = document
  const css = doc.createElement('style')
  css.textContent = `
  body .tab, body .conv-tab, body .v04mem-vbtn, body .v04mem-rawbtn, body .v04ov-chip, body #moreBtn { min-height: 40px; display: inline-flex; align-items: center; justify-content: center; }
  body .tab, body .conv-tab, body .v04mem-vbtn, body .v04mem-rawbtn { padding-top: 7px; padding-bottom: 7px; }
  body .v04ov-chip { padding: 6px 11px; }
  body #moreBtn { padding: 8px 11px; }
  /* 行内小链接：不撑高，热区扩到 40px 以上 */
  body .v04id-lock, body .v04mem-rawbtn, body .conv-tab, body .v04fin-link { position: relative; }
  body .v04id-lock::after, body .v04mem-rawbtn::after, body .conv-tab::after, body .v04fin-link::after { content: ''; position: absolute; inset: -11px -9px; }
  /* 总览页签：11px → 12.5px，与识海页签同字号（中文 11px 太小、数字也挤） */
  body .tabs .tab { font-size: 12.5px; }
  body #dClose { position: relative; }
  body #dClose::after { content: ''; position: absolute; inset: -6px; }
  /* 总览默认只露 2 张，搜索时（v04s-hasq）恢复全部结果 */
  #memory:not(.v04s-hasq) #memoryList .mcard:nth-child(n+3) { display: none; }
  /* 识胎：对话流水限高内滚，页面不再被 16 条拉长 */
  #pageIdentity .conv-list { max-height: 380px; overflow-y: auto; }
  /* 识胎：默认折叠三块大件，留一键展开（提案箱 / 自传 / 身份字段） */
  .v04-clip { max-height: 150px; overflow: hidden; position: relative; }
  .v04-clip.v04-open { max-height: none; overflow: visible; }
  .v04-railclip { max-height: 120px; overflow: hidden; }
  .v04-railclip.v04-open { max-height: none; }
  .v04-foldbar { display: flex; align-items: center; justify-content: space-between; gap: 10px; margin: 12px 0 8px; padding: 0 2px; }
  .v04-foldbar span { font-size: 11px; color: #9c9688; letter-spacing: .04em; }
  .v04-foldbtn { min-height: 40px; padding: 8px 14px; border: 1px solid color-mix(in srgb, var(--sea-accent, #d9b675) 38%, transparent); border-radius: 999px; background: color-mix(in srgb, var(--sea-accent, #d9b675) 7%, transparent); color: #f2e7d2; font-size: 12px; cursor: pointer; }
  .v04-foldbtn:hover { border-color: var(--sea-accent, #d9b675); color: #fff; }
  .v04-traywrap .atelier-tray { display: none; }
  .v04-traywrap.v04-open .atelier-tray { display: block; }
  /* 总览再收一点：不砍内容，只收留白与页脚重复行 */
  #v-overview .hero { padding-top: 76px !important; padding-bottom: 18px !important; }
  #v-overview .v04ov-instr { padding-top: 12px !important; padding-bottom: 8px !important; }
  #v-overview #memory, #v-overview .glass { padding: 20px 22px !important; }
  #v-overview .panel-foot, #v-overview .cons-foot { display: none !important; }
  #v-overview .sec-head { margin-bottom: 12px !important; }
  #v-overview .id-rows { margin-top: 12px !important; }
  #v-overview .ledger { gap: 8px !important; }
  /* 2026-12-28：低对比小字 / 焦点 / 手机 toast 细修 */
  /* 页签数字：opacity .65 → .9，11px 小字提到 ≥4.5:1（配 --v04f-faint 提亮） */
  body .tabs .tab b, body .mem-tabs .tab b { opacity: .9; }
  /* 搜索框：只留容器 focus-within 一圈，去掉 input 内层 2px 金框 */
  body .searchwrap input:focus-visible, body .conv-search input:focus-visible { outline: none !important; }
  body .conv-search:focus-within { border-color: color-mix(in srgb, var(--v04f-accent) 62%, transparent); box-shadow: 0 0 0 3px color-mix(in srgb, var(--v04f-accent) 12%, transparent); }
  /* brand 可点：cursor 已有；补 hover 反馈 */
  body .brand { cursor: pointer; }
  body .brand:hover b { color: var(--v04f-accent-hi); }
  /* 手机：旧版底部 toast 让开底部导航（390 下导航 y=778–832；toast 底距 86 起） */
  @media (max-width: 960px) { body .toast { bottom: 86px; } }
  `
  doc.head.appendChild(css)
  // 2026-12-28：计数以「最终 DOM 里实际可见的卡」为准；和 v04-finish 的 cleanOverviewPanels 算同一个数，不再互相覆盖
  function visibleOverviewCards() {
    const mem = doc.getElementById('memory'); if (!mem) return null
    return [...mem.querySelectorAll('#memoryList .mcard')].filter((c) => {
      const cs = getComputedStyle(c)
      return cs.display !== 'none' && cs.visibility !== 'hidden'
    })
  }
  function fixCounts() {
    try {
      const mem = doc.getElementById('memory'); if (!mem) return
      const vis = visibleOverviewCards()
      if (!vis || !vis.length) return // 还没渲染 / 空结果：交给 v04-finish 的 clean，别抢先把 0 写上去
      const chip = mem.querySelector('#memCount')
      if (chip) { const s = '最近 ' + vis.length + ' 条'; if (chip.textContent !== s) chip.textContent = s }
      const vh = mem.querySelector('[data-v04mem-hint]')
      if (vh && /^卡片流 · 当前 /.test(vh.textContent || '')) { const s = '卡片流 · 当前 ' + vis.length + ' 张'; if (vh.textContent !== s) vh.textContent = s }
      const foot = mem.querySelector('.panel-foot span')
      if (foot) { const s = '只展示最近 ' + vis.length + ' 条；点卡片看为什么被想起 / 原话在哪'; if (foot.textContent !== s) foot.textContent = s }
    } catch {}
  }
  if (doc.readyState === 'complete' || doc.readyState === 'interactive') { for (const ms of [120, 500, 1000, 1800]) setTimeout(fixCounts, ms) }
  else doc.addEventListener('DOMContentLoaded', () => { for (const ms of [120, 500, 1000, 1800]) setTimeout(fixCounts, ms) })
  // 搜索态（#memory.v04s-hasq）切换会改变可见张数、但不一定增删节点：盯一下 class
  try {
    const mem = doc.getElementById('memory')
    if (mem && !window.__v04CountObs) {
      window.__v04CountObs = true
      new MutationObserver(() => fixCounts()).observe(mem, { attributes: true, attributeFilter: ['class'] })
    }
  } catch {}
  // 识胎：提案箱 / 自传 / 身份字段默认折叠，按钮展开；不删内容、不改数据。
  function foldBar(label, btnText, onToggle) {
    const bar = doc.createElement('div')
    bar.className = 'v04-foldbar'
    bar.innerHTML = `<span>${label}</span><button type="button" class="v04-foldbtn">${btnText}</button>`
    const btn = bar.querySelector('button')
    btn.addEventListener('click', () => {
      const open = onToggle()
      btn.textContent = open ? '收起' : btnText
      btn.setAttribute('aria-expanded', open ? 'true' : 'false')
    })
    return bar
  }
  function tidyIdentity() {
    const page = doc.getElementById('pageIdentity')
    if (!page) return
    // 1) 提案箱：直接折 .v04id-docket（v04-identity 可能已把它从 .propBox 挪走）
    const docket = page.querySelector('.v04id-docket')
    if (docket && !docket.dataset.v04Fold) {
      docket.dataset.v04Fold = '1'
      docket.classList.add('v04-clip')
      const bar = foldBar('身份提案箱 · 待批公文', '展开提案箱', () => { docket.classList.toggle('v04-open'); return docket.classList.contains('v04-open') })
      docket.parentNode.insertBefore(bar, docket)
    }
    // 2) 自传：默认收起
    const rail = page.querySelector('.atelier-rail')
    if (rail) {
      const secs = [...rail.querySelectorAll('.rail-sec')]
      const selfSec = secs.find((s) => /自传/.test((s.querySelector('h2,h3,h4') || {}).textContent || ''))
      if (selfSec && !selfSec.dataset.v04Fold) {
        selfSec.dataset.v04Fold = '1'
        selfSec.classList.add('v04-railclip')
        const bar = foldBar('自传 · 只从身份 + 自述 + 叙事节点生成', '展开自传', () => { selfSec.classList.toggle('v04-open'); return selfSec.classList.contains('v04-open') })
        selfSec.parentNode.insertBefore(bar, selfSec)
      }
    }
    // 3) 身份字段 + 目标与项目：整块先收起
    const tray = page.querySelector('.atelier-tray')
    if (tray && !tray.dataset.v04Fold) {
      tray.dataset.v04Fold = '1'
      const wrap = doc.createElement('div')
      wrap.className = 'v04-traywrap'
      tray.parentNode.insertBefore(wrap, tray)
      const bar = foldBar('身份字段 · 目标与项目（改身份要本人点头）', '展开身份与目标', () => { wrap.classList.toggle('v04-open'); return wrap.classList.contains('v04-open') })
      wrap.appendChild(bar)
      wrap.appendChild(tray)
    }
  }
  const runTidy = () => {
    if (doc.getElementById('pageIdentity')) tidyIdentity()
    else setTimeout(runTidy, 180)
  }
  if (doc.readyState === 'complete' || doc.readyState === 'interactive') setTimeout(runTidy, 160)
  else doc.addEventListener('DOMContentLoaded', () => setTimeout(runTidy, 160))
  // 提案箱由 v04-identity.js 后注入；晚一点再扫两遍，避免第一次跑空。
  setTimeout(runTidy, 700)
  setTimeout(runTidy, 1500)
})()
