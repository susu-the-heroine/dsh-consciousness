/* 识海 v0.4 · 海切换器（顶栏）＋ 新建海 / 绑定窗口 弹层
 * 设计：顶部右侧一体化按钮；点开海单；切海=绑这个窗口+整页重载 ?sea=。
 * 预览窗口 id 用本浏览器持久 id；DSH 里传 ?sid=session id 或自动绑定 main。
 */
(() => {
  const V = window.__V04 || {}
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]))
  const post = async (p, body) => {
    const r = await fetch(p, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body || {}) })
    return await r.json()
  }
  const curSea = V.sea || 'main'
  const seas0 = V.seas || []
  const bindings0 = V.bindings || []
  const cur = seas0.find((s) => s.sea === curSea) || { sea: curSea, identityName: '未写', cards: 0, windows: 0 }
  // 迁移后旧胎会克隆给每个旧海：克隆胎（identityName 与 main 相同）在海单里主显海名 metaName/sea，
  // 小字写「胎 · 胎名」；独立胎仍主显胎名。data-sea 永远是真实海名，不拿显示名顶替。
  const mainSea0 = seas0.find((s) => s.sea === 'main') || null
  const mainName0 = mainSea0 ? String(mainSea0.identityName || '') : ''
  const isCloneSea = (s) => !!(s && s.sea !== 'main' && mainName0 && String(s.identityName || '') === mainName0)
  const seaTitle = (s) => {
    if (!s) return '未写'
    if (isCloneSea(s)) return String(s.metaName || s.sea || '未命名海')
    return String(s.identityName || s.sea || '未写')
  }
  const seaSub = (s, a) => {
    const an = (a && a.name) || ''
    if (!s) return an
    const ver = s.identityVersion ? 'v' + s.identityVersion : ''
    if (isCloneSea(s)) return ['胎 · ' + String(s.identityName || '未写') + (ver ? ' ' + ver : ''), an].filter(Boolean).join(' · ')
    return ['胎' + (ver ? ' ' + ver : ''), an].filter(Boolean).join(' · ')
  }
  const seaMeta = (s) => (s && s.sea && s.sea !== 'main' ? String(s.sea) + ' · ' : '') + Number((s && s.cards) || 0).toLocaleString() + ' 张记忆 · ' + Number((s && s.windows) || 0) + ' 个窗口'
  // 2026-12-28：色位不按名字写死——第 1 个海金色，之后按创建顺序领 20 色盘位；每个海固定，不随排序跳动。
  const FALLBACK_ACCENT = { name: '鎏金', hex: '#e6c78a', hi: '#f6e3bc', dim: '#8f7448', soft: 'rgba(217,182,117,.16)' }
  const accentOf = (sea) => (seas0.find((s) => s.sea === sea) && seas0.find((s) => s.sea === sea).accent) || FALLBACK_ACCENT
  const curAccent = accentOf(curSea)
  const setTheme = (a) => {
    const r = document.documentElement.style
    for (const [k, v] of [['--sea-accent', a.hex], ['--sea-accent-hi', a.hi || a.hex], ['--sea-accent-dim', a.dim || a.hex], ['--sea-accent-soft', a.soft || FALLBACK_ACCENT.soft], ['--gold', a.hex], ['--gold-hi', a.hi || a.hex], ['--gold-dim', a.dim || a.hex]]) r.setProperty(k, v)
    document.documentElement.dataset.seaAccent = a.name || ''
  }
  setTheme(curAccent)
  const MOVE_KEY = 'v04-sea-move'
  const navigateSea = (sea) => {
    try { sessionStorage.setItem(MOVE_KEY, JSON.stringify({ from: curSea, to: sea, at: Date.now() })) } catch {}
    location.href = sea === 'main' ? location.pathname + location.hash : location.pathname + '?sea=' + encodeURIComponent(sea) + location.hash
  }
  const q = new URLSearchParams(location.search)
  const widKey = 'v04-window-id'
  const storedWin = (() => { try { return localStorage.getItem(widKey) || '' } catch { return '' } })()
  let winId = q.get('sid') || storedWin || ''
  let dshWins = []
  let winCurrent = ''
  const genWin = () => 'win-' + Math.random().toString(36).slice(2, 10)
  const saveWin = () => { try { localStorage.setItem(widKey, winId) } catch {} }
  const ago = (ms) => { const d = Date.now() - Number(ms || 0); if (!Number.isFinite(d)) return ''; if (d < 60000) return '刚刚'; if (d < 3600000) return Math.round(d / 60000) + ' 分钟前'; if (d < 86400000) return Math.round(d / 3600000) + ' 小时前'; return Math.round(d / 86400000) + ' 天前' }
  const winReady = fetch('api/windows').then((r) => r.json()).then((j) => {
    dshWins = Array.isArray(j.windows) ? j.windows : []
    winCurrent = j.current || ''
    if (!q.get('sid') && winCurrent && (!storedWin || storedWin.startsWith('win-'))) winId = winCurrent
    if (!winId) winId = genWin()
    saveWin()
  }).catch(() => { if (!winId) winId = genWin(); saveWin() })
  const myBind = () => bindings0.find((b) => b.sid === winId)
  // T-P1-12：新窗口默认海策略 + 当前窗口解析（从 api/bindings 取；失败不影响旧功能）
  let policy0 = null
  let res0 = null
  let workspaces0 = []
  const modeLabel = (m) => ({ main: 'main（默认）', 'last-used': '沿用上次用过的海', workspace: '按 workspace 映射' }[String(m || 'main')] || String(m || 'main'))
  const modeShort = (m) => ({ main: '回 main', 'last-used': '同 workspace 沿用上次', workspace: '按 workspace 映射' }[String(m || 'main')] || String(m || 'main'))
  const audLabel = (a) => ({ personal: '个人', work: '工作', shared: '共享', '': '未标' }[String(a || '')] || '未标')
  const seaTitleOf = (sea) => {
    const s = seas0.find((x) => x.sea === sea)
    return s ? (isCloneSea(s) ? String(s.metaName || s.sea || '未命名海') : String(s.identityName || s.sea || '未写')) : String(sea || 'main')
  }
  const sourceLabel = (r) => {
    if (!r) return ''
    if (r.source === 'binding') return '手动绑定' + (r.stale ? ' · 已闲置 ' + r.ageDays + ' 天（仍保留）' : '')
    if (r.source === 'env') return '环境变量指定'
    if (r.source === 'last-used') return '默认策略：同 workspace 沿用上次'
    if (r.source === 'workspace') return '默认策略：workspace 映射'
    if (r.reason === 'audience-blocked') return '默认策略：受众不匹配，回 main'
    return '默认策略：' + modeShort(r.mode)
  }
  const refreshPolicy = async () => {
    try {
      const r = await fetch('api/bindings' + (winId ? '?sid=' + encodeURIComponent(winId) : ''))
      const j = await r.json()
      if (j && j.ok) {
        policy0 = j.policy || null
        res0 = j.resolution || null
        workspaces0 = Array.isArray(j.workspaces) ? j.workspaces : []
        if (Array.isArray(j.bindings)) bindings0.splice(0, bindings0.length, ...j.bindings)
      }
    } catch {}
  }

  const css = `
.sea-trigger{display:inline-flex;align-items:center;gap:8px;height:34px;padding:0 12px 0 7px;margin-right:2px;border-radius:999px;border:1px solid rgba(217,182,117,.42);background:linear-gradient(180deg,rgba(217,182,117,.14),rgba(217,182,117,.03));color:#f2ead9;font-family:inherit;font-size:12px;letter-spacing:.02em;cursor:pointer;box-shadow:inset 0 1px 0 rgba(255,255,255,.07),0 6px 18px rgba(0,0,0,.25);transition:.18s}
.sea-trigger:hover{border-color:rgba(233,200,139,.85);box-shadow:inset 0 1px 0 rgba(255,255,255,.1),0 8px 24px rgba(0,0,0,.35)}
.sea-trigger .sd{width:22px;height:22px;border-radius:50%;display:grid;place-items:center;background:radial-gradient(circle at 34% 28%,#fbeec9,#d8ae64 52%,#7a5621);color:#1b1306;font-size:11px;font-weight:700;flex:none}
.sea-trigger .st-lab{color:#9f9787;font-size:10px;letter-spacing:.15em;margin-right:-2px}
.sea-trigger b{color:#f6e7c6;font-weight:600;max-width:110px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.sea-trigger i{font-style:normal;color:#b79b63;font-size:9px;margin-left:1px}
.sea-layer{position:fixed;inset:0;z-index:100;background:rgba(2,4,7,.68);backdrop-filter:blur(10px);opacity:0;pointer-events:none;transition:opacity .18s}
.sea-layer.on{opacity:1;pointer-events:auto}
.sea-menu{position:absolute;top:66px;right:34px;width:440px;max-height:calc(100vh - 88px);overflow:auto;background:linear-gradient(165deg,#111820,#090d12 68%);border:1px solid rgba(217,182,117,.38);border-radius:18px;box-shadow:0 34px 90px rgba(0,0,0,.72),inset 0 1px 0 rgba(255,255,255,.06);padding:20px 20px 14px;color:#e9e3d6;transform:translateY(-8px);transition:transform .18s}
.sea-layer.on .sea-menu{transform:none}
.sm-k{font-size:9.5px;letter-spacing:.22em;color:#b79b63;text-transform:uppercase}
.sea-menu h3,.sea-modal h3{margin:5px 0 2px;font-size:23px;font-weight:500;letter-spacing:.08em;color:#f9f2e2;font-family:"Songti SC","STSong","Noto Serif SC",serif}
.sm-head{display:flex;justify-content:space-between;align-items:flex-start;gap:12px}
.sm-sub{font-size:11px;color:#928d82;line-height:1.75;margin-top:3px}
.sm-sub code{color:#c9b287;font-family:ui-monospace,SFMono-Regular,monospace;font-size:10.5px}
.sm-x{width:28px;height:28px;border-radius:50%;border:1px solid rgba(217,182,117,.28);background:rgba(0,0,0,.15);color:#c8c0b2;cursor:pointer;font-size:13px;line-height:1;flex:none}
.sm-x:hover{border-color:rgba(217,182,117,.7);color:#f6e7c6}
.sea-list{margin:12px 0 4px}
.sea-item{width:100%;display:flex;align-items:center;gap:11px;padding:9px 10px;border-radius:12px;border:1px solid transparent;background:transparent;color:#e9e3d6;cursor:pointer;text-align:left;font-family:inherit;transition:.15s}
.sea-item:hover{background:rgba(217,182,117,.07);border-color:rgba(217,182,117,.24)}
.sea-item.on{background:linear-gradient(90deg,rgba(217,182,117,.16),rgba(217,182,117,.02));border-color:rgba(217,182,117,.45)}
.sea-item .seal2{width:36px;height:36px;border-radius:50%;display:grid;place-items:center;background:radial-gradient(circle at 34% 28%,#fbeec9,#d8ae64 52%,#7a5621);color:#1b1306;font-size:15px;font-weight:700;flex:none;box-shadow:0 4px 12px rgba(0,0,0,.35)}
.sea-item .si-main{flex:1;min-width:0}
.sea-item .si-name{display:block;font-size:15px;color:#f9f2e2;letter-spacing:.03em;line-height:1.35}
.sea-item .si-name small{font-size:10px;color:#9c9586;margin-left:6px;letter-spacing:.04em}
.sea-item .si-meta{display:block;font-size:10.5px;color:#928d82;margin-top:2px;letter-spacing:.04em}
.sea-item .si-badge{font-size:9px;color:#d9b675;border:1px solid rgba(217,182,117,.35);border-radius:999px;padding:2px 7px;letter-spacing:.06em;flex:none}
.sea-item .si-cur{color:#e9c88f;font-size:13px;flex:none;margin-left:2px}
.sm-acts{display:flex;gap:9px;margin:11px 0 2px}
.sm-btn{flex:1;height:37px;border-radius:10px;border:1px solid rgba(217,182,117,.32);background:rgba(217,182,117,.05);color:#f2ead9;font-family:inherit;font-size:12px;letter-spacing:.05em;cursor:pointer;transition:.15s}
.sm-btn:hover{background:rgba(217,182,117,.13);border-color:rgba(233,200,139,.7)}
.sm-btn.gold2{background:linear-gradient(180deg,#ecd094,#c79c52);color:#181006;border-color:#ecd094;font-weight:600}
.sm-sec{margin-top:13px;padding-top:11px;border-top:1px solid rgba(217,182,117,.13)}
.sm-sec .k{font-size:9.5px;letter-spacing:.2em;color:#b79b63;margin-bottom:7px}
.bind-row{display:flex;align-items:center;gap:7px;font-size:11px;color:#c8c0b2;padding:4px 0;min-width:0}
.bind-row code{color:#9ee2dd;font-family:ui-monospace,SFMono-Regular,monospace;font-size:10px;background:rgba(0,0,0,.28);padding:2px 6px;border-radius:5px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;max-width:150px}
.bind-row .arrow{color:#7d776c}
.bind-row b{color:#f2ead9;font-weight:500}
.bind-row .me{color:#d9b675;font-size:9px;border:1px solid rgba(217,182,117,.35);padding:1px 6px;border-radius:999px;flex:none}
.bind-row button{margin-left:auto;background:none;border:1px solid rgba(217,182,117,.22);color:#a8a294;font-size:10px;border-radius:999px;padding:2px 9px;cursor:pointer;flex:none}
.bind-row button:hover{border-color:rgba(217,182,117,.65);color:#f2ead9}
.sm-foot{font-size:10px;color:#7e7a70;line-height:1.75;margin-top:10px}
.sea-modal{position:absolute;top:50%;left:50%;transform:translate(-50%,-50%);width:470px;max-width:calc(100vw - 40px);background:linear-gradient(165deg,#111820,#090d12 68%);border:1px solid rgba(217,182,117,.42);border-radius:18px;box-shadow:0 36px 100px rgba(0,0,0,.78),inset 0 1px 0 rgba(255,255,255,.06);padding:24px 24px 20px;color:#e9e3d6}
.sea-modal .fld{margin-top:11px}
.sea-modal label{display:block;font-size:10px;letter-spacing:.16em;color:#b79b63;margin-bottom:5px;text-transform:uppercase}
.sea-modal input,.sea-modal select{width:100%;box-sizing:border-box;height:38px;background:#0a0f15;border:1px solid rgba(217,182,117,.25);border-radius:10px;color:#f2ead9;padding:0 11px;font-family:inherit;font-size:13px;outline:none;transition:.15s}
.sea-modal input:focus,.sea-modal select:focus{border-color:rgba(233,200,139,.8);box-shadow:0 0 0 3px rgba(217,182,117,.08)}
.sea-modal .two{display:grid;grid-template-columns:1fr 1fr;gap:11px}
.sea-modal .hint{font-size:10.5px;color:#928d82;line-height:1.75;margin-top:8px}
.sea-modal .err{font-size:11px;color:#e08b7d;min-height:16px;margin-top:8px}
.sea-modal .btns{display:flex;gap:9px;justify-content:flex-end;margin-top:14px}
.sea-modal .btns button{height:36px;padding:0 18px;border-radius:10px;border:1px solid rgba(217,182,117,.3);background:rgba(217,182,117,.05);color:#f2ead9;font-family:inherit;font-size:12px;cursor:pointer}
.sea-modal .btns button.gold2{background:linear-gradient(180deg,#ecd094,#c79c52);color:#181006;border-color:#ecd094;font-weight:600}
.sea-toast{position:fixed;left:50%;bottom:34px;transform:translateX(-50%) translateY(8px);background:#10161d;border:1px solid rgba(217,182,117,.48);color:#f2ead9;padding:8px 18px;border-radius:999px;font-size:12px;z-index:130;opacity:0;transition:.2s;pointer-events:none;box-shadow:0 10px 30px rgba(0,0,0,.5)}
.sea-toast.on{opacity:1;transform:translateX(-50%)}
.win-list{display:flex;flex-direction:column;gap:5px;margin-top:7px;max-height:196px;overflow:auto}
.win-pick{display:flex;align-items:center;gap:8px;width:100%;text-align:left;padding:7px 9px;border:1px solid rgba(217,182,117,.16);border-radius:9px;background:rgba(0,0,0,.14);color:#d8d2c4;font-family:inherit;font-size:11px;cursor:pointer;transition:.15s}
.win-pick:hover{border-color:rgba(217,182,117,.45);background:rgba(217,182,117,.05)}
.win-pick.on{border-color:rgba(233,200,139,.75);background:rgba(217,182,117,.12)}
.win-pick .wp-dot{width:7px;height:7px;border-radius:50%;border:1px solid rgba(217,182,117,.5);flex:none;background:transparent}
.win-pick.on .wp-dot{background:#e9c88f;border-color:#e9c88f;box-shadow:0 0 7px rgba(233,200,139,.6)}
.win-pick .wp-main{display:flex;flex-direction:column;gap:2px;min-width:0;flex:1}
.win-pick code{font-family:ui-monospace,SFMono-Regular,monospace;font-size:10px;color:#9ee2dd;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.win-pick .wp-meta{font-size:9.5px;color:#8e897e;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.win-pick .wp-cur{font-size:8.5px;color:#d9b675;border:1px solid rgba(217,182,117,.35);padding:1px 5px;border-radius:999px;flex:none}
.sea-trigger{border-color:color-mix(in srgb,var(--sea-accent) 55%,transparent)!important;background:linear-gradient(180deg,color-mix(in srgb,var(--sea-accent) 16%,transparent),color-mix(in srgb,var(--sea-accent) 4%,transparent))!important}
.sea-trigger:hover{border-color:var(--sea-accent)!important}
.sea-trigger .sd{background:radial-gradient(circle at 34% 28%,color-mix(in srgb,var(--sea-accent) 58%,#fff),var(--sea-accent) 52%,color-mix(in srgb,var(--sea-accent) 45%,#000))!important}
.sea-trigger b,.sea-trigger i{color:var(--sea-accent-hi)!important}
.sea-item .seal2{background:radial-gradient(circle at 34% 28%,color-mix(in srgb,var(--sa,var(--sea-accent)) 58%,#fff),var(--sa,var(--sea-accent)) 52%,color-mix(in srgb,var(--sa,var(--sea-accent)) 45%,#000))!important;box-shadow:0 0 14px color-mix(in srgb,var(--sa,var(--sea-accent)) 28%,transparent)!important}
.sea-item.on{border-color:color-mix(in srgb,var(--sa,var(--sea-accent)) 70%,transparent)!important;background:linear-gradient(90deg,color-mix(in srgb,var(--sa,var(--sea-accent)) 17%,transparent),transparent 86%)!important}
.sea-item .si-cur,.sea-item .si-badge{color:var(--sa,var(--sea-accent))!important;border-color:color-mix(in srgb,var(--sa,var(--sea-accent)) 45%,transparent)!important}
.sea-item{animation:seaItemIn .32s cubic-bezier(.2,.7,.2,1) both;animation-delay:calc(var(--i,0)*24ms)}
@keyframes seaItemIn{from{opacity:0;transform:translateY(7px)}to{opacity:1;transform:none}}
.si-swatch{display:inline-block;width:7px;height:7px;border-radius:50%;background:var(--sa,var(--sea-accent));box-shadow:0 0 8px color-mix(in srgb,var(--sa,var(--sea-accent)) 55%,transparent);margin-right:5px;vertical-align:1px}
.btn-primary{background:linear-gradient(180deg,var(--gold-hi),var(--gold))!important;box-shadow:0 12px 34px color-mix(in srgb,var(--sea-accent) 22%,transparent)!important}
.mainnav button.on{color:var(--gold-hi)!important;background:color-mix(in srgb,var(--sea-accent) 10%,transparent)!important}
.morebtn{color:var(--gold)!important}
.gold{color:var(--gold-hi)!important}
#seaWipe{position:fixed;inset:0;z-index:200;background:radial-gradient(circle at 50% 44%,rgba(8,11,15,.72),rgba(3,5,8,.97));pointer-events:none;animation:seaWipeOut .58s ease .36s forwards}
#seaWipe i{position:absolute;left:0;right:0;top:50%;height:1px;background:linear-gradient(90deg,transparent 0%,var(--sea-accent) 16%,#fff 50%,var(--sea-accent) 84%,transparent 100%);box-shadow:0 0 18px var(--sea-accent),0 0 48px var(--sea-accent-dim);transform:scaleX(0);transform-origin:left center;animation:seaSweep .46s cubic-bezier(.55,.05,.2,1) forwards}
@keyframes seaSweep{to{transform:scaleX(1)}}
@keyframes seaWipeOut{to{opacity:0}}
@media(prefers-reduced-motion:reduce){#seaWipe{display:none}.sea-item{animation:none!important}}
@media(max-width:820px){.sea-menu{right:12px;left:12px;width:auto;top:60px}.sea-trigger .st-lab{display:none}}
`
  const style = document.createElement('style')
  style.textContent = css
  document.head.appendChild(style)

  // 顶部入口
  const topmeta = document.querySelector('.topmeta')
  if (topmeta) {
    const btn = document.createElement('button')
    const curTitle = seaTitle(cur)
    btn.className = 'sea-trigger'; btn.id = 'seaTrigger'; btn.type = 'button'
    btn.title = '切换识海 · 新建海 · 绑定窗口（当前 ' + curTitle + ' · 胎 ' + (cur.identityName || '未写') + '）'
    btn.setAttribute('aria-label', '切换识海：' + curTitle)
    btn.innerHTML = '<span class="sd">' + esc(curTitle.slice(0, 1)) + '</span><b>' + esc(curTitle) + '</b><i>▾</i>'
    topmeta.insertBefore(btn, topmeta.firstChild)
    btn.addEventListener('click', () => openMenu())
  }

  const layer = document.createElement('div')
  layer.className = 'sea-layer'; layer.id = 'seaLayer'
  layer.innerHTML = '<div class="sea-menu" id="seaMenu" role="dialog" aria-label="切换海"></div><div id="seaModal"></div>'
  document.body.appendChild(layer)
  const toastEl = document.createElement('div')
  toastEl.className = 'sea-toast'; toastEl.id = 'seaToast'
  document.body.appendChild(toastEl)
  // 换海过渡：从旧海点过来时，一道当前海色的金线扫过全屏，再淡出；尊重减少动效。
  ;(() => {
    let mv = null
    try { mv = JSON.parse(sessionStorage.getItem(MOVE_KEY) || 'null'); sessionStorage.removeItem(MOVE_KEY) } catch {}
    if (!mv || !mv.from || mv.from === mv.to || mv.to !== curSea) return
    if (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches) return
    const w = document.createElement('div'); w.id = 'seaWipe'; w.innerHTML = '<i></i>'; document.body.appendChild(w)
    setTimeout(() => w.remove(), 1150)
  })()
  let toastT = null
  const toast = (m) => { toastEl.textContent = m; toastEl.classList.add('on'); clearTimeout(toastT); toastT = setTimeout(() => toastEl.classList.remove('on'), 2200) }
  const closeAll = () => { layer.classList.remove('on'); document.getElementById('seaModal').innerHTML = ''; document.getElementById('seaMenu').style.display = '' }
  layer.addEventListener('mousedown', (e) => { if (e.target === layer) closeAll() })
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeAll() })

  const menuHtml = () => {
    const mb = myBind()
    const list = seas0.map((s, idx) => {
      const on = s.sea === curSea
      const mine = mb && mb.sea === s.sea
      const a = s.accent || FALLBACK_ACCENT
      const title = seaTitle(s)
      return '<button class="sea-item' + (on ? ' on' : '') + '" data-sea="' + esc(s.sea) + '" style="--sa:' + esc(a.hex) + ';--i:' + idx + '">'
        + '<span class="seal2">' + esc(title.slice(0, 1)) + '</span>'
        + '<span class="si-main"><span class="si-name"><span class="si-swatch" style="--sa:' + esc(a.hex) + '"></span>' + esc(title) + '<small>' + esc(seaSub(s, a)) + '</small></span>'
        + '<span class="si-meta">' + esc(seaMeta(s)) + '</span></span>'
        + (mine ? '<span class="si-badge">本窗口</span>' : '')
        + (on ? '<span class="si-cur">✓</span>' : '')
        + '</button>'
    }).join('')
    const binds = bindings0.length
      ? bindings0.slice(0, 10).map((b) => {
          const t = seas0.find((s) => s.sea === b.sea)
          return '<div class="bind-row"><code title="' + esc(b.sid) + '">' + esc(b.sid) + '</code><span class="arrow">→</span><b>' + esc(t ? seaTitle(t) : b.sea) + '</b>' + (b.stale ? '<span class="si-badge" style="color:#d9b675;font-size:9px;border:1px solid rgba(217,182,117,.35);border-radius:999px;padding:1px 6px;flex:none" title="超过 ' + esc(b.staleDays || 30) + ' 天没动，仍保留绑定，不会自动回 main">闲置 ' + esc(b.ageDays) + ' 天</span>' : '') + (b.sid === winId ? '<span class="me">本窗口</span>' : '') + '<button data-unbind="' + esc(b.sid) + '">解绑</button></div>'
        }).join('')
      : '<div style="font-size:11px;color:#7e7a70;padding:3px 0">还没有绑定记录。新窗口默认：<b>' + esc(modeLabel(policy0 && policy0.defaultMode)) + '</b>。</div>'
    const winShort = winId.length > 16 ? winId.slice(0, 14) + '…' : winId
    const curClone = isCloneSea(cur)
    return '<div class="sm-head"><div><div class="sm-k">识海</div><h3>换一个海</h3><div class="sm-sub">当前窗口 <b>' + esc(seaTitle(cur)) + '</b>' + (curClone ? ' · 胎 ' + esc(cur.identityName || '未写') : '') + (curAccent.name ? ' · ' + esc(curAccent.name) : '') + '</div></div><button class="sm-x" data-close="1" aria-label="关闭">✕</button></div>'
      + '<div class="sea-list">' + list + '</div>'
      + '<div class="sm-acts"><button class="sm-btn gold2" data-act="new">＋ 新建海与胎</button><button class="sm-btn" data-act="bind">绑定这个窗口</button></div>'
      + '<div class="sm-sec"><div class="k">窗口绑定</div>' + binds + '</div>'
      + '<div class="sm-sec"><div class="k">新窗口默认海</div>'
      + '<div class="bind-row"><b>' + esc(modeLabel(policy0 && policy0.defaultMode)) + '</b>' + (policy0 && policy0.envOverride ? '<span class="me">env 覆盖</span>' : '') + '<button data-act="policy">设置</button></div>'
      + (res0 ? '<div class="sm-sub" style="margin-top:5px">本窗口：<b>' + esc(seaTitleOf(res0.sea)) + '</b> · ' + esc(sourceLabel(res0)) + (res0.audience ? ' · 受众 ' + esc(audLabel(res0.audience)) : '') + '</div>' : '')
      + (policy0 && policy0.lastUsed ? '<div class="sm-sub" style="margin-top:2px">上次用过的海：' + esc(seaTitleOf(policy0.lastUsed.sea)) + (policy0.lastUsed.workspace ? '（' + esc(policy0.lastUsed.workspace) + '）' : '') + '</div>' : '')
      + '</div>'
      + '<div class="sm-foot">每个海有自己的胎、记忆和账本；切海会把当前窗口绑过去。默认海只影响「没绑定的新窗口」；已绑窗口不会被悄悄换海。</div>'
  }
  async function openMenu() {
    await winReady
    await refreshPolicy()
    layer.classList.add('on')
    document.getElementById('seaMenu').style.display = ''
    document.getElementById('seaMenu').innerHTML = menuHtml()
    document.getElementById('seaModal').innerHTML = ''
  }
  function refreshMenu() { if (layer.classList.contains('on')) document.getElementById('seaMenu').innerHTML = menuHtml() }
  layer.addEventListener('click', async (e) => {
    const t = e.target.closest('[data-sea],[data-act],[data-unbind],[data-close]')
    if (!t) return
    if (t.dataset.close) return closeAll()
    if (t.dataset.sea) return goSea(t.dataset.sea)
    if (t.dataset.act === 'new') return openNewSea()
    if (t.dataset.act === 'bind') return openBind()
    if (t.dataset.act === 'policy') return openPolicy()
    if (t.dataset.unbind) {
      const sid = t.dataset.unbind
      try {
        const j = await post('api/unbind', { sid })
        if (!j.ok) return toast('解绑失败：' + (j.error || ''))
        bindings0.splice(0, bindings0.length, ...bindings0.filter((b) => b.sid !== sid))
        if (sid === winId) {
          const m = policy0 && policy0.defaultMode
          toast(m && m !== 'main' ? '已解绑：本窗口下一轮按默认策略（' + modeShort(m) + '）' : '已解绑，回 main')
          setTimeout(() => navigateSea('main'), 650)
          return
        }
        refreshMenu()
      } catch (err) { toast('解绑失败：' + err.message) }
    }
  })
  async function bindThenGo(sea, sid, label) {
    try {
      const j = await post('api/bind', { sid: sid || winId, sea })
      if (!j.ok) { toast('绑定未生效：' + (j.error || '动作未开')); }
      else if (label) toast(label)
    } catch (e) { toast('绑定未生效：' + e.message) }
    setTimeout(() => navigateSea(sea), label ? 260 : 0)
  }
  function goSea(sea) { if (sea === curSea) { closeAll(); return } bindThenGo(sea, winId) }

  // 新建海与胎
  async function openNewSea() {
    await winReady
    await refreshPolicy()
    layer.classList.add('on')
    document.getElementById('seaMenu').style.display = 'none'
    document.getElementById('seaModal').innerHTML = '<div class="sea-modal" role="dialog" aria-label="新建海与胎">'
      + '<div class="sm-k">新建</div><h3>新建一个海，和它的胎</h3>'
      + '<div class="hint" style="margin-top:2px">新海从空白开始，不继承当前海的人格和记忆；建完自动绑到这个窗口并切过去。' + (policy0 && policy0.defaultMode === 'last-used' ? '现在是 last-used：同 workspace 的新窗口会进这个海。' : (policy0 && policy0.defaultMode === 'workspace' ? '现在是 workspace 模式：会把当前窗口的 workspace 映射到这个海。' : '现在默认回 main：新窗口不会自动进这个海，需要手动绑定或改默认策略。')) + '</div>'
      + '<div class="two"><div class="fld"><label>海短名（用于地址）</label><input id="nsSlug" placeholder="如 xiaohong" autocomplete="off"></div><div class="fld"><label>胎名</label><input id="nsName" placeholder="如 小红" autocomplete="off"></div></div>'
      + '<div class="two"><div class="fld"><label>关系</label><input id="nsRel" placeholder="如 朋友 / 同事（可空）" autocomplete="off"></div><div class="fld"><label>怎么称呼</label><input id="nsAddr" placeholder="默认同胎名" autocomplete="off"></div></div>'
      + '<div class="fld"><label>受众（只影响自动路由，不拦手动绑定）</label><select id="nsAud"><option value="">未标（沿用旧行为）</option><option value="personal">个人</option><option value="work">工作</option><option value="shared">共享</option></select></div>'
      + '<div class="hint">海短名只用小写字母、数字、- 和 _（最长 32 位）；每个海有固定海色，按创建顺序领色，改名不换色。</div>'
      + '<div class="err" id="nsErr"></div>'
      + '<div class="btns"><button data-mclose="1">取消</button><button class="gold2" id="nsGo">创建并进入</button></div></div>'
    document.getElementById('seaModal').querySelector('[data-mclose]')?.addEventListener('click', closeAll)
    document.getElementById('nsGo')?.addEventListener('click', async () => {
      const slug = (document.getElementById('nsSlug').value || '').trim().toLowerCase()
      const name = (document.getElementById('nsName').value || '').trim()
      const rel = (document.getElementById('nsRel').value || '').trim()
      const addr = (document.getElementById('nsAddr').value || '').trim()
      const aud = document.getElementById('nsAud').value || ''
      const err = document.getElementById('nsErr')
      if (!/^[a-z0-9][a-z0-9_-]{0,31}$/.test(slug)) { err.textContent = '海短名要以字母或数字开头，只能用 a–z、0–9、-、_'; return }
      if (!name) { err.textContent = '胎名不能空着'; return }
      err.textContent = ''
      try {
        const j = await post('api/sea/create', { sea: slug, name, relationship: rel, address: addr || name, audience: aud, sid: winId, autoMap: true })
        if (!j.ok) { err.textContent = '创建失败：' + (j.error || JSON.stringify(j)); return }
        await post('api/bind', { sid: winId, sea: slug })
        navigateSea(slug)
      } catch (e2) { err.textContent = '创建失败：' + e2.message }
    })
    document.getElementById('nsSlug')?.focus()
  }

  // 绑定这个窗口
  // 新窗口默认海 + 受众/workspace 规则（T-P1-12）
  async function openPolicy() {
    await winReady
    await refreshPolicy()
    layer.classList.add('on')
    document.getElementById('seaMenu').style.display = 'none'
    const seas = seas0.length ? seas0 : [{ sea: 'main' }]
    const wsList = []
    const seenWs = new Set()
    const pushWs = (w) => { const k = String(w || ''); if (!k || seenWs.has(k)) return; seenWs.add(k); wsList.push(k) }
    for (const w of workspaces0) pushWs(w.workspace)
    for (const k of Object.keys((policy0 && policy0.workspaceMap) || {})) pushWs(k)
    for (const k of Object.keys((policy0 && policy0.workspaceAudience) || {})) pushWs(k)
    const wsCapped = wsList.slice(0, 12)
    const wsRows = wsCapped.length
      ? wsCapped.map((w, i) => {
          const curSea = (policy0 && policy0.workspaceMap && Object.entries(policy0.workspaceMap).find(([k]) => k === w)) ? policy0.workspaceMap[w] : ''
          const curAud = (policy0 && policy0.workspaceAudience && policy0.workspaceAudience[w]) || ''
          const opts = '<option value="">不指定</option>' + seas.map((s) => '<option value="' + esc(s.sea) + '"' + (curSea === s.sea ? ' selected' : '') + '>' + esc(seaTitleOf(s.sea)) + '</option>').join('')
          return '<div class="bind-row" style="gap:6px;flex-wrap:wrap"><code title="' + esc(w) + '" style="max-width:100%;flex:1 1 100%">' + esc(w) + '</code>'
            + '<select id="pmW' + i + '" style="flex:1;min-width:120px;height:30px;background:#0a0f15;border:1px solid rgba(217,182,117,.25);border-radius:8px;color:#f2ead9;font-size:11px">' + opts + '</select>'
            + '<select id="pmWA' + i + '" title="workspace 受众" style="width:92px;height:30px;background:#0a0f15;border:1px solid rgba(217,182,117,.25);border-radius:8px;color:#f2ead9;font-size:11px"><option value="">未标</option><option value="personal"' + (curAud === 'personal' ? ' selected' : '') + '>个人</option><option value="work"' + (curAud === 'work' ? ' selected' : '') + '>工作</option></select></div>'
        }).join('')
      : '<div style="font-size:11px;color:#8e897e;padding:3px 0">还没读到本机 workspace；绑定或新建海后会自动出现。</div>'
    const audRows = seas.map((s, i) => {
      const cur = (policy0 && policy0.audiences && policy0.audiences[s.sea]) || ''
      return '<div class="bind-row" style="gap:7px"><b style="flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">' + esc(seaTitleOf(s.sea)) + ' <code style="max-width:100px">' + esc(s.sea) + '</code></b>'
        + '<select id="pmA' + i + '" style="width:100px;height:30px;background:#0a0f15;border:1px solid rgba(217,182,117,.25);border-radius:8px;color:#f2ead9;font-size:11px"><option value="">未标</option><option value="personal"' + (cur === 'personal' ? ' selected' : '') + '>个人</option><option value="work"' + (cur === 'work' ? ' selected' : '') + '>工作</option><option value="shared"' + (cur === 'shared' ? ' selected' : '') + '>共享</option></select></div>'
    }).join('')
    const curMode = (policy0 && policy0.defaultMode) || 'main'
    document.getElementById('seaModal').innerHTML = '<div class="sea-modal" role="dialog" aria-label="新窗口默认海策略" style="width:560px;max-height:calc(100vh - 60px);overflow:auto">'
      + '<div class="sm-k">跨窗口 / 跨海</div><h3>新窗口默认进哪个海</h3>'
      + '<div class="hint" style="margin-top:2px">只影响「没有手动绑定过的新窗口」。已绑定的窗口仍走自己的绑定；解绑后才会按这里的策略走。</div>'
      + '<div class="fld"><label>默认策略</label><select id="pmMode"><option value="main"' + (curMode === 'main' ? ' selected' : '') + '>main —— 没绑定的新窗口回主海（默认，行为不变）</option><option value="last-used"' + (curMode === 'last-used' ? ' selected' : '') + '>last-used —— 同一 workspace 沿用上次用过的海（跨 workspace 不继承）</option><option value="workspace"' + (curMode === 'workspace' ? ' selected' : '') + '>workspace —— 按下面映射走；没映射回 main</option></select></div>'
      + '<div class="hint">受众规则：工作 workspace 不自动进「个人」海，个人 workspace 不自动进「工作」海；冲突时回 main 并记审计。手动绑定/显式切海不受限。绑定超过 ' + esc((policy0 && policy0.staleDays) || 30) + ' 天只标「闲置」，不静默回 main。</div>'
      + '<div class="sm-sec"><div class="k">workspace → 默认海</div>' + wsRows + '</div>'
      + '<div class="sm-sec"><div class="k">每个海的受众</div><div style="max-height:150px;overflow:auto">' + audRows + '</div></div>'
      + '<div class="err" id="pmErr"></div>'
      + '<div class="btns"><button data-mclose="1">取消</button><button class="gold2" id="pmGo">保存策略</button></div></div>'
    document.getElementById('seaModal').querySelector('[data-mclose]')?.addEventListener('click', closeAll)
    document.getElementById('pmGo')?.addEventListener('click', async () => {
      const err = document.getElementById('pmErr')
      err.textContent = ''
      const workspaceMap = {}
      const workspaceAudience = {}
      for (let i = 0; i < wsCapped.length; i++) {
        const v = document.getElementById('pmW' + i)?.value || ''
        const a = document.getElementById('pmWA' + i)?.value || ''
        if (v) workspaceMap[wsCapped[i]] = v
        if (a) workspaceAudience[wsCapped[i]] = a
      }
      const audiences = {}
      for (let i = 0; i < seas.length; i++) {
        const a = document.getElementById('pmA' + i)?.value || ''
        if (a) audiences[seas[i].sea] = a
      }
      try {
        const j = await post('api/bindings', { defaultMode: document.getElementById('pmMode').value, workspaceMap, workspaceAudience, audiences, sid: winId })
        if (!j.ok) { err.textContent = '没保存：' + (j.error || JSON.stringify(j)); return }
        await refreshPolicy()
        closeAll()
        toast('默认海策略已保存：' + modeLabel(policy0 && policy0.defaultMode))
        setTimeout(() => openMenu(), 300)
      } catch (e2) { err.textContent = '没保存：' + e2.message }
    })
  }

  async function openBind() {
    await winReady
    await refreshPolicy()
    layer.classList.add('on')
    document.getElementById('seaMenu').style.display = 'none'
    const opts = seas0.map((s) => '<option value="' + esc(s.sea) + '"' + (s.sea === curSea ? ' selected' : '') + '>' + esc(seaTitle(s) + '（' + Number(s.cards || 0).toLocaleString() + ' 张记忆）') + '</option>').join('')
    const mb = myBind()
    const wl = dshWins.slice(0, 8).map((w) => '<button type="button" class="win-pick' + (w.sid === winId ? ' on' : '') + '" data-win="' + esc(w.sid) + '"><span class="wp-dot"></span><span class="wp-main"><code>' + esc(w.sid) + '</code><span class="wp-meta">' + esc(w.workspace || '') + ' · ' + ago(w.at) + '</span></span>' + (w.current ? '<span class="wp-cur">当前</span>' : '') + '</button>').join('')
    document.getElementById('seaModal').innerHTML = '<div class="sea-modal" role="dialog" aria-label="绑定窗口">'
      + '<div class="sm-k">窗口绑定</div><h3>把这个窗口绑到一个识海</h3>'
      + '<div class="hint" style="margin-top:2px">绑完，这个窗口之后的对话、记忆和账目都走这个海和这个胎。' + (mb ? '现在绑在 <b>' + esc((seas0.find((s) => s.sea === mb.sea) ? seaTitle(seas0.find((s) => s.sea === mb.sea)) : mb.sea)) + '</b>。' : '现在还没手动绑，新窗口按默认策略：' + esc(modeLabel(policy0 && policy0.defaultMode)) + '。') + '</div>'
      + '<div class="fld"><label>最近的本机会话窗口</label><div class="win-list">' + (wl || '<div style="font-size:11px;color:#8e897e">没读到最近的会话；下面可以手填窗口 id。</div>') + '</div><div class="hint">选一个就填进下面的窗口 id；当前窗口标「当前」。新窗口默认按策略走（' + esc(modeShort(policy0 && policy0.defaultMode)) + '），这里可以手动改绑。</div></div>'
      + '<div class="fld"><label>窗口编号（可手改）</label><input id="bwSid" value="' + esc(winId) + '" autocomplete="off"></div>'
      + '<div class="fld"><label>绑到哪个识海</label><select id="bwSea">' + opts + '</select></div>'
      + '<div class="err" id="bwErr"></div>'
      + '<div class="btns"><button data-mclose="1">取消</button><button class="gold2" id="bwGo">绑定并切过去</button></div></div>'
    document.getElementById('seaModal').querySelector('[data-mclose]')?.addEventListener('click', closeAll)
    document.getElementById('seaModal').querySelectorAll('[data-win]').forEach((el) => el.addEventListener('click', () => {
      document.getElementById('bwSid').value = el.dataset.win
      document.getElementById('seaModal').querySelectorAll('.win-pick').forEach((x) => x.classList.toggle('on', x === el))
    }))
    document.getElementById('bwGo')?.addEventListener('click', async () => {
      const sid = (document.getElementById('bwSid').value || '').trim()
      const sea = document.getElementById('bwSea').value
      const err = document.getElementById('bwErr')
      if (!sid) { err.textContent = '窗口编号不能空着'; return }
      err.textContent = ''
      try {
        const j = await post('api/bind', { sid, sea })
        if (!j.ok) { err.textContent = '绑定失败：' + (j.error || JSON.stringify(j)); return }
        winId = sid
        try { localStorage.setItem(widKey, winId) } catch {}
        navigateSea(sea)
      } catch (e2) { err.textContent = '绑定失败：' + e2.message }
    })
  }

  // 直开（截图/深链）：?seamenu=1 / ?newsea=1 / ?bindwin=1
  setTimeout(() => {
    if (q.get('seamenu') === '1') openMenu()
    else if (q.get('newsea') === '1') openNewSea()
    else if (q.get('bindwin') === '1') openBind()
  }, 60)
})()
