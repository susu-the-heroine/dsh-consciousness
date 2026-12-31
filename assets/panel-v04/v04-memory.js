/* =============================================================================
 * v04-memory.js — v0.4 面板：记忆卡「档案化」+「卡片流 / 时间轴」双视图
 *
 * 只做表现层增量增强；不改 index.html、make/patch 脚本、server、mount、
 * proposals.js、sea-ui.js；不写 live / 数据根；不碰「硅基生命」。
 *
 * 接入方式
 *   1) 放在页面脚本末尾，sea-ui.js 之后加载：
 *        <script src="v04-memory.js"></script>
 *      由服务端把 /v04-memory.js 指到本文件（或 renderHtml 时内联）。
 *      本文件自己注入 <style id="v04mem-style">，类名统一 .v04mem- 前缀。
 *   2) 不改现有点击/抽屉/搜索/筛选/raw 机制：
 *      - 卡片点击仍由页面原来的 .mcard 监听走 openCard(id)；时间轴里的克隆卡
 *        用事件委托调 window.openCard(id)。
 *      - 搜索（#search / #memSearch）与标签筛选（#tabs / #memTabs）仍走原来的
 *        renderCards() / buildMemory 内的 render()；本文件只在旁边挂
 *        MutationObserver，按当前可见的 .mcard 结果重建时间轴。切视图不重渲染
 *        列表、不动筛选 DOM，所以搜索词、激活的标签、筛选结果都保留。
 *      - 原话读取沿用 proposals.js 的同一真接口：
 *        GET api/raw?file=<日期.jsonl>&line=<行号>&sea=<海>
 *        （server 端 v04RawLine，与 window.__v04Raw 同源同参数）；本文件把结果
 *        显示在卡片内的 .v04mem-rawbox，不弹原生 alert、不写抽屉 #rawOut。
 *
 * 增强的容器与选择器
 *   - 总览「他记得你什么」：section#memory > .cards#memoryList
 *       （卡片 .mcard[data-id]；标签 #tabs；本文件在 #tabs 与 #memoryList 之间
 *        插入 .v04mem-viewbar，并在 #memoryList 后插入 .v04mem-tlwrap）
 *   - 「识海」页：section#v-memory > #pageMemory > .mem-grid#memGrid
 *       （卡片 .mcard[data-id]；标签 #memTabs；搜索 #memSearch；本文件在
 *        #memTabs 与 #memGrid 之间插入 .v04mem-viewbar，并在 #memGrid 后插入
 *        .v04mem-tlwrap）
 *   - 只增强 .mcard，不碰 .trow / 抽屉 / 其他页面。
 *   - 兼容兜底：当前 index.html 第 896 行的开放 bug（`$$('.dacts button')` 被旧
 *     补丁写成 `$`，openCard 在开抽屉前抛 forEach 错）由本文件在运行时窄兜底：
 *     只当内置 window.openCard 抛这个错时，补绑抽屉动作按钮 / #rawBtn 并完成
 *     开抽屉；源头修好后自动 no-op。不改 HTML、不吞其他异常。
 *
 * 数据字段（只读 window.__V04）
 *   - CARDS / RULES / PROMISES / REVIEWS / OLDS：id, title, tag, born, ev,
 *     rawRef{file,line}, quote, body, why, oldBy, supersedes, note。
 *   - 时间刻度：记于取 born（兼容 bornAt/createdAt）；想起取 lastSeen
 *     （兼容 lastSeenAt / lastRecalled / lastRecalledAt / recalledAt / lastUsed /
 *     lastUsedAt）；原话时间取 api/raw 返回的 at。字段缺就不画对应刻度，
 *     并在刻度上如实写「想起未记 / 记于未记」，不拿别的字段冒充。
 *     注意：当前 lib/fusion-v04.js 的 mk() 还没把 live data.json 里的
 *     lastSeen 带进 __V04；本文件已按上面的字段名兼容，接上后自动生效。
 *   - 时间轴排序只用 born（缺 born 用 lastSeen）；两者都缺的卡放「时间未记」，
 *     不排在轴上，也不伪造年月。raw 的 at 只用于卡侧时间刻度与证据链。
 *   - 证据：ev / rawRef / evidenceRef；无 rawRef 的证据卡如实写
 *     「原话已绑定 · raw 指针未记」，不伪造 raw 按钮。
 *   - raw 的 at 取到后：卡侧时间刻度加「原话」刻度（有想起时作为中间小点；
 *     无想起时作为顶端「原话」刻度），证据链同时标出原话时间；取不到就
 *     只留 raw file:line，不编时间。
 *
 * 交互 / 可访问性
 *   - 卡片侧边时间刻度（记于→想起/原话）；有证据的卡加金色引号与「原话」
 *     章；证据链细线连到 raw file:line，点「看原话行」在卡内展开真实 raw 行，
 *     再点收起；读取失败在卡内写真话，不弹 alert。
 *   - 视图切换：.v04mem-vbtn[data-v04mem-view="flow|timeline"]，aria-pressed；
 *     时间轴按年月分组、竖向串线；卡片流保留原列表交互。
 *   - 动画只动 transform / opacity（错峰淡入；prefers-reduced-motion 关闭；
 *     body.still 下由页面原规则一并关闭）。
 *   - 无 <table>；深色底 + 金线 + 当前海色（--gold / --sea-accent）。
 *
 * 测试钩子（只读、方便验收）
 *   - [data-v04mem-bar="overview|memory"][data-v04mem-active="flow|timeline"]
 *   - 卡片：data-v04mem="1"，data-v04mem-born / -last / -rawat / -rawfile /
 *     -rawline / -ev，类 .v04mem-card / .v04mem-hasrail
 *   - 时间轴：.v04mem-tlwrap[data-v04mem-tl="overview|memory"] > .v04mem-tl
 *   - 原话按钮：[data-v04mem-raw]；原话面板：[data-v04mem-rawbox]
 * ========================================================================== */
(() => {
  'use strict'

  if (window.__v04MemoryLoaded) return
  window.__v04MemoryLoaded = true

  const doc = document
  const $ = (sel, root = doc) => root.querySelector(sel)
  const $$ = (sel, root = doc) => Array.from(root.querySelectorAll(sel))
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]))
  const V = window.__V04 || {}
  const SEA = String(V.sea || new URLSearchParams(location.search).get('sea') || 'main')
  const RAW_FILE_RE = /^\d{4}-\d{2}-\d{2}\.jsonl$/
  const RAW_TIMEOUT = 8000
  const INDEX_KEYS = ['CARDS', 'RULES', 'PROMISES', 'CLOSED_PROMISES', 'REVIEWS', 'OLDS']
  const CONTAINERS = [
    { name: 'overview', listSel: '#memoryList', label: '总览记忆卡' },
    { name: 'memory', listSel: '#memGrid', label: '识海记忆卡' },
  ]

  /* ------------------------------------------------------------------ *
   * 样式（只注入本文件用到的类；前缀 .v04mem-）
   * ------------------------------------------------------------------ */
  const STYLE = `
:root{
  --v04mem-gold:var(--gold,#d9b675);
  --v04mem-gold-hi:var(--gold-hi,#f6e3bc);
  --v04mem-gold-dim:var(--gold-dim,#8f7448);
  --v04mem-sea:var(--sea-accent,var(--gold,#d9b675));
  --v04mem-sea-hi:var(--sea-accent-hi,var(--sea-accent,var(--gold,#f6e3bc)));
  --v04mem-ink:#06090e;
}
.v04mem-hidden{display:none!important}

/* 视图切换条 */
.v04mem-viewbar{display:flex;align-items:center;gap:9px;flex-wrap:wrap;margin:-1px 0 10px;position:relative;z-index:2}
.v04mem-vlabel{font-size:8px;letter-spacing:.22em;color:var(--v04mem-gold-dim);text-transform:uppercase}
.v04mem-seg{display:inline-flex;padding:2px;gap:2px;border:1px solid color-mix(in srgb,var(--v04mem-gold) 26%,transparent);border-radius:999px;background:linear-gradient(180deg,rgba(14,18,25,.9),rgba(6,9,14,.9));box-shadow:inset 0 1px 0 rgba(255,255,255,.04),0 6px 18px rgba(0,0,0,.28)}
.v04mem-vbtn{border:0;background:none;color:#9aa0a4;font-size:10px;letter-spacing:.06em;padding:5px 11px;border-radius:999px;cursor:pointer;display:inline-flex;align-items:center;gap:5px;transition:transform .16s ease,opacity .16s ease}
.v04mem-vbtn:hover{color:#e8e0d0;transform:translateY(-1px)}
.v04mem-vbtn:active{transform:translateY(0)}
.v04mem-vbtn:focus-visible{outline:1px solid var(--v04mem-gold);outline-offset:2px}
.v04mem-ico{width:5px;height:5px;border-radius:50%;background:currentColor;opacity:.5;flex:none}
.v04mem-vbtn.is-on{color:#191207;background:linear-gradient(135deg,var(--v04mem-gold-hi) 0%,var(--v04mem-gold) 60%,color-mix(in srgb,var(--v04mem-gold) 82%,#6d4d1f) 100%);box-shadow:0 5px 16px color-mix(in srgb,var(--v04mem-gold) 28%,transparent),inset 0 1px 0 rgba(255,255,255,.5);font-weight:600}
.v04mem-vbtn.is-on .v04mem-ico{opacity:1;background:#3a2a0f}
.v04mem-vhint{font-size:8.5px;letter-spacing:.05em;color:#7b8187;line-height:1.5}

/* 档案卡 */
.mcard.v04mem-card{isolation:isolate;overflow:hidden;border-color:rgba(217,182,117,.12);background:linear-gradient(180deg,rgba(17,21,28,.9),rgba(8,11,16,.94));box-shadow:inset 0 1px 0 rgba(255,255,255,.025);animation:v04mem-rise .42s cubic-bezier(.2,.7,.2,1) backwards;animation-delay:calc(var(--v04mem-i,0) * 34ms)}
.mcard.v04mem-card::after{content:"";position:absolute;left:0;top:0;bottom:0;width:2px;background:linear-gradient(180deg,transparent 0%,var(--v04mem-sea) 18%,var(--v04mem-gold) 52%,color-mix(in srgb,var(--v04mem-gold) 35%,transparent) 86%,transparent 100%);opacity:.62;pointer-events:none}
.mcard.v04mem-card:hover{border-color:color-mix(in srgb,var(--v04mem-gold) 42%,transparent);background:linear-gradient(180deg,rgba(24,25,28,.94),rgba(11,13,17,.96))}
.mcard.v04mem-hasrail{padding-left:66px;min-height:88px}
.mem-grid .mcard.v04mem-hasrail{padding-left:72px;min-height:102px}

/* 侧边时间刻度：记于 → 想起 / 原话 */
.mcard.v04mem-card .v04mem-rail{position:absolute;left:11px;top:11px;bottom:11px;width:48px;pointer-events:none;z-index:1}
.mem-grid .mcard.v04mem-card .v04mem-rail{left:14px;top:14px;bottom:14px}
.v04mem-rail-line{position:absolute;left:5px;top:5px;bottom:5px;width:1px;background:linear-gradient(180deg,var(--v04mem-sea) 0%,color-mix(in srgb,var(--v04mem-gold) 72%,transparent) 46%,color-mix(in srgb,var(--v04mem-gold) 26%,transparent) 100%);opacity:.8}
.v04mem-rail-line::after{content:"";position:absolute;left:-2px;bottom:0;width:5px;height:5px;border-radius:50%;background:var(--v04mem-gold);opacity:.9;box-shadow:0 0 8px color-mix(in srgb,var(--v04mem-gold) 60%,transparent)}
.v04mem-rail-slot{position:absolute;left:0;display:flex;align-items:center;gap:5px;max-width:48px}
.v04mem-rail-top{top:1px}
.v04mem-rail-bottom{bottom:1px}
.v04mem-rail-dot{flex:none;width:9px;height:9px;border-radius:50%;background:var(--v04mem-sea);border:1px solid rgba(6,9,14,.95);box-shadow:0 0 9px color-mix(in srgb,var(--v04mem-sea) 65%,transparent)}
.v04mem-rail-bottom .v04mem-rail-dot{background:var(--v04mem-gold);box-shadow:0 0 9px color-mix(in srgb,var(--v04mem-gold) 55%,transparent)}
.v04mem-rail-txt{display:flex;flex-direction:column;gap:0;line-height:1.22;min-width:0}
.v04mem-rail-txt b{font-size:7.5px;font-weight:500;letter-spacing:.08em;color:var(--v04mem-gold);white-space:nowrap}
.v04mem-rail-txt em{font-style:normal;font-family:var(--mono);font-size:9px;color:#d9d0bd;white-space:nowrap}
.v04mem-rail-txt small{font-size:7px;color:#6c7278;letter-spacing:.02em;white-space:nowrap;margin-top:1px}
.v04mem-rail-miss{left:11px;align-items:flex-start}
.v04mem-rail-miss span{display:block;font-size:7.5px;line-height:1.35;color:#666d73;letter-spacing:.02em;white-space:normal;max-width:37px}
.v04mem-rail-mid{position:absolute;left:2px;width:7px;height:7px;margin-top:-3.5px;border-radius:50%;background:var(--v04mem-gold);border:1px solid rgba(6,9,14,.95);box-shadow:0 0 7px color-mix(in srgb,var(--v04mem-gold) 55%,transparent);opacity:.85}

/* 金色引号 + 原话章 */
.v04mem-goldquote{font-family:var(--serif);font-size:19px;line-height:0;color:var(--v04mem-gold);margin-right:2px;vertical-align:-3px;text-shadow:0 0 14px color-mix(in srgb,var(--v04mem-gold) 45%,transparent);opacity:.95}
.v04mem-seal{display:inline-flex;align-items:center;font-family:var(--serif);font-size:8.5px;font-weight:500;letter-spacing:.14em;line-height:1.6;padding:1px 6px;border:1px solid color-mix(in srgb,var(--v04mem-gold) 58%,transparent);border-radius:4px;color:var(--v04mem-gold-hi);background:linear-gradient(180deg,color-mix(in srgb,var(--v04mem-gold) 15%,transparent),color-mix(in srgb,var(--v04mem-gold) 4%,transparent));box-shadow:inset 0 0 0 1px rgba(255,255,255,.03),0 2px 8px rgba(0,0,0,.25);transform:rotate(-1.5deg);white-space:nowrap}

/* 证据链：细线 → raw 指针 → 在卡内展开原话 */
.v04mem-ev{display:flex;align-items:center;gap:6px;flex-wrap:wrap;margin-top:8px;padding-top:7px;border-top:1px dashed color-mix(in srgb,var(--v04mem-gold) 18%,transparent);position:relative;z-index:2}
.v04mem-evline{position:relative;flex:none;width:20px;height:1px;background:linear-gradient(90deg,var(--v04mem-sea),color-mix(in srgb,var(--v04mem-gold) 78%,transparent) 60%,transparent)}
.v04mem-evline::before{content:"";position:absolute;left:0;top:-2px;width:5px;height:5px;border-radius:50%;background:var(--v04mem-sea);box-shadow:0 0 8px color-mix(in srgb,var(--v04mem-sea) 65%,transparent)}
.v04mem-evtxt{font-size:7.5px;letter-spacing:.16em;color:var(--v04mem-gold);white-space:nowrap}
.v04mem-rawptr{font-family:var(--mono);font-size:8.5px;letter-spacing:.02em;color:#c9c1b0;background:color-mix(in srgb,var(--v04mem-gold) 7%,transparent);border:1px solid color-mix(in srgb,var(--v04mem-gold) 20%,transparent);border-radius:5px;padding:1px 6px;white-space:nowrap;max-width:100%;overflow:hidden;text-overflow:ellipsis}
.v04mem-evtime{font-family:var(--mono);font-size:8px;letter-spacing:.02em;color:#9a9384;white-space:nowrap}
.v04mem-rawbtn{margin-left:auto;flex:none;border:1px solid color-mix(in srgb,var(--v04mem-gold) 36%,transparent);background:linear-gradient(180deg,color-mix(in srgb,var(--v04mem-gold) 13%,transparent),color-mix(in srgb,var(--v04mem-gold) 4%,transparent));color:var(--v04mem-gold-hi);font-size:8.5px;letter-spacing:.06em;line-height:1.5;padding:3px 8px;border-radius:6px;cursor:pointer;transition:transform .16s ease,opacity .16s ease}
.v04mem-rawbtn:hover{transform:translateY(-1px);opacity:.95}
.v04mem-rawbtn:active{transform:translateY(0)}
.v04mem-rawbtn:focus-visible{outline:1px solid var(--v04mem-gold);outline-offset:2px}
.v04mem-rawbtn:disabled{opacity:.5;cursor:progress;transform:none}
.v04mem-rawbox{margin-top:7px;padding:8px 10px 9px;border-left:2px solid var(--v04mem-gold);border-radius:0 8px 8px 0;background:linear-gradient(180deg,rgba(5,8,12,.98),rgba(10,14,20,.98));box-shadow:inset 0 1px 0 rgba(255,255,255,.035),0 8px 22px rgba(0,0,0,.35);position:relative;z-index:3;cursor:text;animation:v04mem-fade .18s ease backwards}
.v04mem-rawbox[hidden]{display:none!important}
.v04mem-rawhead{display:flex;align-items:baseline;gap:7px;flex-wrap:wrap;font-size:8.5px;letter-spacing:.04em;color:#8a8478;margin-bottom:5px}
.v04mem-rawhead b{font-family:var(--mono);font-weight:500;color:var(--v04mem-gold-hi);letter-spacing:.02em}
.v04mem-rawtext{margin:0;font-family:var(--sans);font-size:10px;line-height:1.8;color:#d6cfc0;white-space:pre-wrap;word-break:break-word;max-height:220px;overflow:auto;scrollbar-width:thin}

/* 时间轴 */
.v04mem-tlwrap{display:block;min-width:0}
#pageMemory .v04mem-tl{max-width:1060px}
.v04mem-tl{position:relative;padding:2px 0 6px;--v04mem-when:88px;--v04mem-gap:8px;--v04mem-dotcol:14px;--v04mem-spine:calc(var(--v04mem-when) + var(--v04mem-gap) + var(--v04mem-dotcol) / 2)}
.v04mem-tl::before{content:"";position:absolute;left:var(--v04mem-spine);top:6px;bottom:6px;width:1px;transform:translateX(-.5px);background:linear-gradient(180deg,transparent 0%,color-mix(in srgb,var(--v04mem-gold) 55%,transparent) 6%,var(--v04mem-sea) 48%,color-mix(in srgb,var(--v04mem-gold) 55%,transparent) 94%,transparent 100%);opacity:.62;pointer-events:none}
.v04mem-tl.is-notime::before{display:none}
.v04mem-tl-cap{display:flex;flex-wrap:wrap;gap:4px 12px;align-items:baseline;padding:2px 0 5px calc(var(--v04mem-spine) + 12px);font-size:8.5px;letter-spacing:.06em;color:#7b8187;line-height:1.6}
.v04mem-tl-cap span:first-child{color:var(--v04mem-gold);letter-spacing:.12em}
.v04mem-tl-month{display:grid;grid-template-columns:var(--v04mem-when) var(--v04mem-dotcol) 1fr;column-gap:var(--v04mem-gap);align-items:center;margin:13px 0 7px}
.v04mem-tl-month b{font-family:var(--mono);font-size:10px;font-weight:500;letter-spacing:.04em;color:var(--v04mem-gold-hi);text-align:right;white-space:nowrap;text-shadow:0 0 16px color-mix(in srgb,var(--v04mem-gold) 30%,transparent)}
.v04mem-tl-month i{justify-self:center;width:9px;height:9px;border-radius:50%;border:1px solid var(--v04mem-sea);background:var(--v04mem-ink);box-shadow:0 0 0 3px var(--v04mem-ink),0 0 12px color-mix(in srgb,var(--v04mem-sea) 55%,transparent);position:relative;z-index:1}
.v04mem-tl-month span{font-size:8.5px;letter-spacing:.1em;color:#7b8187}
.v04mem-tl-item{display:grid;grid-template-columns:var(--v04mem-when) var(--v04mem-dotcol) 1fr;column-gap:var(--v04mem-gap);align-items:start;margin:0 0 12px;animation:v04mem-rise .42s cubic-bezier(.2,.7,.2,1) backwards;animation-delay:calc(var(--v04mem-i,0) * 34ms)}
.v04mem-tl-item:last-child{margin-bottom:0}
.v04mem-tl-when{display:flex;flex-direction:column;align-items:flex-end;gap:1px;text-align:right;padding-top:11px;line-height:1.2}
.v04mem-tl-when b{font-family:var(--mono);font-size:10px;font-weight:500;letter-spacing:.02em;color:#efe4cc}
.v04mem-tl-when small{font-size:7.5px;letter-spacing:.1em;color:#897f6d}
.v04mem-tl-node{justify-self:center;position:relative;z-index:1;width:9px;height:9px;margin-top:14px;border-radius:50%;border:1px solid var(--v04mem-gold);background:var(--v04mem-ink);box-shadow:0 0 0 3px var(--v04mem-ink),0 0 12px color-mix(in srgb,var(--v04mem-sea) 55%,transparent)}
.v04mem-tl-node::after{content:"";position:absolute;inset:2px;border-radius:50%;background:var(--v04mem-sea);opacity:.9}
.v04mem-tl-body{min-width:0}
.v04mem-tl .mcard{animation:none!important;margin:0;padding-top:13px;padding-bottom:13px;border-radius:14px}
.v04mem-tl .mcard.v04mem-hasrail{padding-left:72px;min-height:100px}
.v04mem-tl .mcard:not(.v04mem-hasrail){padding-left:15px}
.v04mem-tl .mcard.v04mem-card .v04mem-rail{left:14px;top:14px;bottom:14px}
.v04mem-tl .mcard h3{font-size:13px}
.v04mem-tl .mcard p{font-size:10.5px;-webkit-line-clamp:3}
.v04mem-tl-untimed{margin-top:14px;padding-top:11px;border-top:1px dashed color-mix(in srgb,var(--v04mem-gold) 18%,transparent)}
.v04mem-tl-untimed-head{display:flex;align-items:baseline;gap:8px;flex-wrap:wrap;margin-bottom:8px}
.v04mem-tl-untimed-head b{font-family:var(--serif);font-size:13px;font-weight:500;letter-spacing:.06em;color:#d9cdb5}
.v04mem-tl-untimed-head span{font-size:8.5px;color:#7b8187;letter-spacing:.04em;line-height:1.6}
.v04mem-tl-untimed-list{display:grid;gap:8px}

/* 空状态 */
.v04mem-empty{padding:22px 14px 20px;text-align:center;border:1px dashed color-mix(in srgb,var(--v04mem-gold) 18%,transparent);border-radius:14px;background:radial-gradient(500px 160px at 50% 0%,color-mix(in srgb,var(--v04mem-gold) 6%,transparent),transparent 70%)}
.v04mem-empty b{display:block;font-family:var(--serif);font-size:16px;font-weight:500;letter-spacing:.06em;color:#e9dfcb}
.v04mem-empty p{margin:7px auto 12px;max-width:420px;font-size:10.5px;line-height:1.8;color:#8b9196}
.v04mem-empty .v04mem-rawbtn{margin-left:0}

@keyframes v04mem-rise{from{opacity:0;transform:translateY(8px)}to{opacity:1;transform:translateY(0)}}
@keyframes v04mem-fade{from{opacity:0;transform:translateY(-3px)}to{opacity:1;transform:translateY(0)}}

@media (max-width:760px){
  .v04mem-tl{--v04mem-when:62px;--v04mem-gap:6px;--v04mem-dotcol:12px}
  .v04mem-tl-month b{font-size:8.5px;white-space:normal;line-height:1.25}
  .v04mem-tl-when b{font-size:9px}
  .v04mem-tl .mcard{padding-top:11px;padding-bottom:11px}
  .v04mem-tl .mcard.v04mem-hasrail{padding-left:66px}
  .v04mem-tl .mcard.v04mem-card .v04mem-rail{left:11px;top:12px;bottom:12px}
}
@media (prefers-reduced-motion:reduce){
  .mcard.v04mem-card,.v04mem-tl-item,.v04mem-rawbox{animation:none!important}
  .v04mem-vbtn,.v04mem-rawbtn{transition:none!important}
}
`

  function injectStyle() {
    if (doc.getElementById('v04mem-style')) return
    const style = doc.createElement('style')
    style.id = 'v04mem-style'
    style.textContent = STYLE
    ;(doc.head || doc.documentElement).appendChild(style)
  }

  /* ------------------------------------------------------------------ *
   * 时间工具：只接受能解析成真实毫秒的时间；解析不了返回 0（不画）
   * ------------------------------------------------------------------ */
  const toMs = (v) => {
    if (v == null || v === '') return 0
    if (typeof v === 'number') {
      if (!Number.isFinite(v) || v <= 0) return 0
      return v < 1e11 ? Math.round(v * 1000) : Math.round(v)
    }
    if (typeof v === 'string') {
      const s = v.trim()
      if (!s) return 0
      if (/^\d{10,13}$/.test(s)) {
        const n = Number(s)
        if (!Number.isFinite(n) || n <= 0) return 0
        return n < 1e11 ? n * 1000 : n
      }
      const t = Date.parse(s)
      return Number.isFinite(t) && t > 0 ? t : 0
    }
    if (v instanceof Date) {
      const t = v.getTime()
      return Number.isFinite(t) && t > 0 ? t : 0
    }
    return 0
  }
  const pad2 = (n) => String(n).padStart(2, '0')
  const fmtFull = (ms) => {
    const d = new Date(ms)
    if (isNaN(d)) return ''
    return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} ${pad2(d.getHours())}:${pad2(d.getMinutes())}`
  }
  const fmtDay = (ms) => {
    const d = new Date(ms)
    if (isNaN(d)) return ''
    return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`
  }
  const fmtShort = (ms) => {
    const d = new Date(ms)
    if (isNaN(d)) return ''
    const y = d.getFullYear()
    const md = `${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`
    return y === new Date().getFullYear() ? md : `${String(y).slice(2)}-${md}`
  }
  const fmtShortTime = (ms) => {
    const d = new Date(ms)
    if (isNaN(d)) return ''
    return fmtShort(ms) + ' ' + pad2(d.getHours()) + ':' + pad2(d.getMinutes())
  }
  const fmtYM = (ms) => {
    const d = new Date(ms)
    if (isNaN(d)) return ''
    return `${d.getFullYear()} 年 ${d.getMonth() + 1} 月`
  }
  const ymKey = (ms) => {
    const d = new Date(ms)
    return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}`
  }

  /* ------------------------------------------------------------------ *
   * 数据索引 / 证据与时间取值
   * ------------------------------------------------------------------ */
  let cardIndex = new Map()
  function refreshIndex() {
    const v = window.__V04 || {}
    const m = new Map()
    for (const key of INDEX_KEYS) {
      const list = Array.isArray(v[key]) ? v[key] : []
      for (const c of list) {
        if (c && c.id != null && !m.has(String(c.id))) m.set(String(c.id), c)
      }
    }
    cardIndex = m
  }

  const normalizeRaw = (card) => {
    if (!card) return null
    const refs = [card.rawRef, card.evidenceRef]
    for (const r of refs) {
      if (!r || typeof r !== 'object') continue
      const file = String(r.file || '')
      const line = Number(r.line || 0)
      if (file && Number.isInteger(line) && line > 0) return { file, line }
    }
    return null
  }

  function bitsFromData(d) {
    d = d || {}
    const raw = normalizeRaw(d)
    const evBound = !!(d.ev || d.evidenceRef && (d.evidenceRef.file || d.evidenceRef.rawRef))
    const quote = String(d.quote || (d.evidenceRef && d.evidenceRef.quote) || '')
    let born = toMs(d.born) || toMs(d.bornAt) || toMs(d.createdAt)
    let last = 0
    for (const k of ['lastSeen', 'lastSeenAt', 'lastRecalled', 'lastRecalledAt', 'recalledAt', 'lastUsed', 'lastUsedAt']) {
      last = toMs(d[k])
      if (last) break
    }
    return { raw, evBound, quote, born, last, hasEv: !!(evBound || raw || quote) }
  }

  /* ------------------------------------------------------------------ *
   * raw 真接口：与 proposals.js 的 __v04Raw 同源（api/raw?file=&line=&sea=）
   * ------------------------------------------------------------------ */
  const rawCache = new Map()
  const rawPending = new Map()
  const rawKey = (file, line) => `${file}\u0000${line}`

  async function fetchRaw(file, line) {
    const key = rawKey(file, line)
    if (rawCache.has(key)) return rawCache.get(key)
    if (rawPending.has(key)) return rawPending.get(key)
    const p = (async () => {
      try {
        if (typeof fetch !== 'function') return { ok: false, error: '当前页面没有 fetch，读不到 raw 行' }
        const url = `api/raw?file=${encodeURIComponent(file)}&line=${encodeURIComponent(line)}&sea=${encodeURIComponent(SEA)}`
        const ctrl = typeof AbortController === 'function' ? new AbortController() : null
        const timer = ctrl ? setTimeout(() => { try { ctrl.abort() } catch {} }, RAW_TIMEOUT) : 0
        let res
        try {
          res = await fetch(url, { cache: 'no-store', signal: ctrl ? ctrl.signal : undefined })
        } finally {
          if (timer) clearTimeout(timer)
        }
        if (!res.ok) return { ok: false, error: `HTTP ${res.status}` }
        let j = null
        try { j = await res.json() } catch { return { ok: false, error: 'raw 接口返回的不是 JSON' } }
        if (!j || !j.ok) return { ok: false, error: (j && (j.error || j.message)) || '没读到这一行' }
        const out = {
          ok: true,
          file: String(j.file || file),
          line: Number(j.line || line),
          who: String(j.who || ''),
          at: j.at == null ? null : j.at,
          text: String(j.text == null ? '' : j.text),
        }
        rawCache.set(key, out)
        return out
      } catch (e) {
        const msg = e && e.name === 'AbortError' ? '读 raw 超时' : '读取失败：' + ((e && e.message) || e)
        return { ok: false, error: msg }
      } finally {
        rawPending.delete(key)
      }
    })()
    rawPending.set(key, p)
    return p
  }

  const directChild = (el, sel) => {
    if (!el) return null
    for (const c of el.children) if (c.matches && c.matches(sel)) return c
    return null
  }

  /* ------------------------------------------------------------------ *
   * 时间刻度（卡侧）：记于 → 想起 / 原话；缺值诚实不画
   * ------------------------------------------------------------------ */
  function railModel({ born, last, rawAt }) {
    if (!born && !last && !rawAt) return null
    let top = null
    if (last && rawAt) top = last >= rawAt ? { kind: 'last', ms: last, label: '想起' } : { kind: 'raw', ms: rawAt, label: '原话' }
    else if (last) top = { kind: 'last', ms: last, label: '想起' }
    else if (rawAt) top = { kind: 'raw', ms: rawAt, label: '原话' }
    else if (born) top = { kind: 'born', ms: born, label: '记于' }
    // 数据怪例：记于比 top 还晚，避免刻度倒挂，按“只有记于”处理，不硬画
    if (born && top && top.ms < born) top = { kind: 'born', ms: born, label: '记于' }
    const topMissing = top.kind === 'born'
    const bottom = born ? { kind: 'born', ms: born, label: '记于' } : null
    let mid = null
    if (rawAt && !topMissing && top.kind === 'last' && born && rawAt > born && rawAt < top.ms) {
      const span = top.ms - born
      mid = { ms: rawAt, pct: span > 0 ? 10 + ((top.ms - rawAt) / span) * 80 : 50 }
    }
    let topMiss = ''
    if (!topMissing && !last && born) topMiss = '想起未记'
    let bottomMiss = ''
    if (!born) {
      if (!last && rawAt) bottomMiss = '记于 · 想起未记'
      else bottomMiss = '记于未记'
    }
    const ariaParts = []
    if (born) ariaParts.push('记于 ' + fmtDay(born))
    if (last) ariaParts.push('想起 ' + fmtDay(last))
    else ariaParts.push('想起未记')
    if (rawAt) ariaParts.push('原话 ' + fmtDay(rawAt))
    if (!born) ariaParts.push('记于未记')
    return { top, topMissing, bottom, mid, topMiss, bottomMiss, aria: ariaParts.join('；') }
  }

  function railHTML(m) {
    const topSlot = m.topMissing
      ? `<div class="v04mem-rail-slot v04mem-rail-top v04mem-rail-miss"><span>想起未记</span></div>`
      : `<div class="v04mem-rail-slot v04mem-rail-top" title="${esc(m.top.label + ' · ' + fmtFull(m.top.ms))}">
          <i class="v04mem-rail-dot" aria-hidden="true"></i>
          <span class="v04mem-rail-txt"><b>${esc(m.top.label)}</b><em>${esc(fmtShort(m.top.ms))}</em>${m.topMiss ? `<small>${esc(m.topMiss)}</small>` : ''}</span>
        </div>`
    const botSlot = m.bottom
      ? `<div class="v04mem-rail-slot v04mem-rail-bottom" title="${esc('记于 · ' + fmtFull(m.bottom.ms))}">
          <i class="v04mem-rail-dot" aria-hidden="true"></i>
          <span class="v04mem-rail-txt"><b>记于</b><em>${esc(fmtShort(m.bottom.ms))}</em></span>
        </div>`
      : `<div class="v04mem-rail-slot v04mem-rail-bottom v04mem-rail-miss"><span>${esc(m.bottomMiss)}</span></div>`
    const mid = m.mid
      ? `<span class="v04mem-rail-mid" style="top:${m.mid.pct.toFixed(1)}%" title="${esc('原话 · ' + fmtFull(m.mid.ms))}" aria-hidden="true"></span>`
      : ''
    return `<aside class="v04mem-rail" role="note" aria-label="${esc('时间刻度：' + m.aria)}"><span class="v04mem-rail-line" aria-hidden="true"></span>${mid}${topSlot}${botSlot}</aside>`
  }

  function paintRail(cardEl) {
    const born = toMs(cardEl.dataset.v04memBorn)
    const last = toMs(cardEl.dataset.v04memLast)
    const rawAt = toMs(cardEl.dataset.v04memRawat)
    const m = railModel({ born, last, rawAt })
    const old = directChild(cardEl, '.v04mem-rail')
    if (!m) {
      if (old) old.remove()
      cardEl.classList.remove('v04mem-hasrail')
      return
    }
    const html = railHTML(m)
    if (old && old._v04memSig === html) {
      cardEl.classList.add('v04mem-hasrail')
      return
    }
    const wrap = doc.createElement('div')
    wrap.innerHTML = html
    const rail = wrap.firstElementChild
    rail._v04memSig = html
    if (old && old.parentNode === cardEl) old.replaceWith(rail)
    else cardEl.insertBefore(rail, cardEl.firstChild)
    cardEl.classList.add('v04mem-hasrail')
  }

  /* 把 raw 的 at 回填到所有同 file:line 的卡（原列表 + 时间轴克隆） */
  function applyRawMeta(res) {
    if (!res || !res.ok) return
    const at = toMs(res.at)
    if (!at) return
    const file = String(res.file || '')
    const line = Number(res.line || 0)
    const nodes = $$('.mcard[data-v04mem="1"]')
    for (const el of nodes) {
      if (String(el.dataset.v04memRawfile || '') !== file) continue
      if (Number(el.dataset.v04memRawline || 0) !== line) continue
      el.dataset.v04memRawat = String(at)
      paintRail(el)
      paintEvTime(el)
    }
  }

  function paintEvTime(el) {
    const span = el.querySelector('.v04mem-evtime')
    if (!span) return
    const at = toMs(el.dataset.v04memRawat)
    span.textContent = at ? fmtShortTime(at) : ''
    if (at) span.title = '原话时间 · ' + fmtFull(at)
  }

  const rawPrefetched = new Set()
  function prefetchRawTime(raw) {
    if (!raw || !RAW_FILE_RE.test(raw.file)) return
    const key = rawKey(raw.file, raw.line)
    if (rawCache.has(key)) { applyRawMeta(rawCache.get(key)); return }
    if (rawPrefetched.has(key)) return
    rawPrefetched.add(key)
    fetchRaw(raw.file, raw.line).then((res) => {
      if (res && res.ok) applyRawMeta(res)
    }).catch(() => {})
  }

  /* ------------------------------------------------------------------ *
   * 原话展开：读真 raw 行，显示在卡内
   * ------------------------------------------------------------------ */
  function renderRaw(box, data) {
    const head = box.querySelector('.v04mem-rawhead')
    const pre = box.querySelector('.v04mem-rawtext')
    if (!head || !pre) return
    const at = toMs(data.at)
    const who = data.who ? `说话人 ${data.who}` : '说话人未记'
    const shortFile = String(data.file || '').split('/').pop().replace(/\.jsonl?$/i, '')
    head.innerHTML = `<b>原话 · 第 ${esc(data.line)} 行${shortFile ? '（' + esc(shortFile) + '）' : ''}</b><span>${esc(who)}${at ? ' · ' + esc(fmtFull(at)) : ' · 原话时间未记'}</span><span>只读</span>`
    pre.textContent = data.text || '（这一行是空的）'
  }

  async function toggleRaw(cardEl, btn) {
    const box = directChild(cardEl, '.v04mem-rawbox')
    if (!box) return
    const file = String(cardEl.dataset.v04memRawfile || '')
    const line = Number(cardEl.dataset.v04memRawline || 0)
    if (!file || !line) return
    if (!box.hidden) {
      box.hidden = true
      if (btn) { btn.textContent = '看原话行'; btn.setAttribute('aria-expanded', 'false') }
      return
    }
    box.hidden = false
    if (btn) { btn.textContent = '收起原话'; btn.setAttribute('aria-expanded', 'true') }
    const head = box.querySelector('.v04mem-rawhead')
    const pre = box.querySelector('.v04mem-rawtext')
    const key = rawKey(file, line)
    if (rawCache.has(key)) { renderRaw(box, rawCache.get(key)); return }
    if (head) head.textContent = '正在翻原话…'
    if (pre) pre.textContent = ''
    if (btn) btn.disabled = true
    let res = null
    try { res = await fetchRaw(file, line) } catch (e) { res = { ok: false, error: (e && e.message) || String(e) } }
    if (btn) btn.disabled = false
    if (!res || !res.ok) {
      if (head) head.textContent = `没读到原话 · 第 ${line} 行`
      if (pre) pre.textContent = '读不到这一行：' + ((res && res.error) || '未知原因') + '。原话缺失或行号越界时，这里不补假话；卡上正文只当线索。'
      return
    }
    applyRawMeta(res)
    renderRaw(box, res)
  }

  /* ------------------------------------------------------------------ *
   * 增强单张卡：档案卡外观（时间刻度 / 金引号 / 原话章 / 证据链）
   * ------------------------------------------------------------------ */
  function enhanceCard(cardEl, idx) {
    if (!cardEl || !cardEl.classList || !cardEl.classList.contains('mcard')) return
    if (cardEl.dataset.v04mem === '1') return
    const id = String(cardEl.dataset.id || '').trim()
    const d = cardIndex.get(id) || {}
    const b = bitsFromData(d)
    cardEl.classList.add('v04mem-card')
    cardEl.dataset.v04mem = '1'
    if (idx != null) cardEl.style.setProperty('--v04mem-i', String(Math.min(idx, 14)))
    if (b.born) cardEl.dataset.v04memBorn = String(b.born)
    if (b.last) cardEl.dataset.v04memLast = String(b.last)
    if (b.raw) {
      cardEl.dataset.v04memRawfile = b.raw.file
      cardEl.dataset.v04memRawline = String(b.raw.line)
    }
    if (b.hasEv) cardEl.dataset.v04memEv = '1'

    const row1 = directChild(cardEl, '.row1')
    const h3 = directChild(cardEl, 'h3')
    if (b.hasEv) {
      if (row1 && !row1.querySelector('.v04mem-seal')) {
        const seal = doc.createElement('span')
        seal.className = 'v04mem-seal'
        seal.title = '这张卡带原话 / 证据'
        seal.textContent = (b.evBound || b.raw) ? '原话' : '引文'
        row1.appendChild(seal)
      }
      if (h3 && !h3.querySelector('.v04mem-goldquote')) {
        const q = doc.createElement('span')
        q.className = 'v04mem-goldquote'
        q.setAttribute('aria-hidden', 'true')
        q.textContent = '“'
        h3.insertBefore(q, h3.firstChild)
      }
    }

    // 证据链：只在有 rawRef / ev 时画；只有 quote 的卡只加引号与章
    if (b.raw || b.evBound) {
      const ev = doc.createElement('div')
      ev.className = 'v04mem-ev'
      const ptrText = b.raw ? `原话 · 第 ${b.raw.line} 行` : '原话已绑定 · 行号未记'
      ev.innerHTML = `<span class="v04mem-evline" aria-hidden="true"></span><span class="v04mem-evtxt">证据链</span><span class="v04mem-rawptr">${esc(ptrText)}</span>`
        + (b.raw ? `<span class="v04mem-evtime" data-v04mem-evtime></span><button type="button" class="v04mem-rawbtn" data-v04mem-raw="1" aria-expanded="false">看原话行</button>` : '')
      if (b.raw) {
        const rp = ev.querySelector('.v04mem-rawptr')
        if (rp) rp.title = '原话文件 ' + b.raw.file + ' · 第 ' + b.raw.line + ' 行'
      }
      cardEl.appendChild(ev)
      if (b.raw) {
        const box = doc.createElement('div')
        box.className = 'v04mem-rawbox'
        box.dataset.v04memRawbox = '1'
        box.hidden = true
        box.innerHTML = '<div class="v04mem-rawhead"></div><pre class="v04mem-rawtext" aria-live="polite"></pre>'
        cardEl.appendChild(box)
        const btn = ev.querySelector('.v04mem-rawbtn')
        if (btn) {
          btn.addEventListener('click', (e) => {
            e.preventDefault()
            e.stopPropagation()
            toggleRaw(cardEl, btn)
          })
        }
        // 点/选中卡内 raw 文本时不误开抽屉
        box.addEventListener('click', (e) => e.stopPropagation())
      }
    }

    paintRail(cardEl)
    paintEvTime(cardEl)
    if (b.raw) prefetchRawTime(b.raw)
  }

  const directCards = (root) => Array.from(root.children).filter((el) => el.classList && el.classList.contains('mcard'))
  function enhanceAll(root) {
    const cards = directCards(root)
    cards.forEach((el, i) => enhanceCard(el, i))
    return cards
  }

  /* ------------------------------------------------------------------ *
   * 时间轴
   * ------------------------------------------------------------------ */
  function cardTimes(el) {
    const born = toMs(el.dataset.v04memBorn)
    if (born) return { sort: born, kind: '记于' }
    const last = toMs(el.dataset.v04memLast)
    if (last) return { sort: last, kind: '想起' }
    return null
  }

  function cloneCard(el) {
    const c = el.cloneNode(true)
    c.dataset.v04memClone = '1'
    const box = c.querySelector('.v04mem-rawbox')
    if (box) {
      box.hidden = true
      const head = box.querySelector('.v04mem-rawhead')
      if (head) head.textContent = ''
      const pre = box.querySelector('.v04mem-rawtext')
      if (pre) pre.textContent = ''
    }
    const btn = c.querySelector('.v04mem-rawbtn')
    if (btn) {
      btn.textContent = '看原话行'
      btn.setAttribute('aria-expanded', 'false')
      btn.disabled = false
    }
    return c
  }

  function buildTimeline(st) {
    if (!st || st.view !== 'timeline') return
    const tl = st.timeline
    if (!tl) return
    const cards = directCards(st.list)
    const total = cards.length
    const setHint = (text) => { if (st.hint) st.hint.textContent = text }
    if (!total) {
      setHint('时间轴 · 0 张')
      tl.innerHTML = `<div class="v04mem-empty" role="status"><b>这里还没有记忆</b><p>当前筛选下没有记录。换个筛选，或者回到全部。</p><button type="button" class="v04mem-rawbtn" data-v04mem-view="flow">切回卡片流</button></div>`
      return
    }
    const timed = []
    const untimed = []
    cards.forEach((el) => {
      const t = cardTimes(el)
      if (t) timed.push({ el, t })
      else untimed.push({ el })
    })
    timed.sort((a, b) => a.t.sort - b.t.sort || (Number(a.el.dataset.id) || 0) - (Number(b.el.dataset.id) || 0))

    let html = ''
    if (!timed.length) {
      html += `<div class="v04mem-tl is-notime">`
      html += `<div class="v04mem-tl-cap"><span>时间轴 · 0 张能上轴</span><span>这些卡还没记下时间；不硬排日期，先放在这里。</span></div>`
      html += `<div class="v04mem-tl-untimed" style="margin-top:2px;padding-top:2px;border-top:0"><div class="v04mem-tl-untimed-list">`
      untimed.forEach((x, i) => {
        const clone = cloneCard(x.el)
        clone.style.setProperty('--v04mem-i', String(Math.min(i, 14)))
        html += clone.outerHTML
      })
      html += `</div></div></div>`
      tl.innerHTML = html
      setHint(`时间轴 · 时间未记 ${untimed.length} 张`)
      return
    }

    html += `<div class="v04mem-tl">`
    html += `<div class="v04mem-tl-cap"><span>时间轴 · 旧 → 新</span><span>按记于排；缺记于用想起；都没记的放最后。</span></div>`
    const monthCounts = new Map()
    for (const x of timed) {
      const k = ymKey(x.t.sort)
      monthCounts.set(k, (monthCounts.get(k) || 0) + 1)
    }
    let lastYM = ''
    let i = 0
    for (const x of timed) {
      const ym = ymKey(x.t.sort)
      if (ym !== lastYM) {
        lastYM = ym
        html += `<div class="v04mem-tl-month"><b>${esc(fmtYM(x.t.sort))}</b><i aria-hidden="true"></i><span>${monthCounts.get(ym)} 张</span></div>`
      }
      const clone = cloneCard(x.el)
      html += `<div class="v04mem-tl-item" role="listitem" data-id="${esc(x.el.dataset.id || '')}" style="--v04mem-i:${Math.min(i, 14)}">`
      html += `<div class="v04mem-tl-when" title="${esc(x.t.kind + ' · ' + fmtFull(x.t.sort))}"><b>${esc(fmtShort(x.t.sort))}</b><small>${esc(x.t.kind)}</small></div>`
      html += `<span class="v04mem-tl-node" aria-hidden="true"></span>`
      html += `<div class="v04mem-tl-body">${clone.outerHTML}</div>`
      html += `</div>`
      i++
    }
    if (untimed.length) {
      html += `<div class="v04mem-tl-untimed"><div class="v04mem-tl-untimed-head"><b>时间未记</b><span>${untimed.length} 张卡没有记于 / 想起时间；不硬排日期，排在轴外。</span></div><div class="v04mem-tl-untimed-list">`
      for (const x of untimed) {
        const clone = cloneCard(x.el)
        html += clone.outerHTML
      }
      html += `</div></div>`
    }
    html += `</div>`
    tl.innerHTML = html
    setHint(`时间轴 · 上轴 ${timed.length} 张${untimed.length ? ` · 时间未记 ${untimed.length} 张` : ''}`)
  }

  /* ------------------------------------------------------------------ *
   * 容器挂载：视图切换条 + 时间轴 + MutationObserver
   * ------------------------------------------------------------------ */
  const states = new Map()

  function openCardById(id) {
    const n = Number(id)
    if (!Number.isFinite(n)) return
    if (typeof window.openCard === 'function') { window.openCard(n); return }
    // 兜底：触发原列表里对应卡的 click（正常情况下 window.openCard 一定在）
    const el = $$('.mcard[data-id]').find((x) => Number(x.dataset.id) === n)
    if (el) { try { el.click() } catch {} }
  }

  /* 旧补丁把 $$ 写成 $ 的已知 bug 兜底：只接 openCard 抛 forEach 错这一种。
   * 详情内容在抛错前已写进 #dBody；这里补绑动作按钮 / #rawBtn 并开抽屉。 */
  function installOpenCardCompat() {
    const orig = window.openCard
    if (typeof orig !== 'function' || orig.__v04memCompat) return
    const wrapped = function (id) {
      try {
        return orig(id)
      } catch (e) {
        const msg = String((e && e.message) || e)
        if (!/forEach is not a function/.test(msg)) throw e
        const body = doc.getElementById('dBody')
        const drawer = doc.getElementById('drawer')
        if (!body || !drawer || !body.querySelector('.dacts')) throw e
        $$('.dacts button', body).forEach((b) => {
          if (b.dataset.v04memCompatBound) return
          b.dataset.v04memCompatBound = '1'
          b.addEventListener('click', () => {
            try { if (typeof window.toast === 'function') window.toast(b.dataset.toast || '只读预览') } catch {}
          })
        })
        const rb = doc.getElementById('rawBtn')
        if (rb && !rb.dataset.v04memCompatBound) {
          rb.dataset.v04memCompatBound = '1'
          rb.addEventListener('click', () => {
            const c = cardIndex.get(String(id)) || {}
            const raw = normalizeRaw(c)
            if (!raw) return
            if (typeof window.__v04Raw === 'function') {
              try { window.__v04Raw(raw.file, raw.line) } catch {}
              return
            }
            fetchRaw(raw.file, raw.line).then((res) => {
              const out = doc.getElementById('rawOut')
              if (!out) return
              if (!res || !res.ok) { out.textContent = '没读到：' + ((res && res.error) || '未知'); return }
              out.textContent = 'raw ' + res.file + ':' + res.line + '（' + (res.who || '?') + '）\n' + res.text
            })
          })
        }
        const mask = doc.getElementById('mask')
        if (mask) mask.classList.add('on')
        drawer.classList.add('open')
        drawer.setAttribute('aria-hidden', 'false')
      }
    }
    wrapped.__v04memCompat = true
    window.openCard = wrapped
  }

  function updateHint(st) {
    if (!st || !st.hint) return
    if (st.view === 'flow') {
      const n = directCards(st.list).length
      st.hint.textContent = `卡片流 · 当前 ${n} 张`
    }
  }

  function applyView(st, force) {
    const isTL = st.view === 'timeline'
    st.list.classList.toggle('v04mem-hidden', isTL)
    st.timeline.classList.toggle('v04mem-hidden', !isTL)
    if (st.bar) {
      st.bar.dataset.v04memActive = st.view
      $$('[data-v04mem-view]', st.bar).forEach((b) => {
        const on = b.dataset.v04memView === st.view
        b.classList.toggle('is-on', on)
        b.setAttribute('aria-pressed', on ? 'true' : 'false')
      })
    }
    if (isTL) buildTimeline(st)
    else {
      st.timeline.innerHTML = ''
      updateHint(st)
    }
  }

  function setView(st, view) {
    if (view !== 'flow' && view !== 'timeline') return
    if (st.view === view) {
      if (view === 'timeline') buildTimeline(st)
      return
    }
    st.view = view
    applyView(st, true)
  }

  function onListChanged(st) {
    enhanceAll(st.list)
    if (st.view === 'timeline') buildTimeline(st)
    else updateHint(st)
  }

  function setupContainer(cfg) {
    const list = $(cfg.listSel)
    if (!list) return false
    let st = states.get(cfg.name)
    if (st && st.list === list && st.bar && st.bar.isConnected && st.timeline && st.timeline.isConnected) {
      enhanceAll(list)
      return true
    }
    if (st && st.obs) { try { st.obs.disconnect() } catch {} }

    const bar = doc.createElement('div')
    bar.className = 'v04mem-viewbar'
    bar.dataset.v04memBar = cfg.name
    bar.dataset.v04memActive = 'flow'
    bar.setAttribute('role', 'group')
    bar.setAttribute('aria-label', cfg.label + '视图切换')
    bar.innerHTML = '<span class="v04mem-vlabel">视图</span>'
      + '<div class="v04mem-seg">'
      + '<button type="button" class="v04mem-vbtn is-on" data-v04mem-view="flow" aria-pressed="true"><i class="v04mem-ico" aria-hidden="true"></i>卡片流</button>'
      + '<button type="button" class="v04mem-vbtn" data-v04mem-view="timeline" aria-pressed="false"><i class="v04mem-ico" aria-hidden="true"></i>时间轴</button>'
      + '</div>'
      + '<span class="v04mem-vhint" data-v04mem-hint aria-live="polite"></span>'

    const timeline = doc.createElement('div')
    timeline.className = 'v04mem-tlwrap v04mem-hidden'
    timeline.dataset.v04memTl = cfg.name

    const prevView = st && (st.view === 'timeline' || st.view === 'flow') ? st.view : 'flow'
    list.parentNode.insertBefore(bar, list)
    list.parentNode.insertBefore(timeline, list.nextSibling)

    st = { name: cfg.name, list, bar, timeline, view: prevView, hint: bar.querySelector('[data-v04mem-hint]'), obs: null }
    states.set(cfg.name, st)

    // 视图切换（事件委托）
    bar.addEventListener('click', (e) => {
      const b = e.target.closest('[data-v04mem-view]')
      if (!b || !bar.contains(b)) return
      e.preventDefault()
      setView(st, b.dataset.v04memView)
    })

    // 时间轴内的点击：切换视图 / 展开原话 / 打开卡片详情（原有 openCard）
    timeline.addEventListener('click', (e) => {
      const t = e.target
      const viewBtn = t.closest('[data-v04mem-view]')
      if (viewBtn && timeline.contains(viewBtn)) {
        e.preventDefault()
        setView(st, viewBtn.dataset.v04memView)
        return
      }
      const rawBtn = t.closest('[data-v04mem-raw]')
      if (rawBtn && timeline.contains(rawBtn)) {
        e.preventDefault()
        e.stopPropagation()
        const card = rawBtn.closest('.mcard')
        if (card && timeline.contains(card)) toggleRaw(card, rawBtn)
        return
      }
      if (t.closest('[data-v04mem-rawbox]')) { e.stopPropagation(); return }
      const card = t.closest('.mcard')
      if (card && timeline.contains(card)) {
        e.preventDefault()
        openCardById(card.dataset.id)
      }
    })

    // 原列表被搜索/筛选重渲染时：只增量增强新卡；时间轴按当前可见卡重建
    const obs = new MutationObserver(() => onListChanged(st))
    obs.observe(list, { childList: true })
    st.obs = obs

    enhanceAll(list)
    applyView(st, true)
    return true
  }

  /* 根容器被整块重渲染（例如 memory 页重建）时自动重新挂载 */
  function watchRoots() {
    for (const sel of ['#pageMemory', '#memory']) {
      const root = $(sel)
      if (!root || root._v04memWatch) continue
      const mo = new MutationObserver(() => scheduleBoot())
      mo.observe(root, { childList: true })
      root._v04memWatch = mo
    }
  }

  let bootTries = 0
  let bootTimer = 0
  function boot() {
    refreshIndex()
    installOpenCardCompat()
    let missing = false
    for (const cfg of CONTAINERS) {
      if (!setupContainer(cfg)) missing = true
    }
    watchRoots()
    if (missing && bootTries++ < 40) bootTimer = setTimeout(boot, 120)
  }
  function scheduleBoot() {
    clearTimeout(bootTimer)
    bootTimer = setTimeout(boot, 0)
  }

  function start() {
    injectStyle()
    boot()
  }
  if (doc.head) injectStyle()
  if (doc.readyState === 'loading') doc.addEventListener('DOMContentLoaded', start, { once: true })
  else start()
})()
