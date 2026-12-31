/* =============================================================================
 * v04-consolidate.js — v0.4 面板「休眠提案」箱
 * -----------------------------------------------------------------------------
 * E6 休眠巩固的只读展示 + 人工驳回/回滚（不自动 merge、不执行合并）。
 * • 只读：GET api/consolidate?sea=<海> → 本海待决提案（合并/冲突/待复核）+ 计数 + 上次自动扫描。
 * • 动作：POST api/consolidate {action:'reject', id} / {action:'rollback', batchId}（同源、可关）。
 * • 不改 data.json；不碰旧星图；只挂识胎页 #pageIdentity；全部失败有可读空/错态。
 * • 挂载点：#pageIdentity 里 #v04idLife 之后（没有就 .page-hero 之后，再没有就页尾）。
 * ========================================================================== */
(() => {
  'use strict'
  if (window.__v04SleepLoaded) return
  window.__v04SleepLoaded = true

  const doc = document
  const $ = (s, r = doc) => r.querySelector(s)
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]))
  const sea = () => {
    try { return String((window.__V04 && window.__V04.sea) || new URLSearchParams(location.search).get('sea') || 'main') } catch { return 'main' }
  }
  const fmtDT = (v) => {
    const t = typeof v === 'number' ? v : Date.parse(String(v || ''))
    if (!Number.isFinite(t) || !t) return ''
    try {
      const d = new Date(t)
      const p = (n) => String(n).padStart(2, '0')
      return `${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`
    } catch { return '' }
  }
  const KIND = {
    merge: { label: '合并', cls: 'merge', hint: '近重复' },
    conflict: { label: '冲突', cls: 'conflict', hint: '两说/旧标记' },
    review: { label: '待复核', cls: 'review', hint: '复核体检' },
  }
  const state = { data: null, loading: false, error: '', busy: '', flash: '', flashBad: false, loadedAt: 0, expand: false, picked: new Set(), preview: null, confirmOpen: false }

  function ensureStyle() {
    if (doc.getElementById('v04sl-style')) return
    const st = doc.createElement('style')
    st.id = 'v04sl-style'
    st.textContent = `
    .v04sl{margin:18px 0 20px;color:#e9dfca;font-family:var(--sans,'PingFang SC','Microsoft YaHei',system-ui,sans-serif);position:relative}
    .v04sl-card{background:linear-gradient(180deg,rgba(28,25,20,.86),rgba(17,15,12,.9));border:1px solid rgba(217,182,117,.22);border-radius:18px;padding:20px 22px;box-shadow:0 18px 44px rgba(0,0,0,.28);backdrop-filter:blur(8px)}
    .v04sl-head{display:flex;align-items:flex-start;justify-content:space-between;gap:10px 18px;flex-wrap:wrap;margin-bottom:6px}
    .v04sl-eyebrow{font-size:9px;letter-spacing:.26em;color:#b99455;text-transform:uppercase;margin-bottom:6px}
    .v04sl-title{display:flex;align-items:center;gap:9px;flex-wrap:wrap;font-family:var(--serif,'Songti SC',Georgia,serif);font-size:22px;font-weight:500;letter-spacing:.02em;color:#f4ead6;margin:0}
    .v04sl-title small{font-family:var(--sans,'PingFang SC',sans-serif);font-size:10px;font-weight:400;letter-spacing:.06em;color:#a7a294}
    .v04sl-badge{display:inline-flex;align-items:center;gap:5px;font-family:var(--sans,'PingFang SC',sans-serif);font-size:10px;letter-spacing:.06em;color:#e8d4a8;border:1px solid rgba(217,182,117,.34);background:rgba(217,182,117,.08);border-radius:999px;padding:3px 10px;line-height:1.5}
    .v04sl-badge b{font-family:var(--mono,Consolas,monospace);font-size:12px;font-weight:600;color:#f6e6c2}
    .v04sl-badge.zero{color:#a7a294;border-color:rgba(217,182,117,.18);background:transparent}
    .v04sl-last{font-size:10.5px;color:#9e9b90;letter-spacing:.02em;line-height:1.7;text-align:right;white-space:nowrap}
    .v04sl-last b{font-family:var(--mono,Consolas,monospace);font-weight:500;color:#d8c9aa}
    .v04sl-sub{margin:4px 0 0;font-size:11.5px;line-height:1.85;color:#a7a294;letter-spacing:.01em;max-width:76ch}
    .v04sl-policy{display:flex;align-items:flex-start;gap:8px;margin:12px 0 0;padding:9px 12px;border:1px dashed rgba(217,182,117,.22);border-radius:11px;font-size:11px;line-height:1.8;color:#bdb5a1;background:rgba(217,182,117,.035)}
    .v04sl-policy strong{color:#e8d4a8;font-weight:600}
    .v04sl-ro{margin:10px 0 0;padding:8px 11px;border:1px solid rgba(224,160,90,.32);border-radius:10px;font-size:11px;line-height:1.7;color:#e4c39a;background:rgba(224,160,90,.06)}
    .v04sl-counts{display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin:14px 0 2px}
    .v04sl-chip{display:inline-flex;align-items:center;gap:7px;font-size:10.5px;letter-spacing:.03em;color:#d5ccb8;border:1px solid rgba(217,182,117,.16);border-radius:999px;padding:5px 11px;background:rgba(255,255,255,.018)}
    .v04sl-chip i{width:6px;height:6px;border-radius:50%;background:#d9b675;display:inline-block}
    .v04sl-chip.merge i{background:#e4c17e}.v04sl-chip.conflict i{background:#e59a66}.v04sl-chip.review i{background:#96bccb}
    .v04sl-chip b{font-family:var(--mono,Consolas,monospace);font-size:12px;color:#f6e6c2;font-weight:600}
    .v04sl-chip.zero{color:#8e8b81;opacity:.8}
    .v04sl-proc{margin-left:auto;font-size:10px;color:#8e8b81;letter-spacing:.03em}
    .v04sl-proc b{font-family:var(--mono,Consolas,monospace);color:#c6bda9;font-weight:500}
    .v04sl-list{list-style:none;margin:14px 0 0;padding:0;display:flex;flex-direction:column;gap:10px}
    .v04sl-item{border:1px solid rgba(217,182,117,.14);border-left:3px solid rgba(217,182,117,.42);border-radius:13px;padding:12px 14px;background:rgba(255,255,255,.017);transition:border-color .18s ease,background .18s ease}
    .v04sl-item:hover{border-color:rgba(217,182,117,.26);background:rgba(255,255,255,.028)}
    .v04sl-item[data-kind="merge"]{border-left-color:#d9b675}
    .v04sl-item[data-kind="conflict"]{border-left-color:#e59a66}
    .v04sl-item[data-kind="review"]{border-left-color:#96bccb}
    .v04sl-item-head{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
    .v04sl-kind{font-size:9px;letter-spacing:.12em;border-radius:5px;padding:2px 7px;border:1px solid currentColor;line-height:1.6;white-space:nowrap}
    .v04sl-kind.merge{color:#e4c17e}.v04sl-kind.conflict{color:#e59a66}.v04sl-kind.review{color:#96bccb}
    .v04sl-item-title{font-family:var(--serif,'Songti SC',Georgia,serif);font-size:14px;color:#f1e7d3;letter-spacing:.01em;line-height:1.5;overflow-wrap:anywhere}
    .v04sl-item-id{font-family:var(--mono,Consolas,monospace);font-size:9px;color:#7d7a70;letter-spacing:.01em;overflow-wrap:anywhere}
    .v04sl-item-time{margin-left:auto;font-size:9.5px;color:#858276;white-space:nowrap}
    .v04sl-why{margin:7px 0 0;font-size:11.5px;line-height:1.8;color:#c9c1ae;overflow-wrap:anywhere}
    .v04sl-score{margin:4px 0 0;font-size:9.5px;line-height:1.7;color:#8f8c81;letter-spacing:.01em;overflow-wrap:anywhere}
    .v04sl-cards{display:grid;grid-template-columns:repeat(auto-fit,minmax(210px,1fr));gap:7px;margin:9px 0 0}
    .v04sl-c{min-width:0;border:1px solid rgba(217,182,117,.1);border-radius:9px;padding:7px 9px;background:rgba(0,0,0,.16)}
    .v04sl-c-role{display:flex;align-items:center;gap:6px;font-size:8.5px;letter-spacing:.12em;color:#a88f5f;margin-bottom:3px}
    .v04sl-c-role b{font-family:var(--mono,Consolas,monospace);font-size:9.5px;color:#d8c9aa;font-weight:500;letter-spacing:0}
    .v04sl-c-title{font-size:11.5px;line-height:1.55;color:#e9dfca;overflow-wrap:anywhere}
    .v04sl-c-snip{font-size:10px;line-height:1.7;color:#97948a;margin-top:2px;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;overflow-wrap:anywhere}
    .v04sl-acts{display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin-top:10px;padding-top:9px;border-top:1px dashed rgba(217,182,117,.13)}
    .v04sl-btn{font-family:var(--sans,'PingFang SC',sans-serif);font-size:11px;letter-spacing:.03em;line-height:1.4;border-radius:8px;padding:6px 12px;cursor:pointer;border:1px solid rgba(217,182,117,.28);background:transparent;color:#d9c8a8;min-height:32px;transition:background .16s ease,border-color .16s ease,color .16s ease}
    .v04sl-btn:hover{background:rgba(217,182,117,.1);border-color:rgba(217,182,117,.5);color:#f4ead6}
    .v04sl-btn:focus-visible{outline:2px solid #e4c17e;outline-offset:2px}
    .v04sl-btn[disabled]{opacity:.42;cursor:not-allowed}
    .v04sl-btn.danger{color:#e8b2a0;border-color:rgba(224,160,90,.36)}
    .v04sl-btn.danger:hover{background:rgba(224,160,90,.12);border-color:rgba(224,160,90,.6);color:#f6d6bf}
    .v04sl-btn.quiet{color:#a7a294;border-color:rgba(217,182,117,.16)}
    .v04sl-note{margin-left:auto;font-size:9.5px;color:#7f7c72;letter-spacing:.02em}
    .v04sl-empty{margin:14px 0 0;padding:16px 16px 15px;border:1px dashed rgba(217,182,117,.24);border-radius:12px;background:rgba(255,255,255,.015);font-size:11.5px;line-height:1.85;color:#a7a294}
    .v04sl-empty b{display:block;font-family:var(--serif,'Songti SC',Georgia,serif);font-size:15px;font-weight:500;color:#ece2cd;margin-bottom:4px}
    .v04sl-err{margin:14px 0 0;padding:14px 16px;border:1px solid rgba(224,140,120,.34);border-radius:12px;background:rgba(224,140,120,.06);font-size:11.5px;line-height:1.8;color:#e6bcae;overflow-wrap:anywhere}
    .v04sl-err b{display:block;font-family:var(--serif,'Songti SC',Georgia,serif);font-size:14px;font-weight:500;color:#f4d6cb;margin-bottom:3px}
    .v04sl-loading{margin:14px 0 0;font-size:11px;color:#8e8b81;letter-spacing:.04em}
    .v04sl-flash{margin:10px 0 0;font-size:11px;line-height:1.7;color:#d8c9aa;min-height:0}
    .v04sl-flash.bad{color:#e6bcae}
    .v04sl-flash:empty{display:none}
    .v04sl-recent{margin:12px 0 0;padding-top:10px;border-top:1px solid rgba(217,182,117,.1);font-size:10px;line-height:1.8;color:#8e8b81;overflow-wrap:anywhere}
    .v04sl-recent b{color:#c6bda9;font-weight:500}
    .v04sl-foot{display:flex;align-items:center;justify-content:space-between;gap:8px 14px;flex-wrap:wrap;margin-top:12px;font-size:9.5px;color:#7f7c72;letter-spacing:.02em}
    .v04sl-foot .v04sl-btn{padding:4px 10px;min-height:28px;font-size:10px}
    .v04sl-more{display:flex;align-items:center;gap:10px;flex-wrap:wrap;margin-top:10px}
    .v04sl-more .v04sl-note{margin-left:0}
    .v04sl-pick{display:inline-flex;align-items:center;gap:6px;font-size:11px;color:#d5ccb8;cursor:pointer;user-select:none;min-height:32px;padding:0 2px}
    .v04sl-pick input{width:16px;height:16px;accent-color:#d9b675;cursor:pointer;margin:0}
    .v04sl-pick input:focus-visible{outline:2px solid #e4c17e;outline-offset:2px}
    .v04sl-pick[aria-disabled="true"]{opacity:.45;cursor:not-allowed}
    .v04sl-selbar{display:flex;align-items:center;gap:8px 10px;flex-wrap:wrap;margin:12px 0 0;padding:9px 11px;border:1px solid rgba(217,182,117,.2);border-radius:11px;background:rgba(217,182,117,.045);font-size:11px;color:#c9c1ae}
    .v04sl-selbar b{font-family:var(--mono,Consolas,monospace);color:#f6e6c2}
    .v04sl-selbar .v04sl-note{margin-left:0}
    .v04sl-selbar .v04sl-btn.primary{background:rgba(217,182,117,.16);border-color:rgba(217,182,117,.5);color:#f6e6c2;font-weight:600}
    .v04sl-selbar .v04sl-btn.primary:hover{background:rgba(217,182,117,.26)}
    .v04sl-confirm{margin:12px 0 0;padding:13px 14px;border:1px solid rgba(224,160,90,.42);border-radius:13px;background:linear-gradient(180deg,rgba(60,42,22,.55),rgba(28,22,14,.7));box-shadow:0 10px 28px rgba(0,0,0,.25)}
    .v04sl-confirm-head{display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:6px}
    .v04sl-confirm-title{font-family:var(--serif,'Songti SC',Georgia,serif);font-size:15px;color:#f6e6c2;margin:0}
    .v04sl-confirm-tag{font-size:9px;letter-spacing:.08em;color:#f0c89a;border:1px solid rgba(224,160,90,.5);border-radius:999px;padding:2px 8px}
    .v04sl-confirm-note{font-size:11px;line-height:1.8;color:#d8c2a4;margin:4px 0 0}
    .v04sl-confirm ul{list-style:none;margin:8px 0 0;padding:0;display:flex;flex-direction:column;gap:6px}
    .v04sl-confirm li{font-size:10.5px;line-height:1.75;color:#cfc3ad;border:1px solid rgba(217,182,117,.14);border-radius:8px;padding:6px 9px;background:rgba(0,0,0,.18);overflow-wrap:anywhere}
    .v04sl-confirm li b{color:#f2e6cf;font-weight:600}
    .v04sl-confirm-acts{display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin-top:10px}
    .v04sl-confirm-acts .v04sl-btn.confirm{background:#b98d44;border-color:#d9b675;color:#1b1409;font-weight:700}
    .v04sl-confirm-acts .v04sl-btn.confirm:hover{background:#d0a252;color:#1b1409}
    .v04sl-confirm-err{font-size:11px;line-height:1.8;color:#e6bcae;margin:6px 0 0}
    .v04sl-applied{margin:14px 0 0;padding-top:11px;border-top:1px solid rgba(217,182,117,.12)}
    .v04sl-applied h3{font-family:var(--serif,'Songti SC',Georgia,serif);font-size:14px;font-weight:500;color:#ece2cd;margin:0 0 7px;display:flex;align-items:center;gap:8px;flex-wrap:wrap}
    .v04sl-applied h3 small{font-family:var(--sans,'PingFang SC',sans-serif);font-size:9.5px;font-weight:400;letter-spacing:.03em;color:#9e9b90}
    .v04sl-applied-list{list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:6px}
    .v04sl-applied-item{display:flex;align-items:center;gap:8px;flex-wrap:wrap;border:1px solid rgba(217,182,117,.13);border-left:3px solid #b99a62;border-radius:10px;padding:8px 10px;background:rgba(255,255,255,.016);font-size:10.5px;line-height:1.7;color:#c9c1ae}
    .v04sl-applied-item .v04sl-item-title{font-size:12px}
    .v04sl-applied-item .v04sl-btn{min-height:30px;padding:4px 9px;font-size:10px}
    .v04sl-applied-acts{display:flex;align-items:center;gap:6px;flex-wrap:wrap;margin-left:auto}
    .v04sl-sr{position:absolute;width:1px;height:1px;padding:0;margin:-1px;overflow:hidden;clip:rect(0,0,0,0);white-space:nowrap;border:0}
    @media (max-width:640px){
      .v04sl-card{padding:15px 14px;border-radius:15px}
      .v04sl-title{font-size:19px}
      .v04sl-last{text-align:left;white-space:normal}
      .v04sl-proc{margin-left:0;width:100%}
      .v04sl-cards{grid-template-columns:1fr}
      .v04sl-acts .v04sl-btn{flex:1 1 auto;min-height:38px;justify-content:center}
      .v04sl-note{margin-left:0;width:100%}
    }
    @media (prefers-reduced-motion:reduce){.v04sl-item,.v04sl-btn{transition:none}}
    `
    doc.head.appendChild(st)
  }

  function fmtLast(last) {
    if (!last) return '<span>还没自动跑过</span>'
    const when = fmtDT(last.at) || '—'
    if (last.ok === false) return `<span>上次 <b>${esc(when)}</b> 失败：${esc(last.error || '未知错误')}</span>`
    return `<span>上次自动 <b>${esc(when)}</b> · +<b>${Number(last.added) || 0}</b> 条 · <b>${Number(last.ms) || 0}</b>ms${last.budgetHit ? ' · 到预算提前收尾' : ''}</span>`
  }

  function renderCard(el) {
    const d = state.data
    const c = (d && d.counts) || {}
    const pk = c.pendingByKind || {}
    const byK = c.byKind || {}
    const pending = Number(c.pending) || 0
    const proposals = Array.isArray(d && d.proposals) ? d.proposals : []
    const mergeIds = new Set(proposals.filter((p) => p.kind === 'merge').map((p) => p.id))
    for (const id of [...state.picked]) if (!mergeIds.has(id)) state.picked.delete(id)
    const pickedN = [...state.picked].filter((id) => mergeIds.has(id)).length
    const pendingBatches = new Map()
    for (const p of proposals) if (p.batchId) pendingBatches.set(p.batchId, (pendingBatches.get(p.batchId) || 0) + 1)
    const shownBatch = new Set()
    const canAct = !d || d.canAct !== false
    const busy = state.busy
    const kindChip = (k, n) => `<span class="v04sl-chip ${k}${n ? '' : ' zero'}"><i></i>${KIND[k].label}<b>${n}</b></span>`
    const itemHtml = (p) => {
      const K = KIND[p.kind] || { label: p.kind || '提案', cls: '', hint: '' }
      const firstOfBatch = p.batchId && !shownBatch.has(p.batchId)
      if (firstOfBatch) shownBatch.add(p.batchId)
      const batchN = firstOfBatch ? pendingBatches.get(p.batchId) || 1 : 0
      const cards = (p.cards || []).map((x) => `
        <div class="v04sl-c">
          <div class="v04sl-c-role">${esc(x.role || '卡')}<b>#${esc(x.id)}</b></div>
          <div class="v04sl-c-title">${esc(x.title || '（无标题）')}</div>
          ${x.snippet ? `<div class="v04sl-c-snip">${esc(x.snippet)}</div>` : ''}
        </div>`).join('')
      const title = p.kind === 'merge'
        ? `主卡 #${esc(p.cards && p.cards[0] ? p.cards[0].id : '?')} ← 旧卡 #${esc(p.cards && p.cards[1] ? p.cards[1].id : '?')}`
        : (p.kind === 'conflict'
          ? `#${esc(p.cards && p.cards[0] ? p.cards[0].id : '?')} ↔ #${esc(p.cards && p.cards[1] ? p.cards[1].id : '?')}${p.subtype === 'stale-marker' ? ' · 旧标记复核' : ''}`
          : `#${esc(p.cards && p.cards[0] ? p.cards[0].id : '?')}${p.suggested ? ' → 建议 ' + esc(p.suggested) : ''}`)
      const bBusy = busy === ('reject:' + p.id) || busy === ('rollback:' + (p.batchId || ''))
      return `
      <li class="v04sl-item" data-v04sl-item data-v04sl-id="${esc(p.id)}" data-v04sl-kind="${esc(p.kind)}" data-v04sl-status="${esc(p.status || 'pending')}">
        <div class="v04sl-item-head">
          ${p.kind === 'merge' ? `<label class="v04sl-pick" data-v04sl-pickwrap="${esc(p.id)}"><input type="checkbox" data-v04sl-pick="${esc(p.id)}" ${state.picked.has(p.id) ? 'checked' : ''} ${(!canAct || busy) ? 'disabled' : ''} aria-label="选这条合并提案 ${esc(p.id)}">选这件合并</label>` : ''}
          <span class="v04sl-kind ${esc(K.cls)}">${esc(K.label)}</span>
          <span class="v04sl-item-title">${title}</span>
          <span class="v04sl-item-time">${esc(fmtDT(p.at))}</span>
        </div>
        <div class="v04sl-item-id">${esc(p.id)}</div>
        ${p.why ? `<p class="v04sl-why">${esc(p.why)}</p>` : ''}
        ${p.cards && p.cards.length ? `<div class="v04sl-cards">${cards}</div>` : ''}
        ${p.scoreNote ? `<div class="v04sl-score">${esc(p.scoreNote)}</div>` : ''}
        ${p.kindNote ? `<div class="v04sl-score">${esc(p.kindNote)}</div>` : ''}
        <div class="v04sl-acts">
          <button type="button" class="v04sl-btn danger" data-v04sl-reject="${esc(p.id)}" ${(!canAct || busy) ? 'disabled' : ''} aria-label="驳回提案 ${esc(p.id)}">${busy === ('reject:' + p.id) ? '驳回中…' : '驳回这条'}</button>
          ${batchN ? `<button type="button" class="v04sl-btn" data-v04sl-rollback="${esc(p.batchId)}" ${(!canAct || busy) ? 'disabled' : ''} aria-label="回滚整批提案">${busy === ('rollback:' + p.batchId) ? '回滚中…' : '回滚整批（' + batchN + '）'}</button>` : ''}
          <span class="v04sl-note">${p.kind === 'merge' ? '勾选后可预览并批准合并；不勾不选、不默认全选' : '冲突/待复核不能直接合并；可驳回或另行处置'}</span>
        </div>
      </li>`
    }
    let body = ''
    if (state.loading && !d) {
      body = '<div class="v04sl-loading" data-v04sl-loading>正在读本海提案账…</div>'
    } else if (state.error && !d) {
      body = `<div class="v04sl-err" data-v04sl-error><b>读不到休眠提案</b>${esc(state.error)}<div style="margin-top:8px"><button type="button" class="v04sl-btn quiet" data-v04sl-retry>重试</button></div></div>`
    } else if (!proposals.length) {
      body = `<div class="v04sl-empty" data-v04sl-empty><b>没有待决的休眠提案。</b>${d && d.hasLedger ? '提案账里暂无 pending；已驳回/已回滚的不会被自动重提。' : '本海还没跑过自动巩固（每海 24h 一次；也可用 CLI --apply-proposals 手动出提案）。'}自动写者下一轮会再算；合并不自动执行，要人批。</div>`
    } else {
      const LIMIT = 6
      const visible = state.expand ? proposals : proposals.slice(0, LIMIT)
      body = `<ol class="v04sl-list">${visible.map(itemHtml).join('')}</ol>
        ${proposals.length > LIMIT ? `<div class="v04sl-more"><button type="button" class="v04sl-btn quiet" data-v04sl-expand aria-expanded="${state.expand ? 'true' : 'false'}">${state.expand ? '收起，只看前 ' + LIMIT + ' 条' : '展开全部 ' + proposals.length + ' 条待决提案'}</button><span class="v04sl-note">当前显示 ${visible.length}/${proposals.length} 条</span></div>` : ''}`
    }
    const mergeTotal = proposals.filter((p) => p.kind === 'merge').length
    const selbar = (mergeTotal && d) ? `<div class="v04sl-selbar" data-v04sl-selbar>
      <span>已选 <b data-v04sl-pickedn>${pickedN}</b> / ${mergeTotal} 条合并提案（<b>不默认全选</b>，逐条勾选）</span>
      <button type="button" class="v04sl-btn primary" data-v04sl-preview ${(!canAct || busy || !pickedN) ? 'disabled' : ''}>${busy === 'preview' ? '出预览中…' : '预览并批准合并（' + pickedN + '）'}</button>
      ${pickedN ? `<button type="button" class="v04sl-btn quiet" data-v04sl-clearsel ${busy ? 'disabled' : ''}>清空选择</button>` : ''}
      <span class="v04sl-note">先预览 → 二次确认 → 才改卡；可回滚</span>
    </div>` : ''
    // 二次确认面板（预览结果；只有点「确认合并」才会 POST apply）
    let confirmHtml = ''
    if (state.preview && state.confirmOpen) {
      const pv = state.preview
      const items = Array.isArray(pv.items) ? pv.items : []
      const errs = Array.isArray(pv.errors) ? pv.errors : []
      const canGo = errs.length === 0 && items.length > 0
      confirmHtml = `<div class="v04sl-confirm" data-v04sl-confirmbox role="alertdialog" aria-labelledby="v04slConfirmTitle" aria-modal="false">
        <div class="v04sl-confirm-head"><h3 class="v04sl-confirm-title" id="v04slConfirmTitle">确认合并（会改卡，可回滚）</h3><span class="v04sl-confirm-tag">二次确认</span><span class="v04sl-note">只改本海 data.json；预览阶段没写盘</span></div>
        <p class="v04sl-confirm-note">确认后：主卡追加备注/别名/mergedFrom；旧卡标 dead + mergedInto，<b>保留原文、证据链与 raw</b>；不删卡、不写旧星图。之后可在下方「已批准合并」单条/整批回滚恢复。</p>
        <ul>${items.map((it) => `<li><b>主卡 #${esc(it.primaryId)}</b>「${esc(it.primaryTitle)}」：追加备注 ${(it.primaryChanges && it.primaryChanges.notesAdd || []).length} 条、别名 ${(it.primaryChanges && it.primaryChanges.aliasesAdd || []).length} 个、mergedFrom +${esc(it.secondaryId)}；<br><b>旧卡 #${esc(it.secondaryId)}</b>「${esc(it.secondaryTitle)}」：标 dead + mergedInto #${esc(it.primaryId)}，原文/证据不动。${it.primaryChanges && it.primaryChanges.notesAdd && it.primaryChanges.notesAdd[0] ? '<br>备注：' + esc(it.primaryChanges.notesAdd[0].text) : ''}</li>`).join('')}</ul>
        ${errs.length ? `<div class="v04sl-confirm-err" data-v04sl-confirm-err>预览未通过：${errs.map((e) => esc(e.message || e.code)).join('；')}</div>` : ''}
        <div class="v04sl-confirm-acts">
          <button type="button" class="v04sl-btn confirm" data-v04sl-confirm ${(!canAct || busy || !canGo) ? 'disabled' : ''}>${busy === 'apply' ? '合并中…' : '确认合并（' + items.length + ' 条）'}</button>
          <button type="button" class="v04sl-btn quiet" data-v04sl-cancel ${busy === 'apply' ? 'disabled' : ''}>取消</button>
          <span class="v04sl-note">点确认前不会改任何数据</span>
        </div>
      </div>`
    }
    // 已批准合并（可回滚）
    const appliedAll = Array.isArray(d && d.applied) ? d.applied : []
    const appliedBatches = new Map()
    for (const p of appliedAll) if (p.batchId) appliedBatches.set(p.batchId, (appliedBatches.get(p.batchId) || 0) + 1)
    const shownApplied = new Set()
    let appliedHtml = ''
    if (appliedAll.length) {
      appliedHtml = `<div class="v04sl-applied" data-v04sl-applied>
        <h3>已批准合并（可回滚） <small>已合并 ${Number(c.applied) || appliedAll.length} 条 · 旧卡保留原文/证据 · 回滚恢复旧卡状态、notes、标记</small></h3>
        <ul class="v04sl-applied-list">${appliedAll.map((p) => {
          const firstB = p.batchId && !shownApplied.has(p.batchId)
          if (firstB) shownApplied.add(p.batchId)
          const bN = firstB ? appliedBatches.get(p.batchId) || 1 : 0
          const pTitle = p.kind === 'merge'
            ? `主卡 #${esc(p.cards && p.cards[0] ? p.cards[0].id : '?')} ← 旧卡 #${esc(p.cards && p.cards[1] ? p.cards[1].id : '?')}`
            : `#${esc(p.cards && p.cards[0] ? p.cards[0].id : '?')}`
          const ub = busy === ('rollback:' + p.id) || busy === ('rollback:' + (p.batchId || ''))
          return `<li class="v04sl-applied-item" data-v04sl-applied-item data-v04sl-id="${esc(p.id)}">
            <span class="v04sl-kind merge">已合并</span>
            <span class="v04sl-item-title">${pTitle}</span>
            <span class="v04sl-item-id">${esc(p.id)}${p.opId ? ' · ' + esc(p.opId) : ''}${p.appliedAt ? ' · ' + esc(fmtDT(p.appliedAt)) : ''}</span>
            <span class="v04sl-applied-acts">
              <button type="button" class="v04sl-btn" data-v04sl-undo="${esc(p.id)}" ${(!canAct || busy) ? 'disabled' : ''} aria-label="回滚这条已合并提案">${busy === ('rollback:' + p.id) ? '回滚中…' : '回滚这条'}</button>
              ${bN ? `<button type="button" class="v04sl-btn" data-v04sl-rollback="${esc(p.batchId)}" ${(!canAct || busy) ? 'disabled' : ''} aria-label="回滚整批已合并提案">${ub ? '回滚中…' : '回滚整批（' + bN + '）'}</button>` : ''}
            </span>
          </li>`
        }).join('')}</ul>
      </div>`
    }
    const recent = Array.isArray(d && d.recent) ? d.recent : []
    const recentHtml = recent.length
      ? `<div class="v04sl-recent" data-v04sl-recent>最近处理：${recent.map((r) => `<b>${esc(r.statusLabel || r.status)}</b> ${esc(r.id)}`).join('　')}</div>`
      : ''
    el.innerHTML = `
      <div class="v04sl-card" data-v04sl-root role="region" aria-labelledby="v04slTitle" aria-busy="${state.loading ? 'true' : 'false'}">
        <div class="v04sl-head">
          <div>
            <div class="v04sl-eyebrow">SLEEP CONSOLIDATE / 休眠提案</div>
            <h2 class="v04sl-title" id="v04slTitle">休眠提案 <small>提案箱 · 人工批准才合并</small><span class="v04sl-badge${pending ? '' : ' zero'}" data-v04sl-badge>待决 <b>${d ? pending : '—'}</b></span></h2>
            <p class="v04sl-sub">自动写者闲时把近重复、冲突/旧标记、待复核算成提案。这里只列本海待决：<strong>不自动改卡</strong>；勾选合并提案 → 预览 → 二次确认后才会落卡（可回滚）；冲突/待复核不能直接合。</p>
          </div>
          <div class="v04sl-last" data-v04sl-last>${d ? fmtLast(d.last) : ''}</div>
        </div>
        ${d && d.canAct === false ? '<div class="v04sl-ro" data-v04sl-readonly>面板写动作已关（C2_PANEL_ACTIONS=0）：当前只能看，不能批准合并、驳回或回滚。</div>' : ''}
        <div class="v04sl-policy"><span>⏸</span><span><strong>人工批准才合并：</strong>${esc((d && d.policy && d.policy.note) || '只有你点预览并二次确认后，才把选中的 merge 提案落卡：主卡追加备注/别名/mergedFrom，旧卡标 dead+mergedInto（保留原文、证据链与 raw）；可回滚；不自动合并；冲突/待复核不能直接合。')}</span></div>
        ${d ? `<div class="v04sl-counts" data-v04sl-counts>
          ${kindChip('merge', Number(pk.merge) || 0)}
          ${kindChip('conflict', Number(pk.conflict) || 0)}
          ${kindChip('review', Number(pk.review) || 0)}
          <span class="v04sl-proc">已合并 <b>${Number(c.applied) || 0}</b> · 已驳回 <b>${Number(c.rejected) || 0}</b> · 已回滚 <b>${Number(c.rolled_back) || 0}</b> · 全量 <b>${Number(c.total) || 0}</b></span>
        </div>` : ''}
        <div class="v04sl-flash${state.flashBad ? ' bad' : ''}" data-v04sl-flash role="status" aria-live="polite">${esc(state.flash)}</div>
        ${selbar}
        ${confirmHtml}
        ${body}
        ${appliedHtml}
        ${recentHtml}
        <div class="v04sl-foot">
          <span>本海 <b>${esc(sea())}</b> · 不自动合并 · 人工点批准才改卡（可回滚）· 只在本海 data.json</span>
          <button type="button" class="v04sl-btn quiet" data-v04sl-refresh ${state.loading ? 'disabled' : ''}>${state.loading ? '刷新中…' : '刷新'}</button>
        </div>
      </div>`
    el.dataset.v04slState = state.error && !d ? 'error' : (proposals.length ? 'ok' : 'empty')
    el.dataset.v04slPending = String(pending)
    el.dataset.v04slPicked = String(pickedN)
    el.dataset.v04slApplied = String(Number(c.applied) || appliedAll.length)
  }

  function ensureCard() {
    const page = doc.getElementById('pageIdentity')
    if (!page) return null
    let el = doc.getElementById('v04sleep')
    if (el && el.isConnected) return el
    // 页面还没渲染出来时别抢跑：等 page-hero / 生命线 / 内容任一出现。
    if (!page.querySelector('.page-hero') && !page.querySelector('#v04idLife') && !page.children.length) return null
    el = doc.createElement('section')
    el.id = 'v04sleep'
    el.className = 'v04sl'
    el.setAttribute('aria-labelledby', 'v04slTitle')
    el.dataset.v04slState = 'loading'
    const anchor = page.querySelector('#v04idLife') || page.querySelector('.page-hero')
    if (anchor && anchor.parentNode === page) anchor.parentNode.insertBefore(el, anchor.nextSibling)
    else {
      const foot = page.querySelector('.page-foot')
      if (foot && foot.parentNode === page) foot.parentNode.insertBefore(el, foot)
      else page.appendChild(el)
    }
    return el
  }

  async function load() {
    if (state.loading) return
    state.loading = true
    const el = ensureCard(); if (el) renderCard(el)
    try {
      const r = await fetch('api/consolidate?limit=20&sea=' + encodeURIComponent(sea()), { cache: 'no-store', headers: { accept: 'application/json' } })
      let j = null
      try { j = await r.json() } catch {}
      if (!j || j.ok === false) throw new Error((j && j.error) || ('HTTP ' + r.status))
      state.data = j
      state.error = ''
      state.loadedAt = Date.now()
    } catch (e) {
      state.error = String((e && e.message) || e || '未知错误')
      if (state.data) { state.flash = '刷新失败：' + state.error; state.flashBad = true }
    } finally {
      state.loading = false
      const e2 = ensureCard(); if (e2) renderCard(e2)
    }
  }

  const toast = (t) => { try { if (typeof window.__v04Toast === 'function') window.__v04Toast(String(t || '')) } catch {} }

  async function act(body, okText) {
    if (state.busy) return
    state.busy = body.action === 'rollback' ? ('rollback:' + (body.batchId || body.id || '')) : ('reject:' + (body.id || ''))
    state.flash = ''; state.flashBad = false
    const el = ensureCard(); if (el) renderCard(el)
    try {
      const r = await fetch('api/consolidate?sea=' + encodeURIComponent(sea()), {
        method: 'POST', cache: 'no-store', headers: { 'content-type': 'application/json', accept: 'application/json' },
        body: JSON.stringify({ ...body, sea: sea() }),
      })
      let j = null
      try { j = await r.json() } catch {}
      if (!j) j = { ok: false, error: 'HTTP ' + r.status }
      if (!j.ok) {
        state.flash = j.error || '操作没成'
        state.flashBad = true
        if (r.status === 403) { if (state.data) state.data.canAct = false }
        toast(state.flash)
      } else {
        const n = body.action === 'rollback' ? (Number(j.count) || (Array.isArray(j.rolledBack) ? j.rolledBack.length : 0)) : 1
        const idem = body.action === 'rollback' ? j.idempotent === true : j.idempotent === true
        const restored = !!(j.dataRestored || (Array.isArray(j.undone) && j.undone.length))
        state.flash = idem ? ('这条已经处理过了（幂等，不重复扣）')
          : (body.action === 'rollback'
            ? (restored ? ('已回滚合并 ' + n + ' 条；旧卡/notes/标记已恢复（data.json 已写回，旧句不动）') : ('已回滚整批 ' + n + ' 条提案；卡和旧句没动'))
            : ('已驳回提案 ' + (body.id || '') + '；卡和旧句没动'))
        state.flashBad = false
        if (j.counts) {
          state.data = {
            ...(state.data || {}), counts: j.counts, last: j.last || (state.data && state.data.last),
            proposals: j.proposals || [], applied: j.applied || (state.data && state.data.applied) || [], appliedTotal: j.appliedTotal == null ? (state.data && state.data.appliedTotal) : j.appliedTotal,
            ops: j.ops || (state.data && state.data.ops) || [], recent: j.recent || [],
            policy: j.policy || (state.data && state.data.policy), canAct: state.data ? state.data.canAct : true,
          }
        }
        toast(state.flash)
        await load()
      }
    } catch (e) {
      state.flash = '操作失败：' + String((e && e.message) || e)
      state.flashBad = true
      toast(state.flash)
    } finally {
      state.busy = ''
      const e2 = ensureCard(); if (e2) renderCard(e2)
    }
  }

  async function previewSelected() {
    if (state.busy || !state.picked.size) return
    const ids = [...state.picked]
    state.busy = 'preview'; state.flash = ''; state.flashBad = false; state.preview = null; state.confirmOpen = false
    const el = ensureCard(); if (el) renderCard(el)
    try {
      const r = await fetch('api/consolidate?sea=' + encodeURIComponent(sea()), {
        method: 'POST', cache: 'no-store', headers: { 'content-type': 'application/json', accept: 'application/json' },
        body: JSON.stringify({ action: 'preview', ids, sea: sea() }),
      })
      let j = null; try { j = await r.json() } catch {}
      if (!j) j = { ok: false, errors: [{ code: 'HTTP', message: 'HTTP ' + r.status }] }
      if (r.status === 403) { if (state.data) state.data.canAct = false; state.flash = '面板写动作已关（C2_PANEL_ACTIONS=0）'; state.flashBad = true; toast(state.flash) }
      else {
        state.preview = j
        state.confirmOpen = true
        if (j.ok === false || (j.errors && j.errors.length)) {
          state.flash = (j.errors && j.errors[0] && j.errors[0].message) || '预览没通过：' + (j.error || '')
          state.flashBad = true
        }
      }
    } catch (e) {
      state.flash = '预览失败：' + String((e && e.message) || e); state.flashBad = true; toast(state.flash)
    } finally {
      state.busy = ''; const e2 = ensureCard(); if (e2) renderCard(e2)
    }
  }

  async function confirmApply() {
    if (state.busy || !state.preview || !state.confirmOpen) return
    const items = Array.isArray(state.preview.items) ? state.preview.items : []
    const ids = items.map((x) => x.proposalId)
    if (!ids.length) return
    state.busy = 'apply'; state.flash = ''; state.flashBad = false
    const el = ensureCard(); if (el) renderCard(el)
    try {
      const r = await fetch('api/consolidate?sea=' + encodeURIComponent(sea()), {
        method: 'POST', cache: 'no-store', headers: { 'content-type': 'application/json', accept: 'application/json' },
        body: JSON.stringify({ action: 'apply', ids, confirm: true, sea: sea() }),
      })
      let j = null; try { j = await r.json() } catch {}
      if (!j) j = { ok: false, error: 'HTTP ' + r.status }
      if (r.status === 403) { if (state.data) state.data.canAct = false }
      if (!j.ok) {
        state.flash = j.error || '合并没成'; state.flashBad = true; toast(state.flash)
        if (r.status === 409 && j.errors && j.errors.some((e) => e.code === 'card_changed')) { state.preview = null; state.confirmOpen = false }
      } else {
        if (j.idempotent) {
          state.flash = '这些提案已经合并过了（幂等，没有重复改卡）'
        } else {
          const n = (j.proposalIds || ids).length
          state.flash = '已批准并合并 ' + n + ' 条（' + (j.opId || '') + '）；旧卡保留原文/证据，可回滚'
        }
        state.flashBad = false
        state.picked.clear(); state.preview = null; state.confirmOpen = false
        if (j.counts) {
          state.data = {
            ...(state.data || {}), counts: j.counts, last: j.last || (state.data && state.data.last),
            proposals: j.proposals || [], applied: j.applied || [], appliedTotal: j.appliedTotal, ops: j.ops || [], recent: j.recent || [],
            policy: j.policy || (state.data && state.data.policy), canAct: state.data ? state.data.canAct : true,
          }
        }
        toast(state.flash)
        await load()
      }
    } catch (e) {
      state.flash = '合并失败：' + String((e && e.message) || e); state.flashBad = true; toast(state.flash)
    } finally {
      state.busy = ''; const e2 = ensureCard(); if (e2) renderCard(e2)
    }
  }

  function bind(el) {
    if (el.__v04slBound) return
    el.__v04slBound = true
    el.addEventListener('click', (ev) => {
      const t = ev.target && ev.target.closest ? ev.target.closest('button') : null
      if (!t || !el.contains(t)) return
      if (t.hasAttribute('data-v04sl-reject')) { ev.preventDefault(); act({ action: 'reject', id: t.getAttribute('data-v04sl-reject') }, 'reject'); return }
      if (t.hasAttribute('data-v04sl-rollback')) { ev.preventDefault(); act({ action: 'rollback', batchId: t.getAttribute('data-v04sl-rollback') }, 'rollback'); return }
      if (t.hasAttribute('data-v04sl-undo')) { ev.preventDefault(); act({ action: 'rollback', id: t.getAttribute('data-v04sl-undo') }, 'undo'); return }
      if (t.hasAttribute('data-v04sl-preview')) { ev.preventDefault(); previewSelected(); return }
      if (t.hasAttribute('data-v04sl-confirm')) { ev.preventDefault(); confirmApply(); return }
      if (t.hasAttribute('data-v04sl-cancel')) { ev.preventDefault(); state.preview = null; state.confirmOpen = false; renderCard(el); return }
      if (t.hasAttribute('data-v04sl-clearsel')) { ev.preventDefault(); state.picked.clear(); state.preview = null; state.confirmOpen = false; renderCard(el); return }
      if (t.hasAttribute('data-v04sl-expand')) { ev.preventDefault(); state.expand = !state.expand; renderCard(el); return }
      if (t.hasAttribute('data-v04sl-retry') || t.hasAttribute('data-v04sl-refresh')) { ev.preventDefault(); state.error = ''; load(); return }
    })
    el.addEventListener('change', (ev) => {
      const cb = ev.target && ev.target.closest ? ev.target.closest('input[data-v04sl-pick]') : null
      if (!cb) return
      const id = cb.getAttribute('data-v04sl-pick')
      if (cb.checked) state.picked.add(id); else state.picked.delete(id)
      state.preview = null; state.confirmOpen = false
      renderCard(el)
    })
  }

  function ensure() {
    const el = ensureCard()
    if (el) {
      bind(el)
      if (!state.data && !state.loading && !state.error) load()
      else renderCard(el)
    }
    return !!el
  }

  ensureStyle()
  window.__v04SleepRefresh = load
  window.__v04SleepState = state
  if (doc.readyState === 'loading') doc.addEventListener('DOMContentLoaded', () => { ensure() }, { once: true })
  else ensure()
  for (const ms of [160, 500, 1100, 2000]) setTimeout(ensure, ms)
  try {
    const page = doc.getElementById('pageIdentity')
    if (page) new MutationObserver(() => { clearTimeout(window.__v04slT); window.__v04slT = setTimeout(ensure, 90) }).observe(page, { childList: true, subtree: false })
    window.addEventListener('hashchange', () => setTimeout(ensure, 80))
    window.addEventListener('popstate', () => setTimeout(ensure, 80))
  } catch {}
})()
