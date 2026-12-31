#!/usr/bin/env node
/** v0.4 真数据只读预览（8793）：共用 lib/fusion-v04.js；数据只读 live，提案动作写沙箱新根。
 * 2026-12-28：旧星图（assets/意识海.html）在预览里也能真进——/consciousness 与 /consciousness/star
 * 同 lib/routes.js 口径按 ?id=<海> 注入该海 data.json；并补最少只读旧接口（heart/recall/quality/
 * evidence/mcp 搜索…），旧页原 Canvas 动画照常跑；写接口一律只读拒绝，不写 live。 */
import { createServer } from 'node:http'
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { renderHtml, dataJs, V04_DIR, panelProposals, panelCreateProposal, panelApproveProposal, panelRejectProposal, v04AutoText, v04RawLine, v04SelfHistory, v04Persona } from '../lib/fusion-v04.js'
import { seasWithWindows, listBindings, bindWindow, unbindWindow, createSea } from '../lib/fusion-bindings.js'
import { listDshWindows } from '../lib/fusion-windows.js'
import { isSafeSeaName } from '../lib/fusion-root.js'
import { searchCards } from '../lib/fusion-search.js'
import { buildStoryline } from '../lib/storyline.js'

const LIVE_MAIN = 'C:/Users/Administrator/.dsh/consciousness-seas/main'
const LIVE_ID = 'C:/Users/Administrator/.shitai'
const PROPOSAL_ROOT = process.env.C2_PROPOSAL_ROOT || 'C:/Users/Administrator/Desktop/dsh-consciousness2-work/experiments/fusion-sandbox/root'
const TURN_ROOT = process.env.C2_TURN_ROOT || 'C:/Users/Administrator/.dsh/consciousness'
const BIND_ROOT = process.env.C2_BIND_ROOT || PROPOSAL_ROOT
const OPTS = { main: LIVE_MAIN, idRoot: LIVE_ID, proposalRoot: PROPOSAL_ROOT, turnRoot: TURN_ROOT, root: BIND_ROOT }
const PORT = Number(process.env.PANEL_V04_PORT || 8793)

/* ---- 旧星图/旧页面（assets 原页）预览承接：只读，口径同 lib/routes.js ---- */
const WORK_DIR = 'C:/Users/Administrator/Desktop/dsh-consciousness2-work'
const ASSETS_DIR = join(WORK_DIR, 'assets')
const LEGACY_SEAS = 'C:/Users/Administrator/.dsh/consciousness-seas'
const NEW_SEAS = 'C:/Users/Administrator/.dsh/consciousness/seas'
const HEART_FILE = 'C:/Users/Administrator/.dsh/consciousness-heart.json'
const QUALITY_FILE = 'C:/Users/Administrator/.dsh/consciousness-quality.json'
const LEGACY_PAGE = join(ASSETS_DIR, '意识海.html')
const LEGACY_PAGES = {
  '/consciousness/body': '身体.html',
  '/consciousness/core': 'core.html',
  '/consciousness/story': '故事线.html',
  '/consciousness/workbench': '工作台.html',
  '/consciousness/archive': '归档.html',
}
const legacyDirs = (sea) => sea === 'main'
  ? [LIVE_MAIN, join(BIND_ROOT, 'seas', 'main'), join(LEGACY_SEAS, 'main'), join(NEW_SEAS, 'main')]
  : [join(BIND_ROOT, 'seas', sea), join(LEGACY_SEAS, sea), join(NEW_SEAS, sea)]
function legacySea(sea) {
  for (const dir of legacyDirs(sea)) {
    const file = join(dir, 'data.json')
    if (existsSync(file)) {
      let data = { points: [], edges: [] }
      try { data = JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/, '')) } catch {}
      return { dir, file, data }
    }
  }
  return { dir: legacyDirs(sea)[0], file: null, data: { points: [], edges: [] } }
}
function legacyAge(sea, dir, file) {
  try {
    let born = NaN
    for (const m of [join(dir, 'meta.json'), join(LEGACY_SEAS, sea, 'meta.json')]) {
      try { const j = JSON.parse(readFileSync(m, 'utf8')); const t = Date.parse(String((j && j.created) || '')); if (Number.isFinite(t)) { born = t; break } } catch {}
    }
    if (!Number.isFinite(born) && file) born = statSync(file).mtimeMs
    return Number.isFinite(born) ? Math.max(1, Math.floor((Date.now() - born) / 86400000) + 1) : 1
  } catch { return 1 }
}
function legacyPageHtml(sea) {
  let html = readFileSync(LEGACY_PAGE, 'utf8')
  try {
    if (!isSafeSeaName(sea)) return html
    const hit = legacySea(sea)
    const data = hit.data && typeof hit.data === 'object' ? hit.data : { points: [], edges: [] }
    data._age = legacyAge(sea, hit.dir, hit.file)
    const start = html.indexOf('const DATA = ')
    const end = html.indexOf('\n', start)
    if (start >= 0 && end > start) html = html.slice(0, start) + 'const DATA = ' + JSON.stringify(data) + ';' + html.slice(end)
  } catch {}
  return html
}
function legacySeas() {
  const names = new Set(['main'])
  for (const base of [join(BIND_ROOT, 'seas'), LEGACY_SEAS, NEW_SEAS]) {
    try {
      for (const n of readdirSync(base)) {
        if (!isSafeSeaName(n)) continue
        // 有 data.json 或有自己的胎（空海也要进海单，比如还没写过卡的 xiaogang）
        if (existsSync(join(base, n, 'data.json')) || existsSync(join(base, n, 'identity', 'identity.json'))) names.add(n)
      }
    } catch {}
  }
  const order = ['main', ...[...names].filter((n) => n !== 'main').sort()]
  return order.map((id) => {
    const hit = legacySea(id)
    let name = id
    const idDirs = id === 'main'
      ? [LIVE_ID, join(BIND_ROOT, 'identity'), join(NEW_SEAS, 'main', 'identity')]
      : [join(BIND_ROOT, 'seas', id, 'identity'), join(LEGACY_SEAS, id, 'identity'), join(NEW_SEAS, id, 'identity')]
    for (const d of idDirs) {
      try { const j = JSON.parse(readFileSync(join(d, 'identity.json'), 'utf8')); if (j && j.name) { name = String(j.name); break } } catch {}
    }
    return { id, name, count: Array.isArray(hit.data.points) ? hit.data.points.length : 0, workspace: '', session: '' }
  })
}
function legacyRaw(sea, ref) {
  try {
    if (!ref || !/^\d{4}-\d{2}-\d{2}\.jsonl$/.test(String(ref.file || ''))) return null
    const n = Number(ref.line); if (!Number.isInteger(n) || n < 1) return null
    const hit = legacySea(sea)
    const f = join(hit.dir, 'raw', String(ref.file))
    if (!existsSync(f)) return null
    const row = readFileSync(f, 'utf8').replace(/^\uFEFF/, '').split(/\r?\n/)[n - 1]
    if (!row) return null
    let j = null; try { j = JSON.parse(row) } catch {}
    return { file: String(ref.file), line: n, at: j && j.at ? j.at : null, who: j && j.who ? j.who : '', text: String((j && j.text) || row).slice(0, 3000) }
  } catch { return null }
}
const legacyReadJson = (p, d = {}) => { try { return JSON.parse(readFileSync(p, 'utf8').replace(/^\uFEFF/, '')) } catch { return d } }

const readBody = (req) => new Promise((resolve, reject) => { let b = ''; req.on('data', (c) => { b += c; if (b.length > 20000) { reject(new Error('body too large')); req.destroy() } }); req.on('end', () => { try { resolve(b ? JSON.parse(b) : {}) } catch (e) { reject(e) } }); req.on('error', reject) })
const server = createServer(async (req, res) => {
  try {
    const u = new URL(req.url || '/', 'http://127.0.0.1')
    const p = u.pathname
    if (req.method !== 'GET' && req.method !== 'HEAD' && req.method !== 'POST') { res.writeHead(405); return res.end('readonly') }
    if (req.method === 'POST') {
      const b = await readBody(req)
      const psea = String(b.sea || u.searchParams.get('sea') || 'main')
      if (p === '/api/proposals/create') { res.writeHead(200, { 'content-type': 'application/json; charset=utf-8' }); return res.end(JSON.stringify(panelCreateProposal(PROPOSAL_ROOT, { target: b.target || 'identity', diff: b.diff || {}, basis: b.basis || [], turnId: b.turnId || null, sea: psea }))) }
      if (p === '/api/proposals/approve') { res.writeHead(200, { 'content-type': 'application/json; charset=utf-8' }); return res.end(JSON.stringify(panelApproveProposal(PROPOSAL_ROOT, String(b.id || ''), { approvedBy: 'user', note: b.note || '', sea: psea }))) }
      if (p === '/api/proposals/reject') { res.writeHead(200, { 'content-type': 'application/json; charset=utf-8' }); return res.end(JSON.stringify(panelRejectProposal(PROPOSAL_ROOT, String(b.id || ''), { by: 'user', reason: b.reason || '', sea: psea }))) }
      if (p === '/api/bind') { res.writeHead(200, { 'content-type': 'application/json; charset=utf-8' }); return res.end(JSON.stringify(bindWindow(BIND_ROOT, b.sea || 'main', b.sid || ''))) }
      if (p === '/api/unbind') { res.writeHead(200, { 'content-type': 'application/json; charset=utf-8' }); return res.end(JSON.stringify(unbindWindow(BIND_ROOT, b.sid || ''))) }
      if (p === '/api/sea/create') { res.writeHead(200, { 'content-type': 'application/json; charset=utf-8' }); return res.end(JSON.stringify(createSea(BIND_ROOT, b.sea || '', { from: b.from || null, name: b.name || '', relationship: b.relationship || '', address: b.address || '' }))) }
      // 旧星图写接口：预览只读，明确拒绝（不写 live / 不写沙箱）
      if (p.startsWith('/consciousness/')) {
        const deny = ['/consciousness/touch', '/consciousness/edit', '/consciousness/intake', '/consciousness/heart'].includes(p) || p === '/consciousness/seas/new' || p === '/consciousness/seas/delete' || p === '/consciousness/delete' || p === '/consciousness/import' || p === '/consciousness/restore'
        if (deny) { res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }); return res.end(JSON.stringify({ ok: false, error: '预览只读：旧星图写接口未开，不写 live', readOnly: true })) }
      }
      res.writeHead(404, { 'content-type': 'application/json; charset=utf-8' }); return res.end(JSON.stringify({ ok: false, error: 'unknown action' }))
    }
    const sea = String(u.searchParams.get('sea') || 'main')
    const RO = { ...OPTS, sea }
    if (p === '/' || p === '/index.html' || p === '/home') { const { html } = renderHtml(RO); res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' }); return res.end(html) }
    if (p === '/real-v04-data.js') { res.writeHead(200, { 'content-type': 'text/javascript; charset=utf-8', 'cache-control': 'no-store' }); return res.end(dataJs(RO)) }
    // 2026-12-28：面板语义搜索（全库 alive 卡 + 意图/领域扩展；只读，不写库）。
    if (p === '/api/search') {
      const q = String(u.searchParams.get('q') || '').slice(0, 80)
      const sid = isSafeSeaName(sea) ? sea : 'main'
      const hit = legacySea(sid)
      const r = searchCards((hit.data && hit.data.points) || [], q, { limit: 24 })
      res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' })
      return res.end(JSON.stringify({ ok: true, ...r }))
    }

    // 预览没有插件 /consciousness/home；旧星图“回识海主页”指向这里时，转回预览首页并带当前海。
  if (p === '/consciousness/home' || p === '/consciousness/home/') {
    const sid = u.searchParams.get('sea') || u.searchParams.get('id') || 'main'
    res.writeHead(302, { location: '/?sea=' + encodeURIComponent(sid), 'cache-control': 'no-store' }); return res.end()
  }
    /* ---------- 切窗口径：/consciousness 进新面板；/consciousness/star 旧星图；?mini=1/?probe=1/?inner=1 仍走旧页 ---------- */
    if (p === '/consciousness') {
      if (u.searchParams.has('probe')) { res.writeHead(200, { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' }); return res.end('ok') }
      if (!u.searchParams.has('mini') && !u.searchParams.has('inner')) {
        const sid = String(u.searchParams.get('sea') || u.searchParams.get('id') || 'main')
        res.writeHead(302, { location: '/?sea=' + encodeURIComponent(sid), 'cache-control': 'no-store' }); return res.end('')
      }
    }
    if (p === '/consciousness' || p === '/consciousness/star') {
      if (u.searchParams.has('probe')) { res.writeHead(200, { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' }); return res.end('ok') }
      const sid = String(u.searchParams.get('id') || 'main')
      const html = legacyPageHtml(sid)
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' })
      return res.end(req.method === 'HEAD' ? '' : html)
    }
    if (p === '/consciousness/inner' || p === '/consciousness/star/inner') {
      const raw = u.searchParams.get('id')
      const sid = raw && isSafeSeaName(String(raw)) ? String(raw) : 'main'
      res.writeHead(302, { location: '/consciousness/star?id=' + encodeURIComponent(sid) + '&inner=1', 'cache-control': 'no-store' })
      return res.end('')
    }
    if (LEGACY_PAGES[p]) {
      const f = join(ASSETS_DIR, LEGACY_PAGES[p])
      if (!existsSync(f)) { res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' }); return res.end('missing ' + LEGACY_PAGES[p]) }
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' })
      return res.end(req.method === 'HEAD' ? '' : readFileSync(f, 'utf8'))
    }
    /* ---------- 旧星图用到的只读旧接口（页面能自己动起来：心跳 / 想起 / 档位 / 证据 / 搜索） ---------- */
    if (p === '/consciousness/seas') {
      const items = legacySeas()
      res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' })
      return res.end(JSON.stringify({ ok: true, items, seas: items }))
    }
    if (p === '/consciousness/windows') { res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }); return res.end(JSON.stringify({ ok: true, items: [], current: '' })) }
    // 旧页「体检条」把 canWrite=false 渲染成“没找到 Python”，预览是只读不是没装 Python；回 ok:false 让它整条不显示。
    if (p === '/consciousness/health') { res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }); return res.end(JSON.stringify({ ok: false, error: '预览只读：体检条未接', readOnly: true })) }
    if (p === '/consciousness/quality') {
      const q = legacyReadJson(QUALITY_FILE, {})
      res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' })
      return res.end(JSON.stringify({ ok: true, quality: q.quality || 'high', saved: true, note: '', meaning: '按字面、近似、关系三路找，注入 5 条' }))
    }
    if (p === '/consciousness/heart') {
      // 只读：不 tick、不写回；把本机心跳文件的真值给旧页（能量/疲惫/心情/念头/摄入）
      const h = legacyReadJson(HEART_FILE, {})
      const mix = h.mix || {}
      res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' })
      return res.end(JSON.stringify({
        ok: true, ...h,
        energy: typeof h.energy === 'number' ? h.energy : 1,
        fatigue: typeof h.fatigue === 'number' ? h.fatigue : 0,
        mood: h.mood || 'calm',
        moodStrength: h.moodStrength || 0,
        mix,
        moodText: h.moodText || '',
        moodPct: Math.round((Number(h.moodStrength) || 0) * 100),
        moodPair: h.moodPair || '', pad: h.pad || null, octant: h.octant || '',
        grudge: Number(h.grudge) || 0,
        thoughts: Array.isArray(h.thoughts) ? h.thoughts : [],
        lastThought: h.lastThought || null,
        intake: h.intake || null, lastAdd: h.lastAdd || h.updated || 0,
      }))
    }
    if (p === '/consciousness/recall') {
      // 只读：挑一条「太久没碰」或「最近常想起」的，回给旧页做主动想起；不写 lastSeen（旧接口原本会写）。
      const hit = legacySea(sea === 'main' ? 'main' : sea)
      const pts = ((hit.data && hit.data.points) || []).filter((x) => x && !x.dead && !x.archived)
      res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' })
      if (!pts.length) return res.end(JSON.stringify({ ok: false, error: '识海是空的' }))
      const old = [...pts].sort((a, b) => (Number(a.lastSeen) || 0) - (Number(b.lastSeen) || 0)).slice(0, Math.min(6, pts.length))
      const hot = [...pts].sort((a, b) => (Number(b.lastSeen) || 0) - (Number(a.lastSeen) || 0)).slice(0, Math.min(8, pts.length))
      const pool = Math.random() < 0.7 ? old : hot
      const pick = pool[Math.floor(Math.random() * pool.length)]
      const days = pick.lastSeen ? Math.floor((Date.now() - Number(pick.lastSeen)) / 86400000) : -1
      return res.end(JSON.stringify({ ok: true, id: pick.id, title: pick.title || ('#' + pick.id), days, readOnly: true }))
    }
    if (p === '/consciousness/evidence') {
      const sid = isSafeSeaName(String(u.searchParams.get('sea') || 'main')) ? String(u.searchParams.get('sea') || 'main') : 'main'
      const id = Number(u.searchParams.get('id'))
      const hit = legacySea(sid)
      const points = (hit.data && hit.data.points) || []
      res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' })
      if (!Number.isFinite(id)) return res.end(JSON.stringify({ ok: true, withRef: points.filter((x) => x && !x.dead && x.evidenceRef).length, total: points.filter((x) => x && !x.dead).length }))
      const pt = points.find((x) => Number(x.id) === id)
      if (!pt) return res.end(JSON.stringify({ ok: false, error: '没有 #' + id }))
      const raw = legacyRaw(sid, pt.evidenceRef || null)
      return res.end(JSON.stringify({ ok: true, id, title: pt.title, evidenceRef: pt.evidenceRef || null, evidenceCopy: pt.evidence || '', raw, hasRaw: !!raw }))
    }
    if (p === '/consciousness/mcp') {
      // 旧页搜索：只读本地扫描（原接口走检索；预览不读模型/不加锁，字面匹配返回 id 让高亮亮起来）
      const action = String(u.searchParams.get('action') || '')
      if (action !== 'sea_search') { res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }); return res.end(JSON.stringify({ ok: false, error: '预览只支持 sea_search' })) }
      const sid = isSafeSeaName(String(u.searchParams.get('sea') || 'main')) ? String(u.searchParams.get('sea') || 'main') : 'main'
      const q = String(u.searchParams.get('q') || '').trim()
      const limit = Math.max(1, Math.min(50, Number(u.searchParams.get('limit')) || 12))
      const data = legacySea(sid).data
      // 2026-12-28：旧页搜索也改走语义层（问「我生过什么病」能亮到哮喘/阑尾炎/骨折），只返回 id+标题。
      const sr = searchCards((data.points || []), q, { limit })
      const results = sr.results.map((x) => ({ id: x.id, title: x.title, strength: Number(x._score) || 0 }))
      res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' })
      return res.end(JSON.stringify({ ok: true, results: results.slice(0, limit), readOnly: true }))
    }
    if (p === '/consciousness/inner-data') {
      // 内观浮层：只读拼本机真值（心跳八维/念头 + 数据里的未兑现承诺）；没有的字段给空，不造数。
      const sid = isSafeSeaName(String(u.searchParams.get('sea') || 'main')) ? String(u.searchParams.get('sea') || 'main') : 'main'
      const h = legacyReadJson(HEART_FILE, {})
      const pts = ((legacySea(sid).data || {}).points || []).filter((x) => x && !x.dead && !x.archived)
      const promises = pts.filter((x) => x.kind === 'promise' && String(x.promiseStatus || 'open') !== 'done' && !x.promiseDone).map((x) => String(x.promiseWhat || x.title || '').slice(0, 80)).filter(Boolean)
      const thoughts = (Array.isArray(h.thoughts) ? h.thoughts : []).slice(0, 18).map((x) => ({ text: String(x.title || x.text || ''), born: Number(x.at || x.born || 0), dim: 'calm', origin: x.src === 'auto' ? 'model' : 'model', strength: Number(x.e || 0) / 100 }))
      res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' })
      return res.end(JSON.stringify({
        ok: true, level: 'high', levelText: '活着（不花钱）', thoughtsToday: 0,
        dims: (h.dims && typeof h.dims === 'object') ? h.dims : {},
        dimText: h.moodText || '平静',
        thoughts, stance: null,
        preoccupations: promises.slice(0, 3).map((text) => ({ kind: 'promise', text, weight: 0.6 })),
        moodline: [], series: [], trend: '', activity: '', damp: null, dampText: '', absence: null, readOnly: true,
      }))
    }
    if (p === '/consciousness/body-data') {
      // 身体页 / 身体浮层：只读从该海 data.json + 心跳文件算出来；token 账/激素没有就给空。
      const raw = u.searchParams.get('id') || u.searchParams.get('sea') || 'main'
      const sid = isSafeSeaName(String(raw)) ? String(raw) : 'main'
      const hit = legacySea(sid)
      const pts = ((hit.data && hit.data.points) || [])
      const now = Date.now()
      const alive = pts.filter((x) => x && !x.dead && !x.archived)
      const archived = pts.filter((x) => x && (x.dead || x.archived))
      const seen = (x) => Number(x.lastSeen) || 0
      const born = (x) => Number(x.born) || 0
      const day0 = new Date(); day0.setHours(0, 0, 0, 0)
      const aliveStrength = alive.reduce((a, x) => a + (Number(x.strength) || 0), 0)
      const newest = alive.slice().sort((a, b) => born(b) - born(a))[0]
      const h = legacyReadJson(HEART_FILE, {})
      const seaInfo = legacySeas().find((s) => s.id === sid)
      const age = legacyAge(sid, hit.dir, hit.file)
      const body = {
        ok: true, readOnly: true,
        seaName: (seaInfo && seaInfo.name) || sid,
        moodText: h.moodText || '平静',
        cost: null, costHint: '预览只读：token 账未接',
        todayNew: alive.filter((x) => born(x) >= day0.getTime()).length,
        sediment: 0,
        emotionDims: [],
        heart: { energy: Math.round((typeof h.energy === 'number' ? h.energy : 1) * 100), fatigue: Math.round((Number(h.fatigue) || 0) * 100), hoursSince: 0 },
        points: {
          total: pts.length, alive: alive.length, archived: archived.length,
          edges: Array.isArray(hit.data.edges) ? hit.data.edges.length : 0,
          avgStrength: alive.length ? aliveStrength / alive.length : 0,
          newest: newest ? String(newest.title || '#' + newest.id) : '—',
          active7: alive.filter((x) => seen(x) && now - seen(x) < 7 * 86400000).length,
          fading30: alive.filter((x) => !seen(x) || now - seen(x) > 30 * 86400000).length,
          bottom: alive.filter((x) => (Number(x.strength) || 0) < 1).length,
          lastSweep: null,
        },
        hormones: { dims: [], text: '' }, vitals: {},
        tide: { day: age, cycle: 28 },
      }
      res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' })
      return res.end(JSON.stringify(body))
    }
    /* ---------- 旧子页（归档 / 故事线 / 工作台）的只读数据：真数据算，缺的明说未接；写动作拒绝 ---------- */
    if (p === '/consciousness/archive-data') {
      const action = String(u.searchParams.get('action') || 'list')
      const raw = u.searchParams.get('sea') || 'main'
      const sid = isSafeSeaName(String(raw)) ? String(raw) : 'main'
      res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' })
      if (action !== 'list') return res.end(JSON.stringify({ ok: false, error: '预览只读：归档恢复/清扫未开', readOnly: true }))
      const pts = ((legacySea(sid).data || {}).points || [])
      const items = pts.filter((x) => x && (x.dead || x.archived)).map((x) => ({
        id: x.id, title: x.title || ('#' + x.id), clarity: '淡',
        r: Math.max(0.05, Math.min(0.32, Number(x.strength) > 1 ? 0.3 : (Number(x.strength) || 0.2))),
        layer: x.layer || 'experience', reason: x.archiveReason || x.deadReason || '',
        daysAgo: Math.max(0, Math.floor((Date.now() - (Number(x.archivedAt) || Number(x.deadAt) || Date.now())) / 86400000)),
      })).slice(0, 200)
      return res.end(JSON.stringify({ ok: true, items, readOnly: true }))
    }
    if (p === '/consciousness/story-data') {
      const raw = u.searchParams.get('sea') || 'main'
      const sid = isSafeSeaName(String(raw)) ? String(raw) : 'main'
      const data = legacySea(sid).data || { points: [], edges: [] }
      const withDream = u.searchParams.get('dream') === '1'
      const mode = u.searchParams.get('mode') === 'full' ? 'full' : 'changes'
      const story = buildStoryline(data, { dream: withDream, mode })
      res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' })
      return res.end(JSON.stringify({
        ok: true, sea: sid, readOnly: true, spanDays: story.span ? story.span.days : 0,
        ...story, note: '预览只读：按本机 data.json 跑只读故事线（事件日/记于；旧→新只走链/factKey）',
      }))
    }
    if (p === '/consciousness/handoff') {
      const raw = u.searchParams.get('sea') || 'main'
      const sid = isSafeSeaName(String(raw)) ? String(raw) : 'main'
      const hit = legacySea(sid)
      const pts = ((hit.data || {}).points) || []
      const alive = pts.filter((x) => x && !x.dead && !x.archived)
      const withEv = alive.filter((x) => x.evidenceRef && (x.evidenceRef.file || x.evidenceRef.rawRef)).length
      const name = (legacySeas().find((s) => s.id === sid) || {}).name || sid
      const core = alive.slice().sort((a, b) => (Number(b.imp) || 0) - (Number(a.imp) || 0)).slice(0, 8).map((x) => `#${x.id} ${String(x.title || '').slice(0, 60)}`)
      const open = alive.filter((x) => x.kind === 'promise' && String(x.promiseStatus || 'open') !== 'done' && !x.promiseDone).map((x) => String(x.promiseWhat || x.title || '').slice(0, 100))
      const recent = alive.slice().sort((a, b) => (Number(b.born) || 0) - (Number(a.born) || 0)).slice(0, 5).map((x) => `${String(x.title || ('#' + x.id)).slice(0, 50)} · ${new Date(Number(x.born) || 0).toISOString().slice(0, 10)}`)
      const text = [`识海交接卡 · ${name}（预览只读）`, `共 ${pts.length} 条 / 活着 ${alive.length} 条 / 带原话指针 ${withEv} 条`, '', '核心：', ...core.map((x) => '· ' + x), '', '活口（未兑现承诺）：', ...(open.length ? open.map((x) => '· ' + x) : ['· 无']), '', '最近记下：', ...recent.map((x) => '· ' + x)].join('\n')
      res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' })
      return res.end(JSON.stringify({ ok: true, text, core, open, recent, readOnly: true }))
    }
    if (p === '/consciousness/sediment-data') { res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }); return res.end(JSON.stringify({ ok: true, items: [], readOnly: true })) }
    if (p === '/consciousness/rhythm-data') {
      const raw = u.searchParams.get('sea') || 'main'
      const sid = isSafeSeaName(String(raw)) ? String(raw) : 'main'
      const alive = (((legacySea(sid).data || {}).points) || []).filter((x) => x && !x.dead && !x.archived)
      const hours = Array.from({ length: 24 }, (_, h) => ({ h, n: 0 }))
      for (const x of alive) { const b = Number(x.born); if (b > 0) hours[new Date(b).getHours()].n++ }
      const peak = hours.reduce((a, b) => (b.n > a.n ? b : a), { h: 0, n: 0 })
      const realCount = alive.filter((x) => Number(x.born) > 0 && !x.bornEstimated).length
      res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' })
      return res.end(JSON.stringify({
        ok: true, hours, realCount, totalCount: alive.length,
        summary: peak.n ? `最常出现：${peak.h} 点 · 共 ${peak.n} 条` : '还看不出作息。',
        night: peak.n > 0 && (peak.h >= 22 || peak.h <= 4),
        note: '预览只读：按 born 时间戳统计；born 有估算的条目不算真时间', readOnly: true,
      }))
    }
    if (p === '/consciousness/vectors') {
      const action = String(u.searchParams.get('action') || 'health')
      res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' })
      if (action === 'health') return res.end(JSON.stringify({ ok: true, health: { coverage: 0, stale_rate: 0, queued: 0, p95_ms: 0, bytes: 0, bin_bytes: 0, display: '预览只读：索引健康未接' }, readOnly: true }))
      if (action === 'history') return res.end(JSON.stringify({ ok: true, alerts: [], weekly: null, readOnly: true }))
      return res.end(JSON.stringify({ ok: false, error: '预览只读：向量补齐未开', readOnly: true }))
    }
    if (p === '/consciousness/slow-data') { res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }); return res.end(JSON.stringify({ ok: true, recent: [], items: [], threshold: 0, readOnly: true })) }
    if (p === '/consciousness/core/frames') { res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }); return res.end('[]') }
    if (p === '/consciousness/intake') { res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }); return res.end(JSON.stringify({ ok: false, error: '预览只读：intake 未接', readOnly: true })) }
    if (p === '/consciousness/touch') { res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }); return res.end(JSON.stringify({ ok: true, touched: 0, readOnly: true })) }

    if (p.endsWith('.js') || p === '/hero-loop.mp4' || p === '/hero-frame.png') {
      const f = join(V04_DIR, p.slice(1)); if (!existsSync(f)) { res.writeHead(404); return res.end('missing') }
      const ct = p.endsWith('.js') ? 'text/javascript' : p.endsWith('.mp4') ? 'video/mp4' : 'image/png'
      res.writeHead(200, { 'content-type': ct + '; charset=utf-8', 'cache-control': 'no-store' }); return res.end(readFileSync(f))
    }
    if (p === '/api/proposals') { res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }); return res.end(JSON.stringify(panelProposals(PROPOSAL_ROOT, sea))) }
    if (p === '/api/autobiography') { res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }); return res.end(JSON.stringify(v04AutoText(RO))) }
    if (p === '/api/raw') { res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }); return res.end(JSON.stringify(v04RawLine(RO, u.searchParams.get('file') || '', u.searchParams.get('line') || 0))) }
    if (p === '/api/self') { res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }); return res.end(JSON.stringify(v04SelfHistory(RO))) }
    if (p === '/api/persona') { res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }); return res.end(JSON.stringify(v04Persona(RO))) }
    if (p === '/api/seas') { res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }); return res.end(JSON.stringify({ seas: seasWithWindows(BIND_ROOT), bindings: listBindings(BIND_ROOT), sea })) }
    if (p === '/api/windows') { res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }); return res.end(JSON.stringify(listDshWindows())) }
    if (p === '/api/bindings') { res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }); return res.end(JSON.stringify({ bindings: listBindings(BIND_ROOT), sea })) }
    if (p === '/health') { res.writeHead(200, { 'content-type': 'application/json' }); return res.end(JSON.stringify({ ok: true, asOf: new Date().toISOString(), readonly: true, legacyStar: ['/consciousness', '/consciousness/star'] })) }
    res.writeHead(404); res.end('not found')
  } catch (e) {
    // 2026-12-28：某条路由写过响应头后再抛错，原 catch 会二次 writeHead 把整个预览进程带崩。
    try { console.error('[preview-error]', e && e.stack || e) } catch {}
    try {
      if (res.headersSent) { if (!res.writableEnded) res.end(); return }
      res.writeHead(500, { 'content-type': 'text/plain; charset=utf-8' }); res.end(String((e && e.stack) || e))
    } catch { try { res.end() } catch {} }
  }
})
server.listen(PORT, '127.0.0.1', () => console.log(`v0.4 real preview http://127.0.0.1:${PORT}/`))
