/* v04-finish.js — 门面收尾（最后加载）
 * 设计方向：墨金档案 · 暗夜纸本
 *   · 深墨底 #070b10 / #0b1117，纸白 #f4eee2，唯一强调色 = 当前海色（--sea-accent）
 *   · 中文优先：清掉英文大写小标与开发腔；大标题不带句号；死按钮收起或接真动作
 *   · 统一字号阶梯 / 8px 间距 / 12–16 圆角 / 1px 细描边 / 两级阴影 / 200–350ms ease-out
 *   · 只在表现层收尾：不动数据、不动逻辑、不动 #heroCanvas 布局；保留既有钩子
 *     (#btnStar / [data-star] / #moreBtn / #moreMenu / .subnav / [data-toast] / 抽屉 / 双视图 / 提案 / 本人锁 / 生命线)
 */
(() => {
  'use strict'
  if (window.__v04FinishLoaded) return
  window.__v04FinishLoaded = true

  const doc = document
  const V = window.__V04 || {}
  const qs = new URLSearchParams(location.search)
  const asOf = String(V.asOf || '').trim()
  const sea = String(V.sea || 'main')
  const seas = Array.isArray(V.seas) ? V.seas : []
  const seaRec = seas.find((s) => s && s.sea === sea) || {}
  const accentRec = seaRec.accent || {}
  const accentName = String(accentRec.name || '')
  const header = V.header || {}
  const ident = V.IDENT || {}
  const nameOf = String(header.name || seaRec.identityName || ident.name || '识海').trim()
  const roleLine = String(header.roleLine || ident.relationShipNote || ident.relationshipNote || '').trim()
  const fmtMD = (s) => { const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(s || '')); return m ? m[2] + '-' + m[3] : String(s || '') }
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]))
  const $ = (s, r = doc) => r.querySelector(s)
  const $$ = (s, r = doc) => Array.from(r.querySelectorAll(s))
  const txt = (el, s) => { if (el && el.textContent !== s) el.textContent = s }

  /* =====================================================================
   * 0) 重着色：把所有已注入样式里的硬编码金 / 青 / 胭脂 → 当前海色
   *    同时把 <11px 的字号抬到 11px（下限），避免小字糊成一片。
   * ===================================================================== */
  const A = 'var(--sea-accent)'
  const AH = 'var(--sea-accent-hi)'
  const AD = 'var(--sea-accent-dim)'
  const DANGER = 'var(--v04f-danger)'
  const mixC = (v, a) => (a >= 0.995 ? v : 'color-mix(in srgb, ' + v + ' ' + Math.round(a * 100) + '%, transparent)')
  const GOLD_RGB = new Set([
    '217,182,117', '233,200,139', '246,227,188', '247,228,189', '255,240,210', '255,238,205', '255,241,214',
    '255,242,214', '255,249,234', '255,245,220', '255,246,224', '255,247,226', '255,253,246', '255,236,203',
    '255,240,208', '224,160,100', '196,122,58', '186,112,48', '190,145,72', '220,175,102', '224,180,108',
    '201,159,90', '206,160,88', '247,222,176', '91,58,24', '24,16,7', '38,22,8', '42,25,8', '60,34,10',
    '40,23,8', '39,23,7', '80,25,18', '70,20,14', '128,68,64', '54,28,28', '74,62,42', '120,80,25',
    '201,106,85', '255,222,205', '91,58,24',
  ])
  const CYAN_RGB = new Set(['118,214,207', '54,92,126', '87,58,35'])
  const ROSE_RGB = new Set(['217,152,152'])
  const GOLD_HEX = {
    '#d9b675': A, '#e6c78a': A, '#c79c52': A, '#d8ae64': A, '#c99f5a': A, '#d6b06d': A, '#b98a48': A, '#b98d4e': A,
    '#b78a4b': A, '#c9b287': A, '#8b642d': A, '#7a5621': AD, '#8f7448': AD, '#b79b63': AD, '#857350': AD,
    '#f6e3bc': AH, '#f7e4bd': AH, '#fbeec9': AH, '#f6e7c6': AH, '#ecd094': AH, '#e9c88f': AH, '#fff8ea': AH,
    '#f0d6a5': AH, '#fffaf0': AH, '#ffeccb': AH, '#f9f2e2': 'var(--v04f-paper)', '#f2ead9': 'var(--v04f-paper)',
    '#f2e8d4': 'var(--v04f-paper)', '#f3e9d6': 'var(--v04f-paper)', '#f1e7d2': 'var(--v04f-paper)',
    '#f1e6d2': 'var(--v04f-paper)', '#f0e5d0': 'var(--v04f-paper)', '#f2e7d3': 'var(--v04f-paper)',
    '#f2e3c8': 'var(--v04f-paper)', '#efe4cc': 'var(--v04f-paper)', '#e9e3d6': 'var(--v04f-paper2)',
  }
  const CYAN_HEX = { '#76d6cf': A, '#9ee2dd': AH, '#a9d9d5': AH, '#9ddbd6': AH, '#c9f3ee': 'var(--v04f-paper)', '#2d6f6b': AD }
  const ROSE_HEX = { '#d99898': DANGER, '#e4b2b2': DANGER, '#f5d2d2': 'var(--v04f-paper)', '#7d4545': DANGER, '#d8b0b0': 'var(--v04f-paper2)', '#dfa9a9': DANGER }
  let retintPass = 0
  function retintStyle(el) {
    if (!el || el.id === 'v04fin-style') return
    const src = el.textContent || ''
    if (!src || src.indexOf('__v04fin__') >= 0) return
    let out = src.replace(/rgba?\((\d+)\s*,\s*(\d+)\s*,\s*(\d+)(?:\s*,\s*([\d.]+))?\)/g, (m, r, g, b, a) => {
      const key = r + ',' + g + ',' + b
      const al = a == null ? 1 : Number(a)
      if (GOLD_RGB.has(key)) return mixC(A, al)
      if (CYAN_RGB.has(key)) return mixC(A, al)
      if (ROSE_RGB.has(key)) return mixC(DANGER, al)
      return m
    })
    out = out.replace(/#[0-9a-fA-F]{6}\b/g, (m) => {
      const k = m.toLowerCase()
      return GOLD_HEX[k] || CYAN_HEX[k] || ROSE_HEX[k] || m
    })
    out = out.replace(/(font-size\s*:\s*)(\d+(?:\.\d+)?)px/g, (m, pre, n) => {
      const v = Number(n)
      return v > 0 && v < 11 ? pre + '11px' : m
    })
    el.textContent = '/*__v04fin__*/\n' + out
    retintPass++
  }
  function retintAll() {
    $$('style').forEach(retintStyle)
  }

  /* =====================================================================
   * 1) 设计令牌 + 全局覆盖
   * ===================================================================== */
  const CSS = `
/* ===== 令牌：墨金档案 · 暗夜纸本 ===== */
:root{
  --v04f-ink:#070b10; --v04f-ink2:#0b1117; --v04f-ink3:#0e141b;
  --v04f-paper:#f4eee2; --v04f-paper2:#d2cbbb; --v04f-paper3:#a6a093; --v04f-muted:#82837f; --v04f-faint:#7e8286;
  --v04f-hair:rgba(255,255,255,.08); --v04f-hair2:rgba(255,255,255,.14);
  --v04f-accent:var(--sea-accent,#e6c78a); --v04f-accent-hi:var(--sea-accent-hi,#f1dfbb); --v04f-accent-dim:var(--sea-accent-dim,#857350);
  --v04f-danger:#c89a94;
  --v04f-r:16px; --v04f-r-sm:12px;
  --v04f-sh1:0 18px 46px rgba(0,0,0,.32);
  --v04f-sh2:0 36px 96px rgba(0,0,0,.66);
  --v04f-ease:cubic-bezier(.22,.7,.24,1);
  --v04f-t:.24s cubic-bezier(.22,.7,.24,1);
  --serif:"STZhongsong","Songti SC","STSong","SimSun",serif;
  --sans:"Segoe UI","Microsoft YaHei","PingFang SC",sans-serif;
  --mono:"Bahnschrift","Segoe UI","Microsoft YaHei",sans-serif;
}
html{background:#070b10;scroll-behavior:smooth;font-synthesis:none}
body{background:var(--v04f-ink);color:var(--v04f-paper);font-family:var(--sans);font-size:14px;line-height:1.7;letter-spacing:.01em;-webkit-font-smoothing:antialiased}
body::before{background:
  radial-gradient(1200px 760px at 72% 8%, color-mix(in srgb, var(--sea-accent) 8%, transparent), transparent 62%),
  radial-gradient(900px 700px at 4% 26%, rgba(255,255,255,.028), transparent 64%),
  radial-gradient(900px 800px at 52% 104%, rgba(255,255,255,.02), transparent 70%),
  linear-gradient(180deg,#05080c 0%,#070b10 46%,#080c11 100%) !important}
body .noise{opacity:.032}
::selection{background:color-mix(in srgb, var(--sea-accent) 34%, transparent);color:#fff}
body :is(button,a,input,textarea,select,[tabindex]):focus-visible{outline:2px solid color-mix(in srgb, var(--v04f-accent) 82%, #fff) !important;outline-offset:2px !important}
body ::-webkit-scrollbar{width:8px;height:8px}
body ::-webkit-scrollbar-thumb{background:rgba(255,255,255,.12);border-radius:8px}
body ::-webkit-scrollbar-thumb:hover{background:color-mix(in srgb, var(--v04f-accent) 45%, transparent)}
body ::-webkit-scrollbar-track{background:transparent}

/* ===== 顶栏 ===== */
body .topbar{height:64px;padding:0 max(40px,calc((100vw - 1400px)/2 + 40px));gap:32px;background:linear-gradient(180deg,rgba(7,11,16,.95),rgba(7,11,16,.76));backdrop-filter:blur(20px);border-bottom:1px solid var(--v04f-hair)}
body .brand{min-width:auto;gap:12px;cursor:pointer;border-radius:10px;transition:opacity var(--v04f-t)}
body .brand:focus-visible{outline:2px solid var(--v04f-accent) !important;outline-offset:4px}
body .brand .seal{width:34px;height:34px;border-radius:10px;font-size:18px;color:#14100a;background:linear-gradient(145deg,var(--v04f-accent-hi),var(--v04f-accent) 56%,var(--v04f-accent-dim));box-shadow:inset 0 1px 0 rgba(255,255,255,.42);font-family:var(--serif);font-weight:700}
body .brand b{font-family:var(--serif);font-weight:500;font-size:20px;letter-spacing:.16em;color:var(--v04f-paper)}
body .brand small{font-size:11px;letter-spacing:.16em;color:var(--v04f-paper3);margin-top:1px;text-transform:none}
body .mainnav{gap:2px;margin-left:6px}
body .mainnav button{position:relative;padding:10px 14px;border-radius:8px;font-size:13.5px;letter-spacing:.06em;color:var(--v04f-paper3);background:none !important;transition:color var(--v04f-t),opacity var(--v04f-t)}
body .mainnav button:hover{color:var(--v04f-paper)}
body .mainnav button.on{color:var(--v04f-paper);background:none !important}
body .mainnav button.on::after{content:"";position:absolute;left:14px;right:14px;bottom:2px;height:2px;border-radius:2px;background:var(--v04f-accent);opacity:.92}
body .topmeta{gap:12px}
body .pill{font-size:11.5px;letter-spacing:.05em;color:var(--v04f-paper2);border:1px solid var(--v04f-hair);background:rgba(255,255,255,.02);padding:7px 12px;border-radius:999px}
body .pill.live{color:var(--v04f-paper2);border-color:var(--v04f-hair)}
body .pill .dot{background:var(--v04f-accent);box-shadow:0 0 0 3px color-mix(in srgb, var(--v04f-accent) 14%, transparent);animation:v04finPulse 2.8s ease-in-out infinite}
@keyframes v04finPulse{0%,100%{opacity:.55}50%{opacity:1}}
body .morebtn{font-size:12px;letter-spacing:.06em;color:var(--v04f-paper3);padding:8px 4px;transition:color var(--v04f-t)}
body .morebtn:hover{color:var(--v04f-accent)}
body .moremenu{top:68px;right:max(40px,calc((100vw - 1400px)/2 + 40px));width:248px;padding:10px;border-radius:16px;background:linear-gradient(180deg,#0f151d,#0a0f15);border:1px solid var(--v04f-hair);box-shadow:var(--v04f-sh2)}
body .moremenu small{font-size:11px;letter-spacing:.14em;color:var(--v04f-paper3);padding:8px 10px 6px;text-transform:none}
body .moremenu button{font-size:13px;color:var(--v04f-paper2);padding:9px 10px;border-radius:10px;letter-spacing:.03em;transition:background-color var(--v04f-t),color var(--v04f-t)}
body .moremenu button:hover{background:color-mix(in srgb, var(--v04f-accent) 9%, transparent);color:var(--v04f-paper)}
body .moremenu button span{color:var(--v04f-paper3)}

/* ===== 首屏 ===== */
body .hero{min-height:0;padding:92px max(40px,calc((100vw - 1400px)/2 + 40px)) 38px;border-bottom:0;align-items:center}
body .hero-copy{width:min(620px,54vw);margin-left:0}
body .hero::after{background:linear-gradient(90deg,rgba(7,11,16,.965) 0%,rgba(7,11,16,.86) 30%,rgba(7,11,16,.12) 60%,rgba(7,11,16,.3) 100%)}
body .hero h1,body .page-hero h1{font-family:var(--serif);font-weight:500;color:var(--v04f-paper) !important;background:none !important;-webkit-background-clip:initial !important;background-clip:initial !important;-webkit-text-fill-color:currentColor !important;filter:none !important;text-shadow:none !important;letter-spacing:.03em}
body .hero h1{font-size:clamp(52px,5.2vw,72px);line-height:1.05;margin:12px 0 16px}
body .page-hero h1{font-size:clamp(36px,3.6vw,44px);line-height:1.12;margin:0 0 12px}
body .hero h1 .dot,body .page-hero h1 .dot{display:none !important}
body .eyebrow{font-family:var(--sans);font-size:11px;font-weight:500;letter-spacing:.14em;color:var(--v04f-accent);text-transform:none;display:inline-flex;align-items:center;gap:10px}
body .eyebrow::before{content:"";width:22px;height:1px;background:linear-gradient(90deg,transparent,var(--v04f-accent));opacity:.85}
body .hero .eyebrow{font-size:11.5px;letter-spacing:.16em;color:var(--v04f-accent);margin-bottom:0}
body .lede{font-size:15px;line-height:1.95;color:var(--v04f-paper2);max-width:520px;margin:0 0 18px;letter-spacing:.01em}
body .lede b{color:var(--v04f-accent);font-weight:500;font-family:var(--mono);font-size:14.5px;letter-spacing:.02em}
body .searchwrap{height:48px;border-radius:12px;border:1px solid var(--v04f-hair);background:rgba(255,255,255,.028);backdrop-filter:none;margin-bottom:18px;padding:0 16px;gap:12px;transition:border-color var(--v04f-t),background-color var(--v04f-t)}
body .searchwrap:focus-within{border-color:color-mix(in srgb, var(--v04f-accent) 62%, transparent);background:rgba(255,255,255,.04);box-shadow:0 0 0 3px color-mix(in srgb, var(--v04f-accent) 10%, transparent)}
body .searchwrap .ico{color:var(--v04f-accent);font-size:16px;opacity:.85}
body .searchwrap input{font-size:13.5px;letter-spacing:.02em;color:var(--v04f-paper)}
body .searchwrap input::placeholder{color:var(--v04f-paper3)}
body .searchwrap kbd{font-family:var(--mono);font-size:11px;color:var(--v04f-paper3);border:1px solid var(--v04f-hair);border-radius:6px;padding:3px 7px;background:transparent}

/* 首屏 · 账目仪表（纸本索引条：不套盒子） */
body .v04fin-ledger{max-width:1400px;margin:0 auto;padding:0 40px}
body .v04ov-instr{margin:0;padding:20px 0 16px;border-radius:0;border:0;border-top:1px solid var(--v04f-hair);border-bottom:1px solid var(--v04f-hair);background:transparent;backdrop-filter:none;box-shadow:none;overflow:visible}
body .v04ov-instr::before{display:none}
body .v04ov-ihead{margin-bottom:14px}
body .v04ov-ik{font-family:var(--sans);font-size:11px;letter-spacing:.12em;color:var(--v04f-paper3);gap:8px}
body .v04ov-ik::before{width:5px;height:5px;background:var(--v04f-accent);box-shadow:none;opacity:1}
body .v04ov-imeta{font-size:11px;letter-spacing:.04em;color:var(--v04f-muted);gap:12px}
body .v04ov-imeta span:last-child{color:var(--v04f-paper2);font-family:var(--mono);font-size:11px}
body .v04ov-stats{gap:0}
body .v04ov-stat{padding:2px 18px 2px 0;border-radius:0;border-right:1px solid var(--v04f-hair);margin-right:18px;cursor:help;transition:opacity var(--v04f-t)}
body .v04ov-stat:last-child{border-right:0;margin-right:0;padding-right:0}
body .v04ov-stat:hover,body .v04ov-stat:focus-visible{background:transparent}
body .v04ov-stat:focus-visible{box-shadow:0 0 0 2px color-mix(in srgb, var(--v04f-accent) 55%, transparent);outline:none}
body .v04ov-k{font-size:11.5px;letter-spacing:.06em;color:var(--v04f-paper3);margin-bottom:8px}
body .v04ov-v b{font-size:clamp(28px,2.4vw,34px);font-weight:500;color:var(--v04f-paper);letter-spacing:-.02em;text-shadow:none}
body .v04ov-v i{font-size:11px;letter-spacing:.02em;color:var(--v04f-paper3);transform:none}
body .v04ov-v.is-long b{font-size:clamp(24px,2.1vw,30px)}
body .v04ov-s{font-size:11.5px;line-height:1.6;color:var(--v04f-muted);margin-top:6px;letter-spacing:.02em;white-space:normal}
body .v04ov-gaps{margin-top:16px;padding-top:14px;border-top:1px dashed var(--v04f-hair);gap:8px}
body .v04ov-gaps-k{font-size:11px;letter-spacing:.12em;color:var(--v04f-paper3)}
body .v04ov-chip{font-size:11.5px;letter-spacing:.03em;border-radius:999px !important;padding:4px 11px !important;gap:6px;background:transparent !important;border:1px dashed var(--v04f-hair2) !important;color:var(--v04f-paper2) !important;box-shadow:none !important;transition:border-color var(--v04f-t),background-color var(--v04f-t)}
body .v04ov-chip b{font-size:12.5px;color:var(--v04f-paper) !important;letter-spacing:0}
body .v04ov-chip i{font-size:11px;opacity:.65}
body .v04ov-chip.has-gap{border-color:color-mix(in srgb, var(--v04f-accent) 52%, transparent) !important}
body .v04ov-chip.has-gap b{color:var(--v04f-accent) !important}
body .v04ov-chip:hover,body .v04ov-chip:focus-visible{border-color:var(--v04f-accent) !important;background:color-mix(in srgb, var(--v04f-accent) 8%, transparent) !important;box-shadow:none !important}
body .v04ov-chip:focus-visible{box-shadow:0 0 0 2px color-mix(in srgb, var(--v04f-accent) 28%, transparent) !important}

body .hero-actions{gap:12px;margin-bottom:0}
body .btn-primary{height:46px;padding:0 24px;border-radius:12px;font-size:13.5px;font-weight:600;letter-spacing:.06em;color:#16120a !important;background:linear-gradient(180deg,var(--v04f-accent-hi),var(--v04f-accent)) !important;box-shadow:0 14px 34px rgba(0,0,0,.36) !important;border:0;transition:transform var(--v04f-t),opacity var(--v04f-t)}
body .btn-primary:hover{transform:translateY(-1px);box-shadow:0 18px 42px rgba(0,0,0,.44) !important;filter:none}
body .btn-primary span{margin-left:8px;font-family:var(--mono);font-size:12px}
body .btn-quiet{height:46px;padding:0 18px;border-radius:12px;border:1px solid var(--v04f-hair2);background:transparent;color:var(--v04f-paper2);font-size:13.5px;letter-spacing:.05em;transition:border-color var(--v04f-t),color var(--v04f-t)}
body .btn-quiet:hover{border-color:color-mix(in srgb, var(--v04f-accent) 55%, transparent);color:var(--v04f-paper)}
body .lenses{display:none !important}
body .lens-btn{padding:7px 10px;border-radius:8px;font-size:12px;letter-spacing:.04em;color:var(--v04f-paper3);border:1px solid transparent;gap:8px;transition:color var(--v04f-t),border-color var(--v04f-t)}
body .lens-btn:hover{color:var(--v04f-paper);border-color:var(--v04f-hair);background:transparent}
body .lens-btn i{width:5px;height:5px;background:var(--v04f-accent) !important;color:var(--v04f-accent) !important;box-shadow:none}
body .lens-btn em{font-style:normal;color:var(--v04f-faint);font-size:11px;margin-left:2px}
body .scrollhint{display:none !important}
body .scrollhint i{background:linear-gradient(180deg,var(--v04f-accent),transparent)}

/* 当前海题签（替换原来三块重复读数） */
body .hero-side{display:flex;flex-direction:column;align-items:flex-end;gap:0;right:max(40px,calc((100vw - 1400px)/2 + 40px));top:auto;bottom:46px;transform:none;z-index:3;text-align:right}
body .v04fin-plate{display:flex;flex-direction:row;align-items:center;gap:8px;padding:0}
body .v04fin-plate::after{display:none}
body .v04fin-plate .k{font-size:12px;letter-spacing:.04em;color:var(--v04f-paper3);display:inline-flex;align-items:center;gap:8px}
body .v04fin-plate .k i{width:6px;height:6px;border-radius:50%;background:var(--v04f-accent);display:inline-block}
body .v04fin-plate b,body .v04fin-plate .meta{display:none}

/* ===== 总览：两列版式（记忆通栏 + 识胎/三守恒并排） ===== */
body .wrap{max-width:1400px;margin:0 auto;padding:32px 40px 40px}
body .grid{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:24px;align-items:stretch}
body .panel.memory{grid-column:1 / -1}
body .panel.identity{grid-column:1;grid-row:2}
body .panel.conservation{grid-column:2;grid-row:2}
body .panel{display:flex;flex-direction:column;position:relative;border:1px solid var(--v04f-hair);border-radius:16px;background:linear-gradient(180deg,#0d131a 0%,#0b1117 100%);backdrop-filter:none;padding:24px;box-shadow:var(--v04f-sh1);overflow:hidden}
body .panel::before{content:"";position:absolute;left:24px;right:24px;top:0;height:1px;background:linear-gradient(90deg,transparent,color-mix(in srgb, var(--v04f-accent) 42%, transparent),transparent);opacity:.75}
body .sec-head{align-items:flex-start;gap:16px;margin-bottom:18px}
body .sec-head .eyebrow{display:inline-flex;align-items:center;gap:8px;font-size:11px;letter-spacing:.14em;color:var(--v04f-accent);margin-bottom:9px}
body .sec-head .eyebrow::before{display:block;content:"";width:16px;height:1px;background:var(--v04f-accent);opacity:.7}
body .sec-head h2{font-family:var(--serif);font-weight:500;font-size:24px;letter-spacing:.03em;color:var(--v04f-paper);line-height:1.3;margin:0}
body .sec-head .sub{font-size:13px;color:var(--v04f-paper3);letter-spacing:.02em;margin-top:7px;line-height:1.7}
body .chip{font-size:11.5px;letter-spacing:.04em;color:var(--v04f-paper2);border:1px solid var(--v04f-hair);border-radius:999px;padding:5px 11px;background:transparent;white-space:nowrap}
body .panel-foot{display:flex;justify-content:space-between;gap:12px;flex-wrap:wrap;font-size:11.5px;color:var(--v04f-muted);letter-spacing:.03em;margin-top:auto;border-top:1px solid var(--v04f-hair);padding-top:14px;line-height:1.7}
body .panel.memory .panel-foot{margin-top:18px}
body .panel.memory .cards,body #memoryList.cards{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:12px}
body .panel.identity .id-overview{gap:16px;padding:2px 0 4px}
body .panel.identity .seal-mini{width:62px;height:62px;background:radial-gradient(circle at 34% 28%,var(--v04f-accent-hi) 0%,var(--v04f-accent) 46%,var(--v04f-accent-dim) 78%,#1a1206 100%);box-shadow:inset 0 2px 3px rgba(255,255,255,.4),inset 0 -6px 12px rgba(0,0,0,.5);font-family:var(--serif)}
body .panel.identity .seal-mini::after{inset:-6px;border-color:color-mix(in srgb, var(--v04f-accent) 34%, transparent);border-left-color:var(--v04f-accent-hi);border-bottom-color:transparent}
body .panel.identity .seal-mini span{font-family:var(--serif);font-size:27px;color:#17120a;text-shadow:none}
body .panel.identity .id-o-name{font-family:var(--serif);font-size:28px;font-weight:500;color:var(--v04f-paper);letter-spacing:.04em;margin-bottom:4px}
body .panel.identity .id-o-role{font-size:12px;color:var(--v04f-paper3);letter-spacing:.04em;margin-bottom:0}
body .panel.identity .id-rows{margin-top:18px !important}
body .panel.identity .id-row{padding:11px 0;border-bottom:1px solid var(--v04f-hair);font-size:12.5px;color:var(--v04f-paper3);align-items:baseline}
body .panel.identity .id-row b{color:var(--v04f-paper);font-size:13px;font-weight:500}
body .panel.identity .id-row b.warn{color:var(--v04f-paper2)}
body .panel.identity .id-row b.mono{font-family:var(--mono);font-weight:400}
body .panel.identity .id-row-actions{gap:8px;margin-top:18px !important}
body .panel.identity .id-row-actions button{height:40px;padding:0 16px;border-radius:12px;font-size:12.5px;letter-spacing:.04em;border:1px solid var(--v04f-hair2);background:transparent;color:var(--v04f-paper2);transition:border-color var(--v04f-t),color var(--v04f-t),transform var(--v04f-t)}
body .panel.identity .id-row-actions button:hover{border-color:color-mix(in srgb, var(--v04f-accent) 55%, transparent);color:var(--v04f-paper);transform:translateY(-1px)}
body .panel.identity .id-row-actions button.gold{background:linear-gradient(180deg,var(--v04f-accent-hi),var(--v04f-accent)) !important;color:#16120a !important;border:0;font-weight:600}

/* 总览 · 三守恒账本 */
body .v04ov-legend{font-size:11px;letter-spacing:.04em;color:var(--v04f-muted);margin:0 0 10px;padding:0;gap:10px}
body .v04ov-legend b{color:var(--v04f-paper3);font-weight:500}
body .v04ov-ledgers{gap:10px}
body .v04ov-ledger{gap:14px;padding:14px 14px 13px;border-radius:12px;border:1px solid var(--v04f-hair);background:rgba(255,255,255,.018);transition:border-color var(--v04f-t),background-color var(--v04f-t),transform var(--v04f-t)}
body .v04ov-ledger::before{width:2px;background:linear-gradient(180deg,var(--v04f-accent),color-mix(in srgb, var(--v04f-accent) 12%, transparent));opacity:.8}
body .v04ov-ledger::after{display:none}
body .v04ov-ledger:hover{border-color:color-mix(in srgb, var(--v04f-accent) 38%, transparent);background:color-mix(in srgb, var(--v04f-accent) 4%, transparent);box-shadow:none;transform:translateY(-1px)}
body .v04ov-ledger:focus-visible{border-color:color-mix(in srgb, var(--v04f-accent) 65%, transparent);box-shadow:0 0 0 2px color-mix(in srgb, var(--v04f-accent) 24%, transparent)}
body .v04ov-ledger.is-open{border-color:color-mix(in srgb, var(--v04f-accent) 52%, transparent);background:color-mix(in srgb, var(--v04f-accent) 6%, transparent)}
body .v04ov-ring{width:58px;height:58px;margin-top:0}
body .v04ov-ring-track{stroke:rgba(255,255,255,.1);stroke-width:2}
body .v04ov-ring-prog{stroke:var(--v04f-accent);stroke-width:2.4;filter:none;animation:none !important}
body .v04ov-ring-gap{stroke:var(--v04f-accent-dim);stroke-width:2;stroke-dasharray:1.2 4.8;opacity:.65}
body .v04ov-ring-txt b{font-family:var(--mono);font-size:12px;font-weight:500;color:var(--v04f-paper)}
body .v04ov-ring-txt small{font-size:11px;letter-spacing:.02em;color:var(--v04f-paper3);white-space:nowrap}
body .v04ov-ring.is-wait .v04ov-ring-txt b{color:var(--v04f-paper2);font-family:var(--serif);font-size:12px}
body .v04ov-ring.is-wait .v04ov-ring-txt small{color:var(--v04f-muted)}
body .v04ov-lmain{gap:4px}
body .v04ov-ltitle{font-family:var(--serif);font-size:16.5px;font-weight:500;color:var(--v04f-paper);letter-spacing:.04em;line-height:1.35}
body .v04ov-status{font-size:11px;letter-spacing:.03em;padding:2px 7px;border-radius:999px;border:1px solid var(--v04f-hair);color:var(--v04f-paper3);line-height:1.6}
body .v04ov-status.is-ok{color:var(--v04f-accent);border-color:color-mix(in srgb, var(--v04f-accent) 34%, transparent);background:color-mix(in srgb, var(--v04f-accent) 5%, transparent)}
body .v04ov-status.is-wait{color:var(--v04f-paper2);border-color:var(--v04f-hair2);border-style:dashed;background:transparent}
body .v04ov-llaw{font-family:var(--mono);font-size:11px;letter-spacing:.01em;color:var(--v04f-paper3);line-height:1.6}
body .v04ov-lsum{font-size:12.5px;line-height:1.75;color:var(--v04f-paper2);letter-spacing:.01em}
body .v04ov-lsum b{font-family:var(--mono);font-weight:500;color:var(--v04f-paper);font-size:12.5px}
body .v04ov-lp{white-space:nowrap;word-break:keep-all;overflow-wrap:normal}
body .v04ov-lsum2{font-size:11.5px;line-height:1.7;color:var(--v04f-paper3)}
body .v04ov-lsum2 b{font-family:var(--mono);font-weight:400;color:var(--v04f-paper2)}
body .v04ov-pulse{height:14px;margin-top:2px}
body .v04ov-pulse-fill{stroke:var(--v04f-accent);stroke-width:1.1;opacity:.8;animation:none !important}
body .v04ov-pulse-gap{stroke:var(--v04f-accent-dim);stroke-width:1;opacity:.5;animation:none !important}
body .v04ov-pulse-dot{fill:var(--v04f-accent);filter:none;animation:none !important}
body .v04ov-lgaps{gap:5px;margin-top:4px}
body .v04ov-gap{font-size:11px;letter-spacing:.02em;color:var(--v04f-paper2);border:1px dashed var(--v04f-hair2);background:transparent;border-radius:6px;padding:2px 6px;line-height:1.6}
body .v04ov-gap.is-none{color:var(--v04f-muted);border-style:solid;border-color:var(--v04f-hair);background:transparent}
body .v04ov-lgo{font-size:11px;letter-spacing:.04em;color:var(--v04f-paper3);margin-top:2px}
body .v04ov-lgo i{font-size:14px;color:var(--v04f-accent)}
body .v04ov-ledger:hover .v04ov-lgo{color:var(--v04f-accent-hi);transform:translateX(1px)}
body .panel.conservation .more-links{gap:8px;margin-top:14px}
body .panel.conservation .more-links button{border:1px solid var(--v04f-hair);border-radius:9px;padding:7px 11px;font-size:11.5px;color:var(--v04f-paper3);letter-spacing:.03em;background:transparent;transition:border-color var(--v04f-t),color var(--v04f-t)}
body .panel.conservation .more-links button:hover{border-color:color-mix(in srgb, var(--v04f-accent) 50%, transparent);color:var(--v04f-paper)}
body .panel.conservation .cons-foot{font-size:11.5px;line-height:1.8;color:var(--v04f-muted);margin-top:16px;border-top:1px solid var(--v04f-hair);padding-top:13px}

/* ===== 底部旧入口（保留钩子，只收样式） ===== */
body .subnav{max-width:1320px;margin:28px auto 0;padding:18px 0 0;border-top:1px solid var(--v04f-hair);font-size:11.5px;color:var(--v04f-muted);letter-spacing:.04em}
body .subnav{display:flex;justify-content:space-between;gap:16px;flex-wrap:wrap;max-width:1400px;margin:24px auto 0;padding:16px 40px 0}
body .subnav .links,body .subnav button{display:none !important}
body .subnav .demo-note{color:var(--v04f-muted);font-size:11.5px}
body .v04fin-footer{display:flex;justify-content:space-between;gap:16px;flex-wrap:wrap;font-size:11.5px;color:var(--v04f-muted);letter-spacing:.03em}

/* ===== 记忆卡（统一档案卡） ===== */
body .mcard{cursor:pointer;border:1px solid var(--v04f-hair);border-radius:12px;padding:16px 16px 14px;background:linear-gradient(180deg,rgba(255,255,255,.022),rgba(255,255,255,.006));transition:border-color var(--v04f-t),background-color var(--v04f-t),transform var(--v04f-t);position:relative}
body .mcard:hover{border-color:color-mix(in srgb, var(--v04f-accent) 40%, transparent);background:linear-gradient(180deg,color-mix(in srgb, var(--v04f-accent) 5%, transparent),rgba(255,255,255,.008));transform:translateY(-2px)}
body .mcard:focus-visible{border-color:var(--v04f-accent);outline:2px solid color-mix(in srgb, var(--v04f-accent) 70%, #fff) !important;outline-offset:2px}
body .mcard .row1{display:flex;align-items:center;gap:7px;margin-bottom:7px;flex-wrap:wrap}
body .mcard .id{font-family:var(--mono);font-size:11px;color:var(--v04f-faint);letter-spacing:.01em}
body .mcard .id{color:var(--v04f-paper3)}
body .mcard .tag{font-size:11px;letter-spacing:.03em;padding:1px 6px;border-radius:6px;border:1px solid var(--v04f-hair);color:var(--v04f-paper3);line-height:1.6}
body .mcard .tag.ev{color:var(--v04f-accent);border-color:color-mix(in srgb, var(--v04f-accent) 34%, transparent);background:color-mix(in srgb, var(--v04f-accent) 5%, transparent)}
body .mcard .tag.noev{color:var(--v04f-paper3);border-color:var(--v04f-hair);background:transparent}
body .mcard .tag.rule{color:var(--v04f-accent);border-color:color-mix(in srgb, var(--v04f-accent) 34%, transparent);background:color-mix(in srgb, var(--v04f-accent) 5%, transparent)}
body .mcard .tag.ev,body .mcard .tag.noev,body .mcard .v04mem-goldquote,body .v04mem-evtxt,body .v04mem-evline{display:none !important}
body .mcard h3{font-size:16px;line-height:1.55;font-weight:500;margin:0 0 6px;color:var(--v04f-paper);letter-spacing:.015em;font-family:var(--sans)}
body .mcard p{margin:0;font-size:13px;line-height:1.82;color:var(--v04f-paper3);letter-spacing:.01em}
body .mcard .why{display:flex;gap:5px;flex-wrap:wrap;margin-top:9px}
body .mcard .why span{font-size:11px;color:var(--v04f-paper3);border:1px solid var(--v04f-hair);border-radius:5px;padding:1px 6px;line-height:1.7;background:transparent}
body .mcard .arrow{position:absolute;right:14px;top:14px;color:var(--v04f-faint);font-size:12px;transition:color var(--v04f-t),transform var(--v04f-t)}
body .mcard:hover .arrow{color:var(--v04f-accent);transform:translate(1px,-1px)}
body .empty{padding:28px 8px;color:var(--v04f-paper3);font-size:13px;line-height:1.9}

/* 记忆增强层（v04mem）：档案卡 */
body .v04mem-viewbar{gap:10px;margin:0 0 14px}
body .v04mem-vlabel{font-size:11px;letter-spacing:.08em;color:var(--v04f-paper3);text-transform:none}
body .v04mem-seg{padding:3px;gap:2px;border:1px solid var(--v04f-hair);border-radius:999px;background:#0a0f15;box-shadow:none}
body .v04mem-vbtn{font-size:11.5px;letter-spacing:.04em;padding:6px 13px;color:var(--v04f-paper3);border-radius:999px;gap:6px;transition:color var(--v04f-t),transform var(--v04f-t)}
body .v04mem-vbtn:hover{color:var(--v04f-paper);transform:none}
body .v04mem-vbtn.is-on{color:#16120a !important;background:linear-gradient(180deg,var(--v04f-accent-hi),var(--v04f-accent)) !important;box-shadow:none !important;font-weight:600}
body .v04mem-vbtn.is-on .v04mem-ico{background:#3a2f18}
body .v04mem-vbtn:focus-visible{outline:2px solid var(--v04f-accent) !important;outline-offset:2px}
body .v04mem-vhint{font-size:11.5px;letter-spacing:.02em;color:var(--v04f-muted);line-height:1.6}
body .mcard.v04mem-card{border-color:var(--v04f-hair);background:linear-gradient(180deg,#0d131a,#0b1117);box-shadow:none;animation:v04finRise .3s var(--v04f-ease) backwards;animation-delay:calc(var(--v04mem-i,0) * 22ms)}
body .mcard.v04mem-card::after{display:none}
body .mcard.v04mem-card:hover{border-color:color-mix(in srgb, var(--v04f-accent) 42%, transparent);background:linear-gradient(180deg,#0f161e,#0c1218)}
body .mcard.v04mem-hasrail{padding-left:86px;min-height:0}
body .mem-grid .mcard.v04mem-hasrail{padding-left:84px;min-height:0}
body .mcard.v04mem-card .v04mem-rail{left:14px;top:16px;bottom:16px;width:62px}
body .v04mem-rail-line{left:4px;top:5px;bottom:5px;width:1px;background:linear-gradient(180deg,var(--v04f-accent),color-mix(in srgb, var(--v04f-accent) 26%, transparent));opacity:.55}
body .v04mem-rail-line::after{left:-2px;width:5px;height:5px;background:var(--v04f-accent);box-shadow:none;opacity:.9}
body .v04mem-rail-slot{max-width:60px;gap:6px}
body .v04mem-rail-dot{width:8px;height:8px;background:var(--v04f-accent);border:1px solid #0b1117;box-shadow:none}
body .v04mem-rail-bottom .v04mem-rail-dot{background:var(--v04f-accent-dim);box-shadow:none}
body .v04mem-rail-txt b{font-size:11px;letter-spacing:.02em;color:var(--v04f-accent);font-weight:500}
body .v04mem-rail-txt em{font-family:var(--mono);font-size:11.5px;color:var(--v04f-paper2);letter-spacing:.01em}
body .v04mem-rail-txt small{display:none}
body .v04mem-rail-miss{left:8px}
body .v04mem-rail-miss span{font-size:11px;line-height:1.45;color:var(--v04f-muted);max-width:50px;letter-spacing:.01em}
body .v04mem-rail-mid{background:var(--v04f-accent-dim);box-shadow:none;opacity:.75}
body .v04mem-goldquote{font-family:var(--serif);font-size:20px;line-height:0;color:var(--v04f-accent);margin-right:3px;vertical-align:-3px;text-shadow:none;opacity:.9}
body .v04mem-seal{font-family:var(--serif);font-size:11px;font-weight:500;letter-spacing:.08em;padding:1px 7px;border:1px solid color-mix(in srgb, var(--v04f-accent) 48%, transparent);border-radius:6px;color:var(--v04f-accent-hi);background:color-mix(in srgb, var(--v04f-accent) 7%, transparent);box-shadow:none;transform:none;line-height:1.7}
body .v04mem-ev{gap:8px;margin-top:12px;padding-top:10px;border-top:1px dashed var(--v04f-hair)}
body .v04mem-evline{width:18px;background:linear-gradient(90deg,var(--v04f-accent),color-mix(in srgb, var(--v04f-accent) 60%, transparent) 60%,transparent)}
body .v04mem-evline::before{width:4px;height:4px;background:var(--v04f-accent);box-shadow:none}
body .v04mem-evtxt{font-size:11px;letter-spacing:.08em;color:var(--v04f-accent)}
body .v04mem-rawptr{font-family:var(--mono);font-size:11px;letter-spacing:.01em;color:var(--v04f-paper2);background:transparent;border:1px solid var(--v04f-hair);border-radius:6px;padding:2px 7px;line-height:1.7}
body .v04mem-evtime{font-family:var(--mono);font-size:11px;letter-spacing:.01em;color:var(--v04f-paper3)}
body .v04mem-rawbtn{border:1px solid color-mix(in srgb, var(--v04f-accent) 38%, transparent);background:transparent;color:var(--v04f-accent-hi);font-size:11px;letter-spacing:.03em;line-height:1.5;padding:5px 12px;border-radius:999px;transition:border-color var(--v04f-t),background-color var(--v04f-t),transform var(--v04f-t)}
body .v04mem-rawbtn:hover{transform:translateY(-1px);background:color-mix(in srgb, var(--v04f-accent) 9%, transparent);opacity:1}
body .v04mem-rawbtn:focus-visible{outline:2px solid var(--v04f-accent) !important;outline-offset:2px}
body .v04mem-rawbox{margin-top:10px;padding:12px 14px;border:1px solid var(--v04f-hair);border-left:2px solid var(--v04f-accent);border-radius:0 12px 12px 0;background:#070b10;box-shadow:none;animation:v04finFade .2s var(--v04f-ease) backwards}
body .v04mem-rawhead{font-size:11px;letter-spacing:.02em;color:var(--v04f-paper3);gap:8px;margin-bottom:6px}
body .v04mem-rawhead b{font-family:var(--mono);font-weight:500;font-size:11.5px;color:var(--v04f-accent-hi)}
body .v04mem-rawbox[hidden]{display:none !important}
body .v04mem-rawtext{font-family:var(--serif);font-size:13.5px;line-height:1.95;color:var(--v04f-paper2);white-space:pre-wrap;word-break:break-word;max-height:240px;overflow:auto}
body .v04mem-rawbox [data-v04mem-rawbox-label],body .v04mem-rawhead span{font-size:11px}

@keyframes v04finRise{from{opacity:0;transform:translateY(8px)}to{opacity:1;transform:none}}
@keyframes v04finFade{from{opacity:0;transform:translateY(-3px)}to{opacity:1;transform:none}}
/* ===== 内页外壳 ===== */
body .page{min-height:100vh;padding:96px 0 56px}
body .page-wrap{max-width:1400px;margin:0 auto;padding:0 40px}
body .page-hero{gap:32px;margin-bottom:28px;align-items:flex-end}
body .page-hero .copy{max-width:700px}
body .page-hero .eyebrow{margin-bottom:16px}
body .page-hero .sub{font-size:14px;line-height:1.95;color:var(--v04f-paper2);max-width:600px;letter-spacing:.01em;margin:0}
body .page-hero .stamps{gap:8px;margin-top:16px}
body .page-hero .stamp{font-size:11.5px;letter-spacing:.04em;color:var(--v04f-paper2);border:1px solid var(--v04f-hair);background:transparent;border-radius:999px;padding:5px 11px}
body .page-hero .stamp.cyan,body .page-hero .stamp.rose{color:var(--v04f-paper2);border-color:var(--v04f-hair);background:transparent}
body .page-foot{font-size:11.5px;color:var(--v04f-muted);letter-spacing:.03em;margin-top:24px;padding-top:14px;border-top:1px solid var(--v04f-hair);line-height:1.75}
body .glass{border:1px solid var(--v04f-hair);border-radius:16px;background:linear-gradient(180deg,#0d131a,#0b1117);box-shadow:var(--v04f-sh1);backdrop-filter:none;overflow:hidden}
body .glass::before,body .glass::after{display:none}
body .judgebox,body .auditbox,body .cons-card{padding:24px}
body .id-row-actions{gap:8px;margin-top:18px}
body .id-row-actions button{height:40px;padding:0 16px;border-radius:12px;font-size:12.5px;letter-spacing:.04em;border:1px solid var(--v04f-hair2);background:transparent;color:var(--v04f-paper2);transition:border-color var(--v04f-t),color var(--v04f-t),transform var(--v04f-t)}
body .id-row-actions button:hover{border-color:color-mix(in srgb, var(--v04f-accent) 55%, transparent);color:var(--v04f-paper);transform:translateY(-1px)}
body .id-row-actions button.gold{background:linear-gradient(180deg,var(--v04f-accent-hi),var(--v04f-accent)) !important;color:#16120a !important;border:0;font-weight:600}

/* ===== 识海页 ===== */
body .mem-summary{grid-template-columns:repeat(5,minmax(0,1fr));gap:0;margin-bottom:24px;border-top:1px solid var(--v04f-hair);border-bottom:1px solid var(--v04f-hair)}
body .mem-sum{border:0;border-radius:0;padding:16px 16px 14px 0;background:transparent;border-right:1px solid var(--v04f-hair);margin-right:16px;overflow:visible}
body .mem-sum:last-child{border-right:0;margin-right:0;padding-right:0}
body .mem-sum::before{display:none}
body .mem-sum small{font-size:11.5px;letter-spacing:.06em;color:var(--v04f-paper3);margin-bottom:8px}
body .mem-sum b{font-family:var(--mono);font-size:clamp(24px,2.2vw,32px);font-weight:500;color:var(--v04f-paper);letter-spacing:-.01em;line-height:1.15}
body .mem-sum span{font-size:11.5px;color:var(--v04f-paper3);margin-left:6px}
body .mem-controls{gap:14px;margin-bottom:18px}
body .mem-controls .searchwrap{margin:0;flex:1;min-width:260px;max-width:520px;height:46px}
body .mem-controls > span{font-size:11.5px !important;color:var(--v04f-paper3) !important;letter-spacing:.03em !important}
body .mem-tabs{display:flex;gap:2px;flex-wrap:wrap;margin-bottom:18px;border-bottom:1px solid var(--v04f-hair);padding-bottom:0}
body .mem-tabs .tab{position:relative;background:none !important;border:0;border-radius:0;color:var(--v04f-paper3);font-size:12.5px;letter-spacing:.04em;padding:8px 10px 11px;cursor:pointer;transition:color var(--v04f-t)}
body .mem-tabs .tab:hover{color:var(--v04f-paper)}
body .mem-tabs .tab.on{color:var(--v04f-paper);background:none !important}
body .mem-tabs .tab.on::after{content:"";position:absolute;left:10px;right:10px;bottom:-1px;height:2px;border-radius:2px;background:var(--v04f-accent)}
body .mem-tabs .tab b{font-family:var(--mono);font-weight:400;font-size:11px;opacity:.65;margin-left:4px}
body .mem-grid{grid-template-columns:repeat(2,minmax(0,1fr));gap:12px}
body .mem-grid .mcard{padding:16px 16px 14px;border-radius:12px;background:linear-gradient(180deg,#0d131a,#0b1117)}
body .mem-grid .mcard h3{font-size:16px;line-height:1.55}
body .mem-grid .mcard p{font-size:13px;-webkit-line-clamp:3}
body .mem-note{font-size:11.5px;color:var(--v04f-muted)}

/* 时间轴 */
body #pageMemory .v04mem-tl{max-width:1080px}
body .v04mem-tl{--v04mem-when:96px;--v04mem-gap:10px;--v04mem-dotcol:16px;--v04mem-spine:calc(var(--v04mem-when) + var(--v04mem-gap) + var(--v04mem-dotcol) / 2)}
body .v04mem-tl::before{background:linear-gradient(180deg,transparent,color-mix(in srgb, var(--v04f-accent) 45%, transparent) 8%,var(--v04f-accent) 50%,color-mix(in srgb, var(--v04f-accent) 45%, transparent) 92%,transparent);opacity:.38}
body .v04mem-tl-cap{font-size:11.5px;letter-spacing:.03em;color:var(--v04f-paper3);gap:6px 14px;padding:2px 0 8px calc(var(--v04mem-spine) + 14px)}
body .v04mem-tl-cap span:first-child{color:var(--v04f-accent);letter-spacing:.06em}
body .v04mem-tl-month{margin:20px 0 10px}
body .v04mem-tl-month b{font-size:12px;color:var(--v04f-paper);text-shadow:none}
body .v04mem-tl-month i{width:9px;height:9px;border-color:var(--v04f-accent);background:#070b10;box-shadow:0 0 0 4px #070b10}
body .v04mem-tl-month span{font-size:11.5px;color:var(--v04f-paper3);letter-spacing:.04em}
body .v04mem-tl-item{margin:0 0 14px}
body .v04mem-tl-when{padding-top:17px}
body .v04mem-tl-when b{font-size:12px;color:var(--v04f-paper2)}
body .v04mem-tl-when small{font-size:11px;color:var(--v04f-paper3)}
body .v04mem-tl-node{margin-top:19px;border-color:var(--v04f-accent);background:#070b10;box-shadow:0 0 0 4px #070b10}
body .v04mem-tl-node::after{background:var(--v04f-accent)}
body .v04mem-tl .mcard{border-radius:12px;padding-top:16px;padding-bottom:14px}
body .v04mem-tl .mcard.v04mem-hasrail{padding-left:86px !important;min-height:0}
body .v04mem-tl .mcard h3{font-size:15px}
body .v04mem-tl .mcard p{font-size:12.5px}
body .v04mem-tl-untimed{border-top-color:var(--v04f-hair)}
body .v04mem-tl-untimed-head b{font-size:15px;color:var(--v04f-paper)}
body .v04mem-tl-untimed-head span{font-size:11.5px;color:var(--v04f-paper3)}
body .v04mem-tl-untimed-list{gap:10px}
body .v04mem-empty{border-color:var(--v04f-hair);background:transparent;border-radius:14px}
body .v04mem-empty b{font-size:17px;color:var(--v04f-paper)}
body .v04mem-empty p{font-size:13px;color:var(--v04f-paper3)}

/* ===== 识胎页 ===== */
body .id-page-hero{align-items:center;margin-bottom:24px}
body .id-page-hero .id-hero-visual{width:212px;height:212px}
body .id-page-hero .seal-medallion{width:148px;height:148px;background:radial-gradient(circle at 34% 26%,var(--v04f-accent-hi) 0%,var(--v04f-accent) 34%,var(--v04f-accent-dim) 58%,#1a1206 100%);box-shadow:inset 0 2px 4px rgba(255,255,255,.38),inset 0 -10px 22px rgba(0,0,0,.55),0 18px 40px rgba(0,0,0,.35)}
body .id-page-hero .seal-medallion::before{border-color:color-mix(in srgb, var(--v04f-accent-hi) 50%, transparent);box-shadow:inset 0 0 16px rgba(0,0,0,.35)}
body .id-page-hero .seal-medallion::after{inset:-16px;border-color:color-mix(in srgb, var(--v04f-accent) 30%, transparent);border-left-color:var(--v04f-accent-hi);border-bottom-color:transparent;animation-duration:28s}
body .id-page-hero .seal-glyph{font-size:56px;color:#17120a;text-shadow:none}
body .id-page-hero .seal-name{bottom:26px;font-size:11px;letter-spacing:.2em;color:#17120a;opacity:.75}
body .id-orbit{border-color:color-mix(in srgb, var(--v04f-accent) 22%, transparent) !important}
body .id-orbit.o1{animation-duration:70s}
body .id-orbit.o2{border-left-color:var(--v04f-accent-hi) !important;border-right-color:transparent !important;animation-duration:40s}
body .id-orbit.o3{border-top-color:color-mix(in srgb, var(--v04f-accent) 40%, transparent) !important;border-right-color:transparent !important;border-bottom-color:transparent !important;animation-duration:30s}
body .v04id-life{margin:0 0 18px;padding:20px 24px 16px;border:1px solid var(--v04f-hair);border-radius:16px;background:linear-gradient(180deg,#0d131a,#0b1117);box-shadow:var(--v04f-sh1)}
body .v04id-life::before{display:none}
body .v04id-life-head{margin-bottom:4px}
body .v04id-life-title{gap:10px}
body .v04id-kicker{display:none}
body .v04id-life-title b{font-family:var(--serif);font-size:19px;letter-spacing:.06em;color:var(--v04f-paper)}
body .v04id-state{font-size:11.5px;letter-spacing:.04em;padding:3px 9px}
body .v04id-life-last{font-size:11.5px;color:var(--v04f-paper3)}
body .v04id-life-last b{font-family:var(--mono);font-size:11.5px;color:var(--v04f-paper2)}
body .v04id-life-last em{color:var(--v04f-muted)}
body .v04id-track{min-height:48px;margin:4px 0 0}
body .v04id-dot{width:10px;height:10px;border-width:1.5px}
body .v04id-node em{font-family:var(--mono);font-size:11px;color:var(--v04f-paper3)}
body .v04id-cells{gap:16px;margin-top:2px;padding-top:14px;border-top:1px dashed var(--v04f-hair)}
body .v04id-cell small{font-size:11.5px;letter-spacing:.06em;color:var(--v04f-paper3);margin-bottom:7px}
body .v04id-cell small::before{background:var(--v04f-accent);opacity:.7}
body .v04id-cell b{font-family:var(--serif);font-size:17px;color:var(--v04f-paper);letter-spacing:.02em;line-height:1.4}
body .v04id-cell span.v04id-sub{font-size:11.5px;line-height:1.65;color:var(--v04f-paper3);margin-top:6px}
body .v04id-life-foot{margin-top:14px;padding-top:12px;border-top:1px solid var(--v04f-hair);font-size:11.5px;color:var(--v04f-paper3);line-height:1.75}
body .v04id-life-foot b{color:var(--v04f-paper2)}
body .v04id-wire{stroke:color-mix(in srgb, var(--v04f-accent) 28%, transparent)}
body .v04id-wire-run{stroke:var(--v04f-accent)}
body .v04id-life[data-v04id-life="stale"] .v04id-wire-run{stroke:var(--v04f-danger)}
body .atelier{border-radius:16px;border:1px solid var(--v04f-hair);background:linear-gradient(180deg,#0d131a,#0b1117);box-shadow:var(--v04f-sh1)}
body .atelier-status{border-bottom:1px solid var(--v04f-hair);background:transparent}
body .astat{padding:20px 24px 18px;border-right:1px solid var(--v04f-hair)}
body .astat:last-child{border-right:0}
body .astat small{font-size:11.5px;letter-spacing:.06em;color:var(--v04f-paper3);margin-bottom:10px}
body .astat small em{display:none}
body .astat b.big{font-family:var(--serif);font-size:26px;color:var(--v04f-paper);margin-bottom:6px}
body .astat b.num{font-family:var(--mono);font-size:28px;color:var(--v04f-paper);margin-bottom:6px;letter-spacing:-.01em}
body .astat span.s{font-size:12px;color:var(--v04f-paper3);line-height:1.6;white-space:normal;overflow:visible;text-overflow:clip}
body .astat .hintline{font-size:11.5px;color:var(--v04f-muted);margin-top:8px;white-space:normal;overflow:visible;text-overflow:clip;line-height:1.65}
body .atelier-body{grid-template-columns:1.3fr .7fr}
body .atelier-conv{padding:24px 24px 18px}
body .atelier-rail{border-left:1px solid var(--v04f-hair);background:transparent}
body .rail-sec{padding:22px 24px}
body .rail-sec + .rail-sec{border-top:1px solid var(--v04f-hair)}
body .rail-sec h3{font-family:var(--serif);font-size:20px;color:var(--v04f-paper);margin:0 0 4px}
body .rail-sec .sub{font-size:12px;color:var(--v04f-paper3);margin-bottom:14px;line-height:1.65}
body .conv-head h3{font-family:var(--serif);font-size:22px;color:var(--v04f-paper);margin:0 0 4px}
body .conv-head .sub{font-size:12px;color:var(--v04f-paper3)}
body .conv-tools{gap:8px;margin-bottom:12px}
body .conv-search{height:40px;border:1px solid var(--v04f-hair);border-radius:12px;background:rgba(255,255,255,.025);padding:0 12px}
body .conv-search:focus-within{border-color:color-mix(in srgb, var(--v04f-accent) 55%, transparent)}
body .conv-search input{font-size:13px;color:var(--v04f-paper)}
body .conv-search input::placeholder{color:var(--v04f-paper3)}
body .conv-search span{color:var(--v04f-accent);font-size:14px;opacity:.8}
body .conv-tab{font-size:11.5px;padding:6px 11px;border-radius:999px;border:1px solid var(--v04f-hair);color:var(--v04f-paper3);background:transparent;transition:border-color var(--v04f-t),color var(--v04f-t)}
body .conv-tab:hover{color:var(--v04f-paper)}
body .conv-tab.on{color:var(--v04f-paper);border-color:color-mix(in srgb, var(--v04f-accent) 55%, transparent);background:color-mix(in srgb, var(--v04f-accent) 8%, transparent)}
body .conv-btn{font-size:11.5px;padding:6px 11px;border-radius:999px;border:1px solid var(--v04f-hair);color:var(--v04f-paper3);background:transparent;transition:border-color var(--v04f-t),color var(--v04f-t)}
body .conv-btn:hover{color:var(--v04f-paper);border-color:color-mix(in srgb, var(--v04f-accent) 50%, transparent)}
body .conv-list{max-height:460px;scrollbar-width:thin;scrollbar-color:rgba(255,255,255,.16) transparent;padding-right:6px}
body .conv-row{grid-template-columns:78px 1fr;gap:14px;padding:13px 4px;border-bottom:1px solid var(--v04f-hair)}
body .conv-row:hover{background:rgba(255,255,255,.015)}
body .conv-row .role{font-size:11px;letter-spacing:.03em;padding:2px 7px;border-radius:5px;border:1px solid var(--v04f-hair);color:var(--v04f-paper3);background:transparent}
body .conv-row.user .role{color:var(--v04f-paper2);border-color:var(--v04f-hair2);background:transparent}
body .conv-row.assistant .role{color:var(--v04f-accent-hi);border-color:color-mix(in srgb, var(--v04f-accent) 38%, transparent);background:color-mix(in srgb, var(--v04f-accent) 6%, transparent)}
body .conv-row .ctime{font-family:var(--mono);font-size:11px;color:var(--v04f-faint);white-space:nowrap}
body .conv-row .ctime{color:var(--v04f-paper3)}
body .conv-row .ctext{font-size:13.5px;line-height:1.85;color:var(--v04f-paper2);display:-webkit-box;-webkit-line-clamp:3;-webkit-box-orient:vertical;overflow:hidden;overflow-wrap:anywhere}
body .conv-more{font-size:11.5px;color:var(--v04f-muted);border-top:1px solid var(--v04f-hair);margin-top:8px;padding-top:12px}
body .selfnow-card h3,body .auto-card h3{font-family:var(--serif);font-size:20px;color:var(--v04f-paper);margin:0 0 4px}
body .selfnow-card .sub,body .auto-card .sub{font-size:12px;color:var(--v04f-paper3);margin-bottom:12px}
body .self-quote{font-family:var(--serif);font-size:15.5px;line-height:1.95;color:var(--v04f-paper);border-left:2px solid color-mix(in srgb, var(--v04f-accent) 55%, transparent);padding-left:14px;margin:4px 0 12px}
body .self-meta{font-size:11.5px;line-height:1.8;color:var(--v04f-paper3)}
body .self-meta b{font-family:var(--mono);color:var(--v04f-paper2)}
body .self-list{max-height:160px}
body .self-ver{padding:9px 0;border-bottom:1px dashed var(--v04f-hair)}
body .self-ver .vtag{font-size:11px;border:1px solid var(--v04f-hair);border-radius:4px;padding:1px 5px;color:var(--v04f-paper3)}
body .self-ver.now .vtag{color:var(--v04f-accent);border-color:color-mix(in srgb, var(--v04f-accent) 40%, transparent);background:color-mix(in srgb, var(--v04f-accent) 6%, transparent)}
body .self-ver .vtext{font-size:12px;line-height:1.75;color:var(--v04f-paper3)}
body .self-ver .vtime{font-family:var(--mono);font-size:11px;color:var(--v04f-faint)}
body .auto-stats{gap:8px 20px;margin:6px 0 12px}
body .auto-stats div{font-size:11.5px;color:var(--v04f-paper3);line-height:1.5}
/* 折叠态下 120px 裁切会把数字下的标签切掉（只剩三个裸数字）；标签改成跟数字同行、始终可见 */
body .auto-stats b{display:inline;font-family:var(--mono);font-size:17px;color:var(--v04f-paper);margin:0 5px 0 0;vertical-align:-1px}
body .nar-list{gap:10px}
body .nar-item{border-left:2px solid color-mix(in srgb, var(--v04f-accent) 38%, transparent);padding:2px 0 2px 12px}
body .nar-item small{font-family:var(--mono);font-size:11px;color:var(--v04f-faint);margin-bottom:3px}
body .nar-item p{font-size:12.5px;line-height:1.85;color:var(--v04f-paper2)}
body .low-acts{gap:8px;margin-top:14px}
body .low-acts button{font-size:12px;padding:9px 13px;border-radius:12px;border:1px solid var(--v04f-hair);color:var(--v04f-paper2);background:transparent;transition:border-color var(--v04f-t),color var(--v04f-t),transform var(--v04f-t)}
body .low-acts button:hover{border-color:color-mix(in srgb, var(--v04f-accent) 50%, transparent);color:var(--v04f-paper);transform:translateY(-1px)}
body .low-acts button.gold{background:linear-gradient(180deg,var(--v04f-accent-hi),var(--v04f-accent)) !important;color:#16120a !important;border:0;font-weight:600}
body .low-note{font-size:11.5px;color:var(--v04f-muted);line-height:1.75;margin-top:10px}
body .atelier-tray{grid-template-columns:1fr 1fr;border-top:1px solid var(--v04f-hair);background:transparent}
body .tray-col{padding:22px 24px 20px;border-right:1px solid var(--v04f-hair)}
body .tray-col:last-child{border-right:0}
body .tray-col h3{font-family:var(--serif);font-size:19px;color:var(--v04f-paper);margin:0 0 4px}
body .tray-col .sub{font-size:12px;color:var(--v04f-paper3);margin-bottom:14px;line-height:1.65}
body .edit-grid{gap:12px}
body .field{gap:6px}
body .field label{font-size:11.5px;letter-spacing:.04em;color:var(--v04f-paper3)}
body .field input,body .field textarea{font-size:13px;padding:10px 12px;border-radius:12px;border:1px solid var(--v04f-hair);background:rgba(255,255,255,.025);color:var(--v04f-paper2)}
body .field input[readonly],body .field textarea[readonly]{color:var(--v04f-paper2);background:rgba(255,255,255,.02)}
body .field input:focus,body .field textarea:focus{border-color:color-mix(in srgb, var(--v04f-accent) 55%, transparent)}
body .id-goal-list{gap:7px;margin-top:8px}
body .id-goal-list div{font-size:12.5px;line-height:1.8;color:var(--v04f-paper2);padding-left:16px}
body .id-goal-list div::before{color:var(--v04f-accent)}
body .goal-chips span{font-size:11.5px;line-height:1.75;color:var(--v04f-paper3);border:1px solid var(--v04f-hair);background:transparent;border-radius:8px;padding:5px 8px}
body .v04id-locknote{font-size:11.5px;line-height:1.7;color:var(--v04f-paper3)}
body .v04id-lock{font-size:11px;padding:2px 7px;border:1px solid var(--v04f-hair);border-radius:999px;color:var(--v04f-paper3);background:transparent;gap:4px;transition:border-color var(--v04f-t),color var(--v04f-t)}
body .v04id-lock:hover{color:var(--v04f-accent);border-color:color-mix(in srgb, var(--v04f-accent) 45%, transparent);transform:none}
body .v04id-minihead{font-size:11.5px;color:var(--v04f-paper3)}
body .v04id-empty-inline{font-size:12px;color:var(--v04f-muted)}
body .atelier-foot{padding:13px 24px;border-top:1px solid var(--v04f-hair);font-size:11.5px;color:var(--v04f-muted)}
body #pageIdentity [data-toast]{display:none !important}
body #propBox .v04id-docket{padding:24px !important}
body #propBox h3{font-family:var(--serif);font-size:22px;color:var(--v04f-paper);font-weight:500;margin:0;display:flex;align-items:center;gap:8px;flex-wrap:wrap}
body .v04id-docket-title{font-family:var(--serif);font-size:22px;color:var(--v04f-paper);letter-spacing:.02em;gap:8px}
body .v04id-docket-title small{font-family:var(--sans);font-size:11px;letter-spacing:.04em;color:var(--v04f-paper3);font-weight:400}
body .v04id-docket-tag{font-family:var(--sans);font-size:11px;letter-spacing:.04em;color:var(--v04f-accent);border:1px solid color-mix(in srgb, var(--v04f-accent) 40%, transparent);border-radius:999px;padding:2px 8px;line-height:1.6}
body .v04id-docket-head .chip{font-size:11px;color:var(--v04f-paper2);border-color:var(--v04f-hair);background:transparent;padding:4px 10px}
body .v04id-docket-sub{margin:10px 0 0;font-size:12.5px;line-height:1.8;color:var(--v04f-paper3);letter-spacing:.01em}
body .v04id-docket-meta{margin:12px 0 4px;padding:9px 13px;border:1px solid var(--v04f-hair);border-radius:10px;background:transparent;font-size:11.5px;color:var(--v04f-paper3);gap:0}
body .v04id-docket-meta span+span::before{color:var(--v04f-faint);margin:0 9px}
body .v04id-docket-meta b{font-family:var(--mono);color:var(--v04f-paper);font-weight:500}
body .v04id-docket-empty{margin:14px 0 4px;padding:16px;border:1px dashed var(--v04f-hair2);border-radius:12px;background:transparent;font-size:12.5px;line-height:1.8;color:var(--v04f-paper3)}
body .v04id-docket-empty b{font-family:var(--serif);font-size:16px;color:var(--v04f-paper);margin-bottom:4px}
body .v04id-doc{margin:10px 0 0;padding:14px 16px 13px 18px;border:1px solid var(--v04f-hair);border-radius:12px;background:#0c1218;transition:border-color var(--v04f-t)}
body .v04id-doc::before{top:12px;bottom:12px;width:2px;background:linear-gradient(180deg,var(--v04f-accent),transparent);opacity:.8}
body .v04id-doc:hover{border-color:color-mix(in srgb, var(--v04f-accent) 40%, transparent)}
body .v04id-doc[data-v04id-doc="recent"]{background:#0a0f15;border-color:var(--v04f-hair);box-shadow:none}
body .v04id-doc-head{gap:8px;margin-bottom:9px;padding-bottom:9px;border-bottom:1px solid var(--v04f-hair)}
body .v04id-doc-kicker{font-size:11px;letter-spacing:.04em;color:var(--v04f-paper3);border:1px solid var(--v04f-hair);border-radius:5px;padding:2px 6px}
body .v04id-doc-no{font-family:var(--mono);font-size:12px;color:var(--v04f-paper);letter-spacing:.01em}
body .v04id-doc-head .chip{font-size:11px;padding:2px 7px;color:var(--v04f-paper3);border-color:var(--v04f-hair);background:transparent}
body .v04id-doc-head .v04id-chip-target{color:var(--v04f-accent-hi);border-color:color-mix(in srgb, var(--v04f-accent) 38%, transparent)}
body .v04id-doc-diff,body .v04id-doc-basis{font-size:12.5px;line-height:1.8;color:var(--v04f-paper2);margin-top:5px}
body .v04id-doc-basis{font-size:11.5px;color:var(--v04f-paper3)}
body .v04id-doc-label{display:inline-block;font-size:11px;letter-spacing:.04em;color:var(--v04f-paper3);border:1px solid var(--v04f-hair);border-radius:4px;padding:1px 6px;margin-right:6px;vertical-align:1px}
body .v04id-doc-acts{gap:8px;margin-top:12px;padding-top:11px;border-top:1px dashed var(--v04f-hair)}
body .v04id-actnote{font-size:11px;color:var(--v04f-muted);line-height:1.65}
body .v04id-btn{font-family:inherit;font-size:12px;letter-spacing:.03em;border-radius:12px;padding:9px 14px;border:1px solid var(--v04f-hair2);background:transparent;color:var(--v04f-paper2);transition:border-color var(--v04f-t),color var(--v04f-t),transform var(--v04f-t)}
body .v04id-btn:hover{transform:translateY(-1px);border-color:var(--v04f-hair2);color:var(--v04f-paper)}
body .v04id-btn--approve{color:#16120a !important;font-weight:600;border:0 !important;background:linear-gradient(180deg,var(--v04f-accent-hi),var(--v04f-accent)) !important;box-shadow:none !important}
body .v04id-btn--reject{color:var(--v04f-paper2) !important}
body .v04id-btn--reject:hover{border-color:color-mix(in srgb, var(--v04f-danger) 55%, transparent) !important;color:var(--v04f-danger) !important}
body .v04id-stamp{min-width:64px;padding:6px 10px 5px;border-radius:10px;gap:2px;margin-left:auto;transform:rotate(-2deg);box-shadow:none;border:1px solid var(--v04f-accent);background:transparent}
body .v04id-stamp::before{inset:3px;border-color:currentColor;opacity:.35}
body .v04id-stamp small{font-family:var(--sans);font-size:11px;letter-spacing:.06em;opacity:.72;font-weight:400}
body .v04id-stamp--pending{color:var(--v04f-accent);border:1px dashed color-mix(in srgb, var(--v04f-accent) 65%, transparent);background:color-mix(in srgb, var(--v04f-accent) 6%, transparent)}
body .v04id-stamp--approved{color:#16120a;border:1px solid var(--v04f-accent);background:linear-gradient(180deg,var(--v04f-accent-hi),var(--v04f-accent))}
body .v04id-stamp--rejected{color:var(--v04f-danger);border:1px dashed color-mix(in srgb, var(--v04f-danger) 70%, transparent);background:transparent}
body .v04id-stamp--expired{color:var(--v04f-paper3);border:1px dashed var(--v04f-hair2);background:transparent}
body .v04id-recent-label{margin:18px 0 2px;font-size:11px;letter-spacing:.06em;color:var(--v04f-paper3);text-transform:none;gap:10px}
body .v04id-recent-label::after{background:linear-gradient(90deg,var(--v04f-hair),transparent)}
body .v04id-draft{margin-top:16px;padding-top:14px;border-top:1px dashed var(--v04f-hair);gap:8px}
body .v04id-draft-title{font-size:12.5px;color:var(--v04f-paper2);letter-spacing:.03em;margin-bottom:2px}
body .v04id-draft-title::before{color:var(--v04f-accent)}
body .v04id-input{height:40px;flex:1 1 150px;min-width:96px;background:#070b10;border:1px solid var(--v04f-hair);border-radius:12px;color:var(--v04f-paper);font-size:12.5px;padding:0 12px;font-family:inherit;outline:0;transition:border-color var(--v04f-t)}
body .v04id-input::placeholder{color:var(--v04f-paper3)}
body .v04id-input:focus{border-color:color-mix(in srgb, var(--v04f-accent) 60%, transparent);box-shadow:0 0 0 3px color-mix(in srgb, var(--v04f-accent) 10%, transparent)}
body .v04id-input--field{flex:1.2 1 140px}
body .v04fin-select{appearance:none;-webkit-appearance:none;background-image:linear-gradient(45deg,transparent 50%,var(--v04f-paper3) 50%),linear-gradient(135deg,var(--v04f-paper3) 50%,transparent 50%);background-position:calc(100% - 16px) 17px,calc(100% - 11px) 17px;background-size:5px 5px,5px 5px;background-repeat:no-repeat;padding-right:30px !important}
body .v04id-btn--draft{flex:0 0 auto;color:#16120a !important;font-weight:600;border:0;background:linear-gradient(180deg,var(--v04f-accent-hi),var(--v04f-accent));box-shadow:none;height:40px}
body .v04id-docket-empty span{font-size:12.5px}
body .v04id-propbox{margin-top:18px}

/* ===== 三守恒页 ===== */
body .cons-hero{align-items:center;gap:36px;margin-bottom:28px}
body .triad{width:280px;height:280px}
body .triad-center{width:92px;height:92px;background:radial-gradient(circle at 35% 28%,var(--v04f-accent-hi),var(--v04f-accent) 46%,var(--v04f-accent-dim) 78%,#1a1206 100%);box-shadow:inset 0 2px 3px rgba(255,255,255,.35),inset 0 -8px 16px rgba(0,0,0,.5)}
body .triad-center b{font-family:var(--serif);font-size:18px;color:#17120a;letter-spacing:.06em}
body .triad-center small{font-size:11px;letter-spacing:.04em;color:#17120a;opacity:.72;margin-top:2px}
body .triad-labels span{font-size:11px;letter-spacing:.04em;padding:4px 9px;background:rgba(7,11,16,.82);border:1px solid var(--v04f-hair);color:var(--v04f-paper2);font-family:var(--sans)}
body .triad-labels .tl1,body .triad-labels .tl2,body .triad-labels .tl3{color:var(--v04f-paper2);border-color:var(--v04f-hair)}
body .cons-grid{gap:16px}
body .cons-card{padding:24px 24px 20px}
body .cons-card h3{font-family:var(--serif);font-size:24px;font-weight:500;color:var(--v04f-paper);letter-spacing:.03em;margin:0 0 5px}
body .cons-card .law{font-family:var(--mono);font-size:11px;color:var(--v04f-paper3);letter-spacing:.02em}
body .cons-card .cc-badge{font-size:11px;letter-spacing:.03em;padding:3px 9px;border:1px solid var(--v04f-hair);color:var(--v04f-paper3);border-radius:999px;background:transparent}
body .cons-card .cc-badge.ok{color:var(--v04f-accent);border-color:color-mix(in srgb, var(--v04f-accent) 35%, transparent);background:color-mix(in srgb, var(--v04f-accent) 5%, transparent)}
body .cons-card .cc-badge.wait{color:var(--v04f-paper2);border-color:var(--v04f-hair2);border-style:dashed;background:transparent}
body .gaugewrap{gap:18px;margin:14px 0 16px}
body .gauge{width:100px;height:100px;background:conic-gradient(from -90deg,var(--v04f-accent) calc(var(--p)*1%),rgba(255,255,255,.08) 0);box-shadow:none}
body .gauge::before{inset:7px;background:radial-gradient(circle at 35% 28%,#10161d,#0b1117 72%)}
body .gauge::after{inset:-6px;border-color:var(--v04f-hair)}
body .gauge .gv b{font-family:var(--mono);font-size:22px;font-weight:500;color:var(--v04f-paper)}
body .gauge .gv small{font-size:11px;letter-spacing:.03em;color:var(--v04f-paper3);margin-top:5px}
body .gaugewrap .gmeta b{font-family:var(--serif);font-size:16px;color:var(--v04f-paper);margin-bottom:6px}
body .gaugewrap .gmeta span{font-size:12px;line-height:1.7;color:var(--v04f-paper3)}
body .cc-rows{border-top:1px solid var(--v04f-hair);padding-top:10px;gap:0}
body .cc-rows .cr{font-size:12.5px;padding:7px 0;color:var(--v04f-paper3);border-bottom:1px dashed var(--v04f-hair)}
body .cc-rows .cr:last-child{border-bottom:0}
body .cc-rows .cr b{font-family:var(--mono);font-size:12.5px;color:var(--v04f-paper2)}
body .cc-note{font-size:11.5px;line-height:1.8;color:var(--v04f-muted);margin-top:12px}
body .cons-card.v04fin-wait .gauge{background:transparent;border:1px dashed color-mix(in srgb, var(--v04f-accent) 38%, transparent)}
body .cons-bottom{gap:16px;margin-top:16px;align-items:stretch}
body .judgebox h3,body .auditbox h3{font-family:var(--serif);font-size:22px;font-weight:500;color:var(--v04f-paper);margin:0 0 6px}
body .judgebox .sub{font-size:12px;color:var(--v04f-paper3);margin-bottom:14px}
body .jl{gap:12px;padding:12px 0;border-bottom:1px solid var(--v04f-hair)}
body .jl .n{font-family:var(--mono);font-size:11px;color:var(--v04f-accent);width:24px}
body .jl .t b{font-size:13px;font-weight:500;color:var(--v04f-paper);margin-bottom:4px}
body .jl .t span{font-size:12px;line-height:1.8;color:var(--v04f-paper3)}
body .jl .state{font-size:11px;padding:2px 8px;border-radius:999px;border:1px solid var(--v04f-hair);color:var(--v04f-paper3);background:transparent}
body .audit-rail{padding-left:20px;gap:16px}
body .audit-rail::before{left:4px;background:linear-gradient(180deg,var(--v04f-accent),var(--v04f-hair))}
body .ar::before{left:-19px;background:#0b1117;border-color:var(--v04f-accent);box-shadow:none}
body .ar small{font-family:var(--mono);font-size:11px;color:var(--v04f-faint);letter-spacing:.04em;margin-bottom:3px}
body .ar small{color:var(--v04f-paper3)}
body .ar b{font-size:13px;font-weight:500;color:var(--v04f-paper);margin-bottom:4px}
body .ar span{font-size:12px;line-height:1.8;color:var(--v04f-paper3)}
body .gapbox{font-size:11.5px;line-height:1.8;color:var(--v04f-paper3);border:1px dashed var(--v04f-hair2);background:transparent;border-radius:10px;padding:11px 12px;margin-top:12px}

/* ===== 这一轮页 ===== */
body .tr-query-card{padding:24px;margin-bottom:16px}
body .tr-query-card .q{font-family:var(--serif);font-size:22px;line-height:1.6;color:var(--v04f-paper);letter-spacing:.01em}
body .tr-query-card .q::before,body .tr-query-card .q::after{color:var(--v04f-accent)}
body .tr-query-card .meta{gap:8px;margin-top:12px}
body .trace{gap:10px;margin:16px 0 18px}
body .tstep{padding:16px 14px 14px;border:1px solid var(--v04f-hair);border-radius:12px;background:rgba(255,255,255,.018)}
body .tstep::before{display:none}
body .tstep .no{font-family:var(--mono);font-size:11px;color:var(--v04f-faint);margin-bottom:10px}
body .tstep .no i{background:var(--v04f-accent);box-shadow:none}
body .tstep b{font-family:var(--serif);font-size:16px;font-weight:500;color:var(--v04f-paper);margin-bottom:6px}
body .tstep span{font-size:11.5px;line-height:1.75;color:var(--v04f-paper3)}
body .tstep .st{font-size:11px;padding:2px 8px;border-radius:999px;border:1px solid var(--v04f-hair);color:var(--v04f-paper3);margin-top:9px}
body .tstep .st.ok{color:var(--v04f-accent);border-color:color-mix(in srgb, var(--v04f-accent) 35%, transparent)}
body .tstep .st.gap{color:var(--v04f-paper3);border-color:var(--v04f-hair2);border-style:dashed}
body .tr-grid{gap:16px}
body .tr-panel{padding:24px}
body .tr-panel h3{font-family:var(--serif);font-size:21px;font-weight:500;color:var(--v04f-paper);margin:0 0 5px}
body .tr-panel .sub{font-size:12px;color:var(--v04f-paper3);margin-bottom:14px}
body .trow{border:1px solid var(--v04f-hair);border-radius:12px;padding:13px 14px;background:rgba(255,255,255,.018);gap:12px;transition:border-color var(--v04f-t),background-color var(--v04f-t),transform var(--v04f-t)}
body .trow:hover{border-color:color-mix(in srgb, var(--v04f-accent) 40%, transparent);background:color-mix(in srgb, var(--v04f-accent) 4%, transparent);transform:translateY(-1px)}
body .trow .ord{font-family:var(--mono);font-size:11px;color:var(--v04f-accent);padding-top:2px;width:20px}
body .trow .ttl{font-size:14px;line-height:1.55;color:var(--v04f-paper);margin-bottom:6px}
body .trow .whyline span{font-size:11px;color:var(--v04f-paper3);border:1px solid var(--v04f-hair);border-radius:5px;padding:1px 6px}
body .turn-receipt{border:1px dashed var(--v04f-hair2);background:transparent;font-size:11.5px;color:var(--v04f-paper3);border-radius:10px;padding:10px 12px}
body .turn-receipt b{color:var(--v04f-paper2)}
body .receiptbox{border:1px dashed var(--v04f-hair2);background:transparent;font-size:12px;color:var(--v04f-paper3);border-radius:10px;padding:12px 14px;margin-top:12px}
body .receiptbox b{color:var(--v04f-paper2);font-family:var(--mono);font-weight:500}
body .dlist .li{font-size:12px;color:var(--v04f-paper3);border-bottom:1px dashed var(--v04f-hair);padding:8px 0}
body .dlist .li b{font-family:var(--mono);font-size:12px;color:var(--v04f-paper2);font-weight:400}
body .log-note{font-size:11.5px;color:var(--v04f-muted);line-height:1.8;margin-top:12px}

/* ===== 抽屉 ===== */
body .drawer-mask,body .v04ov-mask{background:rgba(2,4,7,.68);backdrop-filter:blur(4px)}
body .drawer-mask{transition:opacity .28s var(--v04f-ease) !important}
body .drawer{top:12px;right:12px;bottom:12px;width:min(520px,94vw);border:1px solid var(--v04f-hair);border-radius:16px;background:linear-gradient(180deg,#0d131a,#090d12);box-shadow:var(--v04f-sh2);transition:transform .3s var(--v04f-ease),opacity .3s var(--v04f-ease) !important;overflow:hidden}
body .dhead{padding:24px 24px 16px;border-bottom:1px solid var(--v04f-hair)}
body .dhead .eyebrow{font-size:11px;letter-spacing:.1em;margin-bottom:9px;color:var(--v04f-accent)}
body .dhead .eyebrow::before{width:16px}
body .dhead h3{font-family:var(--serif);font-size:25px;line-height:1.4;color:var(--v04f-paper);letter-spacing:.02em;font-weight:500}
body .dhead .x{width:34px;height:34px;border-radius:10px;border:1px solid var(--v04f-hair);background:transparent;color:var(--v04f-paper3);font-size:13px;transition:border-color var(--v04f-t),color var(--v04f-t)}
body .dhead .x:hover{color:var(--v04f-paper);border-color:var(--v04f-hair2)}
body .dbody{padding:20px 24px 28px}
body .dmeta{gap:7px;margin-bottom:18px}
body .dmeta span{font-size:11px;padding:3px 8px;border:1px solid var(--v04f-hair);border-radius:6px;color:var(--v04f-paper3);background:transparent;line-height:1.6}
body .dmeta span.gold,body .dmeta span.cyan{color:var(--v04f-accent);border-color:color-mix(in srgb, var(--v04f-accent) 35%, transparent);background:color-mix(in srgb, var(--v04f-accent) 5%, transparent)}
body .dmeta span.rose{color:var(--v04f-danger);border-color:color-mix(in srgb, var(--v04f-danger) 38%, transparent);background:transparent}
body .dsec{margin-bottom:22px}
body .dsec h4{font-family:var(--sans);font-size:11px;letter-spacing:.1em;color:var(--v04f-accent);font-weight:500;margin:0 0 10px;display:flex;align-items:center;gap:8px}
body .dsec h4::before{content:"";width:14px;height:1px;background:var(--v04f-accent);opacity:.7}
body .dsec p{font-size:13.5px;line-height:1.95;color:var(--v04f-paper2);letter-spacing:.01em}
body .quote{border-left:2px solid color-mix(in srgb, var(--v04f-accent) 55%, transparent);padding:2px 0 2px 14px;font-family:var(--serif);font-size:15px;line-height:1.95;color:var(--v04f-paper)}
body .dlist{gap:0}
body .dacts{display:none !important}
body .dfoot{font-size:11px;color:var(--v04f-muted);line-height:1.7;border-top:1px solid var(--v04f-hair);padding-top:12px;margin-top:18px}
body #rawOut{font-size:12px;line-height:1.8;color:var(--v04f-paper2);white-space:pre-wrap;margin-top:10px;font-family:var(--sans)}

/* 总览账本抽屉 */
body .v04ov-drawer{top:12px;right:12px;bottom:12px;width:min(540px,94vw);border:1px solid var(--v04f-hair);border-radius:16px;background:linear-gradient(180deg,#0d131a,#090d12);box-shadow:var(--v04f-sh2);transition:transform .3s var(--v04f-ease),visibility 0s linear .3s !important;overflow:hidden}
body .v04ov-drawer.on{transition:transform .3s var(--v04f-ease),visibility 0s !important}
body .v04ov-drawer::before{width:2px;background:linear-gradient(180deg,var(--v04f-accent),transparent);opacity:.75}
body .v04ov-dhead{padding:24px 24px 16px;border-bottom:1px solid var(--v04f-hair)}
body .v04ov-deyebrow{font-family:var(--sans);font-size:11px;letter-spacing:.1em;color:var(--v04f-accent);margin-bottom:9px;gap:9px}
body .v04ov-deyebrow::before{width:14px}
body .v04ov-dhead h3{font-family:var(--serif);font-size:25px;font-weight:500;color:var(--v04f-paper);letter-spacing:.02em}
body .v04ov-dx{width:34px;height:34px;border-radius:10px;border:1px solid var(--v04f-hair);background:transparent;color:var(--v04f-paper3);font-size:13px}
body .v04ov-dbody{padding:20px 24px 28px}
body .v04ov-dmeta{gap:7px;margin-bottom:18px}
body .v04ov-dm{font-size:11px;padding:3px 8px;border-radius:6px;border:1px solid var(--v04f-hair);color:var(--v04f-paper3);background:transparent}
body .v04ov-dm.is-accent{color:var(--v04f-accent);border-color:color-mix(in srgb, var(--v04f-accent) 35%, transparent);background:color-mix(in srgb, var(--v04f-accent) 5%, transparent)}
body .v04ov-dm.is-gap{color:var(--v04f-paper2);border-color:var(--v04f-hair2);border-style:dashed;background:transparent}
body .v04ov-dhero{padding:16px;border:1px solid var(--v04f-hair);border-radius:14px;background:rgba(255,255,255,.018);gap:16px;margin-bottom:20px}
body .v04ov-dhero-copy b{font-family:var(--serif);font-size:17px;font-weight:500;color:var(--v04f-paper);margin-bottom:5px}
body .v04ov-dhero-copy span{font-size:12px;line-height:1.8;color:var(--v04f-paper3)}
body .v04ov-dsec{margin-bottom:22px}
body .v04ov-dsec>h4{font-family:var(--sans);font-size:11px;letter-spacing:.1em;color:var(--v04f-accent);font-weight:500;margin:0 0 10px;gap:8px}
body .v04ov-dsec>h4::before{width:14px;height:1px;background:var(--v04f-accent);opacity:.7}
body .v04ov-lawbox{border-left:2px solid color-mix(in srgb, var(--v04f-accent) 55%, transparent);background:transparent;border-radius:0;padding:0 0 0 14px;margin-bottom:12px}
body .v04ov-law{font-family:var(--mono);font-size:13px;color:var(--v04f-paper);line-height:1.7}
body .v04ov-law small{font-family:var(--sans);font-size:12px;line-height:1.85;color:var(--v04f-paper3);margin-top:6px}
body .v04ov-crit{gap:7px}
body .v04ov-crit li{font-size:12.5px;line-height:1.85;color:var(--v04f-paper2);padding-left:14px}
body .v04ov-crit li::before{top:9px;width:4px;height:4px;background:var(--v04f-accent);opacity:.7}
body .v04ov-drows{border-top:1px solid var(--v04f-hair)}
body .v04ov-drow{padding:9px 0;border-bottom:1px dashed var(--v04f-hair);font-size:12px;line-height:1.75;color:var(--v04f-paper3)}
body .v04ov-dv{font-family:var(--mono);font-size:12px;color:var(--v04f-paper2);max-width:72%}
body .v04ov-drow.is-gap .v04ov-dv{color:var(--v04f-paper)}
body .v04ov-dgap{font-family:var(--sans);font-size:11px;color:var(--v04f-paper2);border:1px dashed var(--v04f-hair2);background:transparent;border-radius:4px;padding:1px 5px}
body .v04ov-dchip{font-size:11.5px;line-height:1.7;color:var(--v04f-paper2);border:1px dashed var(--v04f-hair2);background:transparent;border-radius:6px;padding:3px 8px}
body .v04ov-dchip.is-none{color:var(--v04f-paper3);border-style:solid;border-color:var(--v04f-hair)}
body .v04ov-notice{border:1px dashed var(--v04f-hair2);background:transparent;border-radius:12px;padding:14px;margin-bottom:16px}
body .v04ov-notice b{font-family:var(--serif);font-size:15px;font-weight:500;color:var(--v04f-paper);margin-bottom:5px}
body .v04ov-notice span{font-size:12.5px;line-height:1.85;color:var(--v04f-paper3)}
body .v04ov-item{padding:9px 11px;border:1px solid var(--v04f-hair);border-radius:9px;background:transparent;font-size:12px;line-height:1.75;color:var(--v04f-paper2)}
body .v04ov-item .itag{font-size:11px;color:var(--v04f-accent);border:1px solid color-mix(in srgb, var(--v04f-accent) 35%, transparent);border-radius:4px;padding:1px 6px}
body .v04ov-item .iid{font-family:var(--mono);font-size:11px;color:var(--v04f-faint)}
body .v04ov-item b{color:var(--v04f-paper2)}
body .v04ov-quote{font-size:12.5px;line-height:1.9;color:var(--v04f-paper2);border-left:2px solid color-mix(in srgb, var(--v04f-accent) 40%, transparent)}
body .v04ov-dempty{font-size:12px;line-height:1.85;color:var(--v04f-paper3)}
body .v04ov-dfoot{font-size:11px;color:var(--v04f-muted);border-top:1px solid var(--v04f-hair);padding-top:12px;margin-top:18px;line-height:1.75}
body .v04ov-dfoot code{font-family:var(--mono);font-size:11px;color:var(--v04f-faint)}
body .v04ov-tip{font-family:var(--sans);font-size:12px;line-height:1.8;padding:10px 12px;border-radius:10px;border:1px solid var(--v04f-hair2);background:#0b1117;color:var(--v04f-paper2);box-shadow:var(--v04f-sh1)}
body .v04ov-tip::after{background:#0b1117;border-color:var(--v04f-hair2)}

/* ===== 海单 / 新建 / 绑定 ===== */
body .sea-layer{background:rgba(2,4,7,.72);backdrop-filter:blur(8px);transition:opacity .24s var(--v04f-ease)}
body .sea-menu{top:68px;right:max(40px,calc((100vw - 1400px)/2 + 40px));width:440px;max-height:calc(100vh - 84px);border-radius:16px;border:1px solid var(--v04f-hair);background:linear-gradient(180deg,#0d131a,#090d12);box-shadow:var(--v04f-sh2);padding:24px 24px 16px;color:var(--v04f-paper);transform:translateY(-6px);transition:transform .2s var(--v04f-ease),opacity .2s var(--v04f-ease)}
body .sea-layer.on .sea-menu{transform:none}
body .sm-k{font-family:var(--sans);font-size:11px;letter-spacing:.12em;color:var(--v04f-accent);text-transform:none}
body .sea-menu h3,body .sea-modal h3{font-family:var(--serif);font-size:24px;font-weight:500;letter-spacing:.04em;color:var(--v04f-paper);margin:6px 0 4px}
body .sm-sub{font-size:12px;color:var(--v04f-paper3);line-height:1.8;margin-top:4px}
body .sm-sub code{font-family:var(--mono);font-size:11px;color:var(--v04f-paper2);background:rgba(255,255,255,.04);border-radius:4px;padding:1px 5px}
body .sm-sub b{color:var(--v04f-accent) !important;font-weight:500}
body .sm-x{width:32px;height:32px;border-radius:10px;border:1px solid var(--v04f-hair);background:transparent;color:var(--v04f-paper3);font-size:13px}
body .sm-x:hover{color:var(--v04f-paper);border-color:var(--v04f-hair2)}
body .sea-list{margin:16px 0 4px;display:grid;gap:4px}
body .sea-item{position:relative;padding:11px 12px 11px 14px;border-radius:12px;border:1px solid transparent;background:transparent;color:var(--v04f-paper2);gap:12px;transition:background-color var(--v04f-t),border-color var(--v04f-t)}
body .sea-item.on::before{content:"";position:absolute;left:0;top:10px;bottom:10px;width:2px;border-radius:2px;background:var(--sea-accent)}
body .sea-item:hover{background:rgba(255,255,255,.03);border-color:var(--v04f-hair)}
body .sea-item.on{background:color-mix(in srgb, var(--v04f-accent) 7%, transparent) !important;border-color:color-mix(in srgb, var(--v04f-accent) 40%, transparent) !important}
body .sea-item .seal2{width:38px;height:38px;font-size:16px;font-family:var(--serif);box-shadow:inset 0 1px 0 rgba(255,255,255,.35)}
body .sea-item .si-name{font-size:15.5px;color:var(--v04f-paper);letter-spacing:.03em}
body .sea-item .si-name small{font-size:11px;color:var(--v04f-paper3);margin-left:8px;letter-spacing:.03em}
body .sea-item .si-meta{font-size:11.5px;color:var(--v04f-paper3);margin-top:3px;letter-spacing:.02em}
body .sea-item .si-badge{font-size:11px;padding:2px 8px}
body .sea-item .si-cur{font-size:13px;color:var(--v04f-accent) !important}
body .si-swatch{display:none}
body .sm-acts{gap:10px;margin:14px 0 2px}
body .sm-btn{height:42px;border-radius:12px;border:1px solid var(--v04f-hair2);background:transparent;color:var(--v04f-paper2);font-size:12.5px;letter-spacing:.04em;transition:border-color var(--v04f-t),color var(--v04f-t),background-color var(--v04f-t)}
body .sm-btn:hover{background:rgba(255,255,255,.03);border-color:var(--v04f-hair2);color:var(--v04f-paper)}
body .sm-btn.gold2{background:linear-gradient(180deg,var(--v04f-accent-hi),var(--v04f-accent)) !important;color:#16120a !important;border:0 !important;font-weight:600}
body .sm-sec{margin-top:16px;padding-top:14px;border-top:1px solid var(--v04f-hair)}
body .sm-sec .k{font-family:var(--sans);font-size:11px;letter-spacing:.1em;color:var(--v04f-paper3);margin-bottom:8px}
body .bind-row{font-size:12px;color:var(--v04f-paper3);gap:8px;padding:5px 0}
body .bind-row code{font-family:var(--mono);font-size:11px;color:var(--v04f-paper2);background:rgba(255,255,255,.04);border-radius:5px;padding:2px 6px;max-width:170px}
body .bind-row b{color:var(--v04f-paper);font-weight:500}
body .bind-row .me{font-size:11px;color:var(--v04f-accent);border-color:color-mix(in srgb, var(--v04f-accent) 40%, transparent)}
body .bind-row button{font-size:11px;border:1px solid var(--v04f-hair);color:var(--v04f-paper3);padding:3px 9px}
body .bind-row button:hover{border-color:var(--v04f-hair2);color:var(--v04f-paper)}
body .sm-foot{font-size:11.5px;color:var(--v04f-muted);line-height:1.8;margin-top:12px}
body .sea-modal{width:500px;border:1px solid var(--v04f-hair);border-radius:16px;background:linear-gradient(180deg,#0d131a,#090d12);box-shadow:var(--v04f-sh2);padding:26px 26px 22px;color:var(--v04f-paper)}
body .sea-modal .fld{margin-top:14px}
body .sea-modal label{font-size:11.5px;letter-spacing:.06em;color:var(--v04f-paper3);margin-bottom:6px;text-transform:none}
body .sea-modal input,body .sea-modal select{height:42px;background:#070b10;border:1px solid var(--v04f-hair);border-radius:12px;color:var(--v04f-paper);padding:0 12px;font-size:13px}
body .sea-modal input:focus,body .sea-modal select:focus{border-color:color-mix(in srgb, var(--v04f-accent) 55%, transparent);box-shadow:0 0 0 3px color-mix(in srgb, var(--v04f-accent) 10%, transparent)}
body .sea-modal .hint{font-size:11.5px;color:var(--v04f-paper3);line-height:1.8;margin-top:10px}
body .sea-modal .err{font-size:11.5px;color:var(--v04f-danger)}
body .sea-modal .btns button{height:40px;padding:0 18px;border-radius:12px;border:1px solid var(--v04f-hair2);background:transparent;color:var(--v04f-paper2);font-size:12.5px}
body .sea-modal .btns button.gold2{background:linear-gradient(180deg,var(--v04f-accent-hi),var(--v04f-accent));color:#16120a;border:0;font-weight:600}
body .win-pick{border:1px solid var(--v04f-hair);border-radius:12px;background:transparent;color:var(--v04f-paper2);font-size:12px;padding:9px 11px}
body .win-pick:hover{border-color:var(--v04f-hair2);background:rgba(255,255,255,.025)}
body .win-pick.on{border-color:color-mix(in srgb, var(--v04f-accent) 55%, transparent);background:color-mix(in srgb, var(--v04f-accent) 7%, transparent)}
body .win-pick code{font-size:11px;color:var(--v04f-paper2)}
body .win-pick .wp-meta{font-size:11px;color:var(--v04f-paper3)}
body .win-pick .wp-cur{font-size:11px;color:var(--v04f-accent);border-color:color-mix(in srgb, var(--v04f-accent) 40%, transparent)}
body .win-pick .wp-dot{border-color:var(--v04f-hair2)}
body .win-pick.on .wp-dot{background:var(--v04f-accent);border-color:var(--v04f-accent);box-shadow:none}
body .sea-toast{bottom:36px;background:#0b1117;border:1px solid var(--v04f-hair2);color:var(--v04f-paper2);padding:9px 18px;border-radius:999px;font-size:12.5px;box-shadow:var(--v04f-sh1);transition:opacity .24s var(--v04f-ease),transform .24s var(--v04f-ease)}
body .sea-trigger{height:38px;padding:0 12px 0 8px;gap:9px;border-radius:999px;font-size:12.5px;font-family:var(--sans);letter-spacing:.03em;border-color:color-mix(in srgb, var(--v04f-accent) 42%, transparent) !important;background:rgba(255,255,255,.025) !important;box-shadow:none;transition:border-color var(--v04f-t),background-color var(--v04f-t)}
body .sea-trigger:hover{border-color:var(--v04f-accent) !important;background:rgba(255,255,255,.04) !important}
body .sea-trigger .sd{width:24px;height:24px;font-size:12px;font-family:var(--serif);box-shadow:inset 0 1px 0 rgba(255,255,255,.35)}
body .sea-trigger .st-lab{display:none !important}
body .sea-trigger b{font-size:12.5px;color:var(--v04f-paper) !important;font-weight:500;max-width:110px}
body .sea-trigger i{font-size:11px;color:var(--v04f-paper3) !important;margin-left:2px;line-height:1}
body .sea-toast.on{opacity:1;transform:translateX(-50%)}

/* 提示条 */
body #v04Toasts{top:82px;right:40px}
body .v04-toast{max-width:380px;background:#0b1117;border:1px solid var(--v04f-hair2);border-left:2px solid var(--v04f-accent);color:var(--v04f-paper);font-size:12.5px;line-height:1.75;padding:11px 15px;border-radius:12px;box-shadow:var(--v04f-sh2);transform:translateY(-6px);transition:transform .24s var(--v04f-ease),opacity .24s var(--v04f-ease)}
body .toast{background:#0b1117;border:1px solid var(--v04f-hair2);border-radius:12px;font-size:12.5px;color:var(--v04f-paper2);padding:10px 18px;box-shadow:var(--v04f-sh2);transition:opacity .24s var(--v04f-ease),transform .24s var(--v04f-ease)}
body #v04TopBand{height:2px;opacity:.8}

/* ===== 手机 ===== */
body .v04fin-mobnav{display:none}

/* ===== 收尾组件 ===== */
body .v04fin-link{border:0;background:none;padding:4px 0;font-family:inherit;font-size:12px;color:var(--v04f-accent);letter-spacing:.03em;cursor:pointer;transition:opacity var(--v04f-t)}
body .v04fin-link:hover{opacity:.72}
body .v04fin-morewrap{display:inline-flex;align-items:center;gap:8px;flex-wrap:wrap;justify-content:flex-end}
body .v04fin-more{white-space:nowrap}
/* 一屏只留一个真主按钮：页内跳转/看自传都改成纸边按钮，金色只给「进入星图」「批准」「提交提案」 */
body .panel.identity .id-row-actions button.gold,
body .auto-card .low-acts button.gold,
body .v04fin-tray .low-acts button.gold,
body .judgebox .id-row-actions button.gold,
body #pageTurn .id-row-actions button.gold{background:transparent !important;color:var(--v04f-accent-hi) !important;border:1px solid color-mix(in srgb, var(--v04f-accent) 38%, transparent) !important;font-weight:500}
body .v04fin-tray{display:grid;grid-template-columns:1fr 1fr;margin-top:24px;border:1px solid var(--v04f-hair);border-radius:16px;background:linear-gradient(180deg,#0d131a,#0b1117);box-shadow:var(--v04f-sh1);overflow:hidden}
body .v04fin-tray .tray-col{padding:24px;border-right:1px solid var(--v04f-hair)}
body .v04fin-tray .tray-col:last-child{border-right:0}
body .v04fin-draft-toggle{margin-top:14px;height:40px;padding:0 16px;border-radius:12px;border:1px dashed var(--v04f-hair2);background:transparent;color:var(--v04f-paper2);font-family:inherit;font-size:12.5px;letter-spacing:.03em;cursor:pointer;transition:border-color var(--v04f-t),color var(--v04f-t)}
body .v04fin-draft-toggle:hover{border-color:color-mix(in srgb, var(--v04f-accent) 55%, transparent);color:var(--v04f-paper)}
body .v04id-draft-title{display:none !important}
body .v04mem-tl .v04mem-rail-bottom{display:none}
body .v04fin-origin .quote{font-size:16px;line-height:1.95;padding-left:16px;border-left:2px solid var(--v04f-accent)}
body .v04fin-origin .dsec{margin-bottom:24px}
body .v04fin-origin .dsec p{font-size:12px;color:var(--v04f-paper3)}
body .v04fin-origin #rawOut{font-family:var(--serif);font-size:14px;line-height:1.95;color:var(--v04f-paper2);background:#070b10;border:1px solid var(--v04f-hair);border-radius:12px;padding:12px 14px}
body .v04fin-origin .conv-btn{margin-top:10px}
body .v04fin-self{margin:18px 0 4px;padding-left:14px;border-left:2px solid color-mix(in srgb, var(--v04f-accent) 50%, transparent)}
body .v04fin-self span{display:block;font-size:11px;letter-spacing:.08em;color:var(--v04f-paper3);margin-bottom:6px}
body .v04fin-self p{margin:0;font-family:var(--serif);font-size:14.5px;line-height:1.9;color:var(--v04f-paper2);display:-webkit-box;-webkit-line-clamp:3;-webkit-box-orient:vertical;overflow:hidden}
body .v04fin-sysbtn{font-size:11.5px;padding:6px 11px;border-radius:999px;border:1px dashed var(--v04f-hair2);color:var(--v04f-paper3);background:transparent;cursor:pointer;transition:color var(--v04f-t),border-color var(--v04f-t)}
body .v04fin-sysbtn.on{color:var(--v04f-paper);border-color:color-mix(in srgb, var(--v04f-accent) 55%, transparent);background:color-mix(in srgb, var(--v04f-accent) 8%, transparent)}
body .v04fin-conv-note{font-size:11.5px;color:var(--v04f-muted);margin:0 0 8px;line-height:1.7}
/* 动效收口：只留星核、换海金线、活心跳；其余自转/脉冲停掉 */
body .id-orbit,body .id-page-hero .seal-medallion::after,body .triad .tr-ring,body .pill .dot,body .scrollhint i,body .v04id-dot::after{animation:none !important}
body .v04ov-ring-gap.is-wait,body .v04ov-dot{animation:none !important}
body .mcard.v04mem-card{animation-delay:calc(min(var(--v04mem-i,0), 5) * 20ms)}
body .v04ov-stat,body .v04ov-chip,body .mcard,body .v04ov-ledger,body .trow,body .conv-tab,body .v04mem-vbtn,body .v04mem-rawbtn,body .v04fin-link{transition-timing-function:var(--v04f-ease)}
body .v04id-doc,body .v04id-btn,body .low-acts button,body .id-row-actions button{transition-timing-function:var(--v04f-ease)}

@media (max-width:960px){
  body{padding-bottom:76px}
  body .v04fin-mobnav{display:flex;position:fixed;left:12px;right:12px;bottom:12px;z-index:65;padding:5px;gap:2px;border-radius:16px;border:1px solid var(--v04f-hair2);background:rgba(11,17,23,.94);backdrop-filter:blur(18px);box-shadow:var(--v04f-sh2)}
  body .v04fin-mobnav button{flex:1;height:44px;border:0;border-radius:11px;background:transparent;color:var(--v04f-paper3);font-size:12.5px;letter-spacing:.02em;font-family:inherit;transition:color var(--v04f-t),background-color var(--v04f-t)}
  body .v04fin-mobnav button.on{color:#16120a;background:linear-gradient(180deg,var(--v04f-accent-hi),var(--v04f-accent));font-weight:600}
  body .topbar{height:60px;padding:0 16px;gap:10px}
  body .brand .seal{width:30px;height:30px;border-radius:9px;font-size:16px}
  body .brand b{font-size:17px;letter-spacing:.12em}
  body .brand small{display:none}
  body .mainnav{display:none}
  body .topmeta .pill{display:none}
  body .morebtn{display:inline-block;font-size:11.5px;padding:8px 2px}
  body .hero{padding:88px 16px 40px}
  body .hero-side{display:none}
  body .hero::after{background:linear-gradient(90deg,rgba(7,11,16,.97) 0%,rgba(7,11,16,.9) 48%,rgba(7,11,16,.62) 78%,rgba(7,11,16,.8) 100%)}
  body #heroCanvas{opacity:.78}
  body .v04fin-ledger{padding:0 16px}
  body .wrap{padding:24px 16px 32px}
  body .page{padding:88px 0 44px}
  body .page-wrap{padding:0 16px}
  body .subnav{padding:14px 16px 0 !important;margin-top:20px}
  body .hero h1{font-size:52px}
  body .page-hero h1{font-size:38px}
  body .v04fin-tray{grid-template-columns:1fr}
  body .v04fin-tray .tray-col{border-right:0;border-bottom:1px solid var(--v04f-hair)}
  body .v04fin-tray .tray-col:last-child{border-bottom:0}
  body .id-row-actions button,body .low-acts button,body .v04id-btn,body .conv-tab,body .conv-btn,body .tab{min-height:40px}
  body .v04mem-rawbtn{min-height:36px;padding:7px 13px}
}

@media (max-width:1120px){
  body .topbar{padding:0 24px;gap:20px}
  body .hero{padding:120px 24px 48px}
  body .hero-copy{width:min(660px,100%)}
  body .wrap{padding:32px 24px 44px}
  body .page-wrap{padding:0 24px}
  body .grid{grid-template-columns:1fr}
  body .panel.memory,body .panel.identity,body .panel.conservation{grid-column:auto;grid-row:auto}
  body .hero-side{display:none}
  body .cons-grid,body .cons-bottom,body .tr-grid{grid-template-columns:1fr}
  body .triad{display:none}
  body .stat4{grid-template-columns:repeat(2,1fr)}
  body .atelier-body{grid-template-columns:1fr}
  body .atelier-rail{border-left:0;border-top:1px solid var(--v04f-hair);display:grid;grid-template-columns:1fr 1fr}
  body .rail-sec + .rail-sec{border-top:0;border-left:1px solid var(--v04f-hair)}
  body .atelier-tray{grid-template-columns:1fr 1fr}
  body .trace{grid-template-columns:repeat(3,1fr)}
  body .id-page-hero .id-hero-visual{width:180px;height:180px}
  body .id-page-hero .seal-medallion{width:128px;height:128px}
  body .id-page-hero .seal-glyph{font-size:48px}
}
@media (max-width:760px){
  body{padding-bottom:76px}
  body .v04fin-mobnav{display:flex;position:fixed;left:12px;right:12px;bottom:12px;z-index:65;padding:6px;gap:2px;border-radius:16px;border:1px solid var(--v04f-hair2);background:rgba(11,17,23,.94);backdrop-filter:blur(18px);box-shadow:var(--v04f-sh2)}
  body .v04fin-mobnav button{flex:1;height:40px;border:0;border-radius:11px;background:transparent;color:var(--v04f-paper3);font-size:12.5px;letter-spacing:.02em;font-family:inherit;transition:color var(--v04f-t),background-color var(--v04f-t)}
  body .v04fin-mobnav button.on{color:#16120a;background:linear-gradient(180deg,var(--v04f-accent-hi),var(--v04f-accent));font-weight:600}
  body .topbar{height:60px;padding:0 16px;gap:10px}
  body .brand .seal{width:30px;height:30px;border-radius:9px;font-size:16px}
  body .brand b{font-size:17px;letter-spacing:.12em}
  body .brand small{display:none}
  body .topmeta .pill{display:none}
  body .mainnav{display:none}
  body .morebtn{display:inline-block;font-size:11.5px;padding:8px 2px}
  body .hero{min-height:0;padding:88px 16px 36px;align-items:flex-start}
  body .hero::after{background:linear-gradient(180deg,rgba(7,11,16,.78) 0%,rgba(7,11,16,.9) 42%,rgba(7,11,16,.975) 100%)}
  body #heroCanvas{opacity:.55}
  body .hero-copy{width:100%}
  body .hero h1{font-size:56px;margin:16px 0 16px}
  body .eyebrow{font-size:11px;letter-spacing:.1em;gap:8px}
  body .eyebrow::before{width:16px}
  body .hero .eyebrow{font-size:11px;letter-spacing:.12em}
  body .lede{font-size:14.5px;line-height:1.95;margin-bottom:22px}
  body .searchwrap{height:48px;margin-bottom:20px}
  body .hero-actions{gap:10px;margin-bottom:18px;flex-wrap:wrap}
  body .btn-primary,body .btn-quiet{height:44px;padding:0 16px;font-size:13px}
  body .lenses{gap:2px}
  body .lens-btn{padding:6px 8px;font-size:11.5px}
  body .lens-btn em{display:none}
  body .wrap{padding:20px 14px 32px}
  body .grid{gap:16px}
  body .panel{padding:18px 16px;border-radius:14px}
  body .sec-head h2{font-size:24px}
  body .sec-head .sub{font-size:12.5px}
  body .panel.memory .cards,body #memoryList.cards{grid-template-columns:1fr}
  body .page{padding:92px 0 40px}
  body .page-wrap{padding:0 14px}
  body .page-hero h1{font-size:38px}
  body .page-hero .sub{font-size:13px}
  body .page-hero{margin-bottom:24px}
  body .v04ov-instr{padding:14px 0 10px}
  body .v04ov-ihead{margin-bottom:12px}
  body .v04ov-imeta span:first-child{display:none}
  body .v04ov-stats{grid-template-columns:repeat(6,minmax(0,1fr));gap:16px 0}
  body .v04ov-stat{grid-column:span 2;border-right:0;margin-right:0;padding:0 10px 0 0}
  body .v04ov-stat:nth-child(4){grid-column:span 3}
  body .v04ov-stat:nth-child(5){grid-column:span 3}
  body .v04ov-v b{font-size:28px}
  body .v04ov-v.is-long b{font-size:23px}
  body .v04ov-s{font-size:11px}
  body .v04ov-gaps{gap:6px}
  body .v04ov-chip{font-size:11px;padding:4px 9px !important}
  body .v04ov-ledger{padding:13px 12px;gap:12px}
  body .v04ov-ring{width:48px;height:48px}
  body .v04ov-ring-txt b{font-size:11px}
  body .v04ov-ring-txt small{font-size:11px}
  body .v04ov-ltitle{font-size:15px}
  body .v04ov-lgo{display:none}
  body .v04ov-lsum{font-size:12px}
  body .v04ov-lsum2{font-size:11px}
  body .v04ov-gap{font-size:11px}
  body .page-foot{font-size:11px}
  body .subnav{padding:14px 4px 0 !important;margin-top:20px}
  body .subnav .links{gap:2px}
  body .subnav button{font-size:11px;padding:4px 6px}
  body .mem-summary{grid-template-columns:repeat(2,minmax(0,1fr));gap:0;border-bottom:0}
  body .mem-sum{padding:12px 12px 12px 0;border-right:0;border-bottom:1px solid var(--v04f-hair);margin-right:0}
  body .mem-sum:nth-child(odd){border-right:1px solid var(--v04f-hair);padding-right:12px}
  body .mem-sum b{font-size:24px}
  body .mem-controls .searchwrap{min-width:0;max-width:none;flex:1 1 100%;height:44px}
  body .mem-controls > span{display:block;flex:1 1 100%}
  body .mem-grid{grid-template-columns:1fr}
  body .mem-grid .mcard.v04mem-hasrail,body .mcard.v04mem-hasrail{padding-left:78px !important}
  body .v04mem-rail-txt b{font-size:11px}
  body .v04mem-rail-txt em{font-size:11px}
  body .mcard h3{font-size:15px}
  body .mcard p{font-size:12.5px}
  body .v04mem-tl{--v04mem-when:62px;--v04mem-gap:8px;--v04mem-dotcol:14px}
  body .v04mem-tl-cap{font-size:11px;padding-left:calc(var(--v04mem-spine) + 10px)}
  body .v04mem-tl-month b{font-size:11px;white-space:normal;line-height:1.3}
  body .v04mem-tl-when b{font-size:11px}
  body .v04mem-tl .mcard.v04mem-hasrail{padding-left:76px !important}
  body .v04mem-tl .mcard h3{font-size:14.5px}
  body .v04mem-tl .mcard p{font-size:12px}
  body .page-hero .stamps{display:none}
  body .atelier-status{grid-template-columns:1fr 1fr}
  body .astat{padding:16px 14px 14px}
  body .astat b.big{font-size:22px}
  body .astat b.num{font-size:24px}
  body .astat span.s{font-size:11.5px}
  body .atelier-body{grid-template-columns:1fr}
  body .atelier-rail{border-left:0;border-top:1px solid var(--v04f-hair);display:block}
  body .rail-sec{padding:18px 16px}
  body .rail-sec + .rail-sec{border-top:1px solid var(--v04f-hair);border-left:0}
  body .conv-row{grid-template-columns:64px 1fr;gap:9px}
  body .conv-row .ctime{font-size:11px}
  body .atelier-tray{grid-template-columns:1fr !important}
  body .tray-col{padding:18px 16px !important;border-right:0 !important;border-bottom:1px solid var(--v04f-hair)}
  body .tray-col:last-child{border-bottom:0}
  body .edit-grid{grid-template-columns:1fr}
  body .v04id-life{padding:16px 14px 12px}
  body .v04id-life-head{gap:6px 10px}
  body .v04id-life-last{font-size:11px}
  body .v04id-cells{grid-template-columns:1fr 1fr;gap:12px}
  body .v04id-cell b{font-size:15px}
  body .v04id-cell span.v04id-sub{font-size:11px}
  body .v04id-track{min-height:42px}
  body .v04id-life-foot{font-size:11px}
  body .id-page-hero .id-hero-visual{display:none}
  body .cons-card{padding:18px 16px}
  body .cons-card h3{font-size:21px}
  body .judgebox,body .auditbox{padding:18px 16px}
  body .tr-query-card,body .tr-panel{padding:18px 16px}
  body .tr-query-card .q{font-size:20px}
  body .trace{grid-template-columns:1fr 1fr}
  body .tstep{padding:13px 12px}
  body .tstep b{font-size:15px}
  body .tstep span{font-size:11px}
  body .tr-grid{grid-template-columns:1fr}
  body .drawer,body .v04ov-drawer{top:0;right:0;bottom:0;left:0;width:100vw;border-radius:0;border-left:0;border-right:0;border-top:0;border-bottom:0}
  body .dhead,body .v04ov-dhead{padding:20px 18px 14px}
  body .dbody,body .v04ov-dbody{padding:16px 18px 26px}
  body .sea-menu{top:68px;right:10px;left:10px;width:auto;padding:18px 16px 14px}
  body .sea-modal{padding:20px 18px}
  body .sea-modal .two{grid-template-columns:1fr}
  body .moremenu{top:64px;right:12px}
}
@media (prefers-reduced-motion:reduce){
  body .v04fin-mobnav button,body .mcard,body .v04ov-ledger,body .drawer,body .v04ov-drawer,body .sea-menu,body .v04-toast,body .sea-item{transition:none !important}
  body .id-orbit,body .seal-medallion::after,body .triad .tr-ring{animation:none !important}
  body .v04ov-ring-prog,body .v04ov-pulse-fill,body .v04ov-pulse-gap,body .v04ov-pulse-dot{animation:none !important}
}
`

  const styleEl = doc.createElement('style')
  styleEl.id = 'v04fin-style'
  styleEl.textContent = CSS
  ;(doc.head || doc.documentElement).appendChild(styleEl)

  /* =====================================================================
   * 2) 结构 / 文案整理
   * ===================================================================== */
  function cleanTopbar() {
    const brandSmall = $('.brand small')
    if (brandSmall) txt(brandSmall, '三层一体')
    const brand = $('.brand')
    if (brand && brand.dataset.v04finDone !== '1') {
      brand.dataset.v04finDone = '1'
      brand.setAttribute('role', 'button')
      brand.setAttribute('tabindex', '0')
      brand.setAttribute('aria-label', '回到总览')
      brand.title = '回到总览'
      const goHome = () => { if (typeof window.showView === 'function') window.showView('overview') }
      brand.addEventListener('click', goHome)
      brand.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); goHome() } })
    }
    const topmeta = $('.topmeta')
    if (!topmeta) return
    const pills = $$('.pill', topmeta)
    pills.forEach((p, i) => {
      if (i === 0) {
        const t = asOf.length >= 16 ? asOf.slice(11, 16) : (asOf || '')
        p.innerHTML = '<span class="dot"></span>快照' + (t ? ' ' + esc(t) : '')
        p.className = 'pill live'
        p.title = '只读快照 · 不会改动任何记录' + (asOf ? ' · 快照 ' + asOf : '')
      } else p.remove()
    })
    const more = $('#moreBtn')
    if (more) {
      txt(more, '更多入口')
      more.setAttribute('aria-haspopup', 'menu')
    }
  }

  function buildPlate() {
    const side = $('.hero-side')
    if (!side || side.dataset.v04finDone === '1') return
    side.dataset.v04finDone = '1'
    const vRaw = String(ident.version || '').trim()
    const v = vRaw ? (/^v/i.test(vRaw) ? vRaw : 'v' + vRaw) : ''
    const role = String(ident.role || ident.relationshipNote || roleLine.split(' · ')[0] || '').trim()
    const line = [nameOf, role, v ? '身份档 ' + v : ''].filter(Boolean).join(' · ')
    side.innerHTML = '<div class="v04fin-plate"><span class="k"><i></i>' + esc(line) + '</span></div>'
  }

  function cleanHero() {
    const eb = $('.hero .eyebrow')
    if (eb) txt(eb, '识海 · 快照 ' + (asOf || ''))
    const lede = $('.hero .lede')
    if (lede) cleanTextDeep(lede, [[/是他记得/g, '是她记得'], [/他记得你/g, '她记得你']])
    const star = $('#btnStar')
    if (star) {
      if (star.dataset.star !== '1') star.dataset.star = '1'
      if (star.tagName !== 'BUTTON') star.setAttribute('role', 'button')
      if (!/进入星图/.test(star.textContent || '') || /↗/.test(star.textContent || '')) star.innerHTML = '进入星图 <span>→</span>'
      star.setAttribute('aria-label', '进入星图')
      star.title = '进入旧星图'
    }
    const turn = $('#btnTurn')
    if (turn) { txt(turn, '看刚才这一轮 →'); turn.setAttribute('aria-label', '看刚才这一轮') }
    const lenses = $('.lenses')
    if (lenses) lenses.remove()
    relocateLedger()
    wrapRenderCards()
    buildPlate()
  }

  /* 账本横条：从 hero 里搬出来，放在 hero 下、三栏上 */
  function relocateLedger() {
    const instr = $('#v04ovInstrument')
    const hero = $('.hero')
    if (!instr || !hero) return
    if (instr.closest('.v04fin-ledger')) return
    const wrap = doc.createElement('div')
    wrap.className = 'v04fin-ledger'
    wrap.id = 'v04finLedger'
    wrap.appendChild(instr)
    hero.insertAdjacentElement('afterend', wrap)
  }

  /* 总览记忆面板只放 6 张，其余去识海页看 */
  function wrapRenderCards() {
    if (window.__v04finRC || typeof window.renderCards !== 'function') return
    const orig = window.renderCards
    window.renderCards = function (list, note) {
      const arr = Array.isArray(list) ? list.slice(0, 6) : list
      return orig.call(window, arr, note)
    }
    window.__v04finRC = true
  }

  function cleanOverviewPanels() {
    /* 记忆 */
    const mem = $('#v-overview .panel.memory')
    if (mem) {
      txt($('.sec-head .eyebrow', mem), '识海 · 记忆')
      txt($('.sec-head h2', mem), '她记得你什么')
      txt($('.sec-head .sub', mem), '只摆证据：日期、原话、当时还是现在。')
      const list = $('#memoryList', mem)
      if (list) $$('.mcard', list).forEach((c, i) => { if (i >= 6) c.remove() })
      const memEmpty = $('#memoryList .empty', mem)
      if (memEmpty) {
        const q = (($('#search') || {}).value || '').trim()
        const tabOn = $('.tabs .tab.on', mem)
        if (q) txt(memEmpty, '没查到“' + q + '”。换个词，或者回到全部。')
        else if (tabOn && tabOn.dataset.tab && tabOn.dataset.tab !== 'all') txt(memEmpty, '这个筛选下没有记忆。回到全部看看。')
        else txt(memEmpty, '这个海还没有记忆。和它说过的话、答应过的事，会记在这里。')
      }
      const heroSearch = $('#search')
      if (heroSearch) heroSearch.placeholder = '问她记得你什么……比如：我答应过什么？'
      // 2026-12-28：计数以「最终 DOM 里实际可见的卡」为准（v04-finale 会隐藏第 3 张起；默认改成 4 张时这里自动跟着变）
      const visCards = $$('#memoryList .mcard', mem).filter((c) => {
        const cs = getComputedStyle(c)
        return cs.display !== 'none' && cs.visibility !== 'hidden'
      }).length
      const chip = $('#memCount', mem)
      if (chip) txt(chip, '最近 ' + visCards + ' 条')
      // 页签数字统一按「实际可筛出的卡」算：全部 = 五类合并；承诺 = 开着/待兑现的那 4 条（不再写全量 5）
      try {
        const ids = new Set()
        for (const k of ['CARDS', 'RULES', 'PROMISES', 'CLOSED_PROMISES', 'REVIEWS', 'OLDS']) for (const c of (V[k] || [])) ids.add(c.id)
        const lens = { all: ids.size, rule: (V.RULES || []).length, promise: (V.PROMISES || []).length + (V.CLOSED_PROMISES || []).length, review: (V.REVIEWS || []).length, old: (V.OLDS || []).length }
        for (const [k, n] of Object.entries(lens)) { const b = $('.tabs .tab[data-tab="' + k + '"] b', mem); if (b) txt(b, String(n)) }
        const overlap = ['CARDS', 'RULES', 'PROMISES', 'CLOSED_PROMISES', 'REVIEWS', 'OLDS'].reduce((a, k) => a + (V[k] || []).length, 0) - ids.size
        const allTabEl = $('.tabs .tab[data-tab="all"]', mem)
        if (allTabEl) allTabEl.title = '去重后 ' + ids.size + ' 条' + (overlap > 0 ? '（承诺 / 旧值有 ' + overlap + ' 条重叠，重卡只算一条）' : '')
        const prTabEl = $('.tabs .tab[data-tab="promise"]', mem)
        if (prTabEl) prTabEl.title = '含已关 ' + (V.CLOSED_PROMISES || []).length + ' 条' + (overlap > 0 ? '；与旧值有重叠，按 id 只算一条' : '')
      } catch {}
      // 总览入口：最近 N 条旁边加「看全部记忆 →」（不撑高版面；页脚在总览里仍隐藏）
      if (chip && !$('.v04fin-morewrap', mem)) {
        const wrap = doc.createElement('span'); wrap.className = 'v04fin-morewrap'
        chip.parentNode.insertBefore(wrap, chip); wrap.appendChild(chip)
        const more = doc.createElement('button'); more.type = 'button'; more.className = 'v04fin-link v04fin-more'; more.dataset.v04finGo = 'memory'; more.textContent = '看全部记忆 →'
        wrap.appendChild(more)
      }
      // 视图条里的「卡片流 · 当前 N 张」也跟实际可见张数走（时间轴那套文案不动）
      const vh = $('[data-v04mem-hint]', mem)
      if (vh && /^卡片流 · 当前 /.test(vh.textContent || '')) txt(vh, '卡片流 · 当前 ' + visCards + ' 张')
      const foot = $('.panel-foot', mem)
      if (foot) {
        const footText = '只展示最近 ' + visCards + ' 条；点卡片看为什么被想起 / 原话在哪'
        if (!$('.v04fin-link', foot)) foot.innerHTML = '<span>' + footText + '</span><button type="button" class="v04fin-link" data-v04fin-go="memory">翻全部记忆 →</button>'
        else txt($('span', foot), footText)
      }
    }
    /* 识胎 */
    const idPan = $('#v-overview .panel.identity')
    if (idPan) {
      txt($('.sec-head .eyebrow', idPan), '识胎 · 身份')
      txt($('.sec-head h2', idPan), '谁在说')
      txt($('.sec-head .sub', idPan), '先认人，再谈记得什么、什么算数。')
      const chips = $('.id-chips', idPan)
      if (chips && chips.parentNode) chips.remove()
      const rows = $$('.id-rows .id-row', idPan)
      if (rows.length >= 5) {
        // 0 身份档 / 1 开口·实例 / 2 自传·流水(与仪表重复) / 3 开口(重复) / 4 边界·关系
        const r0 = rows[0]
        txt($('span', r0), '最近更新')
        txt($('b', r0), ident.updated || '未写')
        const r1 = rows[1]
        txt($('span', r1), '开口')
        const r2 = rows[2]
        txt($('span', r2), '目标')
        const goals = Array.isArray(ident.goals) ? ident.goals.length : 0
        txt($('b', r2), goals ? goals + ' 条' : '0 条')
        rows[3].remove()
        const r4 = rows[4]
        txt($('span', r4), '边界')
        const b4 = $('b', r4)
        if (b4) { b4.className = ''; txt(b4, (ident.boundaries || 0) + ' 条 · 待补') }
      }
      const foot = $('.panel-foot', idPan)
      if (foot) foot.innerHTML = '<span>身份只由人改；记忆不冒充人格</span>'
      // 当前自述：身份卡里放一句“她现在的自述”，填住右栏留白，也让“谁在说”有体温
      if (!$('.v04fin-self', idPan)) {
        const selfs = (window.SHITAI && window.SHITAI.self) || []
        const st = selfs[0] && String(selfs[0].text || '').trim()
        if (st) {
          const el = doc.createElement('div')
          el.className = 'v04fin-self'
          el.innerHTML = '<span>当前自述</span><p>' + esc(st.length > 96 ? st.slice(0, 96) + '……' : st) + '</p>'
          const actions = $('.id-row-actions', idPan)
          if (actions) actions.insertAdjacentElement('beforebegin', el)
          else if ($('.id-rows', idPan)) $('.id-rows', idPan).insertAdjacentElement('afterend', el)
        }
      }
      const chip = $('.sec-head .chip', idPan)
      if (chip) {
        const v = String(ident.version || '').trim()
        txt(chip, v ? '身份档 ' + (/^v/i.test(v) ? v : 'v' + v) : '身份档')
      }
    }
    /* 三守恒 */
    const cons = $('#v-overview .panel.conservation')
    if (cons) {
      txt($('.sec-head .eyebrow', cons), '三守恒 · 三本账')
      const cchip = $('.sec-head .chip', cons)
      const blankSea = !!(V.HEART && V.HEART.blank)
      if (cchip) txt(cchip, blankSea ? '白板起步' : ((V.HEART && V.HEART.fresh) ? '情绪心跳在线' : '实时未接'))
      const legend = $('.v04ov-legend', cons)
      if (legend) legend.innerHTML = '<span>环＝已填 / 覆盖 · 虚点＝缺口 · 点开看判据与数据</span>'
      const cf = $('.cons-foot', cons)
      if (cf) txt(cf, blankSea
        ? '这个海是独立白板：本海离线账可查；心跳 / 轮次 / 写入还没接，不读别的海。'
        : (V.HEART && V.HEART.fresh
          ? '离线账可用 · 情绪心跳在线；实时写入与轮后审计还没接通，这里先记快照。'
          : '离线账可用 · 情绪心跳未更新；实时判据接通后，这里会出现每轮的写入与审计记录。'))
      const ml = $('.more-links', cons)
      if (ml) ml.remove()
      cleanTextDeep(cons, globalRules())
    }
    /* 页脚：旧入口收进顶部“更多入口”，底部只留一条状态 */
    const subnav = $('.subnav')
    if (subnav && subnav.dataset.v04finDone !== '1') {
      subnav.dataset.v04finDone = '1'
      subnav.classList.add('v04fin-footer')
      subnav.innerHTML = '<span>识海 v0.4 · 只读快照 · 不会改动任何记录</span><span>快照 ' + esc(asOf || '—') + '</span>'
    }
    const moreSmall = $('#moreMenu small')
    if (moreSmall) txt(moreSmall, '旧入口')
  }

  /* 三守恒页的浑天仪 SVG 是 inline 渐变（金/青/胭脂），统一收成 当前海色 + 纸白 */
  function retintTriad() {
    const svg = $('#pageConservation .triad svg')
    if (!svg || svg.dataset.v04finTriad === '1') return
    svg.dataset.v04finTriad = '1'
    $$('circle', svg).forEach((c) => {
      const r = Number(c.getAttribute('r') || 0)
      const fill = c.getAttribute('fill') || ''
      const stroke = c.getAttribute('stroke') || ''
      if (r === 176) { c.style.fill = 'color-mix(in srgb, var(--sea-accent) 7%, transparent)'; return }
      if (stroke.includes('url(#gg)')) { c.style.stroke = 'var(--sea-accent)'; c.style.strokeWidth = '1.8'; c.style.opacity = '.92' }
      else if (stroke.includes('url(#gc)')) { c.style.stroke = 'var(--v04f-paper2)'; c.style.opacity = '.72' }
      else if (stroke.includes('url(#gr)')) { c.style.stroke = 'var(--sea-accent-dim)'; c.style.opacity = '.86' }
      else if (r === 166) { c.style.stroke = 'color-mix(in srgb, var(--sea-accent) 22%, transparent)' }
      else if (r === 60) { c.style.stroke = 'color-mix(in srgb, var(--sea-accent) 24%, transparent)'; c.style.fill = 'rgba(7,11,16,.62)' }
      else if (r < 6 && fill && !fill.includes('url(')) { c.style.fill = 'var(--sea-accent)'; c.style.opacity = '.95' }
    })
  }

  /* 文本节点级替换：只作用在 UI 容器；不改数据卡正文 / 原话 */
  function cleanTextDeep(root, rules) {
    if (!root) return
    const walker = doc.createTreeWalker(root, NodeFilter.SHOW_TEXT, null)
    const nodes = []
    let n
    while ((n = walker.nextNode())) nodes.push(n)
    for (const node of nodes) {
      const p = node.parentElement
      if (p && /^(SCRIPT|STYLE|TEXTAREA|INPUT|SELECT|OPTION)$/.test(p.tagName)) continue
      if (p && p.closest && p.closest('.mcard,.quote,.v04mem-rawtext,.conv-row .ctext,.self-quote,.vtext,.nar-item p,.v04ov-quote,.v04ov-item,.ttl,.whyline,#rawOut,[data-v04mem-rawbox]')) continue
      let s = node.nodeValue
      if (!s || !s.trim()) continue
      let t = s
      for (const [re, rep] of rules) t = t.replace(re, rep)
      if (t !== s) {
        t = t.replace(/([\u4e00-\u9fff])\s+([\u4e00-\u9fff])/g, '$1$2').replace(/\s{2,}/g, ' ')
        node.nodeValue = t
      }
    }
  }

  function cleanFlow(root, rules) { cleanTextDeep(root, rules) }

  /* 开发腔 → 用户话；只用于界面 chrome，不碰记忆正文 / 原话 */
  function globalRules() {
    return [
      [/只读真数据/g, '本机数据'], [/\b真数据\b/g, '本机数据'], [/不写\s*live/gi, '只读'],
      [/不另配\s*provider/gi, '不另配模型'], [/\bprovider\b/gi, '模型'],
      [/inject\.log/gi, '注入日志'], [/turn\s*账/g, '本轮账'], [/自传\s*episodes/gi, '对话流水'],
      [/运行态待接/g, '实时未接'], [/运行态未接/g, '实时未接'], [/待融合接入/g, '未接'], [/运行态/g, '实时'],
      [/离线判据就绪/g, '离线可用'], [/\bpersona\b/gi, '人格档'], [/会话模型/g, '宿主模型'],
      [/\bhit\s*\/\s*miss\b/gi, '命中 / 未命中'],
      [/他当时说的/g, '你当时说的'], [/他记得你/g, '她记得你'], [/看见他怎么记得/g, '看见她怎么记得'], [/不是他是谁/g, '不是她是谁'],
      [/没记到就说没记到/g, '没有符合条件的记录'],
      [/\braw\s*指针/g, '原话指针'], [/\braw\b/gi, '原话'],
      [/未记\s*load/gi, '加载未记'], [/\bload\b/gi, '加载'],
      [/可观测秩\s*obsRank/gi, '可观测秩'],
      [/obsRank\s*(\d+)\s*[（(]\s*synthetic\s*[)）]/gi, '$1 阶（模拟）'],
      [/obsRank\s*(\d+)/gi, '离线观测 $1 阶'],
      [/obsRank/gi, '可观测阶'], [/synthetic/gi, '模拟'],
      [/\bhappy\b/gi, '高兴'], [/\bsad\b/gi, '难过'], [/\bcalm\b/gi, '平静'], [/\bexcited\b/gi, '兴奋'],
      [/\btender\b/gi, '温柔'], [/\bshy\b/gi, '害羞'], [/\bsleepy\b/gi, '困困'], [/\bcurious\b/gi, '好奇'],
      [/\bproud\b/gi, '得意'], [/\bwronged\b/gi, '委屈'], [/\bneutral\b/gi, '平静'], [/\bangry\b/gi, '生气'],
      [/\bafraid\b/gi, '害怕'], [/\bdisgusted\b/gi, '厌恶'], [/\bmelancholic\b/gi, '怅然'], [/\bsurprised\b/gi, '惊讶'],
      [/\banxious\b/gi, '不安'],
    ]
  }

  function cleanPages() {
    /* 全局：大标题去掉句号 */
    $$('.page-hero h1 .dot').forEach((d) => d.remove())
    /* 视图页公共文案 */
    const gr = globalRules()
    /* —— 识海页 —— */
    const pm = $('#pageMemory')
    if (pm) {
      txt($('.page-hero .eyebrow', pm), '识海 · 记忆')
      const msub = $('.page-hero .sub', pm)
      if (msub) txt(msub, '她记得你什么。只摆证据：日期、原话、当时还是现在。')
      const sums = $$('.mem-sum small', pm)
      if (sums[1]) txt(sums[1], '关系边')
      const ms = $('#memSearch', pm)
      if (ms) ms.placeholder = '查她记得什么……比如：我答应过什么？'
      const stamps = $('.page-hero .stamps', pm)
      if (stamps) stamps.style.display = 'none'
      $$('.mem-controls > span', pm).forEach((s) => s.remove())
      const foot = $('.page-foot', pm)
      if (foot) foot.innerHTML = '<span>点任意卡：为什么被想起 / 原话在哪 / 当时还是现在</span><span>只读快照 · 不会改动任何记录</span>'
      cleanTextDeep(pm, gr)
      // 空态：全空 / 筛选空 / 搜索空 分清
      const empty = $('#memGrid .empty', pm)
      if (empty) {
        const q = (($('#memSearch') || {}).value || '').trim()
        const tabOn = $('#memTabs .tab.on', pm)
        if (q) txt(empty, '没查到“' + q + '”。换个词，或者回到全部。')
        else if (tabOn && tabOn.dataset.mtab && tabOn.dataset.mtab !== 'all') txt(empty, '这个筛选下没有记忆。回到全部看看。')
        else txt(empty, '这个海还没有记忆。和它说过的话、答应过的事，会记在这里。')
      }
    }
    /* —— 识胎页 —— */
    const pi = $('#pageIdentity')
    if (pi) {
      txt($('.page-hero .eyebrow', pi), '识胎 · 身份')
      const sub = $('.page-hero .sub', pi)
      if (sub) txt(sub, '谁在说。身份、自述、对话流水、自传，收在一张胎舱里；开口借宿主模型，不另配模型。')
      // 统计条小标：去掉英文 em
      $$('.atelier-status .astat small em', pi).forEach((e) => e.remove())
      const astats = $$('.atelier-status .astat', pi)
      if (astats[2]) {
        const lab = astats[2].querySelector('small')
        if (lab) { [...lab.childNodes].forEach((n) => { if (n.nodeType === 3) n.remove() }); lab.insertBefore(doc.createTextNode('对话流水'), lab.firstChild) }
        const s = astats[2].querySelector('span.s')
        if (s) txt(s, '条 · 每句自动入档')
      }
      if (astats[3]) {
        const s = astats[3].querySelector('span.s')
        if (s) txt(s, (s.textContent || '').replace(/persona/i, '人格档'))
      }
      $$('.atelier-status .astat .hintline', pi).forEach((h) => {
        let s = (h.textContent || '').replace(/^全自动\s*·\s*/, '').replace(/最近更新\s*/, '更新 ')
        s = s.replace(/(?<![\d,])(\d{4,})(?![\d,])/g, (n) => Number(n).toLocaleString())
        if (!h.querySelector('[data-v04id-lock]')) txt(h, s)
      })
      $$('.rail-sec .sub', pi).forEach((s) => { txt(s, (s.textContent || '').replace(/^全自动\s*·\s*/, '')) })
      const convSub = $('.conv-head .sub', pi)
      if (convSub) txt(convSub, '每句对话自动入档。')
      const convRefresh = $('#convRefresh', pi)
      if (convRefresh) convRefresh.remove()
      const convMore = $('.conv-more', pi)
      if (convMore) {
        const spans = $$('span', convMore)
        if (spans[0]) txt(spans[0], (spans[0].textContent || '').replace(/^快照最新\s*/, '最新 ').replace(/；真接口翻全部\s*/, ' · 共 '))
      }
      const autoSub = $('.auto-card .sub', pi)
      if (autoSub) txt(autoSub, '只从身份 + 自述 + 叙事节点生成，不从原话硬拼')
      $$('.auto-stats b', pi).forEach((b) => {
        const n = Number((b.textContent || '').replace(/,/g, ''))
        if (Number.isFinite(n) && n >= 1000) txt(b, n.toLocaleString())
      })
      const autoNote = $('.auto-card .low-note', pi)
      if (autoNote) {
        const C = (window.SHITAI && window.SHITAI.counts) || {}
        const narrN = C.narrative || (window.SHITAI && (window.SHITAI.narrative || []).length) || 0
        const persona = C.personaChars || 0
        const autoChars = (V.AUTO && V.AUTO.chars) || 0
        txt(autoNote, '叙事 ' + narrN + ' 条 · 人格档 ' + Number(persona).toLocaleString() + ' 字 · 自动拼接 ' + Number(autoChars).toLocaleString() + ' 字 · 人工精选未写')
      }
      // 导入旧记忆：未接的功能列收起（入口由提案箱与本人锁承接）
      const tray = $('.atelier-tray', pi)
      if (tray) {
        const cols = $$('.tray-col', tray)
        const imp = cols.find((c) => /导入旧记忆/.test((c.querySelector('h3') || {}).textContent || ''))
        if (imp) imp.remove()
        const left = $$('.tray-col', tray)
        if (left.length === 2) {
          tray.style.gridTemplateColumns = '1fr 1fr'
          left.forEach((c) => { c.style.borderRight = '0' })
        }
      }
      // 身份编辑列：改为只读字段说明；移除写入自述的假输入
      const editCol = $$('.tray-col', pi).find((c) => /身份编辑/.test((c.querySelector('h3') || {}).textContent || ''))
      if (editCol) {
        txt($('h3', editCol), '身份字段')
        const es = $('.sub', editCol)
        if (es) txt(es, '只读 · 只由本人改；改字段走上面的提案箱，保存前须本人确认')
        const sw = $('.self-write', editCol)
        if (sw) sw.remove()
      }
      const gpCol = $$('.tray-col', pi).find((c) => /目标与项目/.test((c.querySelector('h3') || {}).textContent || ''))
      if (gpCol) {
        const gs = $('.sub', gpCol)
        if (gs) txt(gs, (gs.textContent || '').replace(/^从 identity\.json 读回\s*·\s*/, ''))
        cleanTextDeep(gpCol, [[/identity\.json/gi, '身份档']])
      }
      const afoot = $('.atelier-foot', pi)
      if (afoot) afoot.innerHTML = '<span>身份、自述、流水、自传，都收在这张胎舱里</span><span>快照 ' + esc(asOf || '—') + '</span>'
      const pfoot = $('.page-foot', pi)
      if (pfoot) pfoot.innerHTML = '<span>身份只由人改；提案人批才落盘</span><span>只读快照 · 不会改动任何记录' + (asOf ? ' · 快照 ' + asOf : '') + '</span>'
      // 对话空态：全空 vs 搜索空（只改对话流水自己的空态，别把「想要/未兑现」的空态/报错改成对话文案）
      $$('#convList .conv-empty', pi).forEach((el) => {
        const q = (($('#convSearch') || {}).value || '').trim()
        const total = (window.SHITAI && window.SHITAI.counts && window.SHITAI.counts.episodes) || 0
        if (!total) txt(el, '这个海还没有对话流水。和它说过的话，会一句句记在这里。')
        else if (q) txt(el, '没查到“' + q + '”。换一个词，或者回到全部。')
        else txt(el, '这个筛选下没有对话流水。回到全部看看。')
      })
      // 提案箱前置、维护台后移（提案是真互动，不该埋在维护台后面）
      moveTray(pi)
      wireConvFilter(pi)
      // 对话流水：显示层去掉 Markdown 星号、长路径中间省略（内容本身不改）
      $$('#convList .conv-row .ctext', pi).forEach((el) => {
        let t = el.textContent || ''
        if (!/\*\*|[A-Za-z]:\\/.test(t)) return
        t = t.replace(/\*\*/g, '').replace(/([A-Za-z]:\\[^\s，。；、]{8})[^\s，。；、]{14,}([^\s，。；、]{8})/g, '$1…$2')
        el.textContent = t
      })
      // 提案箱：英文小标 / 开发腔 / 字段下拉
      cleanDocket()
      cleanTextDeep(pi, gr)
    }
    /* —— 三守恒页 —— */
    const pc = $('#pageConservation')
    if (pc) {
      txt($('.page-hero .eyebrow', pc), '三守恒 · 三本账')
      const csub = $('.page-hero .sub', pc)
      if (csub) txt(csub, '身份、记忆、情绪，三条不能破的账。该拦的拦，该记的记，该报的报。')
      const stamps = $('.page-hero .stamps', pc)
      if (stamps) {
        const hf = !!(V.HEART && V.HEART.fresh)
        const blankC = !!(V.HEART && V.HEART.blank)
        stamps.innerHTML = blankC
          ? '<span class="stamp">离线账可用</span><span class="stamp">白板起步</span><span class="stamp">本海独立</span><span class="stamp">未接本海心跳/写回</span>'
          : '<span class="stamp">离线账可用</span><span class="stamp ' + (hf ? 'cyan' : 'rose') + '">' + (hf ? '情绪心跳在线' : '情绪离线快照') + '</span><span class="stamp">写回日志可查</span><span class="stamp">每轮判据未落账</span>'
      }
      const tcs = $('.triad-center small', pc)
      if (tcs) txt(tcs, '身份 · 记忆 · 情绪')
      // 环语义统一：身份 = 已填字段 5/6；记忆 = 原话覆盖；情绪 = 实时未接（无填充虚点）
      const idFields = [
        !!(ident.version && ident.name), !!String(ident.role || ident.relationshipNote || '').trim(),
        Number(ident.boundaries || 0) > 0, Number(ident.episodes || 0) > 0,
        Array.isArray(ident.goals) && ident.goals.length > 0, Array.isArray(ident.projects) && ident.projects.length > 0,
      ]
      const idFilled = idFields.filter(Boolean).length
      const cards = $$('.cons-grid .cons-card', pc)
      cards.forEach((card) => {
        const title = (card.querySelector('h3') || {}).textContent || ''
        if (/身份/.test(title)) {
          const g = card.querySelector('.gauge')
          if (g) g.style.setProperty('--p', String(Math.round((idFilled / 6) * 100)))
          const gb = card.querySelector('.gauge .gv b')
          if (gb) txt(gb, idFilled + '/6')
          const gs = card.querySelector('.gauge .gv small')
          if (gs) txt(gs, '身份字段')
        }
        if (/情绪/.test(title)) {
          const emo = (V.CONS || []).find((x) => x.key === 'emo') || {}
          const hf = !!(V.HEART && V.HEART.fresh)
          const blankEmo = !!(V.HEART && V.HEART.blank)
          card.classList.toggle('v04fin-wait', !hf)
          const g = card.querySelector('.gauge')
          if (g) {
            g.style.setProperty('--p', String(hf ? (Number(emo.p) || 0) : 0))
            if (!hf) g.style.setProperty('--c', 'var(--v04f-accent)')
          }
          const gs = card.querySelector('.gauge .gv small')
          if (gs) txt(gs, hf ? (emo.gs || '心境强度') : (blankEmo ? '白板起步' : '离线快照'))
          const gb = card.querySelector('.gauge .gv b')
          if (gb) txt(gb, hf ? String(emo.gv || (V.HEART.pct + '%')) : emoZh(gb.textContent))
        }
      })
      // 审计栏标签与开发腔
      $$('.auditbox .ar small', pc).forEach((s) => {
        let t = s.textContent || ''
        t = t.replace(/\s*·\s*LIVE\b/i, ' · 本机快照').replace(/\s*·\s*IDENTITY\b/i, ' · 身份档').replace(/^OFFLINE\s*·\s*JUDGE/i, '离线判据').replace(/^NEXT\s*·\s*FUSION/i, '下一步')
        txt(s, t)
      })
      const ars = $$('.auditbox .ar span', pc)
      ars.forEach((span) => {
        let t = span.textContent || ''
        if (/identity\.json/.test(t)) t = '身份档 ' + (ident.version || 'v1') + '；边界还没写，等本人补；不自动填。'
        else if (/THREE-CONSERVATION-v1/.test(t)) t = '判据文档、判据盒、记忆 / 情绪守恒测试都已就绪；等运行态接上真实写入与轮次。'
        else if (/^写入闸/.test(t)) t = '写入闸 → 轮后审计 → 离线体检，三档分开跑；不拖慢每条回复。'
        else if (/本轮账目快照|记忆\s*\d/.test(t)) t = t.replace(/^本轮账目快照\s*/, '')
        txt(span, t.trim())
      })
      const auditTitle = $$('.auditbox .ar b', pc)
      if (auditTitle[0]) txt(auditTitle[0], '最近一次快照')
      if (auditTitle[2]) txt(auditTitle[2], '离线判据就绪')
      const ar0 = $$('.auditbox .ar span', pc)[0]
      if (ar0) {
        const CC = V.cards || {}
        const SHC = (window.SHITAI && window.SHITAI.counts) || {}
        const iv = String(ident.version || '').trim()
        const blankA = !!(V.HEART && V.HEART.blank)
        const TRa = (window.__V04 || {}).TURN_REAL
        txt(ar0, blankA
          ? '记忆 ' + Number(CC.alive || 0).toLocaleString() + ' 活着 / 原话 ' + Number(CC.evidence || 0).toLocaleString() + ' / 待复核 ' + Number(CC.review || 0).toLocaleString() + '；身份档 ' + (/^v/i.test(iv) ? iv : 'v' + iv) + '；这个海的心跳 / 写入 / 轮次未接（白板起步），不读别的海。'
          : ('记忆 ' + Number(CC.alive || 0).toLocaleString() + ' 活着 / 原话 ' + Number(CC.evidence || 0).toLocaleString() + ' / 待复核 ' + Number(CC.review || 0).toLocaleString()
            + '；身份档 ' + (/^v/i.test(iv) ? iv : 'v' + iv) + '；对话流水 ' + Number(CC.episodes || 0).toLocaleString()
            + '；自传 ' + Number(SHC.narrative || 0).toLocaleString() + ' 条节点。情绪心跳在线；write ' + (TRa ? TRa.totals.write : 0) + ' 条、收据 ' + (TRa ? TRa.totals.receipts : 0) + ' 条（最近 ' + (TRa && TRa.recentWrites[0] ? TRa.recentWrites[0].at : '未记') + '）；每轮判据未落账。'))
      }
      const ars4 = $$('.auditbox .ar', pc)
      if (ars4[3] && /下一步|运行态接入|实时接入/.test(ars4[3].textContent || '')) ars4[3].remove()
      const auditGap = $('.auditbox .gapbox', pc)
      if (auditGap) txt(auditGap, (V.HEART && V.HEART.blank)
        ? '这个海是独立白板：现在只有本海自己的记忆与身份；心跳、写入、轮次接上后才亮，别人的数据不会进来。'
        : '现在能说的是：情绪心跳在线、写入/审计日志可查；还不能说的是“每轮三守恒判据实时通过”。')
      // 判据箱：死按钮收起，只留真跳转
      $$('.judgebox .id-row-actions button[data-toast]', pc).forEach((b) => b.remove())
      const jsub = $('.judgebox .sub', pc)
      if (jsub) txt(jsub, '离线可算的三条判据；实时接入前，只报账、不报“实时通过”')
      const pfoot = $('.page-foot', pc)
      if (pfoot) pfoot.innerHTML = '<span>离线账与实时账分开记；实时写入与轮后审计未接</span><span>只读快照 · 不会改动任何记录' + (asOf ? ' · 快照 ' + asOf : '') + '</span>'
      cleanTextDeep(pc, gr)
      // 情绪词翻中文（gauge/rows）
      $$('.cons-grid .cons-card', pc).forEach((card) => {
        if (!/情绪/.test((card.querySelector('h3') || {}).textContent || '')) return
        $$('.cc-rows .cr', card).forEach((cr) => {
          const k = cr.querySelector('span')
          const v = cr.querySelector('b')
          if (k && /当前心境/.test(k.textContent || '')) txt(k, (V.HEART && V.HEART.fresh) ? '当前心境' : '离线心境')
          if (k && /^实时$/.test((k.textContent || '').trim())) txt(k, '实时判据')
          if (v) txt(v, emoZh(v.textContent))
        })
      })
    }
    /* —— 这一轮页 —— */
    const pt = $('#pageTurn')
    if (pt) {
      txt($('.page-hero .eyebrow', pt), '这一轮 · 记录')
      const tsub = $('.page-hero .sub', pt)
      if (tsub) txt(tsub, '从你开口到写回，一条链都摊开：谁在说、过了哪道判据、用了哪几条、为什么、原话在哪、写回了什么。')
      const stamps = $('.page-hero .stamps', pt)
      const TRp = (window.__V04 || {}).TURN_REAL
      if (stamps && !TRp) stamps.style.display = 'none'
      const chips = $$('.tr-query-card .meta .chip', pt)
      chips.forEach((c) => {
        let t = c.textContent || ''
        if (/^策略：未记/.test(t)) { c.remove(); return }
        if (/turn\s*账/.test(t)) t = t.replace(/\s*[（(]\s*turn\s*账未接\s*[)）]/i, '').replace(/^源：.*$/, '源：注入日志（本轮账未接）')
        txt(c, t)
      })
      const gap = $('.tr-panel .gapbox', pt)
      if (gap) txt(gap, !TRp ? '这一轮没有单独记“身份加载”和“宿主模型”的明细；缺项写“未单记”，不补过程。' : (TRp.blank
        ? '这个海是独立白板：现在只有本海自己的数据；心跳、写入、轮次接上后才亮，别人的数据不会进来。'
        : '本轮能查到的：pick-log 答法与候选分、inject.log 入上下文、audit.log 写入/写入闸、audit.jsonl 写回收据。未单记：' + (TRp.missing || []).join('；') + '。'))
      const logNote = $('.log-note', pt)
      if (logNote) txt(logNote, '进上下文名次 01–05；命中词来自注入行；这张是注入行，不是“相关性打分”。为什么没进更多，日志没记，不猜。')
      const foot = $('.page-foot', pt)
      if (foot) foot.innerHTML = !TRp
        ? '<span>数据来自本机注入日志；缺项明写“未记 / 未接入”</span><span>只读快照 · 不会改动任何记录' + (asOf ? ' · 快照 ' + asOf : '') + '</span>'
        : (TRp.blank
          ? '<span>本海独立白板；未接本海轮次/写入/心跳，不读别的海</span><span>只读快照 · ' + asOf + '</span>'
          : '<span>数据来自 pick-log + inject.log + audit.log + audit.jsonl；缺项明写“未单记”</span><span>只读快照 · 不会改动任何记录 · 快照 ' + asOf + '</span>')
      cleanTextDeep(pt, gr)
    }
    // 全局小字下限（含内联 style）
    $$('[style*="font-size"]').forEach((el) => {
      try {
        const fs = parseFloat(getComputedStyle(el).fontSize)
        if (fs && fs < 11) el.style.fontSize = '11px'
      } catch {}
    })
  }

  function emoZh(s) {
    const map = { happy: '高兴', sad: '难过', calm: '平静', excited: '兴奋', tender: '温柔', shy: '害羞', sleepy: '困困', curious: '好奇', proud: '得意', wronged: '委屈', neutral: '平静', angry: '生气', afraid: '害怕', disgusted: '厌恶', melancholic: '怅然', surprised: '惊讶', anxious: '不安', bored: '无聊' }
    const k = String(s || '').trim().toLowerCase()
    return map[k] || s
  }

  /* 身份章统一用名字首字（和触发器/海单一致），不再一处“胎”一处“大” */
  function applySealGlyphs() {
    const ch = String(nameOf || '识').trim().slice(0, 1) || '识'
    $$('.id-page-hero .seal-glyph').forEach((g) => txt(g, ch))
    $$('.id-page-hero .seal-name').forEach((g) => txt(g, nameOf || '未写'))
    $$('.panel.identity .seal-mini span').forEach((g) => txt(g, ch))
  }

  /* 对话流水默认折叠多 Agent 调度记录（不是删数据；「系统」可切回） */
  const SYS_ROW_RE = /^\s*(Agent\s+\S+\s+sent a message|Background\s+(subagent|job)\b)/i
  function isSysRow(r) {
    const t = ((r.querySelector('.ctext') || {}).textContent || '')
    return SYS_ROW_RE.test(t)
  }
  function applyConvFilter() {
    const pi = $('#pageIdentity')
    if (!pi) return
    const rows = $$('#convList .conv-row', pi)
    if (!rows.length) return
    const on = !!window.__v04finSysOn
    const btn = pi.querySelector('.v04fin-sysbtn')
    if (btn) {
      btn.classList.toggle('on', on)
      btn.setAttribute('aria-pressed', on ? 'true' : 'false')
    }
    let hidden = 0
    let sysN = 0
    rows.forEach((r) => {
      const sys = isSysRow(r)
      if (sys) sysN++
      const show = on ? sys : !sys
      r.style.display = show ? '' : 'none'
      if (!on && sys) hidden++
    })
    let note = pi.querySelector('.v04fin-conv-note')
    if (!note) {
      note = doc.createElement('div')
      note.className = 'v04fin-conv-note'
      const list = $('#convList', pi)
      if (list) list.insertAdjacentElement('beforebegin', note)
    }
    const t = on ? ('只显示多 Agent 调度记录（' + sysN + ' 条）') : (hidden ? ('已折叠 ' + hidden + ' 条系统日志（多 Agent 调度记录）· 点「系统」查看') : '')
    if (note.textContent !== t) note.textContent = t
    note.style.display = t ? '' : 'none'
  }
  function wireConvFilter(pi) {
    if (!pi) return
    const tools = pi.querySelector('.conv-tools')
    if (!tools) return
    const rows = $$('#convList .conv-row', pi)
    if (!window.__v04finSysBound) {
      window.__v04finSysBound = true
      tools.addEventListener('click', (e) => {
        if (e.target && e.target.closest && e.target.closest('[data-v04fin-sys]')) {
          e.preventDefault(); e.stopPropagation()
          window.__v04finSysOn = !window.__v04finSysOn
          $$('.conv-tab', tools).forEach((x) => x.classList.remove('on'))
          applyConvFilter()
          return
        }
        if (e.target && e.target.closest && e.target.closest('.conv-tab')) window.__v04finSysOn = false
      }, true)
    }
    const sysN = rows.filter(isSysRow).length
    let btn = tools.querySelector('.v04fin-sysbtn')
    if (sysN && !btn) {
      btn = doc.createElement('button')
      btn.type = 'button'; btn.className = 'v04fin-sysbtn'; btn.dataset.v04finSys = '1'
      btn.textContent = '系统 ' + sysN
      btn.setAttribute('aria-pressed', 'false')
      tools.appendChild(btn)
    } else if (btn && sysN && btn.textContent !== '系统 ' + sysN) {
      btn.textContent = '系统 ' + sysN
    } else if (btn && !sysN) {
      btn.remove()
    }
    applyConvFilter()
  }

  /* 维护台（身份字段 / 目标与项目）从胎舱里挪到提案箱之后：提案是真互动，放前面 */
  function moveTray(pi) {
    const p = pi || $('#pageIdentity')
    if (!p) return
    const box = $('#propBox')
    const tray = p.querySelector('.atelier-tray')
    if (!tray || !box) return
    if (tray.dataset.v04finMoved === '1') return
    tray.dataset.v04finMoved = '1'
    tray.classList.add('v04fin-tray')
    const foot = p.querySelector(':scope > .page-foot')
    if (foot && foot.parentNode === p) p.insertBefore(tray, foot)
    else box.insertAdjacentElement('afterend', tray)
  }

  /* 提案箱：把 proposals.js 的英文小标 / 开发腔 / 字段输入整理干净（不改动作、不改 id） */
  function cleanDocket() {
    const box = $('#propBox')
    if (!box) return
    const h3 = box.querySelector('h3')
    if (h3) {
      const small = h3.querySelector('small')
      if (small) txt(small, '人批才落盘')
      const tag = h3.querySelector('.v04id-docket-tag')
      if (tag) txt(tag, '待批公文')
    }
    const chip = box.querySelector('.v04id-docket-head .chip')
    if (chip) txt(chip, '当前海：' + nameOf)
    const sub = box.querySelector('.v04id-docket-sub') || box.querySelector('.sub')
    if (sub) txt(sub, '模型想改名字、关系、边界、目标，只能先递提案；你批了才写身份档，退回只记一笔。7 天不批自动失效，无依据不落。')
    const draftTitle = box.querySelector('.v04id-draft-title')
    if (draftTitle) txt(draftTitle, '起草一份提案')
    // 起草表单默认折叠（门面只留公文与真动作）
    const draft = box.querySelector('.v04id-draft')
    if (draft && draft.dataset.v04finToggled !== '1') {
      draft.dataset.v04finToggled = '1'
      draft.style.display = 'none'
      const tb = doc.createElement('button')
      tb.type = 'button'
      tb.className = 'v04fin-draft-toggle'
      tb.id = 'v04finDraftToggle'
      tb.textContent = '＋ 起草一份提案'
      tb.setAttribute('aria-expanded', 'false')
      draft.parentNode.insertBefore(tb, draft)
      tb.addEventListener('click', () => {
        const open = draft.style.display !== 'none'
        draft.style.display = open ? 'none' : ''
        tb.textContent = open ? '＋ 起草一份提案' : '收起起草'
        tb.setAttribute('aria-expanded', open ? 'false' : 'true')
        if (!open) { const f = document.getElementById('propField'); if (f) try { f.focus({ preventScroll: true }) } catch {} }
      })
    }
    const propGo = box.querySelector('.v04id-btn--draft')
    if (propGo) txt(propGo, '提交提案')
    // 字段输入 → 中文下拉（值仍是 name/address/...，proposals.js 原逻辑不变）
    const fld = document.getElementById('propField')
    if (fld && fld.tagName === 'INPUT') {
      const sel = doc.createElement('select')
      sel.id = 'propField'
      sel.className = 'v04id-input v04id-input--field v04fin-select'
      sel.setAttribute('aria-label', '要改哪个字段')
      const opts = [['name', '名字'], ['address', '称呼'], ['relationship', '关系'], ['boundaries', '边界'], ['goals', '目标'], ['projects', '项目']]
      sel.innerHTML = opts.map(([v, t]) => '<option value="' + v + '">' + t + '</option>').join('')
      fld.replaceWith(sel)
    }
    const ph = { propValue: '新值（数组用逗号分开）', propCard: '证据卡编号', propRaw: '或原话 文件:行（如 2026-11-07.jsonl:105）' }
    for (const id of Object.keys(ph)) {
      const el = document.getElementById(id)
      if (el && el.tagName === 'INPUT') {
        if (el.placeholder !== ph[id]) el.placeholder = ph[id]
        el.setAttribute('aria-label', ph[id])
      }
    }
    // 提案行里的开发小标
    cleanTextDeep(box, [
      [/\bPROPOSALS?\b/g, ''], [/\bPENDING\b/g, '待批'], [/\bSEALED\b/g, '已批'], [/\bRETURNED\b/g, '退回'], [/\bEXPIRED\b/g, '失效'], [/\bFILED\b/g, '已归档'],
      [/沙箱动作/g, '人批才落盘'], [/不写\s*live/gi, '只读'], [/\braw\b/gi, '原话'], [/v\+1/g, '下一版'],
    ])
    // 状态由印章承载，去掉重复状态 chip；批准按钮不带括号解释
    $$('.v04id-doc-head .chip', box).forEach((ch) => {
      if (/^(待批|已批|退回|失效|已归档)$/.test((ch.textContent || '').trim())) ch.remove()
    })
    $$('.v04id-doc-acts button', box).forEach((b) => {
      if (/^批准/.test((b.textContent || '').trim())) txt(b, '批准')
    })
  }

  /* 抽屉文案：保留内容与「看原话行」，收起没接的占位动作 */
  function cleanDrawer() {
    const dr = $('#drawer')
    if (!dr) return
    const eb = $('#dEyebrow')
    if (eb) {
      let t = eb.textContent || ''
      if (/EVIDENCE\s*·/i.test(t)) txt(eb, t.replace(/EVIDENCE\s*·/i, '档案卡 ·').trim())
      else if (/^EVIDENCE$/i.test(t.trim())) txt(eb, '档案卡')
      else if (/^[A-Z][A-Z\s·/]+/.test(t) && /[\u4e00-\u9fff]/.test(t)) txt(eb, t.replace(/^[A-Z][A-Z\s·/]*?(?:\s*[·/]\s*|\s+)(?=[\u4e00-\u9fff])/, '').trim())
    }
    if (!dr.classList.contains('open')) return
    const body = $('#dBody')
    if (!body) return
    // 有原话的卡：原话提到最上，去掉重复摘录
    const secs = $$(':scope > .dsec', body)
    const quoteSec = secs.find((s) => s.querySelector('.quote'))
    const excerptSec = secs.find((s) => /内容摘录/.test((s.querySelector('h4') || {}).textContent || ''))
    const whySec = secs.find((s) => /为什么被想起/.test((s.querySelector('h4') || {}).textContent || ''))
    if (quoteSec && quoteSec.dataset.v04finOrigin !== '1') {
      quoteSec.dataset.v04finOrigin = '1'
      quoteSec.classList.add('v04fin-origin')
      const h4 = quoteSec.querySelector('h4')
      if (h4) txt(h4, '原话')
      if (excerptSec) excerptSec.remove()
      const dmeta = $(':scope > .dmeta', body)
      if (dmeta) dmeta.insertAdjacentElement('afterend', quoteSec)
      else body.insertBefore(quoteSec, body.firstChild)
    }
    if (whySec) {
      const wp = whySec.querySelector('p')
      if (wp && /这一轮没用到它/.test(wp.textContent || '')) txt(wp, '这一轮没有用到这条记忆。')
    }
    const foot = $('.dfoot', body)
    if (foot) txt(foot, '只读快照 · 不会改动记录' + (asOf ? ' · 快照 ' + asOf : ''))
    // 证据说明段（不是摘录正文）
    $$('.dsec p', body).forEach((p) => {
      const t = p.textContent || ''
      if (/原话在 raw|原话指针已绑定|只读真数据|raw\s+\S+:\d+/.test(t) && !p.closest('.quote')) {
        const clean = t
          .replace(/原话在\s*raw\s+([^\s:：]+)[:：](\d+)/g, (m, f, l) => '原话文件 ' + String(f).replace(/\.jsonl?$/i, '') + ' · 第' + l + '行')
          .replace(/原话在\s*([^\s:：]+)[:：](\d+)/g, (m, f, l) => '原话文件 ' + String(f).replace(/\.jsonl?$/i, '') + ' · 第' + l + '行')
          .replace(/[（(]\s*只读真数据\s*[)）]/g, '')
          .replace(/只读真数据/g, '本机数据')
          .replace(/[｜|]\s*“[\s\S]*$/, '')
          .replace(/\s{2,}/g, ' ')
          .trim()
        if (clean !== t) txt(p, clean)
      }
    })
    // 台账里的写权限
    $$('.dlist .li', body).forEach((li) => {
      const k = li.querySelector('span')
      const v = li.querySelector('b')
      if (k && /写权限/.test(k.textContent || '') && v) txt(v, '只读')
    })
    // 原话输出美化
    const rawOut = $('#rawOut')
    if (rawOut && /^raw\s/.test(rawOut.textContent || '')) {
      rawOut.textContent = rawOut.textContent
        .replace(/^raw\s+(\S+?)[:：](\d+)\s*([（(][^）)]*[）)])?/, (m, f, l, w) => '原话 · 第 ' + l + ' 行' + (w ? ' ' + w : ''))
        .replace(/\braw\s+/g, '')
    }
  }

  function cleanOvDrawer() {
    const dr = $('#v04ovDrawer')
    if (!dr || !dr.classList.contains('on')) return
    const eb = $('#v04ovDEyebrow')
    if (eb) {
      const t = eb.textContent || ''
      if (/LEDGER/i.test(t)) txt(eb, t.replace(/\bLEDGER\b/i, '账本').replace(/\s*·\s*/g, ' · '))
    }
    const body = $('#v04ovDBody')
    if (body) {
      cleanTextDeep(body, globalRules().concat([
        [/\bhit\s*\/\s*miss\b/gi, '命中 / 未命中'], [/window\.__V04/g, '本机快照'],
      ]))
    }
  }

  /* =====================================================================
   * 3) 交互增强：卡片可键盘打开 / 手机导航 / toast 口吻 / 观察器
   * ===================================================================== */
  function makeCardsFocusable() {
    $$('.mcard[data-id],.trow[data-id]').forEach((el) => {
      if (el.dataset.v04finFocus === '1') return
      el.dataset.v04finFocus = '1'
      if (!el.hasAttribute('tabindex')) el.setAttribute('tabindex', '0')
      if (!el.hasAttribute('role')) el.setAttribute('role', 'button')
      if (!el.hasAttribute('aria-label')) el.setAttribute('aria-label', '打开' + (el.classList.contains('trow') ? '这一轮用到的记忆' : '记忆卡') + ' #' + (el.dataset.id || ''))
    })
    if (window.__v04finCardKeys) return
    window.__v04finCardKeys = true
    doc.addEventListener('keydown', (e) => {
      if (e.key !== 'Enter' && e.key !== ' ') return
      const t = e.target
      if (!t || !t.closest) return
      if (t.closest('button,a,input,textarea,select,[contenteditable]')) return
      if (t.matches && t.matches('.mcard[data-id],.trow[data-id]')) {
        e.preventDefault()
        t.click()
      }
    })
  }

  function cleanToastText(msg) {
    let s = String(msg == null ? '' : msg).trim()
    if (!s) return s
    const map = [
      [/^只读[：:]\s*/, ''],
      [/^只读\s*/, ''],
      [/[（(]\s*接[^）)]*[）)]/g, ''],
      [/真接口翻全部/g, '完整数据'], [/真接口/g, '完整检索'],
      [/turn\s*账/g, '本轮账'], [/inject\.log/gi, '注入日志'], [/\braw\b/gi, '原话'],
      [/\bprovider\b/gi, '模型'], [/\blive\b/gi, ''], [/只读真数据/g, '本机数据'],
      [/原型/g, ''],
    ]
    for (const [re, rep] of map) s = s.replace(re, rep)
    return s.replace(/\s{2,}/g, ' ').replace(/[·，；、]\s*$/, '').trim()
  }
  function wrapToasts() {
    if (window.__v04finToasts) return
    window.__v04finToasts = true
    if (typeof window.toast === 'function') {
      const orig = window.toast
      window.toast = function (msg) { return orig.call(window, cleanToastText(msg)) }
    }
    if (typeof window.__v04Toast === 'function') {
      const orig2 = window.__v04Toast
      window.__v04Toast = function (msg, ms) { return orig2.call(window, cleanToastText(msg), ms) }
    }
    try {
      const al = window.alert
      window.alert = function (msg) {
        if (typeof window.__v04Toast === 'function') return window.__v04Toast(cleanToastText(msg))
        return al ? al.call(window, msg) : undefined
      }
    } catch {}
  }

  function buildMobileNav() {
    if ($('#v04finMobnav')) return
    const nav = doc.createElement('nav')
    nav.id = 'v04finMobnav'
    nav.className = 'v04fin-mobnav'
    nav.setAttribute('aria-label', '页面切换')
    const items = [['overview', '总览'], ['memory', '识海'], ['identity', '识胎'], ['conservation', '三守恒'], ['turn', '这一轮']]
    nav.innerHTML = items.map(([k, t]) => '<button type="button" data-v04fin-view="' + k + '">' + t + '</button>').join('')
    doc.body.appendChild(nav)
    nav.addEventListener('click', (e) => {
      const b = e.target.closest('[data-v04fin-view]')
      if (!b) return
      if (typeof window.showView === 'function') window.showView(b.dataset.v04finView)
    })
    const sync = () => {
      const on = ($('.mainnav button.on') || {}).dataset ? $('.mainnav button.on').dataset.view : 'overview'
      $$('button', nav).forEach((b) => {
        const active = b.dataset.v04finView === on
        b.classList.toggle('on', active)
        if (active) b.setAttribute('aria-current', 'page')
        else b.removeAttribute('aria-current')
      })
    }
    window.__v04finSyncNav = sync
    sync()
  }

  let cleanBusy = false, cleanAgain = false, cleanTimer = 0
  function wireGlobalActions() {
    if (window.__v04finGlobal) return
    window.__v04finGlobal = true
    doc.addEventListener('click', (e) => {
      const g = e.target && e.target.closest && e.target.closest('[data-v04fin-go]')
      if (g) { e.preventDefault(); if (typeof window.showView === 'function') window.showView(g.dataset.v04finGo) }
    })
    doc.addEventListener('keydown', (e) => {
      if (e.key !== 'Enter') return
      const t = e.target
      if (!t || !t.id) return
      if (t.id === 'search') {
        e.preventDefault(); e.stopPropagation()
        const q = String(t.value || '').trim()
        const ms = document.getElementById('memSearch')
        if (ms) {
          ms.value = q
          try { ms.dispatchEvent(new Event('input', { bubbles: true })) } catch {}
        }
        if (typeof window.showView === 'function') window.showView('memory')
        if (ms && q) setTimeout(() => { try { ms.focus({ preventScroll: true }) } catch {} }, 80)
      } else if (t.id === 'memSearch') {
        e.preventDefault(); e.stopPropagation()
      }
    }, true)
  }

  /* 卡片抽屉：打开时焦点进关闭键，Tab 困在抽屉里，关掉后把焦点还给触发的卡 */
  function wireDrawerFocus() {
    if (window.__v04finDrawerFocus) return
    window.__v04finDrawerFocus = true
    const dr = document.getElementById('drawer')
    if (!dr) return
    let lastTrigger = null
    doc.addEventListener('click', (e) => {
      const t = e.target
      if (!t || !t.closest) return
      if (t.closest('#drawer')) return
      // 任何触发按钮都记：卡/行、离线体检、本人锁、提案箱、租约、看自传……关闭后焦点都还给它
      const c = t.closest('.mcard[data-id],.trow[data-id],button,[href],[role="button"],input,select,textarea,[tabindex]')
      if (c) lastTrigger = c
    }, true)
    let wasOpen = false
    const sync = () => {
      const open = dr.classList.contains('open')
      if (open && !wasOpen) {
        wasOpen = true
        dr.setAttribute('aria-modal', 'true')
        if (!lastTrigger || !lastTrigger.isConnected) {
          const ae = doc.activeElement
          lastTrigger = ae && ae !== doc.body && !dr.contains(ae) ? ae : null
        }
        setTimeout(() => { try { const x = document.getElementById('dClose'); if (x) x.focus({ preventScroll: true }) } catch {} }, 40)
      } else if (!open && wasOpen) {
        wasOpen = false
        dr.removeAttribute('aria-modal')
        if (lastTrigger && lastTrigger.isConnected) { try { lastTrigger.focus({ preventScroll: true }) } catch {} }
        lastTrigger = null
      }
    }
    try { new MutationObserver(sync).observe(dr, { attributes: true, attributeFilter: ['class'] }) } catch {}
    sync()
    doc.addEventListener('keydown', (e) => {
      if (!dr.classList.contains('open')) return
      if (e.key === 'Escape') {
        e.preventDefault(); e.stopPropagation()
        const x = document.getElementById('dClose')
        if (x) x.click()
        else { dr.classList.remove('open'); const m = document.getElementById('mask'); if (m) m.classList.remove('on'); dr.setAttribute('aria-hidden', 'true') }
        return
      }
      if (e.key !== 'Tab') return
      const f = $$('button,[href],input,select,textarea,[tabindex]:not([tabindex="-1"])', dr).filter((x) => !x.disabled && x.getClientRects().length > 0 && getComputedStyle(x).visibility !== 'hidden')
      if (!f.length) { e.preventDefault(); try { dr.focus({ preventScroll: true }) } catch {}; return }
      const first = f[0], last = f[f.length - 1]
      const ae = doc.activeElement
      if (e.shiftKey && (ae === first || ae === dr || !dr.contains(ae))) { e.preventDefault(); last.focus() }
      else if (!e.shiftKey && (ae === last || ae === dr || !dr.contains(ae))) { e.preventDefault(); first.focus() }
    }, true)
  }

  function scheduleClean(delay) {
    if (cleanTimer) return
    cleanTimer = setTimeout(() => { cleanTimer = 0; runClean() }, delay == null ? 120 : delay)
  }
  function runClean() {
    if (cleanBusy) { cleanAgain = true; return }
    cleanBusy = true
    try {
      cleanTopbar(); cleanHero(); cleanOverviewPanels(); cleanPages(); cleanDrawer(); cleanOvDrawer(); cleanDocket(); retintTriad(); applySealGlyphs(); makeCardsFocusable(); wrapToasts(); buildMobileNav()
      if (typeof window.__v04finSyncNav === 'function') window.__v04finSyncNav()
    } catch (e) { try { console.warn('[v04-finish]', e) } catch {} }
    finally {
      cleanBusy = false
      if (cleanAgain) { cleanAgain = false; scheduleClean(120) }
    }
  }

  function observe() {
    if (window.__v04finObs) return
    window.__v04finObs = true
    try {
      const headObs = new MutationObserver(() => { retintAll() })
      headObs.observe(doc.head || doc.documentElement, { childList: true })
      const bodyObs = new MutationObserver(() => scheduleClean(140))
      bodyObs.observe(doc.body, { childList: true, subtree: true })
      window.addEventListener('hashchange', () => scheduleClean(100))
      doc.addEventListener('click', (e) => {
        if (e.target && e.target.closest && e.target.closest('.mainnav button,[data-view],[data-go],[data-lens],#v04finMobnav button')) scheduleClean(90)
      }, true)
      window.addEventListener('load', () => scheduleClean(160))
    } catch {}
  }

  function start() {
    retintAll()
    // 关键：重着色后可能还有样式在 DOMContentLoaded 后才注入；再补一轮
    setTimeout(retintAll, 80)
    wireGlobalActions()
    wireDrawerFocus()
    runClean()
    observe()
    setTimeout(runClean, 400)
    setTimeout(runClean, 1200)
  }

  if (doc.readyState === 'loading') doc.addEventListener('DOMContentLoaded', start, { once: true })
  else start()
})()
