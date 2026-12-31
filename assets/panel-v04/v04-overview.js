/* =============================================================================
 * v04-overview.js — v0.4 面板「总览：分层数字仪表 + 三守恒三本账」
 *
 * 只做表现层增强；不改 index.html / make-patch 脚本 / server / mount /
 * proposals.js / sea-ui.js；不写 live、不碰数据根、不碰「硅基生命」。
 * 样式由本文件注入 <style id="v04ov-style">，类名前缀统一 .v04ov-，
 * 颜色取 sea-ui.js 设好的 var(--sea-accent) / var(--sea-gold)，缺口统一暗橙。
 *
 * ── 接入方式 ────────────────────────────────────────────────────────────────
 * 1) 文件位置：experiments/panel-v04-real/v04-overview.js
 * 2) scripts/make-panel-v04.mjs 第 94 行已自动识别并注入：
 *       <script src="v04-overview.js"></script>
 *    注入顺序在 proposals.js → sea-ui.js → v04-shell.js 之后、</body> 之前。
 * 3) 让页面能取到本文件（二选一，由 lead/部署侧做，本文件不改）：
 *    - 8793 预览：server 静态白名单加 /v04-overview.js → 本文件
 *      （panel-v04-server.mjs 目前只放行 proposals.js / sea-ui.js 等）；
 *    - DSH 挂载：lib/fusion-mount.js 已把 /consciousness/home/v04-overview.js
 *      列进白名单，文件同步到 assets/panel-v04/ 即可。
 * 4) 本文件在 window.__V04 就绪后自动挂载；不依赖任何其他 v04-*.js。
 *    （若放在 <head> 或早于数据脚本加载，会等 DOMContentLoaded / load 再试。）
 *
 * ── 替换 / 新增的 DOM（只动这些） ────────────────────────────────────────────
 * 替换：
 *   - .hero .hero-meta（总览英雄区五个静态数字）
 *       → div#v04ovInstrument.v04ov-instr[data-v04ov="hero-instrument"]
 *         内含 .v04ov-stats（5 个主数字）+ .v04ov-gaps（3 个暗橙缺口 chip）
 *   - #conservation .ledger（总览「三守恒」的三条 .lrow）
 *       保留 .ledger 容器与 #conservation 位置，内容替换为：
 *       .v04ov-ledgers[data-v04ov="ledgers"]（图例 + 3 个 button.v04ov-ledger）
 *   - .hero .eyebrow 中过期的快照日期：仅当文本里的 YYYY-MM-DD 与
 *       window.__V04.asOf 不同，才把日期改成真数据日期（避免「仪表 12-28、
 *       上方横幅 12-27」自相矛盾；其余文字不动）。
 * 新增（自建，不碰现有 #drawer / #dBody / #mask，避免和卡片抽屉互相抢状态）：
 *   - #v04ovDrawer.v04ov-drawer（右侧滑入，当前海色描边/光晕）
 *   - #v04ovMask.v04ov-mask（遮罩，点击关闭）
 *   - #v04ovTip.v04ov-tip（自制统计口径 tooltip）
 * 原 #drawer/#dBody、.mcard、搜索、筛选、turn 账等一律不碰。
 *
 * ── 数字真值来源（全部来自 window.__V04，不造数） ────────────────────────────
 *   主数字：cards.total / cards.edges / cards.evidence / cards.rules /
 *           cards.episodes（辅助：cards.alive / cards.cov / cards.pins）
 *   缺口 chip：cards.review（待复核） / cards.old（旧值） /
 *             cards.promisesOpen（待兑现承诺，辅助 cards.promises）
 *   身份账：IDENT.version/name/role/relationshipNote/updated/boundaries/
 *           aliases/episodes/goals/projects/lease/provider；
 *           SHITAI.counts（selfVersions/narrative/boundaries/goals/projects）、
 *           SHITAI.self / SHITAI.narrative / AUTO.chars / AUTO.lines；
 *           TRACE 里「身份档」那一行的「本轮未记 load」；
 *           缺口按 6 个字段（身份档/关系/边界/自传/目标/项目）计算，不采用
 *           CONS[0].p=100 冒充实时通过。
 *   记忆账：cards.total/alive/edges/evidence/cov/review/old/promises/
 *           promisesOpen/rules/factN/pins；PROMISES / REVIEWS / OLDS 明细。
 *   情绪账：CONS[2].gv / rows / badge / law / note / p；
 *           运行态未接时只写「未接 / 只作背景」，整圈琥珀虚点，不画假进度；
 *           离线观测 obsRank 标 synthetic，不当真值；CONS[2].p=100 也不画成进度。
 *
 * ── 交互 / 无障碍 ────────────────────────────────────────────────────────────
 *   - 主数字 hover / 键盘 focus 显示统计口径 tooltip（同时保留 title 作降级，
 *     桌面端挂载后由自制 tooltip 接管；触屏点数字也能看口径）。
 *   - 缺口 chip 是真按钮：hover/focus 看口径，点击直接打开「记忆账」抽屉。
 *   - 每本账是一整行 button：点击 / Enter / Space 打开右侧抽屉，抽屉带当前
 *     海色；点遮罩、点 ✕、按 Esc 关闭，焦点回到触发按钮。
 *   - prefers-reduced-motion：关闭环形描边、脉搏线、抽屉过渡；body.still 下
 *     由页面原有规则一并关闭（截屏稳定）。
 *   - 不用 <table>；数字用等宽 tabular-nums；手机宽度下 3+2 主数字、抽屉 94vw。
 *
 * ── 调试 / 截图参数 ──────────────────────────────────────────────────────────
 *   ?noov=1                     跳过挂载（A/B 对比）
 *   ?ovledger=id|mem|emo        加载后直接打开某本账抽屉（截图/验收）
 *   ?ovtip=total|edges|evidence|rules|episodes|review|old|promisesOpen
 *                               强制显示某项统计口径 tooltip（截图/验收）
 *   测试钩子：html[data-v04ov-ready="1"] / html[data-v04ov-error]
 *             [data-v04ov="hero-instrument"]、[data-v04ov-stat="…"]、
 *             [data-v04ov-gap="…"]、[data-v04ov="ledgers"]、
 *             [data-v04ov-ledger="id|mem|emo"]、[data-v04ov-drawer]、
 *             [data-v04ov-mask]、[data-v04ov-tip]
 *   对外只读 API：window.V04Overview = { open(key), close(), ledgers, data }
 *
 * 只读：不 fetch、不写 storage、不写 live。
 * ========================================================================== */
(() => {
  'use strict'

  if (window.__v04OverviewLoaded) return
  const q = new URLSearchParams(location.search)
  if (q.get('noov') === '1') return

  const doc = document
  const $ = (sel, root = doc) => root.querySelector(sel)
  const $$ = (sel, root = doc) => Array.from(root.querySelectorAll(sel))
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]))
  const arr = (x) => (Array.isArray(x) ? x : [])
  const num = (v, d) => { const x = Number(v); return Number.isFinite(x) ? x : (d == null ? 0 : d) }
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v))
  const fmtInt = (v) => {
    const x = Math.round(num(v, 0))
    return (x < 0 ? '-' : '') + String(Math.abs(x)).replace(/\B(?=(\d{3})+(?!\d))/g, ',')
  }
  const fmtPct = (v) => {
    const x = Math.round(num(v, 0) * 10) / 10
    return (Number.isInteger(x) ? String(x) : x.toFixed(1)) + '%'
  }
  const snip = (s, n) => {
    const t = String(s == null ? '' : s).replace(/\s+/g, ' ').trim()
    return t.length > n ? t.slice(0, n) + '…' : t
  }
  const normKey = (k) => {
    const s = String(k == null ? '' : k).trim().toLowerCase()
    if (s === 'id' || s === 'identity' || s === 'ident') return 'id'
    if (s === 'mem' || s === 'memory' || s === 'remember') return 'mem'
    if (s === 'emo' || s === 'emotion' || s === 'mood' || s === 'memo') return 'emo'
    return ''
  }

  /* ------------------------------------------------------------------ *
   * 样式（只注入本文件用到的类；前缀 .v04ov-；暗底金线 + 宋体标题 + 玻璃）
   * ------------------------------------------------------------------ */
  const STYLE = `
:root{
  --v04ov-sea:var(--sea-accent,var(--gold,#d9b675));
  --v04ov-sea-hi:var(--sea-accent-hi,var(--sea-accent,var(--gold-hi,#f6e3bc)));
  --v04ov-sea-dim:var(--sea-accent-dim,var(--gold-dim,#8f7448));
  --v04ov-amber:#e0a064;
  --v04ov-amber-hi:#f0bd86;
  --v04ov-amber-dim:#b97f49;
  --v04ov-amber-bg:rgba(186,112,48,.14);
  --v04ov-amber-line:rgba(224,160,100,.42);
}

/* ---------- 总览英雄区：分层数字仪表 ---------- */
.v04ov-instr{position:relative;margin:2px 0 23px;padding:13px 15px 11px;border-radius:15px;border:1px solid color-mix(in srgb,var(--v04ov-sea) 24%,transparent);background:linear-gradient(180deg,rgba(12,17,24,.70),rgba(8,11,16,.46));backdrop-filter:blur(14px);box-shadow:inset 0 1px 0 rgba(255,255,255,.05),0 18px 50px rgba(0,0,0,.28);overflow:hidden}
.v04ov-instr::before{content:"";position:absolute;left:14px;right:14px;top:0;height:1px;background:linear-gradient(90deg,transparent,color-mix(in srgb,var(--v04ov-sea) 55%,transparent),transparent);opacity:.8;pointer-events:none}
.v04ov-ihead{display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;margin-bottom:9px}
.v04ov-ik{font-family:var(--mono);font-size:8px;letter-spacing:.2em;color:var(--v04ov-sea-dim);display:inline-flex;align-items:center;gap:6px;white-space:nowrap}
.v04ov-ik::before{content:"";width:5px;height:5px;border-radius:50%;background:var(--v04ov-sea);box-shadow:0 0 8px var(--v04ov-sea);opacity:.9}
.v04ov-imeta{display:flex;gap:9px;flex-wrap:wrap;font-size:8px;letter-spacing:.07em;color:#7c848b}
.v04ov-imeta span:last-child{color:#a79f8e}
.v04ov-stats{display:grid;grid-template-columns:repeat(5,minmax(0,1fr));gap:6px;align-items:end}
.v04ov-stat{min-width:0;padding:5px 2px;border-radius:8px;cursor:help;outline:none;transition:background .2s ease}
.v04ov-stat:hover,.v04ov-stat:focus-visible{background:color-mix(in srgb,var(--v04ov-sea) 7%,transparent)}
.v04ov-stat:focus-visible{box-shadow:0 0 0 1px color-mix(in srgb,var(--v04ov-sea) 55%,transparent)}
.v04ov-k{display:block;font-size:9px;letter-spacing:.14em;color:#8b9298;margin-bottom:4px;white-space:nowrap}
.v04ov-v{display:flex;align-items:baseline;gap:3px;min-width:0;white-space:nowrap}
.v04ov-v b{font-family:var(--mono);font-weight:500;font-size:clamp(24px,2.35vw,34px);line-height:.95;letter-spacing:-.025em;color:var(--v04ov-sea);text-shadow:0 0 24px color-mix(in srgb,var(--v04ov-sea) 26%,transparent);font-variant-numeric:tabular-nums}
.v04ov-v i{font-style:normal;font-size:9.5px;letter-spacing:.06em;color:#878e95;transform:translateY(-2px)}
.v04ov-v.is-long b{font-size:clamp(19px,1.85vw,28px)}
.v04ov-s{display:block;margin-top:5px;font-size:8.5px;line-height:1.5;letter-spacing:.03em;color:#747c83;overflow-wrap:anywhere}
.v04ov-gaps{display:flex;align-items:center;gap:7px;flex-wrap:wrap;margin-top:10px;padding-top:9px;border-top:1px dashed color-mix(in srgb,var(--v04ov-sea) 16%,transparent)}
.v04ov-gaps-k{font-size:8.5px;letter-spacing:.15em;color:var(--v04ov-amber-dim);white-space:nowrap}
.v04ov-chip{display:inline-flex;align-items:baseline;gap:4px;background:var(--v04ov-amber-bg);border:1px solid var(--v04ov-amber-line);color:var(--v04ov-amber);border-radius:999px;padding:3px 9px;font-family:inherit;font-size:8.5px;letter-spacing:.05em;line-height:1.6;cursor:pointer;outline:none;transition:border-color .18s ease,background .18s ease,box-shadow .18s ease}
.v04ov-chip b{font-family:var(--mono);font-weight:500;font-size:11.5px;color:var(--v04ov-amber-hi);letter-spacing:0}
.v04ov-chip i{font-style:normal;font-size:8px;opacity:.72}
.v04ov-chip.is-zero{background:rgba(186,112,48,.06);border-color:rgba(224,160,100,.24);color:#c39265}
.v04ov-chip.is-zero b{color:#d8a474}
.v04ov-chip.has-gap{box-shadow:0 0 0 1px rgba(224,160,100,.06),0 4px 18px rgba(186,112,48,.12)}
.v04ov-chip:hover,.v04ov-chip:focus-visible{border-color:var(--v04ov-amber);background:rgba(196,122,58,.22);color:var(--v04ov-amber-hi)}
.v04ov-chip:focus-visible{box-shadow:0 0 0 2px rgba(224,160,100,.35)}

/* ---------- 三守恒：三本账（每本一行） ---------- */
.v04ov-ledgers{display:grid;gap:8px}
.v04ov-legend{display:flex;justify-content:space-between;gap:8px;flex-wrap:wrap;font-size:8px;letter-spacing:.05em;color:#6d757c;margin:0 0 1px;padding:0 2px;line-height:1.6}
.v04ov-legend b{color:var(--v04ov-sea-dim);font-weight:500}
.v04ov-ledger{position:relative;display:flex;align-items:flex-start;gap:11px;width:100%;text-align:left;appearance:none;-webkit-appearance:none;background:linear-gradient(180deg,rgba(255,255,255,.028),rgba(255,255,255,.008));border:1px solid rgba(255,255,255,.06);border-radius:13px;padding:11px 11px 10px 12px;color:inherit;font-family:inherit;cursor:pointer;overflow:hidden;outline:none;transition:border-color .22s ease,background .22s ease,box-shadow .22s ease}
.v04ov-ledger::before{content:"";position:absolute;left:0;top:0;bottom:0;width:2px;background:linear-gradient(180deg,var(--v04ov-sea),color-mix(in srgb,var(--v04ov-sea) 18%,transparent));opacity:.82;pointer-events:none}
.v04ov-ledger::after{content:"";position:absolute;left:0;right:0;top:0;height:1px;background:linear-gradient(90deg,color-mix(in srgb,var(--v04ov-sea) 36%,transparent),transparent 70%);opacity:.65;pointer-events:none}
.v04ov-ledger.is-wait-row::before{background:linear-gradient(180deg,var(--v04ov-amber),rgba(224,160,100,.16))}
.v04ov-ledger:hover{border-color:color-mix(in srgb,var(--v04ov-sea) 38%,transparent);background:linear-gradient(180deg,color-mix(in srgb,var(--v04ov-sea) 7%,transparent),rgba(255,255,255,.01));box-shadow:0 10px 28px rgba(0,0,0,.25)}
.v04ov-ledger:focus-visible{border-color:color-mix(in srgb,var(--v04ov-sea) 65%,transparent);box-shadow:0 0 0 2px color-mix(in srgb,var(--v04ov-sea) 26%,transparent)}
.v04ov-ledger.is-open{border-color:color-mix(in srgb,var(--v04ov-sea) 52%,transparent);background:linear-gradient(180deg,color-mix(in srgb,var(--v04ov-sea) 9%,transparent),rgba(255,255,255,.012))}

/* 环形账本图：细环 + 琥珀虚点缺口 + 描边动画 */
.v04ov-ring{position:relative;width:56px;height:56px;flex:none;display:grid;place-items:center;margin-top:1px}
.v04ov-ring svg{display:block;width:100%;height:100%;overflow:visible}
.v04ov-ring circle{fill:none}
.v04ov-ring-track{stroke:rgba(255,255,255,.09);stroke-width:2.2}
.v04ov-ring-gap{stroke:var(--v04ov-amber);stroke-width:2.2;stroke-dasharray:1.2 4.6;stroke-linecap:round;opacity:.72}
.v04ov-ring-gap.is-wait{animation:v04ovWait 2.8s ease-in-out infinite}
.v04ov-ring-prog{stroke:var(--v04ov-sea);stroke-width:2.6;stroke-linecap:round;filter:drop-shadow(0 0 4px color-mix(in srgb,var(--v04ov-sea) 55%,transparent));animation:v04ovRingDraw 1.05s cubic-bezier(.2,.8,.24,1) .12s both}
.v04ov-ring-txt{position:absolute;inset:0;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:1px;pointer-events:none;text-align:center}
.v04ov-ring-txt b{font-family:var(--mono);font-weight:500;font-size:11.5px;line-height:1;color:var(--v04ov-sea);letter-spacing:-.02em}
.v04ov-ring-txt small{font-size:6.5px;letter-spacing:.05em;color:#7c858c;white-space:nowrap}
.v04ov-ring.is-wait .v04ov-ring-txt b{color:var(--v04ov-amber);font-family:var(--serif);font-size:11px;letter-spacing:.04em}
.v04ov-ring.is-wait .v04ov-ring-txt small{color:#a68d73}
@keyframes v04ovRingDraw{from{stroke-dashoffset:var(--v04ov-full)}to{stroke-dashoffset:var(--v04ov-off)}}
@keyframes v04ovWait{0%,100%{opacity:.35}50%{opacity:.95}}

.v04ov-lmain{flex:1;min-width:0;display:flex;flex-direction:column;gap:3px}
.v04ov-ltop{display:flex;align-items:center;gap:6px;flex-wrap:wrap;min-width:0}
.v04ov-ltitle{font-family:var(--serif);font-size:15px;font-weight:500;color:#f0e6d3;letter-spacing:.03em;line-height:1.35}
.v04ov-status{font-size:7.5px;letter-spacing:.07em;padding:2px 6px;border-radius:999px;border:1px solid rgba(255,255,255,.08);color:#8f969b;white-space:nowrap;line-height:1.5}
.v04ov-status.is-ok{color:var(--v04ov-sea);border-color:color-mix(in srgb,var(--v04ov-sea) 32%,transparent);background:color-mix(in srgb,var(--v04ov-sea) 6%,transparent)}
.v04ov-status.is-wait{color:var(--v04ov-amber);border-color:var(--v04ov-amber-line);background:var(--v04ov-amber-bg)}
.v04ov-llaw{font-family:var(--mono);font-size:8px;letter-spacing:.02em;color:#8d8371;line-height:1.5;overflow-wrap:anywhere}
.v04ov-lsum{font-size:9.5px;line-height:1.7;color:#8b9197;letter-spacing:.01em;overflow-wrap:anywhere}
.v04ov-lsum b{font-family:var(--mono);font-weight:500;color:#e3d5bb;font-size:10.5px;letter-spacing:0}
.v04ov-lsum2{font-size:8.5px;line-height:1.65;color:#7e858b;overflow-wrap:anywhere}
.v04ov-lsum2 b{font-family:var(--mono);font-weight:400;color:#b9ad96}
.v04ov-lp{white-space:nowrap;word-break:keep-all;overflow-wrap:normal}
.v04ov-pulse{display:block;width:100%;height:14px;margin:1px 0 0;overflow:visible}
.v04ov-pulse-fill{fill:none;stroke:var(--v04ov-sea);stroke-width:1.2;stroke-linecap:round;stroke-linejoin:round;opacity:.85;animation:v04ovPulse 3.6s ease-in-out infinite}
.v04ov-pulse-gap{fill:none;stroke:var(--v04ov-amber);stroke-width:1.1;stroke-dasharray:2 4;stroke-linecap:round;opacity:.62;animation:v04ovGapPulse 3.6s ease-in-out infinite}
.v04ov-pulse-dot{fill:var(--v04ov-sea);animation:v04ovDot 2.4s ease-in-out infinite;filter:drop-shadow(0 0 4px var(--v04ov-sea))}
@keyframes v04ovPulse{0%,100%{opacity:.55}50%{opacity:1}}
@keyframes v04ovGapPulse{0%,100%{opacity:.42}50%{opacity:.82}}
@keyframes v04ovDot{0%,100%{opacity:.55}50%{opacity:1}}
.v04ov-lgaps{display:flex;flex-wrap:wrap;gap:4px;margin-top:2px}
.v04ov-gap{font-size:7.5px;letter-spacing:.04em;color:var(--v04ov-amber);border:1px solid rgba(224,160,100,.28);background:rgba(186,112,48,.08);border-radius:5px;padding:2px 5px;line-height:1.5;overflow-wrap:anywhere}
.v04ov-gap.is-none{color:#7d858b;border-color:rgba(255,255,255,.07);background:rgba(255,255,255,.02)}
.v04ov-lgo{flex:none;display:inline-flex;align-items:center;gap:2px;font-size:8px;letter-spacing:.06em;color:#7c848b;margin-top:2px;white-space:nowrap;transition:color .2s ease,transform .2s ease}
.v04ov-lgo i{font-style:normal;font-size:13px;line-height:1;transform:translateY(-1px)}
.v04ov-ledger:hover .v04ov-lgo{color:var(--v04ov-sea-hi);transform:translateX(1px)}

/* ---------- 账本抽屉（自建，从右滑入，带当前海色） ---------- */
.v04ov-mask{position:fixed;inset:0;z-index:84;background:rgba(2,4,7,.62);backdrop-filter:blur(3px);opacity:0;pointer-events:none;visibility:hidden;transition:opacity .26s ease,visibility 0s linear .3s}
.v04ov-mask.on{opacity:1;pointer-events:auto;visibility:visible;transition:opacity .26s ease,visibility 0s}
.v04ov-drawer{position:fixed;top:0;right:0;bottom:0;width:min(492px,94vw);z-index:86;display:flex;flex-direction:column;background:linear-gradient(180deg,color-mix(in srgb,var(--v04ov-sea) 7%,#0c1118) 0%,#080b10 46%,#070a0e 100%);border-left:1px solid color-mix(in srgb,var(--v04ov-sea) 46%,transparent);box-shadow:-34px 0 90px rgba(0,0,0,.66),-1px 0 0 color-mix(in srgb,var(--v04ov-sea) 18%,transparent);transform:translateX(102%);visibility:hidden;outline:none;overflow:hidden;transition:transform .42s cubic-bezier(.2,.8,.2,1),visibility 0s linear .42s}
.v04ov-drawer.on{transform:translateX(0);visibility:visible;transition:transform .42s cubic-bezier(.2,.8,.2,1),visibility 0s}
.v04ov-drawer::before{content:"";position:absolute;left:0;top:0;bottom:0;width:2px;background:linear-gradient(180deg,var(--v04ov-sea),color-mix(in srgb,var(--v04ov-sea) 12%,transparent) 70%,transparent);opacity:.85;pointer-events:none}
.v04ov-dhead{display:flex;align-items:flex-start;justify-content:space-between;gap:12px;padding:22px 22px 15px;border-bottom:1px solid color-mix(in srgb,var(--v04ov-sea) 16%,transparent);min-width:0;flex:none}
.v04ov-deyebrow{display:flex;align-items:center;gap:8px;font-family:var(--mono);font-size:8.5px;letter-spacing:.24em;color:var(--v04ov-sea);margin-bottom:8px;overflow-wrap:anywhere}
.v04ov-deyebrow::before{content:"";flex:none;width:18px;height:1px;background:linear-gradient(90deg,transparent,var(--v04ov-sea))}
.v04ov-dhead h3{font-family:var(--serif);font-weight:500;font-size:23px;line-height:1.4;margin:0;color:#f4ead7;letter-spacing:.03em;overflow-wrap:anywhere}
.v04ov-dx{flex:none;width:30px;height:30px;border-radius:8px;border:1px solid rgba(255,255,255,.09);background:rgba(255,255,255,.02);color:#a9a294;cursor:pointer;font-size:13px;line-height:1;transition:color .18s ease,border-color .18s ease}
.v04ov-dx:hover,.v04ov-dx:focus-visible{color:var(--v04ov-sea-hi);border-color:color-mix(in srgb,var(--v04ov-sea) 50%,transparent);outline:none}
.v04ov-dbody{flex:1;min-height:0;overflow-y:auto;overflow-x:hidden;overscroll-behavior:contain;padding:17px 22px 26px}
.v04ov-dbody::-webkit-scrollbar{width:5px}
.v04ov-dbody::-webkit-scrollbar-thumb{background:color-mix(in srgb,var(--v04ov-sea) 28%,transparent);border-radius:5px}
.v04ov-dmeta{display:flex;flex-wrap:wrap;gap:6px;margin-bottom:14px}
.v04ov-dm{font-size:8.5px;letter-spacing:.04em;color:#949ba0;border:1px solid rgba(255,255,255,.08);border-radius:4px;padding:3px 6px;line-height:1.5;max-width:100%;overflow-wrap:anywhere}
.v04ov-dm.is-accent{color:var(--v04ov-sea);border-color:color-mix(in srgb,var(--v04ov-sea) 32%,transparent);background:color-mix(in srgb,var(--v04ov-sea) 5%,transparent)}
.v04ov-dm.is-gap{color:var(--v04ov-amber);border-color:var(--v04ov-amber-line);background:var(--v04ov-amber-bg)}
.v04ov-dhero{display:flex;align-items:center;gap:14px;padding:12px 13px;border-radius:14px;border:1px solid color-mix(in srgb,var(--v04ov-sea) 20%,transparent);background:linear-gradient(180deg,rgba(255,255,255,.028),rgba(255,255,255,.006));margin-bottom:16px}
.v04ov-dhero .v04ov-ring{width:66px;height:66px;margin:0;flex:none}
.v04ov-dhero .v04ov-ring-txt b{font-size:13.5px}
.v04ov-dhero .v04ov-ring-txt small{font-size:7px}
.v04ov-dhero-copy{min-width:0}
.v04ov-dhero-copy b{display:block;font-family:var(--serif);font-size:16px;font-weight:500;color:#f1e7d4;letter-spacing:.03em;line-height:1.45;margin-bottom:3px;overflow-wrap:anywhere}
.v04ov-dhero-copy span{display:block;font-size:9px;line-height:1.75;color:#858d93;overflow-wrap:anywhere}
.v04ov-dsec{margin-bottom:17px}
.v04ov-dsec>h4{display:flex;align-items:center;gap:7px;font-family:var(--mono);font-size:8.5px;letter-spacing:.22em;color:var(--v04ov-sea-dim);font-weight:500;margin:0 0 8px}
.v04ov-dsec>h4::before{content:"";flex:none;width:12px;height:1px;background:var(--v04ov-sea);opacity:.7}
.v04ov-lawbox{border-left:2px solid color-mix(in srgb,var(--v04ov-sea) 55%,transparent);background:linear-gradient(90deg,color-mix(in srgb,var(--v04ov-sea) 6%,transparent),transparent 70%);border-radius:0 10px 10px 0;padding:10px 12px;margin-bottom:9px}
.v04ov-law{font-family:var(--mono);font-size:10.5px;letter-spacing:.01em;color:var(--v04ov-sea-hi);line-height:1.6;overflow-wrap:anywhere}
.v04ov-law small{display:block;font-family:var(--sans);font-size:9.5px;line-height:1.8;color:#8f969b;margin-top:5px;letter-spacing:.02em}
.v04ov-crit{margin:0;padding:0;list-style:none;display:grid;gap:5px}
.v04ov-crit li{position:relative;padding-left:12px;font-size:10.5px;line-height:1.8;color:#b5b2a9;letter-spacing:.01em;overflow-wrap:anywhere}
.v04ov-crit li::before{content:"";position:absolute;left:2px;top:8px;width:4px;height:4px;border-radius:50%;background:var(--v04ov-sea);opacity:.65}
.v04ov-drows{display:grid;gap:0;border-top:1px solid rgba(255,255,255,.055)}
.v04ov-drow{display:flex;justify-content:space-between;align-items:baseline;gap:10px;flex-wrap:wrap;padding:7px 0;border-bottom:1px dashed rgba(255,255,255,.06);font-size:10.5px;line-height:1.7;color:#979ea3}
.v04ov-dk{flex:none;min-width:0;letter-spacing:.02em}
.v04ov-dv{font-family:var(--mono);font-size:10.5px;color:#e0d3ba;text-align:right;overflow-wrap:anywhere;word-break:break-word;max-width:72%;display:inline-flex;align-items:baseline;justify-content:flex-end;gap:6px;flex-wrap:wrap}
.v04ov-drow.is-gap .v04ov-dv{color:var(--v04ov-amber-hi)}
.v04ov-dgap{font-family:var(--sans);font-style:normal;font-size:7.5px;letter-spacing:.06em;color:var(--v04ov-amber);border:1px solid var(--v04ov-amber-line);background:var(--v04ov-amber-bg);border-radius:4px;padding:1px 4px;line-height:1.4;white-space:nowrap}
.v04ov-dchips{display:flex;flex-wrap:wrap;gap:6px}
.v04ov-dchip{font-size:9px;line-height:1.6;letter-spacing:.03em;color:var(--v04ov-amber);border:1px solid var(--v04ov-amber-line);background:var(--v04ov-amber-bg);border-radius:6px;padding:3px 7px;overflow-wrap:anywhere}
.v04ov-dchip.is-none{color:#8b9298;border-color:rgba(255,255,255,.08);background:rgba(255,255,255,.02)}
.v04ov-notice{border:1px solid var(--v04ov-amber-line);border-radius:12px;background:linear-gradient(180deg,rgba(186,112,48,.13),rgba(186,112,48,.05));padding:11px 12px;margin-bottom:14px}
.v04ov-notice b{display:block;font-family:var(--serif);font-size:14px;font-weight:500;color:var(--v04ov-amber-hi);letter-spacing:.04em;margin-bottom:4px}
.v04ov-notice span{display:block;font-size:10.5px;line-height:1.85;color:#bcae9c}
.v04ov-items{display:grid;gap:6px}
.v04ov-item{display:flex;align-items:baseline;gap:7px;flex-wrap:wrap;padding:7px 9px;border:1px solid rgba(255,255,255,.055);border-radius:9px;background:rgba(255,255,255,.018);font-size:10px;line-height:1.7;color:#b8b4aa;overflow-wrap:anywhere}
.v04ov-item .itag{flex:none;font-size:7.5px;letter-spacing:.04em;color:var(--v04ov-amber);border:1px solid var(--v04ov-amber-line);border-radius:4px;padding:1px 5px;line-height:1.5}
.v04ov-item .iid{flex:none;font-family:var(--mono);font-size:8.5px;color:#7f878d}
.v04ov-item b{font-weight:400;color:#d8d1c2}
.v04ov-quote{font-size:11px;line-height:1.85;color:#c9c2b3;border-left:2px solid color-mix(in srgb,var(--v04ov-sea) 42%,transparent);padding:2px 0 2px 11px;margin:6px 0 0;overflow-wrap:anywhere}
.v04ov-quote small{display:block;font-size:8.5px;color:#7d858b;margin-top:3px;letter-spacing:.04em}
.v04ov-dempty{font-size:10px;line-height:1.8;color:#838a90;padding:4px 0}
.v04ov-dfoot{font-size:8.5px;line-height:1.8;color:#656d74;border-top:1px solid rgba(255,255,255,.06);padding-top:11px;margin-top:16px;overflow-wrap:anywhere}
.v04ov-dfoot code{font-family:var(--mono);font-size:8px;color:#8b8779;word-break:break-word}

/* ---------- 自制统计口径 tooltip ---------- */
.v04ov-tip{position:fixed;left:0;top:0;z-index:150;max-width:min(300px,calc(100vw - 20px));padding:8px 10px;border-radius:9px;border:1px solid color-mix(in srgb,var(--v04ov-sea) 36%,transparent);background:rgba(8,12,17,.97);backdrop-filter:blur(10px);color:#e6dcc8;font-family:var(--sans);font-size:10.5px;line-height:1.78;letter-spacing:.01em;box-shadow:0 14px 38px rgba(0,0,0,.55),inset 0 1px 0 rgba(255,255,255,.05);opacity:0;transform:translateY(4px);pointer-events:none;transition:opacity .14s ease,transform .14s ease;overflow-wrap:anywhere;word-break:break-word}
.v04ov-tip.on{opacity:1;transform:none}
.v04ov-tip::after{content:"";position:absolute;left:var(--v04ov-arrow-x,50%);width:7px;height:7px;background:rgba(8,12,17,.97);border-right:1px solid color-mix(in srgb,var(--v04ov-sea) 36%,transparent);border-bottom:1px solid color-mix(in srgb,var(--v04ov-sea) 36%,transparent);transform:translateX(-50%) rotate(45deg)}
.v04ov-tip[data-place="above"]::after{bottom:-4.5px}
.v04ov-tip[data-place="below"]::after{top:-4.5px;transform:translateX(-50%) rotate(225deg)}

/* ---------- 手机宽度 ---------- */
@media (max-width:760px){
  /* 仪表把英雄区撑高了：手机端隐藏“向下”提示，避免压在 lens 按钮上 */
  .hero.v04ov-hero .scrollhint{display:none}
  .v04ov-instr{margin-bottom:18px;padding:11px 11px 9px;border-radius:13px}
  .v04ov-ihead{margin-bottom:8px}
  .v04ov-stats{grid-template-columns:repeat(6,minmax(0,1fr));gap:8px 6px}
  .v04ov-stat{grid-column:span 2}
  .v04ov-stat:nth-child(4),.v04ov-stat:nth-child(5){grid-column:span 3}
  .v04ov-v b{font-size:28px}
  .v04ov-v.is-long b{font-size:22px}
  .v04ov-s{font-size:8px}
  .v04ov-gaps{margin-top:9px;padding-top:8px;gap:6px}
  .v04ov-chip{font-size:8px;padding:3px 8px}
  .v04ov-ledger{padding:10px 9px 9px;gap:9px}
  .v04ov-ring{width:48px;height:48px}
  .v04ov-ring-txt b{font-size:10.5px}
  .v04ov-ring-txt small{font-size:6px}
  .v04ov-ltitle{font-size:14px}
  .v04ov-lgo{display:none}
  .v04ov-dhead{padding:18px 16px 13px}
  .v04ov-dbody{padding:14px 16px 22px}
  .v04ov-dhead h3{font-size:20px}
  .v04ov-dv{max-width:68%}
  .v04ov-dhero .v04ov-ring{width:58px;height:58px}
}
@media (max-width:400px){
  .v04ov-v b{font-size:25px}
  .v04ov-v.is-long b{font-size:20px}
  .v04ov-imeta span:first-child{display:none}
}
@media (prefers-reduced-motion:reduce){
  .v04ov-ring-prog,.v04ov-ring-gap.is-wait,.v04ov-pulse-fill,.v04ov-pulse-gap,.v04ov-pulse-dot{animation:none!important}
  .v04ov-ledger,.v04ov-chip,.v04ov-stat,.v04ov-lgo,.v04ov-tip{transition:none!important}
  .v04ov-drawer{transform:translateX(102%);transition:visibility 0s!important}
  .v04ov-drawer.on{transform:translateX(0)}
  .v04ov-mask{transition:visibility 0s!important}
}
`

  function injectStyle() {
    if (doc.getElementById('v04ov-style')) return
    const st = doc.createElement('style')
    st.id = 'v04ov-style'
    st.textContent = STYLE
    ;(doc.head || doc.documentElement).appendChild(st)
  }

  /* ------------------------------------------------------------------ *
   * 数字建模：只从 window.__V04 取真值，缺字段就降级，不补假数
   * ------------------------------------------------------------------ */
  function buildModel(V) {
    const cards = V.cards || {}
    const CARDS = arr(V.CARDS)
    const RULES = arr(V.RULES)
    const PROMISES = arr(V.PROMISES)
    const REVIEWS = arr(V.REVIEWS)
    const OLDS = arr(V.OLDS)
    const ID = V.IDENT || {}
    const SH = V.SHITAI || {}
    const shc = SH.counts || {}
    const AUTO = V.AUTO || SH.autobiography || {}
    const CONS = arr(V.CONS)
    const TRACE = arr(V.TRACE)
    const cons = {
      id: CONS.find((c) => c && c.key === 'id') || CONS[0] || {},
      mem: CONS.find((c) => c && c.key === 'mem') || CONS[1] || {},
      emo: CONS.find((c) => c && c.key === 'emo') || CONS[2] || {},
    }

    const c = {
      total: num(cards.total, 0),
      alive: num(cards.alive, 0),
      edges: num(cards.edges, 0),
      evidence: num(cards.evidence, CARDS.filter((x) => x && x.ev).length),
      rules: num(cards.rules, RULES.length),
      promises: num(cards.promises, PROMISES.length),
      promisesOpen: num(cards.promisesOpen, PROMISES.length),
      review: num(cards.review, REVIEWS.length),
      old: num(cards.old, OLDS.length),
      pins: num(cards.pins, 0),
      facts: num(cards.factN, CARDS.length),
      goals: num(cards.goalsN, arr(ID.goals).length),
      projects: num(cards.projectsN, arr(ID.projects).length),
      episodes: num(cards.episodes, num(ID.episodes, 0)),
    }
    const hasCov = !(cards.cov === undefined || cards.cov === null || cards.cov === '')
    c.cov = clamp(hasCov ? num(cards.cov, 0) : (c.alive ? (c.evidence / c.alive) * 100 : 0), 0, 100)
    c.cov = Math.round(c.cov * 10) / 10

    const seas = arr(V.seas)
    const seaRec = seas.find((s) => s && s.sea === V.sea) || {}
    const seaName = String((V.header && V.header.name) || seaRec.identityName || ID.name || V.sea || '').trim()
    const asOf = String(V.asOf || '').trim()
    const shortAsOf = String(V.shortAsOf || (asOf ? asOf.slice(11) : '')).trim()
    const accentName = seaRec.accent && seaRec.accent.name ? String(seaRec.accent.name) : ''

    /* ----- 身份账：6 个字段，空字段记缺口 ----- */
    const rawVer = String(ID.version == null ? '' : ID.version).trim()
    const version = rawVer ? (/^v/i.test(rawVer) ? rawVer : 'v' + rawVer) : ''
    const name = String(ID.name || (V.header && V.header.name) || '').trim() || '未写'
    const role = String(ID.role || ID.relationshipNote || '').trim()
    const roleOk = !!role && !/^(关系未写|未写)$/.test(role)
    const boundaries = Math.max(0, num(ID.boundaries, num(shc.boundaries, 0)))
    const aliases = Math.max(0, num(ID.aliases, num(shc.aliases, 0)))
    const episodes = Math.max(0, num(ID.episodes, c.episodes))
    const goalsArr = arr(ID.goals)
    const projectsArr = arr(ID.projects)
    const updated = String(ID.updated || V.idUpdated || '').trim() || '未写'
    const lease = String(ID.lease || '无独立租约').trim()
    const provider = String(ID.provider || '宿主模型开口').trim()
    const autoChars = Math.max(0, num(AUTO.chars, num((SH.autobiography || {}).chars, 0)))
    const autoLines = Math.max(0, num(AUTO.lines, num((SH.autobiography || {}).lines, 0)))
    const idFields = [
      { key: 'card', label: '身份档', filled: !!version && !!name && name !== '未写', value: (version || '未写') + ' · ' + name },
      { key: 'rel', label: '关系', filled: roleOk, value: role || '关系未写' },
      { key: 'boundaries', label: '边界', filled: boundaries > 0, value: fmtInt(boundaries) + ' 条' },
      { key: 'episodes', label: '自传', filled: episodes > 0, value: fmtInt(episodes) + ' 条' },
      { key: 'goals', label: '目标', filled: goalsArr.length > 0, value: fmtInt(goalsArr.length) + ' 条' },
      { key: 'projects', label: '项目', filled: projectsArr.length > 0, value: fmtInt(projectsArr.length) + ' 条' },
    ]
    const idFilled = idFields.filter((f) => f.filled).length
    const idTotal = idFields.length
    const idPct = Math.round((idFilled / idTotal) * 1000) / 10
    const idTrace = TRACE.find((t) => t && (String(t.n) === '01' || /身份档/.test(String(t.t || '')))) || null
    const idLoad = idTrace ? String(idTrace.st || '').trim() : ''
    const idLoadGap = !!(idTrace && (/未记|未接/.test(idLoad) || idTrace.cls === 'gap'))
    const idGaps = idFields.filter((f) => !f.filled).map((f) => {
      if (f.key === 'card') return '身份档未写'
      if (f.key === 'rel') return '关系未写'
      if (f.key === 'boundaries') return '边界 0 条 · 待补'
      return f.label + ' 0 条'
    })
    if (idLoadGap) idGaps.push('运行态 · ' + (idLoad || '本轮未记 load'))
    const selfs = arr(SH.self)
    const narr = arr(SH.narrative)
    const selfCount = Math.max(0, num(shc.selfVersions, selfs.length))
    const narrCount = Math.max(0, num(shc.narrative, narr.length))

    /* ----- 记忆账 ----- */
    const memGaps = []
    if (c.alive === 0) memGaps.push({ t: '空账 · 没有活着的记忆' })
    else {
      if (c.cov < 100 || c.evidence < c.alive) memGaps.push({ t: '证据覆盖 ' + fmtPct(c.cov) + '（' + fmtInt(c.evidence) + '/' + fmtInt(c.alive) + '）' })
      if (c.review > 0) memGaps.push({ t: '待复核 ' + fmtInt(c.review) + ' 条' })
      if (c.old > 0) memGaps.push({ t: '旧值 ' + fmtInt(c.old) + ' 条' })
      if (c.promisesOpen > 0) memGaps.push({ t: '待兑现承诺 ' + fmtInt(c.promisesOpen) + ' 条' })
    }
    if (!memGaps.length) memGaps.push({ t: '无缺口', none: true })

    /* ----- 情绪账：接本机心跳（consciousness-heart.json）；过 24h 未更新才退回离线快照 ----- */
    const rowOf = (co, label) => {
      const hit = arr(co && co.rows).find((r) => arr(r)[0] === label)
      return hit ? String(hit[1] == null ? '' : hit[1]).trim() : ''
    }
    const heartV = (window.__V04 && window.__V04.HEART) || {}
    const heartFresh = !!heartV.fresh
    const emoRuntime = heartFresh ? '心跳在线' : (rowOf(cons.emo, '运行态') || '待融合接入')
    const emoBadge = String(cons.emo.badge || '运行态待接').trim()
    const emoPending = !heartFresh && (/待接|未接|待融合|未融合|白板/.test(emoRuntime + ' ' + emoBadge) || cons.emo.cls === 'wait')
    const moodRaw = String(cons.emo.gv == null ? '' : cons.emo.gv).trim()
    const mood = moodRaw && !/^(—|-|未写|未接|未观测)$/.test(moodRaw) ? moodRaw : ''
    const emoState = rowOf(cons.emo, '当前心境') || heartV.text || ''
    const emoHeartAt = rowOf(cons.emo, '最近心跳') || heartV.atText || ''
    const emoStrength = rowOf(cons.emo, '心境强度') || (heartFresh ? (heartV.pct + '%') : '')
    const offline = rowOf(cons.emo, '离线观测')
    const permission = rowOf(cons.emo, '权限') || '只作背景，不改结论'
    const emoGaps = []
    if (heartFresh) {
      if (!emoState) emoGaps.push({ t: '当前心境未观测' })
    } else if (heartV.blank) {
      emoGaps.push({ t: '白板起步 · 本海心跳未接' })
    } else {
      if (offline) emoGaps.push({ t: '离线观测 ' + offline })
      if (!mood) emoGaps.push({ t: '离核心境未观测' })
    }
    if (!emoGaps.length) emoGaps.push({ t: '无缺口', none: true })

    /* ----- 账本行定义 ----- */
    // 摘要里每个“标签 + 值”各自 nowrap，换行只发生在 · 和 / 处；中文不会把“覆盖 28.7%”拆成“覆 / 盖 28.7%”。
    const lp = (label, valueHtml) => '<span class="v04ov-lp">' + esc(label) + '&nbsp;<b>' + valueHtml + '</b></span>'
    const idSummary = lp('身份档', esc(version || '未写')) + ' · ' + esc(name) + ' / ' + esc(roleOk ? role : '关系未写')
    const idSummary2 = lp('自传', fmtInt(narrCount) + '&nbsp;条节点') + ' · ' + lp('自动拼接', fmtInt(autoChars) + '&nbsp;字')
    const memSummary = lp('原话覆盖', fmtPct(c.cov)) + ' · ' + lp('待复核', fmtInt(c.review)) + ' · ' + lp('旧值', fmtInt(c.old)) + ' · ' + lp('待兑现', fmtInt(c.promisesOpen))
    const memSummary2 = ''
    const emoSummary = heartFresh ? '只作背景，不改结论 · 只影响语气' : '只作背景，不改结论'
    const emoSummary2 = heartFresh
      ? lp('当前心境', esc(emoState || '未观测')) + ' · ' + lp('心跳', esc(emoHeartAt || '未记'))
      : heartV.blank
        ? '白板起步 · 还没接本海心跳'
        : (mood || offline
        ? (mood ? lp('离线快照', esc(mood)) + ' · 只作参考' : '离线快照未观测') + (offline ? ' · 离线观测 ' + esc(offline.replace(/^obsRank\s*/i, '')) : '')
        : '离线快照未观测')

    const ledgers = {
      id: {
        key: 'id',
        index: '01',
        noun: '身份',
        title: String(cons.id.title || '身份 · 人格守恒'),
        law: String(cons.id.law || 'Φ_id = 轨迹等价'),
        badge: String(cons.id.badge || '离线判据就绪'),
        statusCls: cons.id.cls === 'wait' ? 'is-wait' : 'is-ok',
        note: String(cons.id.note || '身份是轨迹等价类。身份只由人改；模型自动写、自动提取都进不了这一层。'),
        offlineP: cons.id.p,
        pct: idPct,
        center: idFilled + '/' + idTotal,
        centerSub: '字段',
        wait: false,
        pulse: idPct,
        summary: idSummary,
        summary2: idSummary2,
        gaps: idGaps.map((t) => ({ t })),
        aria: '身份账：' + idTotal + ' 个字段已填 ' + idFilled + '；缺口：' + (idGaps.length ? idGaps.join('、') : '无') + '。点开看判据与数据。',
      },
      mem: {
        key: 'mem',
        index: '02',
        noun: '记忆',
        title: String(cons.mem.title || '记忆 · 证据守恒'),
        law: String(cons.mem.law || 'Φ_mem = 检出纯度加权和'),
        badge: String(cons.mem.badge || '账目可查'),
        statusCls: cons.mem.cls === 'wait' ? 'is-wait' : 'is-ok',
        note: String(cons.mem.note || '检出纯度加权，不是 hit/miss 二元；卡能丢，raw 和收据不能丢；删只给收据，不冒充全清。'),
        offlineP: cons.mem.p,
        pct: c.alive ? clamp(c.cov, 0, 100) : 0,
        center: c.alive ? fmtPct(c.cov) : '—',
        centerSub: c.alive ? '原话覆盖' : '空账',
        wait: false,
        pulse: c.alive ? clamp(c.cov, 0, 100) : 0,
        summary: memSummary,
        summary2: memSummary2,
        rowGaps: [],
        gaps: memGaps,
        aria: '记忆账：活着 ' + fmtInt(c.alive) + ' 张，带原话 ' + fmtInt(c.evidence) + ' 张，覆盖 ' + fmtPct(c.cov) + '；缺口：' + (memGaps.some((g) => g.none) ? '无' : memGaps.map((g) => g.t).join('、')) + '。点开看判据与数据。',
      },
      emo: {
        key: 'emo',
        index: '03',
        noun: '情绪',
        title: String(cons.emo.title || '情绪 · 只作背景'),
        law: String(cons.emo.law || 'Φ_emo = 可观测秩 obsRank'),
        badge: emoBadge,
        statusCls: emoPending || cons.emo.cls === 'wait' ? 'is-wait' : 'is-ok',
        note: String(cons.emo.note || '情绪可以影响语气，不能改事实、不能替身份做决定；这一层现在只有离线观测。'),
        offlineP: cons.emo.p,
        pct: heartFresh ? (Number(cons.emo.p) || 0) : null,
        center: emoPending ? '未接' : (heartFresh ? (emoStrength || mood || '—') : '—'),
        centerSub: '只作背景',
        wait: emoPending,
        live: heartFresh,
        runtime: emoRuntime,
        summary2: emoSummary2,
        pulse: 0,
        summary: emoSummary,
        summary2: emoSummary2,
        gaps: emoGaps,
        aria: '情绪账：运行态' + (emoPending ? '未接' : emoRuntime) + '，只作背景，不改结论；缺口：' + (emoGaps.some((g) => g.none) ? '无' : emoGaps.map((g) => g.t).join('、')) + '。点开看判据与数据。',
      },
    }

    /* ----- 总览主数字 + 缺口 chip 的口径说明（数字即当前真值） ----- */
    const stats = [
      {
        key: 'total', label: '总卡', unit: '张', value: fmtInt(c.total), sub: '全库 · 含旧值',
        tip: '总卡 = 全库记忆卡张数（含沉底 / 归档 / 已接替）；当前 ' + fmtInt(c.total) + ' 张。活着 ' + fmtInt(c.alive) + ' 张（未 dead、未 archived）。',
      },
      {
        key: 'alive', label: '活着', unit: '张', value: fmtInt(c.alive), sub: '当前有效',
        tip: '活着 = 未沉底、未归档、未被接替的记忆卡；当前 ' + fmtInt(c.alive) + ' 张。',
      },
      {
        key: 'edges', label: '关系边', unit: '条', value: fmtInt(c.edges), sub: '记忆之间',
        tip: '关系边 = 记忆之间的关系边条数；当前 ' + fmtInt(c.edges) + ' 条。数组为空就是 0，不补。',
      },
      {
        key: 'evidence', label: '带原话', unit: '条', value: fmtInt(c.evidence), sub: '覆盖 ' + fmtPct(c.cov),
        tip: '带原话 = 活着的卡里绑定了原话指针的条数；当前 ' + fmtInt(c.evidence) + ' / ' + fmtInt(c.alive) + ' 条，覆盖 ' + fmtPct(c.cov) + '。没有指针的卡只能当线索，不能当“你当时说的”。',
      },
      {
        key: 'episodes', label: '对话流水', unit: '条', value: fmtInt(c.episodes), sub: '每句自动入档',
        tip: '对话流水 = 本机 conversations / episodes 的对话流水条数；当前 ' + fmtInt(c.episodes) + ' 条。每句对话自动入档，和“自传”（叙事节点）不是一回事。',
      },
    ]
    const gaps = [
      {
        key: 'review', label: '待复核', n: c.review,
        tip: '待复核 = 活着的卡里 needsReview=true、还没定论的条数；当前 ' + fmtInt(c.review) + ' 条。标了待复核的不是定论。点开看记忆账。',
      },
      {
        key: 'old', label: '旧值', n: c.old,
        tip: '旧值 = 活着的卡里 supersededBy 有值（已被新说法接替）的条数；当前 ' + fmtInt(c.old) + ' 条。旧说法保留，但不能当现在。点开看记忆账。',
      },
      {
        key: 'promisesOpen', label: '待兑现承诺', n: c.promisesOpen,
        tip: '待兑现承诺 = 活着的承诺卡里还没兑现的条数（promiseStatus=open 或未 done）；当前 ' + fmtInt(c.promisesOpen) + ' 条；承诺卡共 ' + fmtInt(c.promises) + ' 张（全库口径）。点开看记忆账。',
      },
    ]
    const gapLabelTip = '缺口不藏：待复核 = needsReview；旧值 = supersededBy；待兑现承诺 = 未兑现的 open 承诺。不为 0 时高亮；点任一缺口看记忆账。'

    return {
      V, c, cons, ID, SH, shc, AUTO, TRACE, CARDS, RULES, PROMISES, REVIEWS, OLDS,
      seaName, asOf, shortAsOf, accentName, updated,
      id: {
        version, name, role, roleOk, boundaries, aliases, episodes, goals: goalsArr, projects: projectsArr,
        updated, lease, provider, autoChars, autoLines, fields: idFields, filled: idFilled, total: idTotal,
        pct: idPct, gaps: idGaps, load: idLoad, loadGap: idLoadGap, trace: idTrace,
        selfs, narr, selfCount, narrCount, latestSelf: selfs[0] || null, latestNarr: narr[0] || null,
      },
      mem: { gaps: memGaps },
      emo: { runtime: emoRuntime, badge: emoBadge, pending: emoPending, mood, offline, permission, gaps: emoGaps },
      ledgers, stats, gaps, gapLabelTip,
    }
  }

  /* ------------------------------------------------------------------ *
   * SVG 小件：环绕式账本图 + 细脉搏线（stroke-dashoffset / opacity 动画）
   * ------------------------------------------------------------------ */
  function ringSvg(pct, center, sub, wait) {
    const R = 26
    const C = 2 * Math.PI * R
    const hasPct = pct !== null && pct !== undefined
    const p = hasPct ? clamp(num(pct, 0), 0, 100) : 0
    const off = C * (1 - p / 100)
    const hasProg = hasPct && p > 0
    return '<span class="v04ov-ring' + (wait ? ' is-wait' : '') + '" aria-hidden="true">'
      + '<svg viewBox="0 0 64 64" focusable="false">'
      + '<circle class="v04ov-ring-track" cx="32" cy="32" r="' + R + '"/>'
      + '<circle class="v04ov-ring-gap' + (wait ? ' is-wait' : '') + '" cx="32" cy="32" r="' + R + '" transform="rotate(-90 32 32)"/>'
      + (hasProg
        ? '<circle class="v04ov-ring-prog" cx="32" cy="32" r="' + R + '" transform="rotate(-90 32 32)" stroke-dasharray="' + C.toFixed(2) + '" stroke-dashoffset="' + off.toFixed(2) + '" style="--v04ov-full:' + C.toFixed(2) + ';--v04ov-off:' + off.toFixed(2) + '"/>'
        : '')
      + '</svg>'
      + '<span class="v04ov-ring-txt"><b>' + esc(center) + '</b><small>' + esc(sub) + '</small></span>'
      + '</span>'
  }

  function pulseSvg(ratio) {
    const W = 200
    const H = 14
    const MID = 8
    const r = clamp(num(ratio, 0), 0, 100) / 100
    const fw = Math.round(W * r * 10) / 10
    let fill = ''
    let gap = ''
    if (fw >= 4) {
      if (fw >= 34) {
        const a = fw * 0.4
        const b = a + Math.max(4, fw * 0.055)
        const c = b + Math.max(4, fw * 0.05)
        const d = c + Math.max(4, fw * 0.05)
        const e = d + Math.max(4, fw * 0.055)
        fill = 'M0 ' + MID + ' H' + a.toFixed(1) + ' L' + b.toFixed(1) + ' ' + MID + ' L' + c.toFixed(1) + ' 3.6 L' + d.toFixed(1) + ' 12.4 L' + e.toFixed(1) + ' ' + MID + ' H' + fw.toFixed(1)
      } else {
        fill = 'M0 ' + MID + ' H' + fw.toFixed(1)
      }
    }
    const gapStart = fw >= 4 ? fw : 0
    if (gapStart < W - 1) gap = 'M' + gapStart.toFixed(1) + ' ' + MID + ' H' + W
    const dotX = fw >= 4 ? fw : null
    return '<svg class="v04ov-pulse" viewBox="0 0 ' + W + ' ' + H + '" preserveAspectRatio="none" aria-hidden="true" focusable="false">'
      + (gap ? '<path class="v04ov-pulse-gap" d="' + gap + '" vector-effect="non-scaling-stroke"/>' : '')
      + (fill ? '<path class="v04ov-pulse-fill" d="' + fill + '" vector-effect="non-scaling-stroke"/>' : '')
      + (dotX !== null ? '<circle class="v04ov-pulse-dot" cx="' + dotX.toFixed(1) + '" cy="' + MID + '" r="1.8"/>' : '')
      + '</svg>'
  }

  /* ------------------------------------------------------------------ *
   * 总览英雄区：分层数字仪表
   * ------------------------------------------------------------------ */
  function heroHtml(M) {
    const ic = M.id
    const stats = M.stats.map((s) => {
      const long = String(s.value).length >= 6 ? ' is-long' : ''
      return '<div class="v04ov-stat" role="listitem" tabindex="0" data-v04ov-stat="' + s.key + '" data-tip="' + esc(s.tip) + '" title="' + esc(s.tip) + '" aria-label="' + esc(s.label + ' ' + s.value + s.unit + '。' + s.tip) + '">'
        + '<span class="v04ov-k">' + esc(s.label) + '</span>'
        + '<span class="v04ov-v' + long + '"><b>' + esc(s.value) + '</b><i>' + esc(s.unit) + '</i></span>'
        + '<span class="v04ov-s">' + esc(s.sub) + '</span>'
        + '</div>'
    }).join('')
    const gaps = M.gaps.map((g) => {
      const cls = g.n > 0 ? 'has-gap' : 'is-zero'
      return '<button type="button" class="v04ov-chip ' + cls + '" data-v04ov-gap="' + g.key + '" data-tip="' + esc(g.tip) + '" title="' + esc(g.tip) + '" aria-label="' + esc(g.label + ' ' + fmtInt(g.n) + ' 条。' + g.tip) + '">'
        + '<span>' + esc(g.label) + '</span><b>' + esc(fmtInt(g.n)) + '</b><i>条</i>'
        + '</button>'
    }).join('')
    const metaBits = []
    metaBits.push('<span>悬停或点按看口径</span>')
    const right = [M.seaName, M.asOf].filter(Boolean).join(' · ')
    if (right) metaBits.push('<span>' + esc(right) + '</span>')
    return '<div class="v04ov-ihead">'
      + '<span class="v04ov-ik">这一刻的账</span>'
      + '<span class="v04ov-imeta">' + metaBits.join('') + '</span>'
      + '</div>'
      + '<div class="v04ov-stats" role="list" aria-label="总览主数字">' + stats + '</div>'
      + '<div class="v04ov-gaps" role="group" aria-label="缺口：丑数先摆">'
      + '<span class="v04ov-gaps-k" data-tip="' + esc(M.gapLabelTip) + '" title="' + esc(M.gapLabelTip) + '">缺口先摆</span>'
      + gaps
      + '</div>'
  }

  /* ------------------------------------------------------------------ *
   * 三本账：每本一行（环 + 脉搏线 + 缺口 + 点开看账）
   * ------------------------------------------------------------------ */
  function ledgerRowHtml(o) {
    const gapHtml = (o.rowGaps || o.gaps).map((g) => '<span class="v04ov-gap' + (g.none ? ' is-none' : '') + '">' + esc(g.t) + '</span>').join('')
    return '<button type="button" class="v04ov-ledger' + (o.wait ? ' is-wait-row' : '') + '" data-v04ov-ledger="' + o.key + '" aria-haspopup="dialog" aria-controls="v04ovDrawer" aria-expanded="false" aria-label="' + esc(o.aria) + '">'
      + ringSvg(o.pct, o.center, o.centerSub, o.wait)
      + '<span class="v04ov-lmain">'
      + '<span class="v04ov-ltop"><b class="v04ov-ltitle">' + esc(o.title) + '</b><span class="v04ov-status ' + o.statusCls + '">' + esc(o.badge) + '</span></span>'
      + '<span class="v04ov-llaw">' + esc(o.law) + '</span>'
      + '<span class="v04ov-lsum">' + o.summary + '</span>'
      + '<span class="v04ov-lsum2">' + o.summary2 + '</span>'
      + pulseSvg(o.pulse)
      + '<span class="v04ov-lgaps">' + gapHtml + '</span>'
      + '</span>'
      + '<span class="v04ov-lgo" aria-hidden="true">看账<i>›</i></span>'
      + '</button>'
  }

  function ledgersHtml(M) {
    return '<div class="v04ov-legend" data-v04ov="legend"><span>环＝已填 / 覆盖 · <b>虚点＝缺口</b></span><span>点开看判据与数据</span></div>'
      + ['id', 'mem', 'emo'].map((k) => ledgerRowHtml(M.ledgers[k])).join('')
  }

  /* ------------------------------------------------------------------ *
   * 抽屉内容：判据 + 账目 + 缺口 + 条目 + 数据口径
   * ------------------------------------------------------------------ */
  function drow(label, value, gap) {
    return '<div class="v04ov-drow' + (gap ? ' is-gap' : '') + '"><span class="v04ov-dk">' + esc(label) + '</span>'
      + '<span class="v04ov-dv">' + esc(value) + (gap ? '<em class="v04ov-dgap">缺口</em>' : '') + '</span></div>'
  }
  function dsec(title, inner) {
    return '<div class="v04ov-dsec"><h4>' + esc(title) + '</h4>' + inner + '</div>'
  }
  function lawbox(law, note) {
    return '<div class="v04ov-lawbox"><div class="v04ov-law">' + esc(law) + '<small>' + esc(note) + '</small></div></div>'
  }
  function critList(items) {
    return '<ul class="v04ov-crit">' + items.map((t) => '<li>' + esc(t) + '</li>').join('') + '</ul>'
  }
  function gapChips(gaps) {
    const onlyNone = gaps.length === 1 && gaps[0].none
    if (onlyNone) return '<div class="v04ov-dchips"><span class="v04ov-dchip is-none">无缺口</span></div>'
    return '<div class="v04ov-dchips">' + gaps.map((g) => '<span class="v04ov-dchip' + (g.none ? ' is-none' : '') + '">' + esc(g.t) + '</span>').join('') + '</div>'
  }
  function dm(text, cls) {
    return '<span class="v04ov-dm' + (cls ? ' ' + cls : '') + '">' + esc(text) + '</span>'
  }
  function dhero(ring, title, sub) {
    return '<div class="v04ov-dhero">' + ring + '<div class="v04ov-dhero-copy"><b>' + esc(title) + '</b><span>' + esc(sub) + '</span></div></div>'
  }
  function item(tag, id, text) {
    return '<div class="v04ov-item"><span class="itag">' + esc(tag) + '</span>'
      + (id ? '<span class="iid">' + esc(id) + '</span>' : '')
      + '<b>' + esc(text) + '</b></div>'
  }
  function dfoot(asOf, fields) {
    return '<div class="v04ov-dfoot">本机数据 ' + esc(asOf || '—') + ' · 只读 · 不补过程。这一本账按本机快照的口径展开；未接的写未接，缺的记缺口。</div>'
  }
  function offPText(v) {
    return v === undefined || v === null || v === '' ? '未提供' : String(v)
  }

  function detailId(M) {
    const I = M.id
    const L = M.ledgers.id
    let html = ''
    html += '<div class="v04ov-dmeta">'
      + dm(L.badge, 'is-accent')
      + dm('字段 ' + I.filled + ' / ' + I.total + ' 已填')
      + dm((I.gaps.length ? I.gaps.length + ' 处缺口' : '无缺口'), I.gaps.length ? 'is-gap' : '')
      + (M.asOf ? dm('本机数据 ' + M.asOf) : '')
      + dm('只读')
      + '</div>'
    html += dhero(
      ringSvg(I.pct, I.filled + '/' + I.total, '字段', false),
      I.filled + ' / ' + I.total + ' 个身份字段已填',
      '环＝已填字段；虚点＝缺口。字段：身份档 / 关系 / 边界 / 自传 / 目标 / 项目。'
    )
    html += dsec('判据', lawbox(L.law, L.note) + critList([
      'Φ_id = 轨迹等价：身份档 + 自传轨迹一起看，不只认一个版本号。',
      '环 = 6 个身份字段的已填数（身份档 / 关系 / 边界 / 自传 / 目标 / 项目）；字段为空记缺口。',
      '身份只由人改；模型自动写、自动提取都进不了这一层。',
      '离线判据档位 p=' + offPText(L.offlineP) + ' 只表示离线判据就绪，不当作每轮实时通过；本轮加载未记就写未记。',
    ]))
    const rows = []
    rows.push(drow('身份档', (I.version || '未写') + ' · 更新 ' + I.updated, !I.fields[0].filled))
    rows.push(drow('关系 / 称呼', I.role || '关系未写', !I.roleOk))
    rows.push(drow('边界', fmtInt(I.boundaries) + ' 条', I.boundaries === 0))
    rows.push(drow('对话流水', fmtInt(I.episodes) + ' 条', I.episodes === 0))
    rows.push(drow('目标', fmtInt(I.goals.length) + ' 条', I.goals.length === 0))
    rows.push(drow('项目', fmtInt(I.projects.length) + ' 条', I.projects.length === 0))
    rows.push(drow('别名', fmtInt(I.aliases) + ' 条'))
    rows.push(drow('自动拼接版', fmtInt(I.autoChars) + ' 字 / ' + fmtInt(I.autoLines) + ' 行（不计入 episodes）'))
    rows.push(drow('开口 / 租约', I.provider + ' · ' + I.lease))
    if (I.trace) rows.push(drow('本轮加载', I.load || '本轮未记', I.loadGap))
    rows.push(drow('离线判据档位', 'p = ' + offPText(L.offlineP) + '（离线就绪，不当作实时通过）'))
    html += dsec('账目', '<div class="v04ov-drows">' + rows.join('') + '</div>')
    html += dsec('缺口', gapChips(L.gaps))
    let items = ''
    if (I.latestSelf) {
      items += item('自述 · ' + fmtInt(I.selfCount) + ' 版', I.latestSelf.at ? String(I.latestSelf.at).slice(0, 10) : '', snip(I.latestSelf.text, 160))
    }
    if (I.latestNarr) {
      items += item('叙事 · ' + fmtInt(I.narrCount) + ' 条', I.latestNarr.at ? String(I.latestNarr.at).slice(0, 10) : '', snip(I.latestNarr.text, 160))
    }
    items += item('自动拼接版', fmtInt(I.autoChars) + ' 字 / ' + fmtInt(I.autoLines) + ' 行', '自动拼接版不等同 episodes；人工精选版未写。')
    if (!I.latestSelf && !I.latestNarr) items = '<div class="v04ov-dempty">本快照没有自述 / 叙事的可读文本；只有自动拼接计数。</div>' + items
    html += dsec('条目', '<div class="v04ov-items">' + items + '</div>')
    html += dfoot(M.asOf, 'IDENT.version/name/role/updated/boundaries/aliases/episodes/goals/projects/provider/lease · SHITAI.counts.selfVersions/narrative · SHITAI.self/narrative · AUTO.chars/lines · TRACE[0] · CONS[0]')
    return { eyebrow: '账本 01 · 身份' + (M.seaName ? ' · ' + M.seaName : ''), title: L.title, html }
  }

  function detailMem(M) {
    const c = M.c
    const L = M.ledgers.mem
    let html = ''
    html += '<div class="v04ov-dmeta">'
      + dm(L.badge, 'is-accent')
      + dm('原话覆盖 ' + fmtPct(c.cov), c.cov < 100 ? 'is-gap' : '')
      + dm('活着 ' + fmtInt(c.alive) + ' / 全库 ' + fmtInt(c.total))
      + dm((L.gaps.some((g) => g.none) ? '无缺口' : L.gaps.length + ' 处缺口'), L.gaps.some((g) => g.none) ? '' : 'is-gap')
      + dm('只读')
      + '</div>'
    html += dhero(
      ringSvg(c.alive ? clamp(c.cov, 0, 100) : 0, c.alive ? fmtPct(c.cov) : '—', c.alive ? '原话覆盖' : '空账', false),
      c.alive ? fmtPct(c.cov) + ' 原话覆盖' : '空账 · 没有活着的记忆',
      c.alive
        ? '带原话 ' + fmtInt(c.evidence) + ' / 活着 ' + fmtInt(c.alive) + ' 张；关系边 ' + fmtInt(c.edges) + ' 条。'
        : '活着的记忆 0 张，覆盖不适用；空账就写空账，不补。'
    )
    html += dsec('判据', lawbox(L.law, L.note) + critList([
      'Φ_mem = 检出纯度加权和；不是命中 / 未命中二元。',
      '环 = 原话覆盖 = 带原话 / 活着的记忆；活着的卡 = 未 dead、未 archived。',
      '缺口：覆盖不足 100%、待复核 > 0、旧值 > 0、待兑现承诺 > 0；空账时覆盖不适用。',
      '删除只给收据，不冒充全清；原话和收据不能丢。',
    ]))
    const rows = []
    rows.push(drow('全库卡数', fmtInt(c.total) + ' 张'))
    rows.push(drow('活着的记忆', fmtInt(c.alive) + ' 张'))
    rows.push(drow('关系边', fmtInt(c.edges) + ' 条'))
    rows.push(drow('带原话', fmtInt(c.evidence) + ' 条'))
    rows.push(drow('原话覆盖', fmtPct(c.cov) + '（' + fmtInt(c.evidence) + ' / ' + fmtInt(c.alive) + '）', c.alive > 0 && (c.cov < 100 || c.evidence < c.alive)))
    rows.push(drow('待复核', fmtInt(c.review) + ' 条', c.review > 0))
    rows.push(drow('旧值 / 已接替', fmtInt(c.old) + ' 条', c.old > 0))
    rows.push(drow('承诺卡', fmtInt(c.promisesOpen) + ' 待兑现 / 共 ' + fmtInt(c.promises) + ' 张', c.promisesOpen > 0))
    rows.push(drow('规矩 / 事实', fmtInt(c.rules) + ' / ' + fmtInt(c.facts) + ' 条'))
    rows.push(drow('钉住', fmtInt(c.pins) + ' 条'))
    rows.push(drow('离线判据档位', 'p = ' + offPText(L.offlineP) + '（当前与原话覆盖同值；离线档位，不当作实时通过）'))
    html += dsec('账目', '<div class="v04ov-drows">' + rows.join('') + '</div>')
    html += dsec('缺口', gapChips(L.gaps))
    const entries = []
    const pList = arr(M.PROMISES)
    const rList = arr(M.REVIEWS)
    const oList = arr(M.OLDS)
    pList.forEach((p) => entries.push({ tag: p.tag || '承诺 · 待兑现', id: '#' + p.id, text: p.title || p.body || '' }))
    rList.forEach((p) => entries.push({ tag: '待复核', id: '#' + p.id, text: p.title || p.body || '' }))
    oList.forEach((p) => entries.push({ tag: '旧值', id: '#' + p.id, text: p.title || p.body || '' }))
    const shown = entries.slice(0, 8)
    let items = ''
    if (shown.length) {
      items = '<div class="v04ov-items">' + shown.map((e) => item(e.tag, e.id, snip(e.text, 120))).join('') + '</div>'
      if (entries.length > shown.length) items += '<div class="v04ov-dempty">还有 ' + (entries.length - shown.length) + ' 条未列出；本抽屉只摆前 8 条，计数以账目为准，不藏数。</div>'
      if ((pList.length === 0 && c.promisesOpen > 0) || (rList.length === 0 && c.review > 0) || (oList.length === 0 && c.old > 0)) {
        items += '<div class="v04ov-dempty">有计数的条目明细未随快照提供；账目以计数为准。</div>'
      }
    } else if (c.promisesOpen > 0 || c.review > 0 || c.old > 0) {
      items = '<div class="v04ov-dempty">明细数组未随本次快照提供；账目计数：待复核 ' + fmtInt(c.review) + ' · 旧值 ' + fmtInt(c.old) + ' · 待兑现承诺 ' + fmtInt(c.promisesOpen) + '。</div>'
    } else {
      items = '<div class="v04ov-dempty">本次快照没有待兑现承诺 / 待复核 / 旧值条目。计数：待复核 0 · 旧值 0 · 待兑现承诺 0。</div>'
    }
    html += dsec('条目 · 待兑现 / 待复核 / 旧值', items)
    html += dfoot(M.asOf, 'cards.total/alive/edges/evidence/cov/review/old/promises/promisesOpen/rules/factN/pins · PROMISES/REVIEWS/OLDS · CONS[1]')
    return { eyebrow: '账本 02 · 记忆' + (M.seaName ? ' · ' + M.seaName : ''), title: L.title, html }
  }

  function detailEmo(M) {
    const E = M.emo
    const L = M.ledgers.emo
    let html = ''
    html += '<div class="v04ov-dmeta">'
      + dm(E.pending ? '运行态未接' : '运行态 ' + E.runtime, E.pending ? 'is-gap' : '')
      + dm('只作背景，不改结论')
      + dm(E.pending ? '离线观测不当真值' : '心跳只作背景')
      + dm('只读')
      + '</div>'
    html += E.pending
      ? '<div class="v04ov-notice"><b>运行态未接 · 只作背景</b><span>这一层现在只有离线观测，不报实时情绪判据，也不拿模拟数当实时值。情绪可以影响语气，不能改事实、不能替身份做决定。</span></div>'
      : '<div class="v04ov-notice"><b>心跳在线 · 只作背景</b><span>情绪来自本机 consciousness-heart.json，过 24 小时没更新会退回离线快照；只影响语气，不改事实、不替身份做决定。</span></div>'
    html += dhero(
      ringSvg(E.pending ? null : E.pct, E.pending ? '未接' : (E.center || '—'), '只作背景', E.pending),
      E.pending ? '运行态未接 · 整圈虚点' : '心跳在线 · 心境强度 ' + (E.center || '—'),
      E.pending ? '不画进度、不编数；环上虚点＝运行态缺口。离线观测只作参考。' : '环＝心境强度；只作背景观测，不当事实判据，不改结论。'
    )
    html += dsec('判据', lawbox(L.law, L.note) + critList([
      'Φ_emo = 可观测秩 obsRank；情绪是观测量，不是分数。',
      E.pending ? '运行态未接：本账不画进度、不报实时判据；没接就写未接，不硬造判据。' : '心跳在线：只把心境当观测量，不当作事实判据；心跳过 24h 未更新就退回离线快照。',
      '情绪只作背景：可以影响语气，不改事实、不替身份做决定。',
      '离线观测（模拟）只作参考，不当真值；离线档位也不画成进度。',
    ]))
    const rows = []
    rows.push(drow('运行态', E.runtime, E.pending))
    rows.push(drow('当前心境（离线快照）', E.mood || '未观测', !E.mood))
    rows.push(drow('离线观测', E.offline || '未提供'))
    rows.push(drow('权限', E.permission))
    rows.push(drow('实时情绪判据', '未接（没有数据）', true))
    rows.push(drow('离线判据档位', 'p = ' + offPText(L.offlineP) + '（离线档位，不当作实时得分）'))
    html += dsec('账目', '<div class="v04ov-drows">' + rows.join('') + '</div>')
    html += dsec('缺口', gapChips(L.gaps))
    html += dsec('口径', '<div class="v04ov-dempty">当前心境来自离线快照，不是运行态账；运行态接入前不补过程、不编判据。接上后，这一本账再按真实观测填数和画环。</div>')
    html += dfoot(M.asOf, 'CONS[2].gv/rows/badge/law/note/p · TRACE[2]（CONS[2].p 不当作实时通过）')
    return { eyebrow: '账本 03 · 情绪' + (M.seaName ? ' · ' + M.seaName : ''), title: L.title, html }
  }

  function buildDetail(key, M) {
    if (key === 'id') return detailId(M)
    if (key === 'mem') return detailMem(M)
    if (key === 'emo') return detailEmo(M)
    return null
  }

  /* ------------------------------------------------------------------ *
   * 挂载
   * ------------------------------------------------------------------ */
  function mount(V) {
    injectStyle()
    const M = buildModel(V)
    const canHover = !(window.matchMedia && window.matchMedia('(hover: none)').matches)

    /* 0) 快照日期对齐：上方 eyebrow 里写死的旧日期改成真数据日期（只改日期） */
    try {
      const heroEl = $('.hero') || $('#overview')
      if (heroEl) heroEl.classList.add('v04ov-hero')
      const eb = $('.hero .eyebrow') || $('#overview .eyebrow')
      const asOfDate = String(M.asOf || '').slice(0, 10)
      if (eb && /^\d{4}-\d{2}-\d{2}$/.test(asOfDate)) {
        const before = eb.textContent
        const after = before.replace(/\d{4}-\d{2}-\d{2}/, asOfDate)
        if (after !== before) eb.textContent = after
      }
    } catch {}

    /* 1) 英雄区数字仪表：替换 .hero-meta */
    try {
      const oldMeta = $('.hero .hero-meta') || $('.hero-meta')
      const instr = doc.createElement('div')
      instr.id = 'v04ovInstrument'
      instr.className = 'v04ov-instr'
      instr.setAttribute('data-v04ov', 'hero-instrument')
      instr.innerHTML = heroHtml(M)
      if (oldMeta && oldMeta.parentNode) oldMeta.replaceWith(instr)
      else {
        const copy = $('.hero .hero-copy') || $('.hero-copy')
        const anchor = copy ? (copy.querySelector('.hero-actions') || copy.querySelector('.lenses') || null) : null
        if (copy) copy.insertBefore(instr, anchor)
      }
      bindInstrument(instr, M, canHover)
    } catch (err) {
      console.error('[v04-overview] hero instrument mount failed', err)
    }

    /* 2) 三本账：替换 #conservation .ledger 的内容（保留容器与位置） */
    try {
      const ledger = $('#conservation .ledger') || $('#v-overview .ledger')
      if (ledger) {
        ledger.classList.add('v04ov-ledgers')
        ledger.setAttribute('data-v04ov', 'ledgers')
        ledger.innerHTML = ledgersHtml(M)
        $$('.v04ov-ledger', ledger).forEach((b) => {
          b.addEventListener('click', () => openLedger(b.dataset.v04ovLedger, b))
        })
      }
    } catch (err) {
      console.error('[v04-overview] ledgers mount failed', err)
    }

    /* 3) 自建抽屉 / 遮罩 / tooltip */
    const mask = doc.createElement('div')
    mask.className = 'v04ov-mask'
    mask.id = 'v04ovMask'
    mask.setAttribute('data-v04ov-mask', '1')
    mask.setAttribute('aria-hidden', 'true')
    const drawer = doc.createElement('aside')
    drawer.className = 'v04ov-drawer'
    drawer.id = 'v04ovDrawer'
    drawer.setAttribute('data-v04ov-drawer', '1')
    drawer.setAttribute('role', 'dialog')
    drawer.setAttribute('aria-modal', 'true')
    drawer.setAttribute('aria-labelledby', 'v04ovDTitle')
    drawer.setAttribute('aria-hidden', 'true')
    drawer.innerHTML = '<div class="v04ov-dhead"><div><div class="v04ov-deyebrow" id="v04ovDEyebrow">LEDGER</div><h3 id="v04ovDTitle">—</h3></div>'
      + '<button type="button" class="v04ov-dx" id="v04ovDClose" aria-label="关闭账本">✕</button></div>'
      + '<div class="v04ov-dbody" id="v04ovDBody"></div>'
    const tip = doc.createElement('div')
    tip.className = 'v04ov-tip'
    tip.id = 'v04ovTip'
    tip.setAttribute('data-v04ov-tip', '1')
    tip.setAttribute('role', 'tooltip')
    tip.setAttribute('aria-hidden', 'true')
    doc.body.appendChild(mask)
    doc.body.appendChild(drawer)
    doc.body.appendChild(tip)

    const dEyebrow = $('#v04ovDEyebrow')
    const dTitle = $('#v04ovDTitle')
    const dBody = $('#v04ovDBody')
    const dClose = $('#v04ovDClose')
    let currentKey = null
    let lastTrigger = null

    function openLedger(key, trigger) {
      const k = normKey(key)
      const detail = k ? buildDetail(k, M) : null
      if (!detail) return false
      currentKey = k
      lastTrigger = trigger || null
      hideTip()
      dEyebrow.textContent = detail.eyebrow
      dTitle.textContent = detail.title
      dBody.innerHTML = detail.html
      drawer.classList.add('on')
      mask.classList.add('on')
      drawer.setAttribute('aria-hidden', 'false')
      mask.setAttribute('aria-hidden', 'false')
      $$('.v04ov-ledger').forEach((b) => {
        const on = b.dataset.v04ovLedger === k
        b.classList.toggle('is-open', on)
        b.setAttribute('aria-expanded', on ? 'true' : 'false')
      })
      dBody.scrollTop = 0
      requestAnimationFrame(() => { try { dClose.focus({ preventScroll: true }) } catch { try { dClose.focus() } catch {} } })
      return true
    }
    function closeDrawer() {
      if (!drawer.classList.contains('on')) return
      const keyToFocus = currentKey
      drawer.classList.remove('on')
      mask.classList.remove('on')
      drawer.setAttribute('aria-hidden', 'true')
      mask.setAttribute('aria-hidden', 'true')
      $$('.v04ov-ledger').forEach((b) => {
        b.classList.remove('is-open')
        b.setAttribute('aria-expanded', 'false')
      })
      currentKey = null
      // 深链/API 打开时没有触发按钮：关掉后把焦点还给对应账本行，别丢在隐藏的关闭键上。
      let t = lastTrigger
      if (!t && keyToFocus) t = $('.v04ov-ledger[data-v04ov-ledger="' + keyToFocus + '"]')
      lastTrigger = null
      if (t && t.isConnected) { try { t.focus({ preventScroll: true }) } catch {} }
    }
    dClose.addEventListener('click', closeDrawer)
    mask.addEventListener('click', closeDrawer)
    doc.addEventListener('keydown', (e) => {
      if (!drawer.classList.contains('on')) return
      if (e.key === 'Escape') {
        e.preventDefault()
        closeDrawer()
        return
      }
      if (e.key === 'Tab') {
        const f = $$('button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])', drawer)
          .filter((x) => !x.disabled && x.offsetParent !== null)
        if (!f.length) { e.preventDefault(); return }
        const first = f[0]
        const last = f[f.length - 1]
        if (e.shiftKey && (doc.activeElement === first || !drawer.contains(doc.activeElement))) {
          e.preventDefault()
          last.focus()
        } else if (!e.shiftKey && (doc.activeElement === last || !drawer.contains(doc.activeElement))) {
          e.preventDefault()
          first.focus()
        }
      }
    })

    /* 4) tooltip 逻辑 */
    let tipFor = null
    let hideT = 0
    const tipRootSel = '[data-v04ov="hero-instrument"], [data-v04ov="ledgers"], [data-v04ov-drawer]'
    const tipOwner = (t) => {
      if (!t || !t.closest) return null
      const el = t.closest('[data-tip]')
      if (!el) return null
      return el.closest(tipRootSel) ? el : null
    }
    const tipText = (el) => el.getAttribute('data-tip') || el.getAttribute('title') || ''
    function placeTip(el) {
      const text = tipText(el)
      if (!text) return
      clearTimeout(hideT)
      tip.textContent = text
      tip.classList.add('on')
      tip.setAttribute('aria-hidden', 'false')
      tipFor = el
      const r = el.getBoundingClientRect()
      const tr = tip.getBoundingClientRect()
      let x = r.left + r.width / 2 - tr.width / 2
      x = clamp(x, 8, Math.max(8, window.innerWidth - tr.width - 8))
      let y = r.top - tr.height - 9
      let place = 'above'
      if (y < 8) { y = r.bottom + 9; place = 'below' }
      if (y + tr.height > window.innerHeight - 8) y = Math.max(8, window.innerHeight - tr.height - 8)
      const ax = clamp(r.left + r.width / 2 - x, 12, Math.max(12, tr.width - 12))
      tip.style.left = Math.round(x) + 'px'
      tip.style.top = Math.round(y) + 'px'
      tip.style.setProperty('--v04ov-arrow-x', Math.round(ax) + 'px')
      tip.dataset.place = place
    }
    function showTip(el) {
      if (!el) return
      if (tipFor === el && tip.classList.contains('on')) return
      placeTip(el)
    }
    function hideTip() {
      clearTimeout(hideT)
      if (tipFor) tipFor = null
      tip.classList.remove('on')
      tip.setAttribute('aria-hidden', 'true')
    }
    function hideTipSoon() {
      clearTimeout(hideT)
      hideT = setTimeout(hideTip, 70)
    }
    // 桌面端：自制 tooltip 接管，去掉原生 title 避免双弹；触屏保留 title 作降级。
    if (canHover) {
      $$('[data-tip][title]', doc).forEach((el) => {
        if (el.closest(tipRootSel)) el.removeAttribute('title')
      })
      doc.addEventListener('mouseover', (e) => {
        const el = tipOwner(e.target)
        if (el) showTip(el)
        else if (tipFor) hideTipSoon()
      })
      doc.addEventListener('mouseout', (e) => {
        const el = tipOwner(e.target)
        if (el && !(e.relatedTarget && el.contains(e.relatedTarget))) hideTipSoon()
      })
      doc.addEventListener('focusin', (e) => {
        const el = tipOwner(e.target)
        if (el) showTip(el)
      })
      doc.addEventListener('focusout', (e) => {
        if (tipOwner(e.target)) hideTipSoon()
      })
    } else {
      // 触屏：点主数字看口径（点缺口 chip 仍是打开记忆账）。
      doc.addEventListener('click', (e) => {
        const stat = e.target && e.target.closest ? e.target.closest('.v04ov-stat[data-v04ov-stat]') : null
        if (stat) {
          if (tip.classList.contains('on') && tipFor === stat) hideTip()
          else showTip(stat)
          return
        }
        if (tip.classList.contains('on') && !(e.target && e.target.closest && e.target.closest('[data-v04ov-tip]'))) hideTip()
      })
    }
    window.addEventListener('scroll', hideTip, true)
    window.addEventListener('resize', hideTip)
    window.addEventListener('blur', hideTip)
    const inst = $('#v04ovInstrument')
    if (inst) {
      inst.addEventListener('click', (e) => {
        const chip = e.target && e.target.closest ? e.target.closest('.v04ov-chip[data-v04ov-gap]') : null
        if (chip) openLedger('mem', chip)
      })
    }

    /* 5) 对外只读 API / 测试钩子 */
    window.V04Overview = {
      version: 'v04-overview/1',
      open: (k) => openLedger(k),
      close: closeDrawer,
      ledgers: M.ledgers,
      data: {
        cards: M.c, sea: V.sea || '', seaName: M.seaName, asOf: M.asOf,
        identity: M.id, memory: M.mem, emotion: M.emo, stats: M.stats, gaps: M.gaps,
      },
    }
    window.__v04Overview = window.V04Overview
    doc.documentElement.dataset.v04ovReady = '1'

    /* 6) 深链 / 截图：?ovledger=… 直接开抽屉；?ovtip=… 强制显示口径 */
    const autoKey = normKey(q.get('ovledger') || q.get('ovdrawer'))
    if (autoKey) {
      setTimeout(() => { openLedger(autoKey) }, 280)
    } else {
      const tipKey = String(q.get('ovtip') || '').trim()
      const allowed = ['total', 'edges', 'evidence', 'rules', 'episodes', 'review', 'old', 'promisesOpen']
      if (tipKey && allowed.includes(tipKey)) {
        setTimeout(() => {
          const el = $$('.v04ov-instr [data-tip]').find((x) => x.getAttribute('data-v04ov-stat') === tipKey || x.getAttribute('data-v04ov-gap') === tipKey)
          if (el) showTip(el)
        }, 360)
      }
    }

    function bindInstrument(root, model, hoverOk) {
      // 让 .v04ov-stat / chip 的 focus 样式与 tooltip 配合；事件在上面统一委托。
      // 触屏下 chip 点击仍走 instrument 的委托 → openLedger('mem')。
      // 这里只做一件事：无 hover 时把主数字的 role 文案补全，方便长按读屏。
      $$('.v04ov-stat', root).forEach((el, i) => {
        if (!el.getAttribute('aria-label') && model.stats[i]) el.setAttribute('aria-label', model.stats[i].label + ' ' + model.stats[i].value)
        if (!hoverOk) el.setAttribute('title', el.getAttribute('data-tip') || '')
      })
    }
  }

  /* ------------------------------------------------------------------ *
   * 启动：等 window.__V04（数据脚本先于本文件时立刻挂；否则等 DOM/load）
   * ------------------------------------------------------------------ */
  function boot() {
    if (window.__v04OverviewLoaded) return
    const V = window.__V04
    if (!V || typeof V !== 'object' || !V.cards) return
    window.__v04OverviewLoaded = true
    try {
      mount(V)
    } catch (err) {
      doc.documentElement.dataset.v04ovError = String((err && err.message) || err)
      console.error('[v04-overview] mount failed', err)
    }
  }

  if (doc.readyState === 'loading') doc.addEventListener('DOMContentLoaded', boot, { once: true })
  else boot()
  window.addEventListener('load', boot, { once: true })
})()
