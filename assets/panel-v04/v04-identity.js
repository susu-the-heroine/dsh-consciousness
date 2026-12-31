/* =============================================================================
 * v04-identity.js — v0.4 面板「识胎页」表现层增强
 * 生命线（真心跳 / 如实回退）· 待批公文提案箱 · 本人锁
 *
 * 接入方式
 *   - 只新增本文件；不改 index.html、make/patch 脚本、server、mount、proposals.js、
 *     sea-ui.js；不写 live / 数据根；不碰「硅基生命」。
 *   - 页面脚本末尾加载（proposals.js、sea-ui.js 之后）：
 *         <script src="v04-identity.js"></script>
 *     make-panel-v04.mjs 已按文件名自动追加（与 v04-shell / v04-overview / v04-memory 同批）。
 *   - 本文件自注 <style id="v04id-style">，类名统一 .v04id- 前缀；只操作识胎页
 *     #pageIdentity（以及已有的 #drawer/#dBody 抽屉、body 上的悬浮说明）。
 *   - 不写数据、不发写请求、不新增危险动作：
 *     提案「批准 / 退回」仍走 proposals.js 的 window.__v04PropAct（onclick 原样保留）；
 *     新建提案仍走 window.__v04PropCreate（#propField/#propValue/#propCard/#propRaw 原样保留）。
 *     本人锁点击只打开只读说明抽屉。
 *
 * DOM 落点（现有 v3 胎舱页）
 *   1) 生命线 #v04idLife：插在 #pageIdentity > .page-hero 之后、.glass.atelier 之前。
 *   2) 本人锁 .v04id-lock：
 *        - .atelier-status 第一格「身份」提示行末尾（总览锁）
 *        - .atelier-tray「身份编辑」-> 名字 / 称呼 / 关系 / 边界 四个 .field 的标签旁
 *        - .atelier-tray「目标与项目」-> 目标、项目两组小标题旁
 *      hover / focus 出短说明（#v04idTip），点击开 #drawer/#dBody 只读说明。
 *   3) 待批公文：#propBox（proposals.js 生成）就地改写为 .v04id-docket，
 *      每张提案 .v04id-doc + 印章 .v04id-stamp（待批/已批/退回/失效），
 *      若页面有 .page-foot 则把 #propBox 挪到它之前（v3 胎舱页没有 page-foot，保持在 atelier 后）；
 *      空状态换成人话。
 *
 * 数据契约（只读 window.__V04；全部字段都有缺省回退，不猜、不伪造）
 *   LIFE = V.LIFE || V.life || V.SHITAI.life        （当前后端 fusion-life.js lifeStatus 真值）
 *     { ok, exists,
 *       heartbeat: { at, sea, identityVersion, selfId, memories, dueSelf, wantsOpen },
 *       at, ageMs, fresh, staleMs,
 *       identityVersion, name, selfId, memories, memoriesTotal,
 *       dueSelf, due: { due, why, turnsSinceSelf, lastSelfAt, lastSelfDay, today },
 *       wantsOpen, wantsTotal,
 *       pending: <count> | [{kind, at, why}], pendingItems: [{kind:'self-due'|'want', at, why}],
 *       identityLock: { locked, drift, reason, identityVersion, heartbeatVersion,
 *                       selfIdMatch, name, heartbeatAt, ... },
 *       paths }
 *     - 心跳：heartbeat.at / at / ageMs / fresh / staleMs / identityVersion / selfId
 *     - 自发起念：dueSelf / due.due / due.why（无心跳时也照实显示）
 *     - 念头·想要：wantsOpen / wantsTotal；待办：pending / pendingItems
 *     - 身份锁：identityLock.locked / drift / reason / heartbeatVersion / identityVersion
 *     - 旧约定兼容：{heartbeatLines:[{at,...}], lastAt, stalled, dueSelf, pending:[...]}
 *       —— heartbeatLines 取最后一行当心跳；pending 若为数组按条数；stalled=true 视为不新鲜。
 *     - 回退口径：
 *         * 没有 LIFE / LIFE.ok===false / LIFE.exists===false → 「待生命件接入」，
 *           心跳与自发起念不画假值，改用下面这些现有真值画脉搏线：
 *           身份档版本（V.IDENT.version / V.SHITAI.identity.version）、
 *           当前自述文本与时间（V.SHITAI.self[0].text / at|selfAt）、
 *           提案数量（V.PROPOSALS.total / pending / recent）、
 *           身份字段有无（name/address/relationship/boundaries/goals/projects）。
 *         * LIFE 已接但这个海还没有 heartbeat → 「生命件已接，还没心跳」，
 *           到点自述 / 想头 / 待办仍用 LIFE 真值显示，不冒充在跳。
 *   SHITAI  = V.SHITAI：identity{name,address,relationship,goals,projects,version,updatedAt,tone},
 *             counts{selfVersions,boundaries,goals,projects}, self[{id,text,at|selfAt,basis,...}]
 *   IDENT   = V.IDENT：version,name,role,updated,boundaries,goals,projects,...
 *   PROPOSALS = V.PROPOSALS：pending[], recent[], total；提案字段
 *             {id, at, target:'identity'|'goals'|'projects', diff{}, basis[], status}
 *   sea     = V.sea（只进 data 属性）
 *   提案状态：pending | approved | rejected | expired；未知状态不猜，按「已归档」灰印显示。
 *
 * 只读测试钩子
 *   #v04idLife[data-v04id-life="live|stale|no-beat|missing"][data-v04id-hasbeat][data-v04id-sea]
 *   .v04id-node[data-v04id-node="beat|self|want|last|identity|proposal|fields"]
 *   .v04id-cell[data-v04id-cell="beat|self|want|last"]
 *   .v04id-lock[data-v04id-lock="identity|name|address|relationship|boundaries|goals|projects"]
 *   #v04idTip（悬浮说明）；#drawer.open（本人锁只读说明；dEyebrow = IDENTITY LOCK / 本人锁）
 *   .v04id-docket / .v04id-doc[data-v04id-doc="pending|recent"][data-v04id-status][data-v04id-id]
 *   .v04id-stamp[data-v04id-stamp="pending|approved|rejected|expired|unknown"]
 *   .v04id-draft（#propField/#propValue/#propCard/#propRaw 与 __v04PropCreate 原样保留）
 *   window.__v04idRefresh() / window.__v04idPaint()（只读调试入口）
 *
 * 动效：脉搏线只动 transform / opacity / stroke-dashoffset；
 *       prefers-reduced-motion、?still=1（body.still）下关闭动画。
 * ========================================================================== */
(() => {
  'use strict'

  if (window.__v04IdentityLoaded) return
  window.__v04IdentityLoaded = true

  const doc = document
  const V = window.__V04 || {}
  const $ = (s, r = doc) => r.querySelector(s)
  const $$ = (s, r = doc) => Array.from(r.querySelectorAll(s))
  const directChild = (parent, sel) => Array.from(parent.children || []).find((c) => c.matches && c.matches(sel)) || null
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]))
  const clean = (s) => String(s == null ? '' : s).replace(/\s+/g, ' ').trim()
  const clip = (s, n) => { const t = clean(s); return t.length > n ? t.slice(0, Math.max(0, n - 1)) + '…' : t }
  const num = (v, d = 0) => { const n = Number(v); return Number.isFinite(n) ? n : d }
  const pad2 = (n) => String(n).padStart(2, '0')

  /* ---------------------------------------------------------------------------
   * 时间 / 文本小工具
   * ------------------------------------------------------------------------- */
  const toMs = (v) => {
    if (v instanceof Date) return v.getTime()
    if (typeof v === 'number' && Number.isFinite(v)) return v > 0 && v < 1e11 ? v * 1000 : v
    const s = clean(v)
    if (!s) return NaN
    if (/^\d+$/.test(s)) { const n = Number(s); return n > 0 && n < 1e11 ? n * 1000 : n }
    const t = Date.parse(s)
    return Number.isFinite(t) ? t : NaN
  }
  const fmtFull = (ms) => {
    const d = new Date(ms)
    if (isNaN(d.getTime())) return '—'
    return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} ${pad2(d.getHours())}:${pad2(d.getMinutes())}`
  }
  const fmtShort = (ms) => {
    const d = new Date(ms)
    if (isNaN(d.getTime())) return '—'
    return `${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} ${pad2(d.getHours())}:${pad2(d.getMinutes())}`
  }
  const fmtDay = (ms) => {
    const d = new Date(ms)
    if (isNaN(d.getTime())) return '—'
    return `${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`
  }
  const agoText = (ms) => {
    const s = Math.max(0, Math.round(num(ms, 0) / 1000))
    if (s < 60) return '刚刚'
    const m = Math.floor(s / 60)
    if (m < 60) return m + ' 分钟前'
    const h = Math.floor(m / 60)
    if (h < 24) return h + ' 小时前'
    return Math.floor(h / 24) + ' 天前'
  }

  /* ---------------------------------------------------------------------------
   * 样式（只注入本文件用到的类；前缀 .v04id-）
   * ------------------------------------------------------------------------- */
  const style = doc.createElement('style')
  style.id = 'v04id-style'
  style.textContent = `
  #pageIdentity{
    --v04id-sea:var(--sea-accent,var(--gold,#d9b675));
    --v04id-sea-hi:var(--sea-accent-hi,var(--gold-hi,#f6e3bc));
    --v04id-gold:var(--gold,#d9b675);
    --v04id-gold-hi:var(--gold-hi,#f6e3bc);
    --v04id-gold-dim:var(--gold-dim,#8f7448);
    --v04id-rose:#d99898;
  }

  /* ===== 生命线 ===== */
  .v04id-life{position:relative;margin:0 0 14px;padding:16px 22px 13px;border:1px solid rgba(217,182,117,.2);border-color:color-mix(in srgb,var(--v04id-sea) 22%,rgba(217,182,117,.14));border-radius:20px;background:radial-gradient(120% 100% at 8% 0%,color-mix(in srgb,var(--v04id-sea) 8%,transparent),transparent 54%),linear-gradient(180deg,rgba(15,19,27,.93),rgba(7,10,15,.95));box-shadow:inset 0 1px 0 rgba(255,255,255,.07),0 22px 60px rgba(0,0,0,.38);overflow:hidden}
  .v04id-life::before{content:"";position:absolute;left:6%;right:6%;top:0;height:1px;background:linear-gradient(90deg,transparent,var(--v04id-sea),transparent);opacity:.75;pointer-events:none}
  .v04id-life-head{display:flex;align-items:center;justify-content:space-between;gap:8px 16px;flex-wrap:wrap;margin-bottom:4px}
  .v04id-life-title{display:flex;align-items:center;gap:9px;flex-wrap:wrap;min-width:0}
  .v04id-kicker{display:inline-flex;align-items:center;gap:7px;font-size:8px;letter-spacing:.26em;color:var(--v04id-gold-dim);text-transform:uppercase;white-space:nowrap}
  .v04id-kicker::before{content:"";width:15px;height:1px;background:linear-gradient(90deg,transparent,var(--v04id-gold))}
  .v04id-life-title b{font-family:var(--serif);font-size:19px;font-weight:500;color:#f2e8d4;letter-spacing:.08em;line-height:1.2}
  .v04id-state{display:inline-flex;align-items:center;gap:6px;font-size:9px;letter-spacing:.1em;border-radius:999px;padding:4px 9px;border:1px solid rgba(217,182,117,.26);color:var(--v04id-gold-hi);background:rgba(217,182,117,.06);white-space:nowrap;line-height:1.2}
  .v04id-state i{width:5px;height:5px;border-radius:50%;background:currentColor;box-shadow:0 0 8px currentColor;flex:none}
  .v04id-life[data-v04id-life="live"] .v04id-state{color:var(--v04id-sea);border-color:color-mix(in srgb,var(--v04id-sea) 45%,transparent);background:color-mix(in srgb,var(--v04id-sea) 9%,transparent)}
  .v04id-life[data-v04id-life="stale"] .v04id-state{color:#e6b6ac;border-color:rgba(217,152,152,.4);background:rgba(217,152,152,.08)}
  .v04id-life[data-v04id-life="no-beat"] .v04id-state,.v04id-life[data-v04id-life="missing"] .v04id-state{color:#aaa69b;border-color:rgba(255,255,255,.13);background:rgba(255,255,255,.035)}
  .v04id-life[data-v04id-life="live"] .v04id-state i{animation:v04id-pulse 2.8s ease-in-out infinite}
  .v04id-life-last{font-size:10px;color:#9c9b91;letter-spacing:.03em;display:inline-flex;align-items:center;gap:6px;flex-wrap:wrap;line-height:1.5}
  .v04id-life-last b{font-family:var(--mono);font-weight:400;font-size:10.5px;color:#e6d9c0}
  .v04id-life-last em{font-style:normal;color:#8d8b81}

  .v04id-track{position:relative;min-height:44px;margin:2px 0 0}
  .v04id-pulse{position:absolute;left:0;top:0;width:100%;height:100%;overflow:visible;pointer-events:none}
  .v04id-wire{fill:none;stroke:rgba(217,182,117,.3);stroke:color-mix(in srgb,var(--v04id-sea) 34%,rgba(217,182,117,.16));stroke-width:1.1;stroke-linecap:round;stroke-linejoin:round}
  .v04id-wire-run{fill:none;stroke:var(--v04id-sea);stroke-width:2;stroke-linecap:round;stroke-linejoin:round;opacity:1;filter:drop-shadow(0 0 6px color-mix(in srgb,var(--v04id-sea) 70%,transparent));stroke-dasharray:60 600;animation:v04id-run var(--v04id-dur,5.4s) linear infinite}
  .v04id-life[data-v04id-life="stale"] .v04id-wire-run{stroke:var(--v04id-rose);filter:drop-shadow(0 0 5px rgba(217,152,152,.5))}
  .v04id-life[data-v04id-life="no-beat"] .v04id-wire-run,.v04id-life[data-v04id-life="missing"] .v04id-wire-run{stroke:var(--v04id-gold-dim);filter:none;opacity:.72;animation-duration:9s}
  .v04id-life[data-v04id-life="no-beat"] .v04id-wire,.v04id-life[data-v04id-life="missing"] .v04id-wire{stroke-dasharray:2 5}
  .v04id-nodes{position:relative;z-index:1;display:grid;grid-template-columns:repeat(4,1fr);gap:10px;align-items:start;padding-top:10px}
  .v04id-node{display:flex;flex-direction:column;align-items:center;gap:5px;min-width:0;text-align:center}
  .v04id-dot{display:block;width:10px;height:10px;border-radius:50%;background:#0b0f15;border:1.5px solid var(--v04id-sea);box-shadow:0 0 12px color-mix(in srgb,var(--v04id-sea) 60%,transparent);position:relative;flex:none}
  .v04id-dot::after{content:"";position:absolute;inset:-3px;border-radius:50%;border:1px solid color-mix(in srgb,var(--v04id-sea) 55%,transparent);opacity:0;transform:scale(.6)}
  .v04id-life[data-v04id-life="live"] .v04id-dot::after{animation:v04id-ring 3.2s ease-out infinite;animation-delay:calc(var(--v04id-i,0)*.42s)}
  .v04id-life[data-v04id-life="stale"] .v04id-dot{border-color:var(--v04id-rose);box-shadow:0 0 9px rgba(217,152,152,.45)}
  .v04id-life[data-v04id-life="no-beat"] .v04id-dot,.v04id-life[data-v04id-life="missing"] .v04id-dot{border-color:var(--v04id-gold-dim);box-shadow:none;background:#0a0d12}
  .v04id-node em{font-style:normal;font-family:var(--mono);font-size:8px;line-height:1.5;color:#8d8b81;letter-spacing:.02em;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:100%}
  .v04id-life[data-v04id-life="live"] .v04id-node em,.v04id-life[data-v04id-life="stale"] .v04id-node em{display:none}

  .v04id-cells{display:grid;grid-template-columns:repeat(4,1fr);gap:10px;margin-top:2px;padding-top:10px;border-top:1px dashed rgba(217,182,117,.14)}
  .v04id-cell{min-width:0;padding:0 2px}
  .v04id-cell small{display:flex;align-items:center;gap:5px;font-size:8.5px;letter-spacing:.14em;color:#827d6f;margin-bottom:4px;white-space:nowrap}
  .v04id-cell small::before{content:"";width:3px;height:3px;border-radius:50%;background:var(--v04id-gold-dim);opacity:.85;flex:none}
  .v04id-cell b{display:block;font-family:var(--serif);font-size:15px;font-weight:500;color:#eee3ce;line-height:1.35;letter-spacing:.02em;overflow-wrap:anywhere}
  .v04id-cell span.v04id-sub{display:-webkit-box;font-size:9px;line-height:1.65;color:#908e85;margin-top:4px;overflow-wrap:anywhere;word-break:break-word;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
  .v04id-life-foot{display:flex;align-items:center;justify-content:space-between;gap:6px 18px;flex-wrap:wrap;margin-top:10px;padding-top:9px;border-top:1px solid rgba(255,255,255,.055);font-size:9px;line-height:1.75;color:#807f76;letter-spacing:.02em}
  .v04id-life-foot b{color:#ddd0b6;font-weight:500}
  .v04id-lockstate{display:inline-flex;align-items:center;gap:6px}
  .v04id-lockstate i{width:5px;height:5px;border-radius:50%;display:inline-block;background:var(--v04id-sea);box-shadow:0 0 7px color-mix(in srgb,var(--v04id-sea) 60%,transparent);flex:none}
  .v04id-lockstate[data-state="drift"]{color:#dcb2ab}
  .v04id-lockstate[data-state="drift"] i{background:var(--v04id-rose);box-shadow:0 0 7px rgba(217,152,152,.6)}
  .v04id-lockstate[data-state="unknown"] i{background:#8f8a7e;box-shadow:none}
  .v04id-life-basis{flex:1 1 280px;text-align:right}

  /* ===== 本人锁 ===== */
  .v04id-lock{display:inline-flex;align-items:center;gap:4px;vertical-align:middle;font-family:var(--sans);font-size:8px;line-height:1;letter-spacing:.08em;color:var(--v04id-gold-hi);background:linear-gradient(180deg,rgba(217,182,117,.16),rgba(217,182,117,.05));border:1px solid rgba(217,182,117,.35);border-radius:999px;padding:3px 7px 3px 6px;cursor:pointer;transition:transform .16s ease,border-color .16s ease,box-shadow .16s ease,background .16s ease;user-select:none;white-space:nowrap}
  .v04id-lock svg{display:block;flex:none;opacity:.9}
  .v04id-lock:hover,.v04id-lock:focus-visible{transform:translateY(-1px);border-color:color-mix(in srgb,var(--v04id-sea) 70%,var(--v04id-gold));color:var(--v04id-sea-hi);background:color-mix(in srgb,var(--v04id-sea) 12%,rgba(217,182,117,.05));box-shadow:0 6px 16px rgba(0,0,0,.3),0 0 0 3px color-mix(in srgb,var(--v04id-sea) 8%,transparent);outline:none}
  .v04id-lock:focus-visible{box-shadow:0 0 0 2px color-mix(in srgb,var(--v04id-sea) 55%,transparent)}
  .v04id-fieldlab{display:flex;align-items:center;justify-content:space-between;gap:6px;min-height:16px}
  .v04id-fieldlab > label{margin:0}
  .v04id-fieldlab .v04id-lock{flex:none}
  .v04id-locknote{display:flex;align-items:flex-start;gap:6px;margin:0 0 10px;padding:7px 9px;border:1px dashed rgba(217,182,117,.18);border-radius:9px;background:rgba(217,182,117,.03);font-size:8.5px;line-height:1.7;color:#a39c8c;letter-spacing:.02em}
  .v04id-locknote svg{flex:none;margin-top:2px;color:var(--v04id-gold)}
  .v04id-minihead{display:flex;align-items:center;justify-content:space-between;gap:6px;margin:8px 0 5px}
  .v04id-minihead > span{font-size:8px;letter-spacing:.2em;color:#8c8472;text-transform:uppercase;display:flex;align-items:center;gap:6px}
  .v04id-minihead > span::before{content:"";width:10px;height:1px;background:var(--v04id-gold-dim)}
  .v04id-empty-inline{font-size:9px;line-height:1.75;color:#7c7a72;border:1px dashed rgba(255,255,255,.08);border-radius:8px;padding:7px 9px;flex:1 0 100%}
  .v04id-goallist .v04id-empty-inline{padding-left:9px}
  .v04id-goallist .v04id-empty-inline::before{display:none}
  .v04id-goallist{margin-top:0!important}
  .v04id-projchips{margin-top:0!important}
  .astat .hintline .v04id-lock{margin-left:2px;vertical-align:1px}

  .v04id-tip{position:fixed;left:0;top:0;z-index:230;max-width:min(280px,calc(100vw - 20px));padding:9px 11px;border-radius:10px;border:1px solid color-mix(in srgb,var(--sea-accent,#d9b675) 42%,rgba(217,182,117,.3));background:linear-gradient(180deg,rgba(15,19,27,.98),rgba(8,11,16,.98));color:#eadfc9;font-size:10.5px;line-height:1.75;letter-spacing:.02em;box-shadow:0 16px 40px rgba(0,0,0,.55);opacity:0;transform:translateY(5px);transition:opacity .16s ease,transform .16s ease;pointer-events:none}
  .v04id-tip.on{opacity:1;transform:none}

  /* ===== 待批公文 ===== */
  .v04id-docket{margin-top:16px;padding:20px 22px 16px;border-color:rgba(217,182,117,.2);border-color:color-mix(in srgb,var(--v04id-sea) 22%,rgba(217,182,117,.16));background:radial-gradient(120% 90% at 6% 0%,color-mix(in srgb,var(--v04id-sea) 7%,transparent),transparent 46%),radial-gradient(100% 100% at 100% 100%,rgba(74,62,42,.14),transparent 55%),linear-gradient(180deg,rgba(15,19,27,.92),rgba(7,10,15,.95))}
  .v04id-docket-head{display:flex;align-items:center;justify-content:space-between;gap:8px 14px;flex-wrap:wrap}
  .v04id-docket-title{font-family:var(--serif);font-size:21px;font-weight:500;color:#f2e8d4;margin:0;display:flex;align-items:center;gap:8px;flex-wrap:wrap;letter-spacing:.02em;line-height:1.35}
  .v04id-docket-title small{font-family:var(--sans);font-size:8px;letter-spacing:.2em;color:var(--v04id-gold-dim);font-weight:400}
  .v04id-docket-tag{font-family:var(--sans);font-size:8px;letter-spacing:.14em;color:var(--v04id-sea-hi);border:1px solid color-mix(in srgb,var(--v04id-sea) 36%,transparent);border-radius:999px;padding:3px 8px;background:color-mix(in srgb,var(--v04id-sea) 8%,transparent);white-space:nowrap}
  .v04id-docket-head .chip{color:#c9bda3;border-color:rgba(217,182,117,.2);background:rgba(217,182,117,.04)}
  .v04id-docket-sub{margin:7px 0 0;font-size:10px;line-height:1.8;color:#8e8c82;letter-spacing:.02em}
  .v04id-docket-meta{display:flex;flex-wrap:wrap;align-items:center;gap:4px 0;margin:10px 0 2px;padding:8px 12px;border:1px solid rgba(217,182,117,.13);border-radius:10px;background:rgba(4,7,11,.35);font-size:9.5px;color:#8a8880;letter-spacing:.04em}
  .v04id-docket-meta span{display:inline-flex;align-items:center}
  .v04id-docket-meta span+span::before{content:"·";color:rgba(217,182,117,.4);margin:0 9px;font-family:var(--mono)}
  .v04id-docket-meta b{font-family:var(--mono);font-weight:400;color:#e6d8bd;margin:0 2px}
  .v04id-docket-empty{margin:12px 0 4px;padding:15px 16px;border:1px dashed rgba(217,182,117,.2);border-radius:12px;background:linear-gradient(180deg,rgba(255,255,255,.02),rgba(255,255,255,.005));font-size:11px;line-height:1.85;color:#9a998f}
  .v04id-docket-empty b{display:block;font-family:var(--serif);font-size:15px;font-weight:500;color:#e8dfcd;margin-bottom:3px;letter-spacing:.02em}
  .v04id-docket-empty span{display:block}

  .v04id-doc{position:relative;margin:10px 0 0;padding:13px 15px 12px 17px;border:1px solid rgba(217,182,117,.18);border-color:color-mix(in srgb,var(--v04id-sea) 24%,rgba(217,182,117,.16));border-radius:6px 13px 13px 6px;background:radial-gradient(120% 120% at 0% 0%,color-mix(in srgb,var(--v04id-sea) 7%,transparent),transparent 55%),linear-gradient(180deg,rgba(17,21,29,.9),rgba(8,11,16,.93));box-shadow:inset 0 1px 0 rgba(255,255,255,.035),0 10px 26px rgba(0,0,0,.22);transition:border-color .2s ease,box-shadow .2s ease}
  .v04id-doc::before{content:"";position:absolute;left:0;top:10px;bottom:10px;width:2px;border-radius:2px;background:linear-gradient(180deg,var(--v04id-sea),transparent);opacity:.85;pointer-events:none}
  .v04id-doc:hover{border-color:color-mix(in srgb,var(--v04id-sea) 42%,rgba(217,182,117,.2))}
  .v04id-doc[data-v04id-doc="recent"]{background:linear-gradient(180deg,rgba(13,17,24,.8),rgba(8,11,16,.88));border-color:rgba(217,182,117,.12);box-shadow:none}
  .v04id-doc[data-v04id-doc="recent"]::before{opacity:.42}
  .v04id-doc-head{display:flex;align-items:center;gap:7px;flex-wrap:wrap;margin-bottom:8px;padding-bottom:8px;border-bottom:1px solid rgba(217,182,117,.12)}
  .v04id-doc-kicker{font-size:7.5px;letter-spacing:.2em;color:var(--v04id-gold-dim);border:1px solid rgba(217,182,117,.18);border-radius:4px;padding:2px 5px;white-space:nowrap}
  .v04id-doc-no{font-family:var(--mono);font-size:11px;font-weight:500;color:#efe2c7;letter-spacing:.02em;overflow-wrap:anywhere}
  .v04id-doc-head .chip{font-size:8.5px;padding:3px 7px;color:#c9bda3;border-color:rgba(217,182,117,.2);background:rgba(217,182,117,.04)}
  .v04id-doc-head .v04id-chip-target{color:var(--v04id-sea-hi);border-color:color-mix(in srgb,var(--v04id-sea) 35%,transparent)}
  .v04id-doc-diff,.v04id-doc-basis{font-size:11px;line-height:1.8;color:#c9c5b9;overflow-wrap:anywhere;margin-top:4px}
  .v04id-doc-basis{font-size:10px;color:#918f86}
  .v04id-doc-label{display:inline-block;font-size:8px;letter-spacing:.16em;color:var(--v04id-gold-dim);border:1px solid rgba(217,182,117,.16);border-radius:4px;padding:1px 5px;margin-right:6px;vertical-align:1px;white-space:nowrap}
  .v04id-doc-acts{display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin-top:11px;padding-top:10px;border-top:1px dashed rgba(217,182,117,.14)}
  .v04id-actnote{font-size:8.5px;color:#7f7d74;line-height:1.6;letter-spacing:.02em;margin-left:2px}
  .v04id-btn{font-family:inherit;font-size:10.5px;letter-spacing:.04em;border-radius:9px;padding:8px 13px;cursor:pointer;border:1px solid rgba(217,182,117,.24);background:rgba(255,255,255,.025);color:#cfc9bb;transition:transform .16s ease,box-shadow .2s ease,border-color .16s ease,background .16s ease}
  .v04id-btn:hover{transform:translateY(-1px)}
  .v04id-btn--reject:hover{border-color:rgba(217,152,152,.6);color:#f0c9c2;background:rgba(217,152,152,.06)}
  .v04id-btn--approve{color:#1a1206!important;font-weight:600;border:0;background:linear-gradient(135deg,var(--v04id-sea-hi,var(--gold-hi,#f6e3bc)) 0%,var(--v04id-sea,var(--gold,#d9b675)) 62%,color-mix(in srgb,var(--v04id-sea,var(--gold)) 72%,#7a5621) 100%);box-shadow:0 8px 22px color-mix(in srgb,var(--v04id-sea,var(--gold)) 22%,transparent),inset 0 1px 0 rgba(255,255,255,.5)}
  .v04id-btn--approve:hover{box-shadow:0 12px 28px color-mix(in srgb,var(--v04id-sea,var(--gold)) 30%,transparent),inset 0 1px 0 rgba(255,255,255,.6)}
  .v04id-stamp{display:inline-flex;flex-direction:column;align-items:center;justify-content:center;gap:2px;flex:none;margin-left:auto;min-width:62px;padding:6px 9px 5px;border-radius:12px 11px 13px 10px / 11px 13px 10px 12px;font-family:var(--serif);font-size:16px;letter-spacing:.14em;line-height:1.05;transform:rotate(-4deg);user-select:none;pointer-events:none;position:relative;text-align:center}
  .v04id-stamp::before{content:"";position:absolute;inset:4px;border:1px solid currentColor;border-radius:inherit;opacity:.42;pointer-events:none}
  .v04id-stamp small{font-family:var(--mono);font-size:6px;letter-spacing:.16em;opacity:.78;font-weight:400}
  .v04id-stamp--pending{color:#ffe6d8;border:1px solid #f0b5a3;background:radial-gradient(circle at 32% 26%,#eba88f 0%,#ca6c56 42%,#903c2f 74%,#5e241b 100%);box-shadow:inset 0 1px 1px rgba(255,255,255,.42),inset 0 0 0 2px rgba(80,25,18,.35),inset 0 0 0 3px rgba(255,222,205,.24),0 8px 18px rgba(0,0,0,.42),0 0 22px rgba(201,106,85,.22);text-shadow:0 1px 0 rgba(70,20,14,.5)}
  .v04id-stamp--approved{color:#2b1c08;border:1px solid #f3dcae;background:radial-gradient(circle at 32% 26%,#fff3d6 0%,#f1d49d 34%,#d0a45e 68%,#9c6f33 100%);box-shadow:inset 0 1px 1px rgba(255,255,255,.72),inset 0 0 0 2px rgba(120,80,25,.32),inset 0 0 0 3px rgba(255,246,224,.42),0 8px 18px rgba(0,0,0,.38),0 0 20px color-mix(in srgb,var(--v04id-sea,var(--gold)) 22%,transparent);text-shadow:0 1px 0 rgba(255,255,255,.5)}
  .v04id-stamp--rejected{color:#e6c3bd;border:1px dashed #b98888;background:radial-gradient(circle at 32% 26%,rgba(128,68,64,.6),rgba(54,28,28,.68));box-shadow:inset 0 0 0 2px rgba(0,0,0,.22),0 6px 14px rgba(0,0,0,.3)}
  .v04id-stamp--expired{color:#9d9a90;border:1px dashed #77746b;background:rgba(40,40,38,.5);box-shadow:none}
  .v04id-recent-label{display:flex;align-items:center;gap:9px;margin:16px 0 2px;font-size:8.5px;letter-spacing:.2em;color:var(--v04id-gold-dim);text-transform:uppercase}
  .v04id-recent-label::after{content:"";flex:1;height:1px;background:linear-gradient(90deg,rgba(217,182,117,.22),transparent)}

  .v04id-draft{margin-top:14px;padding-top:12px;border-top:1px dashed rgba(217,182,117,.18);display:flex;flex-wrap:wrap;align-items:center;gap:8px}
  .v04id-draft-title{flex:0 0 100%;font-size:10.5px;color:#b3ada0;letter-spacing:.04em;margin-bottom:1px}
  .v04id-draft-title::before{content:"＋";color:var(--v04id-sea-hi);margin-right:5px;font-family:var(--mono)}
  .v04id-input{height:36px;flex:1 1 150px;min-width:96px;background:rgba(4,7,11,.6);border:1px solid rgba(217,182,117,.2);border-radius:9px;color:#e9e3d6;font-size:10.5px;padding:0 10px;outline:0;transition:border-color .16s ease,box-shadow .16s ease}
  .v04id-input::placeholder{color:#737067}
  .v04id-input:focus{border-color:color-mix(in srgb,var(--v04id-sea) 70%,var(--v04id-gold));box-shadow:0 0 0 3px color-mix(in srgb,var(--v04id-sea) 10%,transparent)}
  .v04id-input--field{flex:1.4 1 170px}
  .v04id-input--value{flex:1.2 1 150px}
  .v04id-input--card{flex:0 1 110px}
  .v04id-input--raw{flex:0.9 1 150px}
  .v04id-btn--draft{flex:0 0 auto;color:#1a1206!important;font-weight:600;border:0;background:linear-gradient(135deg,var(--v04id-sea-hi,var(--gold-hi,#f6e3bc)),var(--v04id-sea,var(--gold,#d9b675)));box-shadow:0 8px 22px color-mix(in srgb,var(--v04id-sea,var(--gold)) 20%,transparent)}

  /* ===== 动效（只动 transform / opacity / stroke-dashoffset） ===== */
  @keyframes v04id-run{from{stroke-dashoffset:var(--v04id-len,660px)}to{stroke-dashoffset:0}}
  @keyframes v04id-ring{0%{transform:scale(.6);opacity:.85}70%{transform:scale(2.1);opacity:0}100%{transform:scale(2.1);opacity:0}}
  @keyframes v04id-pulse{0%,100%{transform:scale(.8);opacity:.55}50%{transform:scale(1.15);opacity:1}}

  @media (max-width:760px){
    .v04id-life{padding:14px 14px 12px}
    .v04id-life-title b{font-size:17px}
    .v04id-life-last{font-size:9px}
    .v04id-nodes{gap:4px}
    .v04id-node em{font-size:7px;white-space:normal;line-height:1.35}
    .v04id-cells{grid-template-columns:1fr 1fr;gap:10px 12px}
    .v04id-cell small{letter-spacing:.08em}
    .v04id-life-basis{text-align:left}
    .v04id-docket{padding:16px 14px 14px}
    .v04id-docket-title{font-size:19px}
    .v04id-doc{padding:12px 12px 11px 14px}
    .v04id-doc-head{gap:6px}
    .v04id-stamp{min-width:54px;font-size:14px;padding:5px 7px 4px}
    .v04id-draft-title{font-size:10px}
    .v04id-input{flex:1 1 100%}
    .v04id-input--card,.v04id-input--raw{flex:1 1 45%}
    .v04id-btn--draft{flex:1 1 100%}
    .v04id-locknote{font-size:8px}
  }
  @media (prefers-reduced-motion:reduce){
    .v04id-wire-run{display:none}
    .v04id-dot::after,.v04id-state i{animation:none!important;opacity:0}
    .v04id-doc,.v04id-btn,.v04id-lock,.v04id-tip,.v04id-life *{transition:none!important}
  }
  body.still .v04id-wire-run{display:none}
  body.still .v04id-dot::after,body.still .v04id-state i{animation:none!important;opacity:0}
  `
  if (!doc.getElementById('v04id-style')) doc.head.appendChild(style)

  /* ---------------------------------------------------------------------------
   * 生命线数据归一：LIFE 真值 / 旧约定 / 缺失回退
   * ------------------------------------------------------------------------- */
  function normalizeLife() {
    const L = V && (V.LIFE || V.life || (V.SHITAI && V.SHITAI.life))
    const empty = {
      present: false, real: false, hasBeat: false, fresh: false, atMs: NaN, ageMs: null,
      staleMs: 5 * 60 * 1000, dueSelf: null, dueWhy: '', wantsOpen: null, wantsTotal: null,
      pendingCount: 0, pendingItems: [], pendingWhys: [], lock: null, error: '', raw: null,
      memories: null, selfId: null,
    }
    if (!L || typeof L !== 'object') return empty
    const hbObj = L.heartbeat && typeof L.heartbeat === 'object' ? L.heartbeat : null
    let hb = hbObj
    if (!hb && Array.isArray(L.heartbeatLines) && L.heartbeatLines.length) {
      const last = L.heartbeatLines[L.heartbeatLines.length - 1]
      if (last && typeof last === 'object') hb = last
    }
    const atMs = toMs((hb && (hb.at || hb.time)) || L.at || L.lastAt || null)
    const hasBeat = Number.isFinite(atMs)
    let ageMs = null
    if (L.ageMs != null && Number.isFinite(Number(L.ageMs))) ageMs = Math.max(0, Number(L.ageMs))
    else if (hasBeat) ageMs = Math.max(0, Date.now() - atMs)
    const staleRaw = Number(L.staleMs)
    const staleMs = Number.isFinite(staleRaw) && staleRaw > 0 ? staleRaw : 5 * 60 * 1000
    let fresh = null
    if (typeof L.fresh === 'boolean') fresh = L.fresh
    else if (typeof L.stalled === 'boolean') fresh = !L.stalled
    else if (ageMs != null) fresh = ageMs <= staleMs
    if (fresh === null) fresh = hasBeat
    const ok = L.ok !== false
    const exists = L.exists === undefined ? true : L.exists !== false
    const real = !!(ok && exists)

    let pendingItems = []
    if (Array.isArray(L.pendingItems)) pendingItems = L.pendingItems
    else if (Array.isArray(L.pending)) pendingItems = L.pending
    let pendingCount = pendingItems.length
    if (!Array.isArray(L.pending) && L.pending != null && Number.isFinite(Number(L.pending))) pendingCount = Math.max(0, Number(L.pending))
    const pendingWhys = []
    for (const it of pendingItems) {
      const w = clean(it && it.why)
      if (w && !pendingWhys.includes(w)) pendingWhys.push(w)
    }

    let dueSelf = null
    let dueWhy = ''
    if (L.due && typeof L.due === 'object') {
      if (typeof L.due.due === 'boolean') dueSelf = L.due.due
      dueWhy = clean(L.due.why || '')
    }
    if (typeof L.dueSelf === 'boolean') dueSelf = L.dueSelf
    else if (typeof L.due === 'boolean') dueSelf = L.due

    const wantsOpen = L.wantsOpen != null && Number.isFinite(Number(L.wantsOpen)) ? Math.max(0, Number(L.wantsOpen)) : null
    const wantsTotal = L.wantsTotal != null && Number.isFinite(Number(L.wantsTotal)) ? Math.max(0, Number(L.wantsTotal)) : null
    const lock = L.identityLock && typeof L.identityLock === 'object' ? L.identityLock : null
    const memoriesRaw = L.memories != null ? L.memories : (hb && hb.memories)
    const memories = memoriesRaw != null && Number.isFinite(Number(memoriesRaw)) ? Math.max(0, Number(memoriesRaw)) : null
    const selfIdRaw = L.selfId != null ? L.selfId : (hb && hb.selfId)
    const selfId = selfIdRaw != null && String(selfIdRaw) ? String(selfIdRaw) : null

    return {
      present: true, real, ok, exists, hasBeat, fresh, atMs, ageMs, staleMs,
      dueSelf, dueWhy, wantsOpen, wantsTotal, pendingCount, pendingItems, pendingWhys,
      lock, error: clean(L.error || ''), raw: L, memories, selfId,
    }
  }

  /* ---------------------------------------------------------------------------
   * 页面现有真值（IDENT / SHITAI / PROPOSALS / sea）
   * ------------------------------------------------------------------------- */
  function readPageFacts() {
    const S = (V && V.SHITAI) || {}
    const sid = S.identity || {}
    const counts = S.counts || {}
    const ID = (V && V.IDENT) || {}
    const selfs = Array.isArray(S.self) ? S.self : []
    const cur = selfs[0] || null
    const selfText = clean(cur && cur.text)
    const selfAtMs = toMs(cur && (cur.at || cur.selfAt))
    const selfTotal = Math.max(num(counts.selfVersions, 0), selfs.length)
    const idVerText = /^v/i.test(String(ID.version || '')) ? String(ID.version) : ('v' + num(sid.version != null ? sid.version : ID.version, 1))
    const idUpdatedMs = toMs(sid.updatedAt || ID.updated)
    const name = clean(sid.name || ID.name)
    const address = clean(sid.address || (sid.tone && typeof sid.tone === 'object' ? sid.tone.address : ''))
    const relationship = clean(sid.relationship)
    const boundaries = Math.max(num(counts.boundaries, 0), num(ID.boundaries, 0))
    const goals = (Array.isArray(sid.goals) && sid.goals.length ? sid.goals : (Array.isArray(ID.goals) ? ID.goals : [])).map(clean).filter(Boolean)
    const projects = (Array.isArray(sid.projects) && sid.projects.length ? sid.projects : (Array.isArray(ID.projects) ? ID.projects : [])).map(clean).filter(Boolean)
    const written = (s) => { const t = clean(s); return !!t && t !== '未写' && t !== '关系未写' && t !== '—' && t !== '-' }
    const fields = [
      { key: 'name', label: '名字', ok: written(name) },
      { key: 'address', label: '称呼', ok: written(address) },
      { key: 'relationship', label: '关系', ok: written(relationship) },
      { key: 'boundaries', label: '边界', ok: boundaries > 0 },
      { key: 'goals', label: '目标', ok: goals.length > 0 },
      { key: 'projects', label: '项目', ok: projects.length > 0 },
    ]
    const filled = fields.filter((f) => f.ok).length
    const prop = (V && V.PROPOSALS) || {}
    const pendingProps = Array.isArray(prop.pending) ? prop.pending : []
    const recentProps = Array.isArray(prop.recent) ? prop.recent : []
    const propTotal = num(prop.total, pendingProps.length + recentProps.length)
    const sea = clean((V && V.sea) || 'main')
    return { sid, counts, ID, selfs, cur, selfText, selfAtMs, selfTotal, idVerText, idUpdatedMs, name, address, relationship, boundaries, goals, projects, written, fields, filled, pendingProps, recentProps, propTotal, sea }
  }

  /* ---------------------------------------------------------------------------
   * 生命线：状态 / 文案 / SVG 脉搏线
   * ------------------------------------------------------------------------- */
  function lockSummary(lock, F) {
    if (!lock || typeof lock !== 'object') return { state: 'unknown', text: '身份锁：生命件没给（未记）', title: 'LIFE.identityLock 缺省' }
    if (lock.ok === false) return { state: 'unknown', text: '身份锁：读不出（' + clean(lock.error || 'error') + '）', title: clean(lock.error || 'error') }
    const idv = lock.identityVersion != null ? 'v' + lock.identityVersion : F.idVerText
    const hbv = lock.heartbeatVersion != null ? 'v' + lock.heartbeatVersion : '?'
    if (lock.locked) {
      const extra = lock.selfIdMatch === false ? ' · 自述 id 不一致（只报，不改）' : ''
      return { state: 'locked', text: '身份锁：已锁在 ' + idv + ' · 心跳与当前身份档一致', title: '心跳版本 ' + hbv + ' / 当前 ' + idv + ' · ' + (clean(lock.reason) || '版本一致') + extra }
    }
    if (lock.drift) return { state: 'drift', text: '身份锁：漂移 —— 心跳 ' + hbv + ' / 当前 ' + idv, title: clean(lock.reason) || ('心跳版本 ' + hbv + ' 与当前身份档 ' + idv + ' 不一致') }
    return { state: 'unknown', text: '身份锁：' + (clean(lock.reason) || '未锁'), title: clean(lock.reason) || '未锁' }
  }

  function buildLifeHtml() {
    const life = normalizeLife()
    const F = readPageFacts()
    const staleMin = Math.max(1, Math.round(life.staleMs / 60000))
    const dueKnown = life.real && typeof life.dueSelf === 'boolean'
    const dueSelf = dueKnown ? life.dueSelf : null
    const dueWhy = clean(life.dueWhy)
    const pWhyText = life.pendingWhys.length ? clip(life.pendingWhys.join('；'), 46) : ''
    const hasSelfDuePending = (life.pendingItems || []).some((it) => it && it.kind === 'self-due')

    let state = 'missing'
    let stateText = '待生命件接入'
    let stateTitle = '没读到生命件：心跳 / 自发起念待接入'
    let lastHtml = '上次跳动 <b>—</b><em>· 待生命件接入</em>'
    let heartVal = '还没接'
    let heartSub = '心跳 / 自发起念：待生命件接入'
    let lastVal = '—'
    let lastSub = '待生命件接入（identity-life 还没 tick）'

    if (life.hasBeat) {
      const fresh = life.fresh !== false
      state = fresh ? 'live' : 'stale'
      stateText = fresh ? '在运行' : '心跳超时'
      const ago = agoText(life.ageMs)
      stateTitle = fresh
        ? `心跳新鲜：${fmtFull(life.atMs)}（${ago}，阈值 ${staleMin} 分钟）`
        : `超过 ${staleMin} 分钟没跳：最近一次 ${fmtFull(life.atMs)}（${ago}）`
      lastHtml = `上次跳动 <b>${esc(fmtFull(life.atMs))}</b><em>· ${esc(ago)}</em>`
      heartVal = fresh ? '在跳' : '超时'
      heartSub = fresh ? `心跳新鲜 · 阈值 ${staleMin} 分钟` : `超过 ${staleMin} 分钟没跳 · 不装正常`
      lastVal = ago
      lastSub = `阈值 ${staleMin} 分钟 · ${fresh ? '心跳新鲜' : '心跳超时'}`
    } else if (life.real) {
      state = 'no-beat'
      stateText = '还没心跳'
      stateTitle = '生命件已接，但还没有心跳行（identity-life 还没 tick）'
      lastHtml = '上次跳动 <b>—</b><em>· 生命件已接，还没心跳</em>'
      heartVal = '还没跳'
      heartSub = '生命件已接，还没心跳'
      lastVal = '—'
      lastSub = '生命件已接，还没心跳'
    } else if (life.error) {
      stateTitle = '生命件读数不可用：' + life.error
    }

    // 自述：真值（V.SHITAI.self[0].text / at|selfAt）
    let selfVal = '还没有自述'
    let selfSub = '还没有自述；到点会写第一条'
    let selfTitle = ''
    if (F.selfTotal > 0 && F.selfText) {
      selfTitle = `现行自述：${F.selfText}${F.selfAtMs ? ' · ' + fmtFull(F.selfAtMs) : ''}`
      if (life.real && dueSelf === true) {
        selfVal = dueWhy || '到点待写'
        selfSub = `到点待写 · 现行第 ${F.selfTotal} 版${F.selfAtMs ? ' · ' + fmtShort(F.selfAtMs) : ''}`
      } else {
        selfVal = `现行第 ${F.selfTotal} 版`
        selfSub = `“${clip(F.selfText, 34)}” · ${F.selfAtMs ? fmtShort(F.selfAtMs) : '时间未记'}`
      }
    } else if (life.real && dueSelf === true) {
      selfSub = `到点：${dueWhy || '还没有一条'}，等它自己写`
    }

    // 念头 / 想要：LIFE 真值；没接就如实说没接
    let wantVal = '还没接'
    let wantSub = '想头 / 待办没读到；不拿提案数冒充想法'
    let wantTitle = 'want 读数：待生命件接入'
    if (life.real) {
      const w = life.wantsOpen
      const wt = life.wantsTotal
      if (w == null) wantVal = '想头未记'
      else if (w > 0) wantVal = `${w} 条想头`
      else if (wt != null && wt > 0) wantVal = '想头都了了'
      else wantVal = '0 条想头'
      const parts = []
      if (life.pendingCount > 0) parts.push(`待办 ${life.pendingCount} 条${pWhyText ? '：' + pWhyText : ''}`)
      else parts.push('待办 0 条')
      if (dueSelf === true) parts.push(hasSelfDuePending ? '自发起念到点（在待办）' : ('自发起念到点' + (dueWhy ? '（' + dueWhy + '）' : '')))
      else if (dueSelf === false) parts.push('自发起念未到点')
      else parts.push('自发起念未记')
      if (w === 0 && wt === 0) parts.push('想头清单还没写')
      wantSub = parts.join(' · ')
      wantTitle = `想头未了 ${w == null ? '未记' : w} 条${wt != null ? ' / 共 ' + wt + ' 条' : ''} · 待办 ${life.pendingCount} 条${life.pendingWhys.length ? '（' + life.pendingWhys.join('；') + '）' : ''} · 自发起念${dueSelf === true ? '到点' : dueSelf === false ? '未到点' : '未记'}`
    }

    // 脉搏线节点：有真心跳 → 心跳/自述/念头/上次跳动；否则用现有真值（身份档/自述/提案/身份字段）
    let nodes
    if (life.hasBeat) {
      const ago = agoText(life.ageMs)
      const selfIdBit = life.selfId ? ' · 自述 id ' + life.selfId : ''
      nodes = [
        { key: 'beat', cap: '', tip: `心跳：${fmtFull(life.atMs)} · ${ago}${life.fresh === false ? ' · 超时' : ' · 新鲜'}（阈值 ${staleMin} 分钟）${selfIdBit}` },
        { key: 'self', cap: '', tip: `自述：现行第 ${F.selfTotal} 版${F.selfAtMs ? ' · ' + fmtFull(F.selfAtMs) : ''}${F.selfText ? ' · “' + clip(F.selfText, 40) + '”' : ''}${dueSelf === true ? ' · 到点：' + (dueWhy || '待写') : ''}` },
        { key: 'want', cap: '', tip: `念头 / 想要：${life.wantsOpen == null ? '想头未记' : life.wantsOpen + ' 条未了'} · 待办 ${life.pendingCount} 条${pWhyText ? '（' + pWhyText + '）' : ''}` },
        { key: 'last', cap: '', tip: `上次跳动：${fmtFull(life.atMs)} · ${ago}` },
      ]
    } else {
      const fieldTip = F.fields.map((f) => f.label + (f.ok ? '✓' : '—')).join(' ')
      nodes = [
        { key: 'identity', cap: `身份档 ${F.idVerText}`, tip: `身份档：${F.idVerText}${F.idUpdatedMs ? ' · 最近更新 ' + fmtShort(F.idUpdatedMs) : ''}` },
        { key: 'self', cap: `自述 ${F.selfAtMs ? fmtDay(F.selfAtMs) : (F.selfTotal ? F.selfTotal + ' 版' : '未写')}`, tip: `自述：${F.selfTotal ? '现行第 ' + F.selfTotal + ' 版' : '未写'}${F.selfAtMs ? ' · ' + fmtFull(F.selfAtMs) : ''}${F.selfText ? ' · “' + clip(F.selfText, 40) + '”' : ''}` },
        { key: 'proposal', cap: `提案 ${F.propTotal} 份`, tip: `提案：共 ${F.propTotal} 份 · 待批 ${F.pendingProps.length} 份 · 已归档 ${F.recentProps.length} 份` },
        { key: 'fields', cap: `身份字段 ${F.filled}/6`, tip: `身份字段 ${F.filled}/6 已写：${fieldTip}` },
      ]
    }

    // 页脚：真心跳 → 身份锁 + 本人锁；回退 → 明说不是心跳 + 用到的真值
    let footHtml
    if (life.real) {
      const ls = lockSummary(life.lock, F)
      let basis
      if (state === 'no-beat') {
        basis = `这条线先用现有真值（身份档 ${F.idVerText} · 自述 ${F.selfTotal} 版 · 提案 ${F.propTotal} 份 · 身份字段 ${F.filled}/6）画，不画假跳动；心跳来了就换真跳动`
      } else {
        basis = `身份字段 <b>${F.filled}/6</b> 已写${life.memories != null ? ` · 记忆 ${life.memories} 卡` : ''} · 名字/称呼/关系/边界/目标/项目归本人锁`
      }
      footHtml = `<span class="v04id-lockstate" data-state="${esc(ls.state)}" title="${esc(ls.title)}"><i></i>${esc(ls.text)}</span><span class="v04id-life-basis">${basis}</span>`
    } else {
      footHtml = `<span>心跳 / 自发起念：待生命件接入</span><span class="v04id-life-basis">这条线不是心跳：先用现有真值（身份档 ${esc(F.idVerText)} · 自述 ${F.selfTotal} 版 · 提案 ${F.propTotal} 份 · 身份字段 ${F.filled}/6）画，不画假跳动。</span>`
    }

    const nodeHtml = (n, i) => `<span class="v04id-node" data-v04id-node="${esc(n.key)}" title="${esc(n.tip)}"><i class="v04id-dot" style="--v04id-i:${i}"></i>${n.cap ? `<em>${esc(n.cap)}</em>` : ''}</span>`
    const cellHtml = (key, label, val, sub, title) => `<div class="v04id-cell" data-v04id-cell="${key}"><small>${esc(label)}</small><b>${esc(val)}</b><span class="v04id-sub"${title ? ` title="${esc(title)}"` : ''}>${esc(sub)}</span></div>`

    return `<section class="v04id-life" id="v04idLife" aria-label="识胎生命线" data-v04id-life="${state}" data-v04id-hasbeat="${life.hasBeat ? '1' : '0'}" data-v04id-sea="${esc(F.sea)}">
      <div class="v04id-life-head">
        <div class="v04id-life-title"><span class="v04id-kicker">识胎</span><b>生命线</b><span class="v04id-state" title="${esc(stateTitle)}"><i></i>${esc(stateText)}</span></div>
        <span class="v04id-life-last">${lastHtml}</span>
      </div>
      <div class="v04id-track">
        <svg class="v04id-pulse" aria-hidden="true" focusable="false"><path class="v04id-wire"></path><path class="v04id-wire-run"></path></svg>
        <div class="v04id-nodes">${nodes.map(nodeHtml).join('')}</div>
      </div>
      <div class="v04id-cells">
        ${cellHtml('beat', '心跳', heartVal, heartSub)}
        ${cellHtml('self', '自述', selfVal, selfSub, selfTitle)}
        ${cellHtml('want', '念头 / 想要', wantVal, wantSub, wantTitle)}
        ${cellHtml('last', '上次跳动', lastVal, lastSub)}
      </div>
      <div class="v04id-life-foot">${footHtml}</div>
    </section>`
  }

  /* 画 SVG 脉搏线：节点 x 坐标从真实 DOM 量出来；连线穿过 4 个节点，中间一段心电图。 */
  let paintRaf = 0
  function paintPulse() {
    if (paintRaf) { cancelAnimationFrame(paintRaf); paintRaf = 0 }
    const life = $('#v04idLife')
    if (!life) return
    const track = $('.v04id-track', life)
    const svg = track && $('.v04id-pulse', track)
    if (!track || !svg) return
    const tw = track.clientWidth
    const th = track.clientHeight
    if (tw < 60 || th < 8) return
    const dots = $$('.v04id-dot', track)
    if (dots.length !== 4) return
    const tr = track.getBoundingClientRect()
    const centers = dots.map((d) => { const r = d.getBoundingClientRect(); return { x: r.left + r.width / 2 - tr.left, y: r.top + r.height / 2 - tr.top } })
    if (centers.some((c) => !Number.isFinite(c.x) || c.x <= 0 || !Number.isFinite(c.y))) return
    const y = Number(centers[0].y.toFixed(1))
    const xs = centers.map((c) => Number(c.x.toFixed(1)))
    let d = `M 1 ${y} L ${xs[0]} ${y} L ${xs[1]} ${y}`
    const gap = xs[2] - xs[1]
    if (gap > 72) {
      const s = xs[1] + gap / 2 - 20
      const amp = Math.max(8, Math.min(13, th * 0.28))
      const up = Number((y - amp).toFixed(1))
      const down = Number((y + amp * 1.3).toFixed(1))
      const dn = Number((y - amp * 0.45).toFixed(1))
      d += ` L ${s} ${y} L ${s + 4} ${y - 2} L ${s + 9} ${up} L ${s + 15} ${down} L ${s + 21} ${dn} L ${s + 26} ${y} L ${xs[2]} ${y}`
    } else {
      d += ` L ${xs[2]} ${y}`
    }
    d += ` L ${xs[3]} ${y} L ${Number((tw - 1).toFixed(1))} ${y}`
    svg.setAttribute('viewBox', `0 0 ${tw} ${th}`)
    const base = $('.v04id-wire', svg)
    const run = $('.v04id-wire-run', svg)
    if (base) base.setAttribute('d', d)
    if (run) {
      run.setAttribute('d', d)
      let L = tw
      try { L = run.getTotalLength() || tw } catch {}
      const dash = Math.max(90, Math.min(200, L * 0.16))
      run.style.strokeDasharray = `${dash.toFixed(1)} ${Math.max(24, L - dash).toFixed(1)}`
      run.style.setProperty('--v04id-len', L.toFixed(1) + 'px')
    }
    svg.setAttribute('data-v04id-painted', '1')
  }
  const paintSoon = () => { if (paintRaf) return; paintRaf = requestAnimationFrame(() => { paintRaf = 0; paintPulse() }) }

  let ro = null
  function observePulse(life) {
    try { if (ro) ro.disconnect() } catch {}
    ro = null
    const track = life && $('.v04id-track', life)
    if (track && window.ResizeObserver) {
      try { ro = new ResizeObserver(() => paintSoon()); ro.observe(track) } catch { ro = null }
    }
    paintSoon()
    setTimeout(paintPulse, 120)
    setTimeout(paintPulse, 520)
    if (doc.fonts && doc.fonts.ready && typeof doc.fonts.ready.then === 'function') doc.fonts.ready.then(() => paintSoon()).catch(() => {})
  }

  function enhanceLife() {
    const page = $('#pageIdentity')
    if (!page) return
    if ($('#v04idLife', page)) return
    const wrap = doc.createElement('div')
    wrap.innerHTML = buildLifeHtml()
    const life = wrap.firstElementChild
    if (!life) return
    const hero = directChild(page, '.page-hero')
    const atelier = directChild(page, '.glass.atelier')
    if (hero && hero.parentNode === page) hero.insertAdjacentElement('afterend', life)
    else if (atelier && atelier.parentNode === page) page.insertBefore(life, atelier)
    else page.insertBefore(life, page.firstChild)
    observePulse(life)
  }

  /* ---------------------------------------------------------------------------
   * 本人锁：标记 / 悬浮说明 / 点击抽屉
   * ------------------------------------------------------------------------- */
  const LOCK_ICON = '<svg viewBox="0 0 12 14" width="9" height="10" aria-hidden="true"><rect x="1.2" y="5.8" width="9.6" height="7" rx="1.8" fill="none" stroke="currentColor" stroke-width="1.3"/><path d="M3.6 5.8V4.2a2.4 2.4 0 0 1 4.8 0v1.6" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"/></svg>'
  const LOCK_DEFS = {
    identity: { label: '身份档', policy: '名字、称呼、关系、边界、目标、项目都归本人锁：只由本人改，模型自动写不进。', tip: '名字、称呼、关系、边界、目标、项目只由本人改；模型自动写不进，提案要人批才落盘。点开看明细。' },
    name: { label: '名字', policy: '名字是身份层核心字段，只由本人改。', tip: '名字只由本人改；模型自动写不进，提案要人批才落盘。点开看明细。' },
    address: { label: '称呼', policy: '称呼是身份层核心字段，只由本人改。', tip: '称呼只由本人改；模型自动写不进，提案要人批才落盘。点开看明细。' },
    relationship: { label: '关系', policy: '关系是身份层核心字段，只由本人改。', tip: '关系只由本人改；模型自动写不进，提案要人批才落盘。点开看明细。' },
    boundaries: { label: '边界', policy: '边界是身份层核心字段，只由本人改；不自动编边界。', tip: '边界只由本人改；模型自动写不进，提案要人批才落盘。点开看明细。' },
    goals: { label: '目标', policy: '目标只由本人改；模型不能自动往身份档里加目标。', tip: '目标只由本人改；模型自动写不进，提案要人批才落盘。点开看明细。' },
    projects: { label: '项目', policy: '项目只由本人改；模型不能自动往身份档里加项目。', tip: '项目只由本人改；模型自动写不进，提案要人批才落盘。点开看明细。' },
  }

  function makeLock(key) {
    const cfg = LOCK_DEFS[key] || LOCK_DEFS.identity
    const btn = doc.createElement('button')
    btn.type = 'button'
    btn.className = 'v04id-lock'
    btn.dataset.v04idLock = key
    btn.setAttribute('aria-haspopup', 'dialog')
    btn.setAttribute('aria-label', cfg.label + ' · 本人锁：' + cfg.tip)
    btn.innerHTML = LOCK_ICON + '<span>本人锁</span>'
    return btn
  }

  function matchFieldKey(text) {
    const t = clean(text).replace(/\s+/g, '')
    if (t === '名字') return 'name'
    if (t === '称呼') return 'address'
    if (t === '关系') return 'relationship'
    if (t.indexOf('边界') === 0) return 'boundaries'
    return ''
  }

  function enhanceLocks() {
    const page = $('#pageIdentity')
    if (!page) return
    const atelier = page.querySelector('.glass.atelier')
    if (!atelier) return

    // 1) 身份总览卡：提示行末尾一个总锁
    const astat = atelier.querySelector('.atelier-status .astat')
    if (astat) {
      const hint = astat.querySelector('.hintline')
      if (hint && !hint.querySelector('[data-v04id-lock]')) {
        hint.appendChild(doc.createTextNode(' '))
        hint.appendChild(makeLock('identity'))
      }
    }

    // 2) 身份编辑：字段标签旁 + 一句总说明
    const editCol = $$('.tray-col', atelier).find((c) => /身份编辑/.test((c.querySelector('h3') || {}).textContent || ''))
    if (editCol) {
      const sub = editCol.querySelector('.sub')
      if (sub && !editCol.querySelector('.v04id-locknote')) {
        const note = doc.createElement('div')
        note.className = 'v04id-locknote'
        note.innerHTML = LOCK_ICON + '<span>本人锁：名字 / 称呼 / 关系 / 边界 / 目标 / 项目 只由本人改；模型自动写不进，提案要人批才落盘。</span>'
        sub.insertAdjacentElement('afterend', note)
      }
      $$('.field', editCol).forEach((field) => {
        if (field.querySelector('[data-v04id-lock]')) return
        const label = field.querySelector('label')
        if (!label) return
        const key = matchFieldKey(label.textContent)
        if (!key) return
        const wrap = doc.createElement('div')
        wrap.className = 'v04id-fieldlab'
        field.insertBefore(wrap, label)
        wrap.appendChild(label)
        wrap.appendChild(makeLock(key))
      })
    }

    // 3) 目标与项目：目标、项目两组各一个锁；空状态写人话
    const gpCol = $$('.tray-col', atelier).find((c) => /目标与项目/.test((c.querySelector('h3') || {}).textContent || ''))
    if (gpCol) {
      const goalList = gpCol.querySelector('.id-goal-list')
      const chips = gpCol.querySelector('.goal-chips')
      const mkHead = (label, key) => {
        const d = doc.createElement('div')
        d.className = 'v04id-minihead'
        d.dataset.v04idMini = key
        const sp = doc.createElement('span')
        sp.textContent = label
        d.appendChild(sp)
        d.appendChild(makeLock(key))
        return d
      }
      if (goalList) {
        goalList.classList.add('v04id-goallist')
        goalList.style.cssText = ''
        if (!gpCol.querySelector('.v04id-minihead[data-v04id-mini="goals"]')) goalList.parentNode.insertBefore(mkHead('目标', 'goals'), goalList)
        if (!goalList.querySelector('.id-goal') && !goalList.querySelector('.v04id-empty-inline')) {
          const e = doc.createElement('div')
          e.className = 'v04id-empty-inline'
          e.textContent = '还没有写目标——不自动编，等本人补。'
          goalList.appendChild(e)
        }
      }
      if (chips) {
        chips.classList.add('v04id-projchips')
        chips.style.cssText = ''
        if (!gpCol.querySelector('.v04id-minihead[data-v04id-mini="projects"]')) chips.parentNode.insertBefore(mkHead('项目', 'projects'), chips)
        if (!chips.querySelector('span') && !chips.querySelector('.v04id-empty-inline')) {
          const e = doc.createElement('div')
          e.className = 'v04id-empty-inline'
          e.textContent = '还没有写项目——不自动编，等本人补。'
          chips.appendChild(e)
        }
      }
    }
  }

  /* 本人锁当前值（真值；缺就不编） */
  function lockCurrent(key) {
    const F = readPageFacts()
    const nm = F.written(F.name) ? F.name : '未写'
    const ad = F.written(F.address) ? F.address : '未写'
    const rel = F.written(F.relationship) ? F.relationship : '未写'
    const btxt = F.boundaries > 0 ? `${F.boundaries} 条（原文在 identity.json）` : '0 条（待补，不自动编）'
    const gtxt = F.goals.length ? F.goals.join('；') : '0 条（还没写，不自动编）'
    const ptxt = F.projects.length ? F.projects.join('；') : '0 个（还没写，不自动编）'
    if (key === 'identity') {
      return '<div class="dlist">'
        + `<div class="li"><span>名字</span><b>${esc(nm)}</b></div>`
        + `<div class="li"><span>称呼</span><b>${esc(ad)}</b></div>`
        + `<div class="li"><span>关系</span><b>${esc(rel)}</b></div>`
        + `<div class="li"><span>边界</span><b>${esc(btxt)}</b></div>`
        + `<div class="li"><span>目标</span><b>${esc(gtxt)}</b></div>`
        + `<div class="li"><span>项目</span><b>${esc(ptxt)}</b></div>`
        + `<div class="li"><span>身份档版本</span><b>${esc(F.idVerText)}${F.idUpdatedMs ? ' · 最近更新 ' + esc(fmtFull(F.idUpdatedMs)) : ''}</b></div>`
        + '</div>'
    }
    if (key === 'name') return `<div class="dlist"><div class="li"><span>当前值</span><b>${esc(nm)}</b></div></div>`
    if (key === 'address') return `<div class="dlist"><div class="li"><span>当前值</span><b>${esc(ad)}</b></div></div>`
    if (key === 'relationship') return `<div class="dlist"><div class="li"><span>当前值</span><b>${esc(rel)}</b></div></div>`
    if (key === 'boundaries') return `<div class="dlist"><div class="li"><span>当前值</span><b>${esc(btxt)}</b></div></div>`
    if (key === 'goals') return `<div class="dlist"><div class="li"><span>当前值</span><b>${esc(gtxt)}</b></div></div>`
    if (key === 'projects') return `<div class="dlist"><div class="li"><span>当前值</span><b>${esc(ptxt)}</b></div></div>`
    return ''
  }

  function openLockDrawer(key) {
    const cfg = LOCK_DEFS[key] || LOCK_DEFS.identity
    const dr = $('#drawer'), mask = $('#mask'), title = $('#dTitle'), body = $('#dBody'), eyebrow = $('#dEyebrow')
    if (!dr || !body) return
    if (eyebrow) eyebrow.textContent = 'IDENTITY LOCK / 本人锁'
    if (title) title.textContent = cfg.label + ' · 本人锁'
    body.innerHTML = `
      <div class="dmeta"><span class="gold">本人锁</span><span>${esc(cfg.label)}</span><span>身份层 · 只由本人改</span><span class="cyan">模型自动写不进</span></div>
      <div class="dsec"><h4>这条锁管什么</h4><p>${esc(cfg.policy)}</p></div>
      <div class="dsec"><h4>模型能做什么</h4><p>模型自动写、自动提取都进不了身份层。模型想改身份核心字段，只能出提案；每轮 ≤1、7 天过期、无依据不落；你批了才写身份档 v+1 并留历史。</p></div>
      <div class="dsec"><h4>现在这一项</h4>${lockCurrent(key)}</div>
      <div class="dsec"><h4>别和生命线的「身份锁」弄混</h4><p>生命线里的身份锁，是心跳钉在哪个身份档版本（版本一致性）；本人锁管的是“谁能改”。两把锁都只读展示，不改任何数据。</p></div>
      <div class="dfoot">只读真数据 · 不写 live · 这里不提供任何自动改身份的动作</div>`
    dr.classList.add('open')
    if (mask) mask.classList.add('on')
    dr.setAttribute('aria-hidden', 'false')
  }

  let tipEl = null
  function ensureTip() {
    if (!tipEl || !tipEl.isConnected) {
      tipEl = doc.createElement('div')
      tipEl.id = 'v04idTip'
      tipEl.className = 'v04id-tip'
      tipEl.setAttribute('role', 'tooltip')
      doc.body.appendChild(tipEl)
    }
    return tipEl
  }
  function hideTip() {
    if (tipEl) tipEl.classList.remove('on')
  }
  function showTip(btn) {
    const key = btn && btn.dataset ? btn.dataset.v04idLock : ''
    const cfg = LOCK_DEFS[key]
    if (!cfg) return
    const tip = ensureTip()
    tip.textContent = cfg.tip
    const r = btn.getBoundingClientRect()
    const tw = tip.offsetWidth
    const th = tip.offsetHeight
    let left = r.left + r.width / 2 - tw / 2
    left = Math.max(8, Math.min(left, Math.max(8, window.innerWidth - tw - 8)))
    let top = r.top - th - 10
    if (top < 8) top = r.bottom + 10
    tip.style.left = Math.round(left) + 'px'
    tip.style.top = Math.round(top) + 'px'
    tip.classList.add('on')
  }

  let delegated = false
  function setupLockDelegation() {
    if (delegated) return
    delegated = true
    doc.addEventListener('mouseover', (e) => {
      const b = e.target && e.target.closest ? e.target.closest('.v04id-lock') : null
      if (b) showTip(b)
    })
    doc.addEventListener('mouseout', (e) => {
      const b = e.target && e.target.closest ? e.target.closest('.v04id-lock') : null
      if (!b) return
      const to = e.relatedTarget && e.relatedTarget.closest ? e.relatedTarget.closest('.v04id-lock') : null
      if (to === b) return
      hideTip()
    })
    doc.addEventListener('focusin', (e) => {
      const b = e.target && e.target.closest ? e.target.closest('.v04id-lock') : null
      if (b) showTip(b)
    })
    doc.addEventListener('focusout', (e) => {
      const b = e.target && e.target.closest ? e.target.closest('.v04id-lock') : null
      if (b) hideTip()
    })
    doc.addEventListener('click', (e) => {
      const b = e.target && e.target.closest ? e.target.closest('.v04id-lock') : null
      if (!b) return
      e.preventDefault()
      e.stopPropagation()
      hideTip()
      openLockDrawer(b.dataset.v04idLock)
    }, true)
    window.addEventListener('scroll', hideTip, { passive: true, capture: true })
    window.addEventListener('resize', hideTip)
  }

  /* ---------------------------------------------------------------------------
   * 待批公文：改写 proposals.js 生成的 #propBox（只改外观与文案；按钮/onclick 原样保留）
   * ------------------------------------------------------------------------- */
  const PROP_STATUS = {
    pending: { cn: '待批', en: '识胎' },
    approved: { cn: '已批', en: '识胎' },
    rejected: { cn: '退回', en: '识胎' },
    expired: { cn: '失效', en: '识胎' },
    unknown: { cn: '已归档', en: '识胎' },
  }
  const KNOWN_STATUS = ['pending', 'approved', 'rejected', 'expired']
  const TARGET_LABEL = { identity: '身份档', goals: '目标', projects: '项目' }
  const FIELD_LABEL = { name: '名字', address: '称呼', relationship: '关系', boundaries: '边界', goals: '目标', projects: '项目', aliases: '别名', tone: '语气' }

  const fmtVal = (v) => {
    if (Array.isArray(v)) return v.length ? v.map((x) => (x && typeof x === 'object' ? JSON.stringify(x) : String(x))).join('、') : '（空）'
    if (v && typeof v === 'object') return JSON.stringify(v)
    if (v === '' || v == null) return '（空）'
    return String(v)
  }
  const timeFromText = (raw) => {
    const s = clean(raw)
    if (!/^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}/.test(s)) return null
    let iso = s.replace(' ', 'T')
    if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(iso)) iso += ':00Z'
    else if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}$/.test(iso)) iso += 'Z'
    const t = Date.parse(iso)
    return Number.isFinite(t) ? t : null
  }

  function enhanceDocRow(el, hasAct, status) {
    const S = PROP_STATUS[status] || PROP_STATUS.unknown
    const actBtn = el.querySelector('[onclick*="__v04PropAct"]')
    let id = ''
    if (actBtn) {
      const m = /__v04PropAct\(\s*['"](?:approve|reject)['"]\s*,\s*['"]([^'"]*)['"]\s*\)/.exec(actBtn.getAttribute('onclick') || '')
      if (m) id = m[1]
    }
    const b0 = el.querySelector('b')
    if (!id && b0) id = clean(b0.textContent)

    el.style.cssText = ''
    el.classList.add('v04id-doc')
    el.dataset.v04idDoc = hasAct ? 'pending' : 'recent'
    el.dataset.v04idStatus = status
    if (id) el.dataset.v04idId = id

    const head = el.children[0]
    const diffEl = Array.from(el.children).find((x) => /改动[:：]/.test(x.textContent || ''))
    const basisEl = Array.from(el.children).find((x) => /依据[:：]/.test(x.textContent || ''))
    const actsEl = Array.from(el.children).find((x) => x.querySelector('button'))

    if (head) {
      head.style.cssText = ''
      head.classList.add('v04id-doc-head')
      const no = head.querySelector('b')
      if (no) { no.classList.add('v04id-doc-no'); no.title = id || clean(no.textContent) }
      if (!head.querySelector('.v04id-doc-kicker')) {
        const k = doc.createElement('span')
        k.className = 'v04id-doc-kicker'
        k.textContent = '识胎提案'
        head.insertBefore(k, head.firstChild)
      }
      $$('.chip', head).forEach((ch) => {
        const raw = clean(ch.textContent)
        const low = raw.toLowerCase()
        if (KNOWN_STATUS.includes(low)) { ch.remove(); return }
        const tl = TARGET_LABEL[raw] || (['身份档', '目标', '项目'].includes(raw) ? raw : '')
        if (tl) { ch.textContent = tl; ch.title = '提案对象：' + raw; ch.classList.add('v04id-chip-target'); return }
        const tm = timeFromText(raw)
        if (tm != null) { ch.textContent = fmtFull(tm); ch.title = raw; ch.classList.add('v04id-chip-time'); return }
        ch.classList.add('v04id-chip')
      })
      if (!head.querySelector('.v04id-stamp')) {
        const stamp = doc.createElement('span')
        stamp.className = 'v04id-stamp v04id-stamp--' + (status === 'unknown' ? 'expired' : status)
        stamp.dataset.v04idStamp = status
        stamp.setAttribute('role', 'img')
        stamp.setAttribute('aria-label', S.cn + '印章')
        stamp.innerHTML = `<span>${esc(S.cn)}</span><small>${esc(S.en)}</small>`
        head.appendChild(stamp)
      }
    }

    if (diffEl) {
      diffEl.style.cssText = ''
      diffEl.classList.add('v04id-doc-diff')
      const raw = clean(diffEl.textContent).replace(/^改动[:：]\s*/, '')
      let human = raw
      try {
        const obj = JSON.parse(raw)
        if (obj && typeof obj === 'object' && !Array.isArray(obj)) human = Object.keys(obj).map((k) => `${FIELD_LABEL[k] || k} → ${fmtVal(obj[k])}`).join('；')
      } catch {}
      diffEl.textContent = ''
      const lab = doc.createElement('span')
      lab.className = 'v04id-doc-label'
      lab.textContent = '拟改'
      diffEl.append(lab, doc.createTextNode(human || '（空）'))
      diffEl.title = '原始 diff：' + raw
    }

    if (basisEl) {
      basisEl.style.cssText = ''
      basisEl.classList.add('v04id-doc-basis')
      const raw = clean(basisEl.textContent).replace(/^依据[:：]\s*/, '')
      basisEl.textContent = ''
      const lab = doc.createElement('span')
      lab.className = 'v04id-doc-label'
      lab.textContent = '依据'
      basisEl.append(lab, doc.createTextNode(raw || '无（无依据不落）'))
      basisEl.title = '依据：' + (raw || '无')
    }

    if (actsEl) {
      actsEl.style.cssText = ''
      actsEl.classList.add('v04id-doc-acts')
      $$('button', actsEl).forEach((btn) => {
        btn.classList.add('v04id-btn')
        btn.type = 'button'
        const oc = btn.getAttribute('onclick') || ''
        if (/__v04PropAct\(\s*['"]approve['"]/.test(oc)) {
          btn.classList.add('v04id-btn--approve')
          btn.title = '批准：写身份档 v+1 并留历史（人批才落盘）'
        } else if (/__v04PropAct\(\s*['"]reject['"]/.test(oc)) {
          btn.classList.add('v04id-btn--reject')
          btn.title = '退回：只记一笔，不改身份档'
        }
      })
      if (hasAct && !actsEl.querySelector('.v04id-actnote')) {
        const n = doc.createElement('span')
        n.className = 'v04id-actnote'
        n.textContent = '批了写身份档 v+1 并留历史；退回只记一笔，不改身份。'
        actsEl.appendChild(n)
      }
    }
  }

  function enhanceDocket() {
    const page = $('#pageIdentity')
    const box = $('#propBox')
    if (!page || !box) return
    if (box.dataset.v04idEnhanced === '1') return
    const glass = directChild(box, '.glass') || box.firstElementChild
    if (!glass) return
    box.dataset.v04idEnhanced = '1'
    box.classList.add('v04id-propbox')

    // 先挪到页脚之前（页脚留在最后）
    const foot = directChild(page, '.page-foot')
    if (foot && foot.parentNode === page && box.nextElementSibling !== foot) page.insertBefore(box, foot)

    glass.classList.add('v04id-docket')
    glass.style.cssText = ''

    // 分类 proposals.js 的直接子节点
    const kids = Array.from(glass.children)
    let headEl = null
    let subEl = null
    let emptyEl = null
    let recentLabel = null
    let draftEl = null
    const rowEls = []
    for (const el of kids) {
      if (el.querySelector && el.querySelector('#propField')) { draftEl = el; continue }
      if (el.querySelector && el.querySelector('h3')) { headEl = el; continue }
      const txt = clean(el.textContent)
      const cls = el.classList || { contains: () => false }
      if (cls.contains('sub') || txt.startsWith('模型改身份核心字段')) { subEl = el; continue }
      if (/^最近处理/.test(txt)) { recentLabel = el; continue }
      if (/改动[:：]/.test(txt) && el.querySelector('.chip')) { rowEls.push(el); continue }
      if (/没有待批提案|当前没有待批/.test(txt)) { emptyEl = el; continue }
    }

    if (headEl) {
      headEl.style.cssText = ''
      headEl.classList.add('v04id-docket-head')
      const h3 = headEl.querySelector('h3')
      if (h3) {
        h3.classList.add('v04id-docket-title')
        h3.style.cssText = ''
        if (!h3.querySelector('.v04id-docket-tag')) {
          const tag = doc.createElement('span')
          tag.className = 'v04id-docket-tag'
          tag.textContent = '待批公文'
          const small = h3.querySelector('small')
          if (small) h3.insertBefore(tag, small)
          else h3.appendChild(tag)
        }
        const small0 = h3.querySelector('small')
        if (small0) small0.textContent = '人批才落盘'
      }
      const chip = headEl.querySelector('.chip')
      const pFacts = readPageFacts()
      if (chip) chip.textContent = `当前海：${pFacts.name || pFacts.sea} · 人批才落盘`
    }
    if (subEl) {
      subEl.style.cssText = ''
      subEl.classList.add('v04id-docket-sub')
      subEl.textContent = '模型想改名字、关系、边界、目标，只能先递提案；你批了才写身份档，退回只记一笔。7 天不批自动失效，无依据不落。'
    }

    const pendingEls = rowEls.filter((el) => !!el.querySelector('[onclick*="__v04PropAct"]'))
    const recentEls = rowEls.filter((el) => !pendingEls.includes(el))

    if (!glass.querySelector('.v04id-docket-meta')) {
      const meta = doc.createElement('div')
      meta.className = 'v04id-docket-meta'
      meta.innerHTML = `<span>待批 <b>${pendingEls.length}</b> 份</span><span>已归档 <b>${recentEls.length}</b> 份</span><span>批阅人：本人</span><span>批了才落身份档，7 天不批自动失效</span>`
      const anchor = subEl || emptyEl || rowEls[0] || draftEl
      if (anchor && anchor.parentNode === glass) {
        if (subEl) anchor.insertAdjacentElement('afterend', meta)
        else anchor.insertAdjacentElement('beforebegin', meta)
      } else {
        glass.appendChild(meta)
      }
    }

    if (emptyEl) {
      emptyEl.classList.add('v04id-docket-empty')
      emptyEl.innerHTML = '<b>没有待批提案。</b><span>模型就算想改名字、关系、边界，也只能先出提案递到这里；你批了，才落身份档。</span>'
    }
    if (recentLabel) {
      recentLabel.classList.add('v04id-recent-label')
      recentLabel.textContent = '已归档 · 最近处理'
    }

    rowEls.forEach((el) => {
      const hasAct = !!el.querySelector('[onclick*="__v04PropAct"]')
      let status = hasAct ? 'pending' : 'unknown'
      if (!hasAct) {
        for (const c of $$('.chip', el)) {
          const t = clean(c.textContent).toLowerCase()
          if (KNOWN_STATUS.includes(t)) { status = t; break }
        }
      }
      try { enhanceDocRow(el, hasAct, status) } catch (e) { try { console.warn('[v04id] doc', e) } catch {} }
    })

    if (draftEl) {
      draftEl.style.cssText = ''
      draftEl.classList.add('v04id-draft')
      const title = Array.from(draftEl.children).find((x) => x.tagName === 'DIV' && /提案/.test(x.textContent || ''))
      if (title) {
        title.classList.add('v04id-draft-title')
        title.textContent = '起草一份提案（人也走审批）'
      }
      $$('input', draftEl).forEach((inp) => {
        inp.style.cssText = ''
        inp.classList.add('v04id-input')
        if (inp.id === 'propField') inp.classList.add('v04id-input--field')
        else if (inp.id === 'propValue') inp.classList.add('v04id-input--value')
        else if (inp.id === 'propCard') inp.classList.add('v04id-input--card')
        else if (inp.id === 'propRaw') inp.classList.add('v04id-input--raw')
        if (inp.placeholder) inp.setAttribute('aria-label', inp.placeholder)
      })
      const btn = draftEl.querySelector('button')
      if (btn) {
        btn.style.cssText = ''
        btn.classList.add('v04id-btn', 'v04id-btn--draft')
        btn.type = 'button'
      }
    }
  }

  /* ---------------------------------------------------------------------------
   * 启动 / 重新渲染兜底 / 只读调试入口
   * ------------------------------------------------------------------------- */
  function runAll() {
    try { enhanceLife() } catch (e) { try { console.warn('[v04id] life', e) } catch {} }
    try { enhanceLocks() } catch (e) { try { console.warn('[v04id] locks', e) } catch {} }
    try { enhanceDocket() } catch (e) { try { console.warn('[v04id] docket', e) } catch {} }
  }

  let mo = null
  let moTimer = null
  let initTimer = null
  function startObservers() {
    if (!mo && window.MutationObserver) {
      const page = $('#pageIdentity')
      if (page) {
        mo = new MutationObserver(() => {
          clearTimeout(moTimer)
          moTimer = setTimeout(() => { runAll(); paintSoon() }, 70)
        })
        mo.observe(page, { childList: true, subtree: false })
      }
    }
    if (!window.__v04idViewMo && window.MutationObserver) {
      const view = $('#v-identity')
      if (view) {
        window.__v04idViewMo = new MutationObserver(() => {
          clearTimeout(initTimer)
          initTimer = setTimeout(() => paintSoon(), 70)
        })
        window.__v04idViewMo.observe(view, { attributes: true, attributeFilter: ['class'] })
      }
    }
    window.addEventListener('resize', paintSoon)
    window.addEventListener('hashchange', () => setTimeout(paintSoon, 80))
    doc.addEventListener('click', (e) => {
      if (e.target && e.target.closest && e.target.closest('.mainnav button,[data-view],[data-go],[data-lens]')) setTimeout(paintSoon, 90)
    })
  }

  function init() {
    setupLockDelegation()
    runAll()
    startObservers()
  }

  window.__v04idRefresh = runAll
  window.__v04idPaint = paintPulse

  if (doc.readyState === 'loading') doc.addEventListener('DOMContentLoaded', init, { once: true })
  else init()
})()
