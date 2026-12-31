/* v04-old-links.js — 把 v0.4 主页上“旧入口”占位按钮变成真跳转（只做跳转，不做星图 UI）。
 *
 * 用户要的是「之前那张星图」：旧页 assets/意识海.html（旧路由 /consciousness；切窗后 /consciousness/star）。
 * 本脚本只拦截点击并导航，不改任何按钮的 DOM 结构/样式/文案（ui-polish 的 v04-finish.js 可照常改样式）：
 *   - #btnStar / [data-star] / 任何带「星图」字样的按钮 → 当前海的旧星图，带 ?id=<当前海>
 *   - 顶部「更多入口」菜单（#moreMenu）里的 星图·内观·身体·归档·故事线·工作台·内核 → 旧页真路径
 *     （ui-polish 定稿版把 .subnav 收成页脚、.more-links 移除，旧入口只剩 #moreMenu + #btnStar；
 *      本脚本仍保留对 .subnav / .more-links 的兼容，若以后恢复也能直接接上）
 *   - 星图链接先探 /consciousness/star?probe=1：可达走 star（切窗后的承接别名），否则回退旧 /consciousness
 *   - 归档 / 故事线 / 工作台 带 ?id=<当前海>；内观带 ?id=<当前海> 走旧 /consciousness/inner；
 *     身体 / 内核按旧路径；不把别的海串成 main
 *   - 顶部 #moreBtn「更多入口」不拦（由页内/v04-finish 打开 #moreMenu）；菜单里的旧入口由本脚本接管
 *   - 海单（#seaTrigger）没有星图按钮（2026-12-28 决定：海单只管切海/新建/绑定），本脚本不碰
 *
 * 只读：不写 storage、不写数据、不 fetch 数据（只发一个 probe 探活）。
 * 调试：window.V04OldLinks = { sea, starRoute, href(kind), probe }
 */
(() => {
  if (window.__v04OldLinksLoaded) return
  window.__v04OldLinksLoaded = true

  // 旧星图页自身不加载本脚本；万一加载了也不拦它自己的旧链接。
  if (/^\/consciousness(\/|$)/.test(location.pathname) && !/^\/consciousness\/home/.test(location.pathname)) return

  const V = window.__V04 || {}
  const qs = new URLSearchParams(location.search)
  const sea = String(V.sea || qs.get('sea') || 'main')
  const enc = (s) => encodeURIComponent(String(s == null ? '' : s))
  const KEY = /星图|内观|身体|归档|故事线|工作台|内核/
  const NAMES = ['星图', '内观', '身体', '归档', '故事线', '工作台', '内核']
  const norm = (s) => String(s || '').replace(/[\s\u200b]/g, '').replace(/[↗→›»>]+$/g, '').replace(/^[+＋]/, '')
  const inOldMenu = (el) => !!(el && el.closest && el.closest('#moreMenu, .moremenu, .subnav, .more-links'))

  // 默认走旧路由（当前 live 一定有）；探到 /consciousness/star 承接后自动切 star。
  let starRoute = '/consciousness'
  function href(kind) {
    switch (kind) {
      case 'star': return starRoute + '?id=' + enc(sea)
      case 'inner': return '/consciousness/inner?id=' + enc(sea)
      case 'body': return '/consciousness/body'
      case 'archive': return '/consciousness/archive?id=' + enc(sea)
      case 'story': return '/consciousness/story?id=' + enc(sea)
      case 'workbench': return '/consciousness/workbench?id=' + enc(sea)
      case 'core': return '/consciousness/core'
      default: return null
    }
  }

  // 探活：/consciousness/star 是否已挂（预览 8793 与新 routes 都回 200 "ok"；未挂回 404）。
  function probe() {
    try {
      return fetch('/consciousness/star?id=' + enc(sea) + '&probe=1', { cache: 'no-store', credentials: 'same-origin' })
        .then((r) => (r.ok ? r.text().then((t) => { if (String(t || '').trim() === 'ok') { starRoute = '/consciousness/star'; return true } return false }) : false))
        .catch(() => false)
    } catch { return Promise.resolve(false) }
  }

  // 判断一次点击对应哪个旧入口；返回 kind 或 null。
  function kindOf(el) {
    if (!el || !el.closest) return null
    const isBtn = /^(BUTTON|A)$/.test(el.tagName) || el.getAttribute('role') === 'button'
    if (!isBtn) return null
    if (el.id === 'btnStar' || el.hasAttribute('data-star')) return 'star'
    const text = norm(el.textContent)
    if (!text || text.length > 40) return null
    // 任何带「星图」字样的按钮一律进旧星图（用户硬要求）
    if (text.indexOf('星图') >= 0) return 'star'
    // 其它旧入口：只在旧入口菜单里、带旧 data-toast 的占位、或文字正好是旧入口名时接管，
    // 避免误伤正文里恰好含「身体 / 内核」的普通按钮。
    const oldish = inOldMenu(el) || el.hasAttribute('data-toast') || NAMES.indexOf(text) >= 0
    if (!oldish) return null
    for (const k of ['内观', '身体', '归档', '故事线', '工作台', '内核']) {
      if (text.indexOf(k) >= 0) return k === '故事线' ? 'story' : k === '工作台' ? 'workbench' : k === '内观' ? 'inner' : k === '身体' ? 'body' : k === '归档' ? 'archive' : 'core'
    }
    return null
  }

  // capture 级拦截：比页内联 toast 监听（目标/冒泡）更早；拦完不再冒泡，旧占位 toast 不会响。
  document.addEventListener('click', (e) => {
    if (e.defaultPrevented || e.button === 1 || e.button === 2 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return
    const t = e.target
    if (!t || !t.closest) return
    const el = t.closest('button, a, [role="button"], [data-star]')
    if (!el) return
    // 「更多入口」（三守恒面板里）→ 打开顶部 #moreMenu；stopPropagation 是为了别让这次点击冒泡到
    // document 的“点外面关菜单”监听，把刚打开的菜单又顺手关掉。
    if (el.closest('.more-links') && /更多入口/.test(norm(el.textContent))) {
      const menu = document.getElementById('moreMenu')
      if (menu) {
        e.preventDefault(); e.stopPropagation()
        if (typeof e.stopImmediatePropagation === 'function') e.stopImmediatePropagation()
        menu.classList.add('on')
        return
      }
      e.preventDefault(); e.stopPropagation()
      if (typeof e.stopImmediatePropagation === 'function') e.stopImmediatePropagation()
      location.href = href('star')
      return
    }
    const kind = kindOf(el)
    if (!kind) return
    const url = href(kind)
    if (!url) return
    e.preventDefault()
    e.stopPropagation()
    if (typeof e.stopImmediatePropagation === 'function') e.stopImmediatePropagation()
    location.href = url
  }, true)

  probe()
  window.V04OldLinks = {
    sea,
    get starRoute() { return starRoute },
    href,
    probe,
    kindOf,
  }
})()
