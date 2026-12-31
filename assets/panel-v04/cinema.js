/* 视觉层：只加画面/排版/装饰，不改现有模块、数据与交互逻辑。
   现有 v04-* 模块（生命线、休眠提案、卡轨、双视图、三守恒 5/6/54、答法直答…）全部原样保留。 */
(() => {
  /* ResizeObserver loop 是浏览器良性警告（回调里触发二次布局时的通知丢失），
     但面板的全局 error 框会把它当 JSERR 显示。这里在捕获阶段拦掉这一条，其它错误照常。 */
  try {
    window.addEventListener('error', (e) => {
      const m = String((e && e.message) || '')
      if (!/ResizeObserver loop (completed|limit exceeded)/.test(m)) return
      e.preventDefault(); e.stopImmediatePropagation()
      const box = document.getElementById('jserr')
      if (box && /ResizeObserver/.test(box.textContent || '')) box.remove()
    }, true)
  } catch {}
  const link = document.createElement('link')
  link.rel = 'stylesheet'
  link.href = './cinema.css?v=1'
  document.head.appendChild(link)

  const V = window.__V04 || {}
  const C = V.cards || {}
  const fmt = (n) => Number(n || 0).toLocaleString('en-US')

  /* 当前是哪一个 view：给 body 挂 data-cine-view，换背景和装饰 */
  const syncView = () => {
    const on = document.querySelector('.view.on')
    const name = on ? String(on.id || '').replace(/^v-/, '') : 'overview'
    document.body.dataset.cineView = name || 'overview'
    setTimeout(attachMotifs, 60)
  }
  const vObs = new MutationObserver(syncView)
  document.querySelectorAll('.view').forEach((v) => vObs.observe(v, { attributes: true, attributeFilter: ['class'] }))
  syncView()
  window.addEventListener('hashchange', () => setTimeout(syncView, 30))

  /* 总览 hero：加真实数字 HUD + 向下提示（数字全部来自 window.__V04，不写死） */
  const hero = document.querySelector('#v-overview .hero')
  if (hero) {
    if (!hero.querySelector('.cine-hud')) {
      const hud = document.createElement('div')
      hud.className = 'cine-hud'
      hud.innerHTML = `
        <div class="cine-hud-i"><small>MEMORY CORE / 记忆星核</small><b>${fmt(C.alive)} 条活着</b><i></i></div>
        <div class="cine-hud-i"><small>EVIDENCE / 原话落点</small><b>${fmt(C.evidence)} 条带原话</b><i></i></div>
        <div class="cine-hud-i"><small>RELATIONS / 关系网络</small><b>${fmt(C.edges)} 条联系</b><i></i></div>`
      hero.appendChild(hud)
    }
    if (!hero.querySelector('.cine-scroll')) {
      const s = document.createElement('div')
      s.className = 'cine-scroll'
      s.innerHTML = '<span>向下 · 看见她怎么记得</span><i></i>'
      hero.appendChild(s)
    }
  }

  /* 识海 / 这一轮页头补一个星环装饰；不碰已有内容与按钮 */
  const ringSVG = (kind) => kind === 'turn'
    ? `<svg viewBox="0 0 320 260" aria-hidden="true"><defs><radialGradient id="cg-t" cx="50%" cy="50%" r="50%"><stop offset="0" stop-color="#e3bd7f" stop-opacity=".22"/><stop offset="1" stop-color="#000" stop-opacity="0"/></radialGradient></defs><circle cx="160" cy="130" r="118" fill="url(#cg-t)"/><circle cx="160" cy="130" r="104" fill="none" stroke="rgba(232,201,143,.34)" stroke-dasharray="200 160"/><circle cx="160" cy="130" r="76" fill="none" stroke="rgba(143,233,230,.30)" stroke-dasharray="140 110"/><circle cx="160" cy="130" r="46" fill="none" stroke="rgba(232,201,143,.42)" stroke-width="1.2"/><circle cx="160" cy="130" r="26" fill="rgba(6,9,13,.68)" stroke="rgba(232,201,143,.28)"/><circle cx="160" cy="28" r="4" fill="#f7e4bd"/><circle cx="250" cy="178" r="3.5" fill="#9ee2dd"/><circle cx="86" cy="208" r="3.5" fill="#d99898"/><circle cx="64" cy="92" r="3" fill="#e8c98f"/><text x="160" y="136" text-anchor="middle" font-family="STZhongsong,serif" font-size="22" fill="#fff2d6">这一轮</text></svg>`
    : `<svg viewBox="0 0 320 260" aria-hidden="true"><defs><radialGradient id="cg-m" cx="50%" cy="50%" r="50%"><stop offset="0" stop-color="#e3bd7f" stop-opacity=".20"/><stop offset="1" stop-color="#000" stop-opacity="0"/></radialGradient><radialGradient id="cg-c" cx="38%" cy="32%" r="70%"><stop offset="0" stop-color="#fff3d4"/><stop offset=".45" stop-color="#e9c37e"/><stop offset=".8" stop-color="#8d6429"/><stop offset="1" stop-color="#3a2810"/></radialGradient></defs><circle cx="160" cy="130" r="120" fill="url(#cg-m)"/><ellipse cx="160" cy="130" rx="130" ry="48" fill="none" stroke="rgba(232,201,143,.32)" transform="rotate(-16 160 130)"/><ellipse cx="160" cy="130" rx="146" ry="64" fill="none" stroke="rgba(232,201,143,.18)" transform="rotate(26 160 130)"/><ellipse cx="160" cy="130" rx="108" ry="36" fill="none" stroke="rgba(232,201,143,.14)" transform="rotate(-42 160 130)"/><circle cx="160" cy="130" r="42" fill="url(#cg-c)"/><circle cx="160" cy="130" r="42" fill="none" stroke="rgba(255,255,255,.28)"/><circle cx="96" cy="78" r="3" fill="#ffe9bd"/><circle cx="238" cy="176" r="3" fill="#ffe9bd"/><circle cx="210" cy="52" r="2.4" fill="#ffe9bd"/><circle cx="72" cy="188" r="2.4" fill="#ffe9bd"/></svg>`

  function attachMotifs() {
    for (const [v, kind] of [['memory', 'mem'], ['turn', 'turn']]) {
      const page = document.querySelector('#v-' + v)
      if (!page || !page.classList.contains('on')) continue
      const ph = page.querySelector('.page-hero')
      if (!ph || ph.querySelector('.cine-motif')) continue
      const m = document.createElement('div')
      m.className = 'cine-motif ' + kind
      m.innerHTML = ringSVG(kind)
      ph.appendChild(m)
    }
  }
  new MutationObserver(() => attachMotifs()).observe(document.body, { childList: true, subtree: true })
  setTimeout(attachMotifs, 300)
})()
