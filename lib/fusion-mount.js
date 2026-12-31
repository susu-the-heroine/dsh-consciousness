/**
 * 识海更新 · 面板路由挂载 + 默认入口（2026-12-28 切窗）
 * /consciousness          = 默认入口 → 新面板 v0.4（routes.js 302 到 /consciousness/home?sea=<海>）
 * /consciousness/home     = 已认可的 v0.4 真数据页（只读）；/consciousness/panel/* = 只读数据接口。
 * /consciousness/star     = 旧星图（routes.js 挂，永远保留）
 * 新面板默认开；C2_FUSION_PANEL=0 关回旧行为（/consciousness 仍旧星图，面板路由不挂）。
 * 自动迁移/建白板不受面板开关影响（启动最前面跑，见 startupBootstrap）。
 * 提案动作另需 C2_PANEL_ACTIONS=1，只写新根、不写 live 旧根。
 *
 * 2026-12-28 顺手修了面板挂载的两个硬伤（不改 assets/panel-v04）：
 *   1) 页面脚本是相对路径（proposals.js / real-v04-data.js / api/*），而 DSH 的 exact 路由按 pathname
 *      逐字匹配、无兜底；页面在 /consciousness/home（无尾斜杠）时相对 URL 会解析到 /consciousness/* → 全 404。
 *      现在渲染页面时注入 <base href="/consciousness/home/">，相对路径全部落回 /consciousness/home/*。
 *   2) index.html 引的是 real-v04-data.js，之前只挂了 data.js；补 /consciousness/home/real-v04-data.js。
 *   另外补挂 /consciousness/home/，用户手打尾斜杠也能开。
 */
import { existsSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { ASSETS, fusionPanelEnabled, refreshActiveRoot } from './paths.js'
import { resolveRoot, layoutFor, resolveActiveRoot, isSafeSeaName } from './fusion-root.js'
import { renderHtml as renderV04, dataJs as v04DataJs, V04_DIR, panelCreateProposal, panelApproveProposal, panelRejectProposal, v04AutoText, v04RawLine, v04SelfHistory, v04Persona, panelSeas } from './fusion-v04.js'
import { seasWithWindows, listBindings, bindWindow, unbindWindow, createSea, panelBindingsPayload } from './fusion-bindings.js'
import { readPolicy, setPolicy, workspaceOfSession, normAudience, windowResolution, audienceCompatible } from './sea-policy.js'
import { listDshWindows } from './fusion-windows.js'
import { searchCards } from './fusion-search.js'
import { startupBootstrap } from './fusion-bootstrap.js'
import { qualityOf, setQuality, globalQualityOf } from './quality.js'
import { setNoRecord, clearNoRecord, norecordState } from './record-gate.js'
import { addWant, closeWant, listWants } from './fusion-life.js'
import { sleepPanelView, rejectSleepProposals, rollbackSleepProposals, sleepMergePreview, sleepApproveMerges, effectiveSleep } from './consolidate.js'
import {
  panelState, panelCards, panelCard, panelIdentity, panelAutobiography, panelConservation, panelTurn, panelEpisodes, panelRawExcerpt, panelProposals,
  panelCardAction, panelSaveIdentity, panelSelfWrite, panelEvolveIdentity, panelLease, panelIdentityExport, panelIdentityImport,
  panelPersonaInfo, panelOfflineCheck, panelAutobiographyFull,
} from './fusion-panel.js'

const THEME_ROUTES = [
  '/consciousness/home/cinema.js',
  '/consciousness/home/cinema.css',
  '/consciousness/home/cine-orb.js',
  '/consciousness/home/cine-orb-worker.js',
  '/consciousness/home/clean.js',
  '/consciousness/home/clean.css',
  '/consciousness/home/calm.css',
  '/consciousness/home/stage-art.js',
  '/consciousness/home/stage.css',
  '/consciousness/home/vendor/three/examples/jsm/postprocessing/EffectComposer.js',
  '/consciousness/home/vendor/three/examples/jsm/postprocessing/MaskPass.js',
  '/consciousness/home/vendor/three/examples/jsm/postprocessing/OutputPass.js',
  '/consciousness/home/vendor/three/examples/jsm/postprocessing/Pass.js',
  '/consciousness/home/vendor/three/examples/jsm/postprocessing/RenderPass.js',
  '/consciousness/home/vendor/three/examples/jsm/postprocessing/ShaderPass.js',
  '/consciousness/home/vendor/three/examples/jsm/postprocessing/UnrealBloomPass.js',
  '/consciousness/home/vendor/three/examples/jsm/shaders/CopyShader.js',
  '/consciousness/home/vendor/three/examples/jsm/shaders/LuminosityHighPassShader.js',
  '/consciousness/home/vendor/three/examples/jsm/shaders/OutputShader.js',
  '/consciousness/home/vendor/three/three.core.min.js',
  '/consciousness/home/vendor/three/three.module.min.js',
]

export const FUSION_PANEL_ROUTES = [
  ...THEME_ROUTES,
  '/consciousness/home', '/consciousness/home/', '/consciousness/panel/state', '/consciousness/panel/cards', '/consciousness/panel/card',
  '/consciousness/panel/identity', '/consciousness/panel/autobiography', '/consciousness/panel/conservation',
  '/consciousness/panel/turn', '/consciousness/panel/episodes', '/consciousness/panel/raw', '/consciousness/panel/proposals',
  '/consciousness/home/data.js', '/consciousness/home/real-v04-data.js', '/consciousness/home/proposals.js', '/consciousness/home/sea-ui.js', '/consciousness/home/v04-shell.js', '/consciousness/home/v04-overview.js', '/consciousness/home/v04-memory.js', '/consciousness/home/v04-identity.js', '/consciousness/home/v04-finish.js', '/consciousness/home/v04-hero.js', '/consciousness/home/hero-loop.mp4', '/consciousness/home/hero-frame.png',
  '/consciousness/home/api/proposals', '/consciousness/home/api/proposals/create', '/consciousness/home/api/proposals/approve', '/consciousness/home/api/proposals/reject',
  '/consciousness/home/api/autobiography', '/consciousness/home/api/raw',
  '/consciousness/home/api/card/action', '/consciousness/home/api/identity/save', '/consciousness/home/api/identity/evolve', '/consciousness/home/api/identity/export', '/consciousness/home/api/identity/import',
  '/consciousness/home/api/self/write', '/consciousness/home/api/lease', '/consciousness/home/api/conservation/check',
  '/consciousness/home/api/quality',
  '/consciousness/home/api/record-gate',
  '/consciousness/home/api/wants',
  '/consciousness/home/api/self', '/consciousness/home/api/persona',
  '/consciousness/home/api/seas', '/consciousness/home/api/bindings', '/consciousness/home/api/bind', '/consciousness/home/api/unbind', '/consciousness/home/api/sea/create', '/consciousness/home/api/windows', '/consciousness/home/api/search',
  '/consciousness/home/v04-search.js', '/consciousness/home/v04-old-links.js', '/consciousness/home/v04-finale.js', '/consciousness/home/v04-turn.js', '/consciousness/home/v04-actions.js',
  '/consciousness/home/v04-consolidate.js', '/consciousness/panel/consolidate', '/consciousness/home/api/consolidate',
]

/** 面板写动作默认开（用户 2026-12-28「全修」）；显式 C2_PANEL_ACTIONS=0 可一键关回只读。 */
export function panelActionsEnabled(env = process.env) {
  return String((env && env.C2_PANEL_ACTIONS) ?? '1') !== '0'
}

function _normOriginHost(h) {
  let s = String(h || '').trim().toLowerCase()
  if (s.endsWith(':80')) s = s.slice(0, -3)
  if (s.endsWith(':443')) s = s.slice(0, -4)
  return s
}

/**
 * 2026-12-28 H5：面板 POST 来源校验。
 * - Origin / Referer 都没有 → 兼容放行（本机脚本、旧测试、非浏览器客户端）。
 * - 有 Origin 或 Referer：必须 http(s) 且 host（含端口）等于本次请求的 Host；
 *   `null`、`file://`、坏 URL、跨源 host → 拒绝（403）。
 * 只用于面板写请求的前置闸，不替代鉴权；Host 缺失时带来源一律拒绝（无法判同源）。
 */
export function panelOriginCheck(req) {
  try {
    const h = (req && req.headers) || {}
    const hostRaw = String(h.host || '').trim()
    const host = _normOriginHost(hostRaw)
    const origin = String(h.origin || '').trim()
    const referer = String(h.referer || '').trim()
    const same = (raw) => {
      let u
      try { u = new URL(raw) } catch { return false }
      if (u.protocol !== 'http:' && u.protocol !== 'https:') return false
      if (!u.host) return false
      if (!host) return false
      return _normOriginHost(u.host) === host
    }
    if (origin && !same(origin)) return { ok: false, reason: 'cross-origin' }
    if (referer && !same(referer)) return { ok: false, reason: 'cross-referer' }
    return { ok: true, reason: origin ? 'origin' : referer ? 'referer' : 'absent' }
  } catch {
    return { ok: false, reason: 'bad-origin' }
  }
}

export function panelOriginOk(req) {
  return panelOriginCheck(req).ok
}

/** wants 行脱敏：只给面板/接口需要的字段；不带 file/绝对路径/内部字段。 */
export function sanitizeWant(w) {
  if (!w || typeof w !== 'object') return null
  const open = w.open !== false && w.done !== true && !String(w.status || '').toLowerCase().startsWith('closed')
  return {
    id: w.id == null ? null : String(w.id),
    text: String(w.text || w.want || w.what || w.title || '').slice(0, 500),
    why: w.why ? String(w.why).slice(0, 200) : '',
    source: w.source ? String(w.source).slice(0, 40) : '',
    status: String(w.status || (open ? 'open' : 'done')).slice(0, 20),
    open,
    done: w.done === true || !open,
    createdAt: w.createdAt || w.at || null,
    doneAt: w.doneAt || null,
    closedBy: w.closedBy || null,
  }
}

/** GET /api/wants：只读本海 open/closed；不建目录、不串海、不带路径/正文以外的内部字段。 */
export function panelWantsGet(root, sea = 'main') {
  const r = listWants({ root, sea })
  if (!r || !r.ok) return { ok: false, error: (r && r.error) || '读取 wants 失败' }
  return {
    ok: true,
    sea: r.sea,
    openCount: r.openCount,
    closedCount: r.closed.length,
    total: r.total,
    open: r.open.map(sanitizeWant),
    closed: r.closed.map(sanitizeWant),
  }
}

const readBody = (req) => new Promise((resolve, reject) => {
  // 单测会传只有 on 桩的假 req（没有 pipe/真实流）；别等一个永远不会来的 end。
  if (!req || typeof req.pipe !== 'function') return resolve({})
  let b = ''
  req.on('data', (c) => { b += c; if (b.length > 20000) { reject(new Error('body too large')); req.destroy() } })
  req.on('end', () => { try { resolve(b ? JSON.parse(b) : {}) } catch (e) { reject(e) } })
  req.on('error', reject)
})

export function panelPagePath() { return join(ASSETS, 'panel-home.html') }

/**
 * 渲染新面板 HTML（v0.4 index.html 先替换占位符，再注入 <base>）。
 * 页面脚本/接口都是相对路径；DSH 的 exact 路由按 pathname 逐字匹配、没有兜底，
 * 在 /consciousness/home（无尾斜杠）下相对路径会解析到 /consciousness/* 而 404。
 * 注入 <base href="/consciousness/home/"> 后：proposals.js → /consciousness/home/proposals.js，
 * api/windows → /consciousness/home/api/windows，real-v04-data.js → /consciousness/home/real-v04-data.js。
 * 不改 assets/panel-v04 的文件（预览服务器仍按自己的根路径跑）。
 */
export function panelHtml(root, sea = 'main') {
  const { html } = renderV04({ root, sea })
  if (/<base\s/i.test(html)) return html
  return html.replace(/<head(\s[^>]*)?>/i, (m) => m + '\n<base href="/consciousness/home/">')
}

/**
 * 面板搜索取数（2026-12-28）：按传入的 root 读，不再读进程级 SEAS_DIR（否则传别的 root / 沙箱会读错根）。
 * 迁移 deferred / 未迁时默认新根没有 main 数据 → 只读回退旧根；显式 env / 非默认 root 不回退。
 */
function panelPoints(root, sea) {
  const s = String(sea || 'main')
  if (!isSafeSeaName(s)) return []
  const readPts = (p) => {
    try {
      if (!existsSync(p)) return null
      const d = JSON.parse(readFileSync(p, 'utf8').replace(/^\uFEFF/, ''))
      return Array.isArray(d && d.points) ? d.points : []
    } catch { return null }
  }
  try {
    const direct = readPts(join(layoutFor(root, s).evidence, 'data.json'))
    if (direct) return direct
  } catch {}
  try {
    const info = resolveActiveRoot(process.env)
    if (!info.explicit && String(info.newRoot).toLowerCase() === String(resolve(root)).toLowerCase()) {
      const p = info.usingNew
        ? (info.fallbackSeasDir ? join(info.fallbackSeasDir, s, 'data.json') : '')
        : join(info.root, s, 'data.json')
      if (p) { const alt = readPts(p); if (alt) return alt }
    }
  } catch {}
  return []
}

/** 面板搜索：停提的卡不进检索（T-P0-01/C11a）；仍可在停提管理里恢复。 */
function panelSearchPoints(root, sea) {
  const pts = panelPoints(root, sea)
  try {
    const raw = JSON.parse(readFileSync(join(layoutFor(root, sea).evidence, 'mute.json'), 'utf8').replace(/^\uFEFF/, '') || '{}')
    const arr = Array.isArray(raw) ? raw : (Array.isArray(raw && raw.ids) ? raw.ids : [])
    const ids = new Set(arr.map((x) => Number(x && typeof x === 'object' ? x.id : x)).filter((n) => n > 0))
    return ids.size ? pts.filter((p) => !p || !ids.has(Number(p.id))) : pts
  } catch { return pts }
}

/** 纯函数式请求处理，便于单测/独立预览复用；返回 {status,type,body}。 */
export function handlePanelRequest(root, url) {
  const u = new URL(url || '/', 'http://127.0.0.1')
  const p = u.pathname
  const json = (obj, status = 200) => ({ status, type: 'application/json; charset=utf-8', body: JSON.stringify(obj) })
  const sea = (() => {
    const isEntry = p === '/consciousness/home' || p === '/consciousness/home/' || p === '/panel/home'
    const explicit = String(u.searchParams.get('sea') || (isEntry ? u.searchParams.get('id') : '') || '')
    let s = explicit
    // T-P1-12：入口页没带 ?sea= 但带了 ?sid= 时，跟这个窗口的绑定/默认海，别默认回 main。
    if (isEntry && !explicit) {
      const sidQ = String(u.searchParams.get('sid') || u.searchParams.get('session') || '').trim()
      if (sidQ) { try { const wr = windowResolution(root, sidQ, { env: process.env }); if (wr && wr.sea) s = wr.sea } catch {} }
    }
    if (!s) s = 'main'
    return isSafeSeaName(s) ? s : 'main'
  })()
  if (p === '/consciousness/home' || p === '/consciousness/home/' || p === '/panel/home') {
    if (!existsSync(join(V04_DIR, 'index.html'))) return { status: 404, type: 'text/plain; charset=utf-8', body: 'panel-v04/index.html missing' }
    return { status: 200, type: 'text/html; charset=utf-8', body: panelHtml(root, sea) }
  }
  // 2026-12-28 P1-2：旧 /consciousness/panel/* 按 ?sea= 读本海（缺省 main，旧调用不变）。
  if (p === '/consciousness/panel/state') return json(panelState(root, { sea }))
  if (p === '/consciousness/panel/cards') return json(panelCards(root, { limit: Number(u.searchParams.get('limit') || 20), sea }))
  if (p === '/consciousness/panel/card') return json(panelCard(root, u.searchParams.get('id') || '', { sea }))
  if (p === '/consciousness/panel/identity') return json(panelIdentity(root, { sea }))
  if (p === '/consciousness/panel/autobiography') return json(panelAutobiography(root, { offset: Number(u.searchParams.get('offset') || 0), limit: Number(u.searchParams.get('limit') || 4000), sea, full: true }))
  if (p === '/consciousness/panel/conservation') return json(panelConservation(root, { sea }))
  if (p === '/consciousness/panel/turn') return json(panelTurn(root, u.searchParams.get('turnId') || null, { sea }))
  if (p === '/consciousness/panel/episodes') return json(panelEpisodes(root, { limit: Number(u.searchParams.get('limit') || 30), sea }))
  if (p === '/consciousness/panel/raw') return json(panelRawExcerpt(root, { file: u.searchParams.get('file'), line: Number(u.searchParams.get('line') || 0) }, { max: Number(u.searchParams.get('max') || 500), sea }))
  if (p === '/consciousness/panel/proposals') return json(panelProposals(root, sea))
  if (p === '/consciousness/home/api/wants') return json(panelWantsGet(root, sea))
  if (p === '/consciousness/home/api/bindings') {
    return json(panelBindingsPayload(root, { sea, sid: String(u.searchParams.get('sid') || ''), env: process.env }))
  }
  if (p === '/consciousness/home/api/seas') {
    const pb = panelBindingsPayload(root, { sea, sid: String(u.searchParams.get('sid') || ''), env: process.env })
    return json({ seas: panelSeas(root, sea), bindings: listBindings(root), sea, policy: pb.policy, resolution: pb.resolution, workspaces: pb.workspaces })
  }
  // T-P0-01：面板「本海停记 30 分钟」状态；只读，不写。
  if (p === '/consciousness/home/api/record-gate') return json({ ok: true, sea, ...norecordState(sea) })
  if (p === '/consciousness/home/api/search') {
    const pts = panelSearchPoints(root, sea)
    return json({ ok: true, ...searchCards(pts, String(u.searchParams.get('q') || '').slice(0, 80), { limit: 24 }) })
  }
  return json({ ok: false, error: 'not found' }, 404)
}

/**
 * 面板写动作（POST）：卡动作 / 提案 / 绑定 / 身份保存·长身份·导入 / 写自述 / 离线体检。
 * 默认开（C2_PANEL_ACTIONS=0 可关回只读）。纯函数式返回 {status,type,body}，便于单测。
 * 身份/自述/导入导出/租约/自传优先走 fix-shitai 的 lib/fusion-identity-actions.js。
 */
export async function handlePanelPost(root, path, body = {}, { sea = 'main', env = process.env, ctx = null } = {}) {
  const json = (obj, status = 200) => ({ status, type: 'application/json; charset=utf-8', body: JSON.stringify(obj) })
  if (!panelActionsEnabled(env)) return json({ ok: false, error: 'actions disabled（C2_PANEL_ACTIONS=0 关闭面板写动作）' }, 403)
  const b = body && typeof body === 'object' ? body : {}
  if (b.sea != null && String(b.sea).trim() !== '' && !isSafeSeaName(String(b.sea))) return json({ ok: false, error: '非法海名：' + String(b.sea).slice(0, 40) }, 400)
  const psea = (() => { const s = String(b.sea || sea || 'main'); return isSafeSeaName(s) ? s : 'main' })()
  try {
    switch (path) {
      case '/consciousness/home/api/card/action':
        return json(await panelCardAction(root, { sea: psea, id: b.id, action: b.action, note: b.note || '', alias: b.alias || '', why: b.why || '' }))
      case '/consciousness/home/api/identity/save':
        return json(await panelSaveIdentity(root, { sea: psea, patch: b.patch || {}, basis: b.basis || [], note: b.note || '' }))
      case '/consciousness/home/api/identity/evolve':
        return json(await panelEvolveIdentity(root, { sea: psea, patch: b.patch || {}, basis: b.basis || [], force: !!b.force, ctx }))
      case '/consciousness/home/api/identity/export':
        return json(await panelIdentityExport(root, { sea: psea }))
      case '/consciousness/home/api/identity/import':
        return json(await panelIdentityImport(root, { sea: psea, bundle: b.bundle || b, dryRun: !!b.dryRun }))
      case '/consciousness/home/api/self/write':
        return json(await panelSelfWrite(root, { sea: psea, text: b.text || '', basis: b.basis || [], source: 'panel' }))
      case '/consciousness/home/api/lease':
        return json(await panelLease(root, { sea: psea }))
      case '/consciousness/home/api/conservation/check':
        return json(await panelOfflineCheck(root, { sea: psea }))
      case '/consciousness/home/api/quality': {
        const want = String(b.quality || b.set || '').trim()
        if (want && !['low', 'high', 'max'].includes(want)) return json({ ok: false, error: '只能是 low / high / max' }, 400)
        let saved = true
        if (want) saved = setQuality(want, { sea: psea })
        const q = qualityOf(psea)
        return json({
          ok: true, quality: q, saved, sea: psea, scope: psea === 'main' ? 'global' : 'sea', global: globalQualityOf(),
          note: saved ? '' : '当场生效了，但没存住——重启会回旧档',
          meaning: q === 'low' ? '只有字面检索，不注入，最省' : (q === 'high' ? '按字面、近似、关系三路找，注入 5 条' : '全部打开：加图游走，注入 7 条核心'),
        })
      }
      case '/consciousness/home/api/record-gate': {
        const st0 = norecordState(psea)
        const wantOn = b.on === true || b.action === 'on' || b.set === true
        if (wantOn) {
          const minutes = Math.min(240, Math.max(1, Number(b.minutes) || 30))
          const r = setNoRecord({ sea: psea, sid: '', minutes, note: '面板：本海暂记' })
          try { const { audit } = await import('./log.js'); audit('panel-record-gate', { sea: psea, action: 'on', minutes: r.minutes, scope: 'sea' }) } catch {}
          return json({
            ok: true, action: 'on', sea: psea, minutes: r.minutes, until: r.until,
            state: norecordState(psea),
            receipt: { layer: 'norecord.json', sea: psea, scope: '本海全部窗口', until: r.until, raw: 'paused', existing: 'untouched', delete: false },
            message: '本海停记 ' + r.minutes + ' 分钟：不写 raw、不自动抽取、不自动写；已有记忆照常可用；不是删除。',
          })
        }
        if (b.on === false || b.action === 'off' || b.set === false || st0.active) {
          const r = clearNoRecord({ sea: psea, sid: '' })
          try { const { audit } = await import('./log.js'); audit('panel-record-gate', { sea: psea, action: 'off', removed: r.removed, scope: 'sea' }) } catch {}
          return json({
            ok: true, action: 'off', sea: psea, removed: r.removed,
            state: norecordState(psea),
            receipt: { layer: 'norecord.json', sea: psea, scope: '本海全部窗口', removed: r.removed },
            message: '已恢复记录（本海）；已有记忆不受影响。',
          })
        }
        return json({ ok: true, action: 'state', sea: psea, state: st0, message: st0.active ? ('本海停记中，剩 ' + st0.leftMin + ' 分钟') : '本海当前正常记录' })
      }
      case '/consciousness/home/api/wants': {
        const act = String(b.action || b.op || '').trim().toLowerCase()
        const afterRead = () => {
          const a = panelWantsGet(root, psea)
          return a.ok ? { openCount: a.openCount, closedCount: a.closedCount, items: { open: a.open, closed: a.closed } } : { openCount: 0, closedCount: 0, items: { open: [], closed: [] } }
        }
        if (act === 'add') {
          if (b.text != null && typeof b.text !== 'string') return json({ ok: false, error: 'text 必须是字符串' }, 400)
          if (b.why != null && typeof b.why !== 'string') return json({ ok: false, error: 'why 必须是字符串' }, 400)
          const text = String(b.text == null ? '' : b.text).trim()
          const why = String(b.why == null ? '' : b.why).trim()
          if (!text) return json({ ok: false, error: '想要写什么？正文不能为空' }, 400)
          if ([...text].length > 500) return json({ ok: false, error: '正文太长（≤500 字）' }, 400)
          if ([...why].length > 200) return json({ ok: false, error: 'why 太长（≤200 字）' }, 400)
          // 面板只做本人显式入口：source 固定 user；C2_WANTS=0 时 addWant 会拒绝（skipped=wants_off）。
          const r = addWant({ root, sea: psea, text, why, source: 'user', env })
          if (!r || !r.ok) {
            const off = r && r.skipped === 'wants_off'
            return json({ ok: false, skipped: r && r.skipped, error: (r && r.error) || '没加进去' }, off ? 403 : 400)
          }
          return json({ ok: true, action: 'add', deduped: !!r.deduped, id: r.id, want: sanitizeWant(r.want), ...afterRead() })
        }
        if (act === 'close') {
          const id = String(b.id == null ? '' : b.id).trim()
          const text = typeof b.text === 'string' ? b.text.trim() : ''
          if (!id && !text) return json({ ok: false, error: '要关哪一条？给 id 或正文' }, 400)
          const r = closeWant({ root, sea: psea, id, text, by: 'user' })
          if (!r || !r.ok) {
            const notFound = /没找到|还没有 wants/.test(String((r && r.error) || ''))
            return json({ ok: false, error: notFound ? ('没找到开着的想要' + (id ? '：' + id : '')) : ((r && r.error) || '没关掉') }, notFound ? 404 : 400)
          }
          return json({ ok: true, action: 'close', id: r.id, want: sanitizeWant(r.want), ...afterRead() })
        }
        return json({ ok: false, error: '不认识的动作（只支持 add / close）' }, 400)
      }
      case '/consciousness/home/api/proposals/create':
        return json(panelCreateProposal(root, { target: b.target || 'identity', diff: b.diff || {}, basis: b.basis || [], turnId: b.turnId || null, sea: psea }))
      case '/consciousness/home/api/proposals/approve':
        return json(panelApproveProposal(root, String(b.id || ''), { approvedBy: 'user', note: b.note || '', sea: psea }))
      case '/consciousness/home/api/proposals/reject':
        return json(panelRejectProposal(root, String(b.id || ''), { by: 'user', reason: b.reason || '', sea: psea }))
      case '/consciousness/home/api/consolidate': {
        // E6 休眠提案箱：驳回 / 回滚（pending 或已合并恢复）/ 预览 / 人工批准合并（必须 confirm:true）。
        // 自动 tick 绝不调这里；冲突/待复核不能直接合；跨源/只读由外层与 panelActionsEnabled 拦。
        const act = String(b.action || b.op || '').trim().toLowerCase()
        const viewAfter = () => {
          const v = sleepPanelView(root, psea, { limit: Number(b.limit) || 20 })
          return v.ok ? { counts: v.counts, last: v.last, proposals: v.proposals, applied: v.applied, appliedTotal: v.appliedTotal, ops: v.ops, recent: v.recent, policy: v.policy } : { counts: { pending: 0 }, proposals: [], applied: [], recent: [] }
        }
        if (act === 'preview') {
          const ids = Array.isArray(b.ids) ? b.ids : (b.id ? [b.id] : [])
          const pv = sleepMergePreview(root, psea, ids, { now: Date.now() })
          const status = (pv.errors || []).some((e) => e.code === 'ids_required' || e.code === 'too_many') ? 400 : 200
          return json({ action: 'preview', ...pv }, status)
        }
        if (act === 'apply') {
          const ids = Array.isArray(b.ids) ? b.ids : (b.id ? [b.id] : [])
          if (b.confirm !== true) return json({ ok: false, error: '会改卡：先看预览，再明确确认（confirm:true）', status: 400, errors: [{ code: 'confirm_required', message: '需要二次确认' }] }, 400)
          const r = sleepApproveMerges(root, psea, { ids, confirm: true, by: 'user', now: Date.now(), reason: String(b.reason || '').slice(0, 160) })
          const status = r.ok ? 200 : (r.status || 400)
          return json({ action: 'apply', ...r, ...viewAfter() }, status)
        }
        if (act === 'reject') {
          const id = String(b.id || '').trim()
          if (!id) return json({ ok: false, error: '要驳回哪一条？缺提案 id' }, 400)
          const cur = effectiveSleep(root, psea)
          const hit = cur.proposals.find((x) => x.id === id)
          if (hit && (hit.status || '') === 'applied') return json({ ok: false, error: '已合并的提案不能驳回；请用回滚恢复旧卡', ...viewAfter() }, 409)
          const r = rejectSleepProposals(root, psea, [id], { by: 'user', at: Date.now(), reason: String(b.reason || '').slice(0, 160) })
          if (r.notFound && r.notFound.length) return json({ ok: false, error: '没找到提案：' + id, ...viewAfter() }, 404)
          return json({ ok: true, action: 'reject', id, rejected: r.rejected, skipped: r.skipped, idempotent: r.rejected.length === 0, ...viewAfter() })
        }
        if (act === 'rollback') {
          const target = String(b.batchId || b.target || b.id || '').trim()
          if (!target) return json({ ok: false, error: '要回滚哪一批？缺 batchId（或提案 id）' }, 400)
          const r = rollbackSleepProposals(root, psea, target, { by: 'user', at: Date.now() })
          if (!r.ok) return json({ ok: false, error: r.error || '没找到批次/提案', ...viewAfter() }, /not found/.test(String(r.error || '')) ? 404 : 409)
          return json({
            ok: true, action: 'rollback', target, rolledBack: r.rolledBack, skipped: r.skipped, count: r.rolledBack.length,
            idempotent: r.rolledBack.length === 0, undone: r.undone || [], dataRestored: !!r.dataRestored,
            dataBeforeHash: r.dataBeforeHash || null, dataAfterHash: r.dataAfterHash || null, ...viewAfter(),
          })
        }
        return json({ ok: false, error: '不认识的动作（只支持 preview / apply / reject / rollback）' }, 400)
      }
      case '/consciousness/home/api/bind':
        return json(bindWindow(root, b.sea || psea, b.sid || ''))
      case '/consciousness/home/api/unbind':
        return json(unbindWindow(root, b.sid || ''))
      case '/consciousness/home/api/bindings': {
        // T-P1-12：新窗口默认海策略 + 受众/workspace 映射（可配；只写 <root>/state/sea-policy.json）。
        // 支持两种写法：直接给策略字段，或 action=set-policy + policy 对象；不认识的字段忽略。
        const patch = (b.action === 'set-policy' || b.action === 'policy') && b.policy && typeof b.policy === 'object'
          ? b.policy
          : b
        const r = setPolicy(root, patch)
        if (!r.ok) return json({ ok: false, error: r.error || '策略没保存', errors: r.errors || [] }, 400)
        return json({ ok: true, action: 'policy', ...panelBindingsPayload(root, { sea: psea, sid: String(b.sid || ''), env }) })
      }
      case '/consciousness/home/api/sea/create':
        {
          const aud = normAudience(b.audience)
          const r = createSea(root, b.sea || '', { from: b.from || null, name: b.name || '', relationship: b.relationship || '', address: b.address || '', audience: aud })
          // 「建项目海 → 新窗口进该海」：workspace 模式下可选把当前窗口的 workspace 映射到新海。
          // 只在明确 autoMap 时做；last-used 模式由随后的 api/bind 记 lastUsed 自然生效。
          let mapped = null
          let mapSkipped = ''
          if (r.ok && b.autoMap === true) {
            try {
              const ws = workspaceOfSession(String(b.sid || ''), { env })
              const pol = readPolicy(root, { env })
              if (ws && pol.defaultMode === 'workspace') {
                if (!audienceCompatible(pol, ws, r.sea)) {
                  mapSkipped = 'audience-blocked'
                } else {
                  const pr = setPolicy(root, { workspaceMap: { ...(pol.workspaceMap || {}), [ws]: r.sea } })
                  if (pr.ok) mapped = { workspace: ws, sea: r.sea }
                }
              }
            } catch {}
          }
          return json({ ...r, ...(mapped ? { autoMapped: mapped } : {}), ...(mapSkipped ? { autoMapSkipped: mapSkipped } : {}) })
        }
      default:
        return json({ ok: false, error: 'not found' }, 404)
    }
  } catch (e) {
    return json({ ok: false, error: String((e && e.message) || e) }, 500)
  }
}

export function mountFusionPanel(ctx, { root = resolveRoot(), page = panelPagePath(), home, env, bootstrap = true } = {}) {
  // 2026-12-28 全自动启动：先迁移/建白板，再判面板开关 —— C2_FUSION_PANEL=0 只关面板，不关迁移。
  // 只在默认新根上跑；显式 CONSCIOUSNESS_HOME / 临时 root / 临时 home 由 startupBootstrap 自己跳过。
  // 旧根最近还在写（旧进程没停）时 autoBootstrap 返回 deferred：不迁、不碰新根，老引擎回退读旧根。
  let boot = null
  const bootEnv = env || process.env
  try {
    if (bootstrap !== false) {
      boot = startupBootstrap({ env: bootEnv, home, root })
      refreshActiveRoot(bootEnv, home ? { home } : {})
      if (ctx && typeof ctx.log === 'function' && boot && boot.mode) {
        try { ctx.log('识海自动启动：' + boot.mode + (boot.migrated && boot.migrated.length ? '（' + boot.migrated.join(',') + '）' : '')) } catch {}
      }
    }
  } catch {}
  // 新面板默认开；C2_FUSION_PANEL=0 关回旧行为。启动迁移已在上面跑完，不受这个开关影响。
  // 面板开关：调用方显式传了 env 就按 env 判（测试可隔离）；没传就看 process.env（生产）。
  const panelEnv = env && Object.prototype.hasOwnProperty.call(env, 'C2_FUSION_PANEL') ? env : process.env
  if (!fusionPanelEnabled(panelEnv)) return []
  const off = []
  const safe = (fn, tag) => {
    try { return ctx.effect(fn) } catch (e) { return () => {} }
  }
  // 路由 path 是 /consciousness/home/<文件>；V04_DIR 是 assets/panel-v04/，要剥掉 URL 前缀再拼
  //（原来直接 join(V04_DIR, p.slice(1)) → panel-v04/consciousness/home/xxx，所有 v04-*.js 资产全 500；2026-12-28 修）。
  const v04File = (p) => {
    const rel = String(p).replace(/^\/consciousness\/home\//, '')
    return {
      status: 200,
      type: rel.endsWith('.js') ? 'text/javascript; charset=utf-8' : rel.endsWith('.css') ? 'text/css; charset=utf-8' : rel.endsWith('.svg') ? 'image/svg+xml' : rel.endsWith('.mp4') ? 'video/mp4' : 'image/png',
      body: readFileSync(join(V04_DIR, rel)),
    }
  }
  for (const path of FUSION_PANEL_ROUTES) {
    off.push(safe(() => ctx.webServer.register({
      kind: 'exact',
      path,
      handler: async (req, res) => {
        try {
          const isPost = req.method === 'POST'
          // 2026-12-28 H5：面板写请求来源校验（同源放行 / 缺失兼容 / 跨源或坏 Origin 403）。
          if (isPost) {
            const _oc = panelOriginCheck(req)
            if (!_oc.ok) {
              res.writeHead(403, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' })
              return res.end(JSON.stringify({ ok: false, error: 'cross-origin denied', reason: _oc.reason }))
            }
          }
          const isAction = path.startsWith('/consciousness/home/api/proposals/') || [
            '/consciousness/home/api/bind', '/consciousness/home/api/unbind', '/consciousness/home/api/sea/create',
            '/consciousness/home/api/bindings',
            '/consciousness/home/api/card/action', '/consciousness/home/api/identity/save', '/consciousness/home/api/identity/evolve',
            '/consciousness/home/api/identity/export', '/consciousness/home/api/identity/import', '/consciousness/home/api/self/write',
            '/consciousness/home/api/lease', '/consciousness/home/api/conservation/check',
            '/consciousness/home/api/quality',
            '/consciousness/home/api/record-gate',
            '/consciousness/home/api/wants',
            '/consciousness/home/api/consolidate',
          ].includes(path)
          if (isPost && !isAction) { res.writeHead(405, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }); return res.end(JSON.stringify({ ok: false, error: 'readonly' })) }
          if (!isPost && req.method && req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }); return res.end(JSON.stringify({ ok: false, error: 'readonly' })) }
          const url = new URL(req.url || '/', 'http://127.0.0.1')
          const _isEntryPath = path === '/consciousness/home' || path === '/consciousness/home/'
          const _explicitSea = String(url.searchParams.get('sea') || (_isEntryPath ? url.searchParams.get('id') : '') || '')
          let rawSea = _explicitSea || 'main'
          // T-P1-12：入口页没带 ?sea= 但带 ?sid= → 跟窗口绑定/默认海（当前海可见，不默认回 main）。
          if (_isEntryPath && !_explicitSea) {
            const _sidQ = String(url.searchParams.get('sid') || url.searchParams.get('session') || '').trim()
            if (_sidQ) {
              try { const _wr = windowResolution(root, _sidQ, { env: env || process.env }); if (_wr && _wr.sea) rawSea = _wr.sea } catch {}
            }
          }
          const sea = isSafeSeaName(rawSea) ? rawSea : 'main'
          const actEnv = env && Object.prototype.hasOwnProperty.call(env, 'C2_PANEL_ACTIONS') ? env : process.env
          const RO = { root, sea }
          let r
          if (isAction && (isPost || ['/consciousness/home/api/lease', '/consciousness/home/api/identity/export', '/consciousness/home/api/conservation/check', '/consciousness/home/api/quality'].includes(path))) {
            const b = isPost ? await readBody(req) : {}
            r = await handlePanelPost(root, path, b, { sea, env: actEnv, ctx })
          } else if (path === '/consciousness/home' || path === '/consciousness/home/') {
            r = { status: 200, type: 'text/html; charset=utf-8', body: panelHtml(root, sea) }
          } else if (path === '/consciousness/home/data.js' || path === '/consciousness/home/real-v04-data.js') {
            r = { status: 200, type: 'text/javascript; charset=utf-8', body: v04DataJs(RO) }
          } else if (THEME_ROUTES.includes(path)) {
            r = v04File(path)
          } else if (path === '/consciousness/home/proposals.js' || path === '/consciousness/home/sea-ui.js' || path === '/consciousness/home/v04-shell.js' || path === '/consciousness/home/v04-overview.js' || path === '/consciousness/home/v04-memory.js' || path === '/consciousness/home/v04-identity.js' || path === '/consciousness/home/v04-finish.js' || path === '/consciousness/home/v04-hero.js' || path === '/consciousness/home/v04-search.js' || path === '/consciousness/home/v04-old-links.js' || path === '/consciousness/home/v04-finale.js' || path === '/consciousness/home/v04-turn.js' || path === '/consciousness/home/v04-actions.js' || path === '/consciousness/home/v04-consolidate.js' || path === '/consciousness/home/hero-loop.mp4' || path === '/consciousness/home/hero-frame.png') {
            r = v04File(path)
          } else if (path === '/consciousness/home/api/search') {
            const pts = panelSearchPoints(root, sea)
            r = { status: 200, type: 'application/json; charset=utf-8', body: JSON.stringify({ ok: true, ...searchCards(pts, String(url.searchParams.get('q') || '').slice(0, 80), { limit: 24 }) }) }
          } else if (path === '/consciousness/home/api/proposals') {
            r = { status: 200, type: 'application/json; charset=utf-8', body: JSON.stringify(panelProposals(root, sea)) }
          } else if (path === '/consciousness/home/api/consolidate' || path === '/consciousness/panel/consolidate') {
            const v = sleepPanelView(root, sea, { limit: Number(url.searchParams.get('limit') || 50) })
            const canAct = panelActionsEnabled(actEnv)
            r = { status: v.ok === false ? 400 : 200, type: 'application/json; charset=utf-8', body: JSON.stringify({ ...v, canAct, actionsEnabled: canAct }) }
          } else if (path === '/consciousness/home/api/seas') {
            const _sid = String(url.searchParams.get('sid') || '').trim()
            const _pb = panelBindingsPayload(root, { sea, sid: _sid, env: actEnv })
            r = { status: 200, type: 'application/json; charset=utf-8', body: JSON.stringify({ seas: panelSeas(root, sea), bindings: listBindings(root), sea, policy: _pb.policy, resolution: _pb.resolution, workspaces: _pb.workspaces }) }
          } else if (path === '/consciousness/home/api/bindings') {
            const _sid = String(url.searchParams.get('sid') || '').trim()
            r = { status: 200, type: 'application/json; charset=utf-8', body: JSON.stringify(panelBindingsPayload(root, { sea, sid: _sid, env: actEnv })) }
          } else if (path === '/consciousness/home/api/windows') {
            r = { status: 200, type: 'application/json; charset=utf-8', body: JSON.stringify(listDshWindows()) }
          } else if (path === '/consciousness/home/api/autobiography') {
            r = { status: 200, type: 'application/json; charset=utf-8', body: JSON.stringify(await panelAutobiographyFull(root, { sea })) }
          } else if (path === '/consciousness/home/api/raw') {
            r = { status: 200, type: 'application/json; charset=utf-8', body: JSON.stringify(v04RawLine(RO, url.searchParams.get('file') || '', url.searchParams.get('line') || 0)) }
          } else if (path === '/consciousness/home/api/self') {
            r = { status: 200, type: 'application/json; charset=utf-8', body: JSON.stringify(v04SelfHistory(RO)) }
          } else if (path === '/consciousness/home/api/persona') {
            r = { status: 200, type: 'application/json; charset=utf-8', body: JSON.stringify(await panelPersonaInfo(root, { sea })) }
          } else {
            r = handlePanelRequest(root, req.url || path)
          }
          res.writeHead(r.status, { 'content-type': r.type, 'cache-control': 'no-store' })
          res.end(r.body)
        } catch (e) {
          try { res.writeHead(500, { 'content-type': 'application/json; charset=utf-8' }); res.end(JSON.stringify({ ok: false, error: String((e && e.message) || e) })) } catch {}
        }
      },
    }), 'fusion-panel'))
  }
  return off
}
