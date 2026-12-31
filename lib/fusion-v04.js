/** v0.4 真数据内核：只读 live/新根，供 8793 预览与插件 /consciousness/home 共用；不写 live。 */
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { homedir } from 'node:os'
import { fileURLToPath } from 'node:url'
import { resolveRoot, resolveActiveRoot, layoutFor, isSafeSeaName } from './fusion-root.js'
import { seasWithWindows, listBindings } from './fusion-bindings.js'
import { lifeStatus } from './fusion-life.js'
import { panelProposals, panelCreateProposal, panelApproveProposal, panelRejectProposal, panelAutobiographyFull, panelConservation } from './fusion-panel.js'
import { buildAutobiographyFull as buildAutoFull } from './fusion-identity-actions.js'
import { readTurns } from './fusion-turn.js'
import { oldValuePlaceholder } from './old-state.js'

const HERE = dirname(fileURLToPath(import.meta.url))
export const V04_DIR = join(HERE, '..', 'assets', 'panel-v04')
const DIR = V04_DIR
// 旧常量保留作兜底；2026-12-28 收尾 E4：seaDirsFor 不再无条件用模块级 HOME 的旧根，
// 显式 root / CONSCIOUSNESS_HOME 的沙箱 main 只回退「该 root 对应的旧根」（可推导才回退）。
const HOME = process.env.USERPROFILE || process.env.HOME || homedir()
const LEGACY_MAIN = join(HOME, '.dsh', 'consciousness-seas', 'main')
const LEGACY_ID = join(HOME, '.shitai')
const INJECT_LOG = join(HOME, '.dsh', 'consciousness-inject.log')
const HEART = join(HOME, '.dsh', 'consciousness-heart.json')
const PICK_LOG = join(HOME, '.dsh', 'consciousness-pick-log.jsonl')
const AUDIT_LOG = join(HOME, '.dsh', 'consciousness-audit.log')
const jread = (p, d = null) => { try { return JSON.parse(readFileSync(p, 'utf8').replace(/^\uFEFF/, '')) } catch { return d } }
const jl = (p) => { try { return readFileSync(p, 'utf8').replace(/^\uFEFF/, '').trim().split(/\r?\n/).filter(Boolean).map((l) => { try { return JSON.parse(l) } catch { return null } }).filter(Boolean) } catch { return [] } }
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]))
const fmt = (d) => { const z = (n) => String(n).padStart(2, '0'); return `${d.getFullYear()}-${z(d.getMonth() + 1)}-${z(d.getDate())} ${z(d.getHours())}:${z(d.getMinutes())}` }

/**
 * 某 root 对应的旧根（2026-12-28 收尾 E4）。
 * - 默认线上新根（<HOME>/.dsh/consciousness）：旧根 = <HOME>/.dsh/consciousness-seas，旧胎 = <HOME>/.shitai（旧行为）。
 * - 显式 root / 沙箱（不是默认新根）：旧根只从「该 root 的同级」推导：<dirname(root)>/consciousness-seas、
 *   <dirname(root)>/.shitai；也可用 opts.legacyRoot / opts.legacyId / CONSCIOUSNESS_LEGACY_ROOT 显式指定。
 * - 绝不把模块级 HOME 指向的真实旧根当成沙箱的回退源。
 */
function legacyContext(root, opts = {}) {
  const r = resolve(root)
  const userHome = String(opts.home || process.env.USERPROFILE || process.env.HOME || HOME)
  const defaultRoot = join(userHome, '.dsh', 'consciousness')
  const isDefault = r.toLowerCase() === resolve(defaultRoot).toLowerCase()
  // 非默认根：运行态 .dsh（旧日志/pins）只从 root 的同级推导，不回真实 HOME。
  const homeBase = isDefault ? userHome : dirname(r)
  const override = String(opts.legacyRoot || process.env.CONSCIOUSNESS_LEGACY_ROOT || '').trim()
  const legacyRoot = override ? resolve(override) : (isDefault ? join(userHome, '.dsh', 'consciousness-seas') : join(homeBase, 'consciousness-seas'))
  const legacyId = opts.legacyId ? resolve(String(opts.legacyId)) : (isDefault ? join(userHome, '.shitai') : join(homeBase, '.shitai'))
  const globalPins = join(homeBase, '.dsh', 'consciousness-pins.json')
  return { homeNow: homeBase, userHome, isDefault, defaultRoot, legacyRoot, legacyMain: join(legacyRoot, 'main'), legacyId, globalPins }
}

/** 每海轮次账：main 仍走 fusion-turn 旧路径；非 main 读 seas/<sea>/ops/turns（fix-conservation 落盘）。 */
function readTurnsAny(root, sea = 'main') {
  const s = String(sea || 'main')
  if (s === 'main') { try { return readTurns(root) } catch { return [] } }
  const out = []
  try {
    const dir = join(root, 'seas', s, 'ops', 'turns')
    for (const f of readdirSync(dir).filter((x) => /^\d{4}-\d{2}-\d{2}\.jsonl$/.test(x)).sort()) {
      for (const line of readFileSync(join(dir, f), 'utf8').split(/\r?\n/)) {
        if (!line.trim()) continue
        try { out.push(JSON.parse(line)) } catch {}
      }
    }
  } catch {}
  return out
}
function mergeRows(a, b, keyOf) {
  const seen = new Set(); const out = []
  for (const r of [...a, ...b]) {
    const k = keyOf(r)
    if (k != null && seen.has(k)) continue
    if (k != null) seen.add(k)
    out.push(r)
  }
  return out
}

/**
 * 面板海单：新根海 + 迁移 deferred/legacy 时的旧根旧海（只读回退展示；别海不串）。
 * 2026-12-28 全修 C（P1-4）：deferred 时旧海不进新根，但面板海单要能列出来、点开走 seaDirsFor 回退。
 */
export function panelSeas(root, sea = 'main', opts = {}) {
  let out = []
  try { out = seasWithWindows(root) } catch { out = [] }
  try {
    // 2026-12-28 收尾 E4：只列「该 root 对应的旧根」的旧海；沙箱不读真实 HOME 的旧海。
    const lc = legacyContext(root, opts)
    const legacyRoot = lc.legacyRoot
    if (legacyRoot && existsSync(legacyRoot) && String(legacyRoot) !== String(root)) {
      const have = new Set(out.map((x) => String(x && x.sea)))
      for (const n of readdirSync(legacyRoot)) {
        if (!isSafeSeaName(n) || have.has(n)) continue
        try {
          if (!existsSync(join(legacyRoot, n, 'data.json'))) continue
          const meta = jread(join(legacyRoot, n, 'meta.json'), {}) || {}
          out.push({ sea: n, name: String(meta.name || n), metaName: String(meta.name || n), cards: null, windows: 0, legacy: true, active: n === sea })
        } catch {}
      }
    }
  } catch {}
  return out
}

/** 旧根非 main 海没有本海胎时：旧海名做中性空白胎，不继承旧全局胎（旧全局胎只归 main）。 */
function legacyBlankIdentity(j, meta, sea) {
  const nm = String((meta && meta.name) || sea || '').trim() || '未写'
  return {
    ...j,
    version: j.version || 1,
    name: nm,
    relationship: j.relationship || '',
    tone: j.tone || { style: '', bannedWords: [], address: nm, catchphrases: [] },
    boundaries: Array.isArray(j.boundaries) ? j.boundaries : [],
    goals: Array.isArray(j.goals) ? j.goals : [],
    projects: Array.isArray(j.projects) ? j.projects : [],
    updatedAt: j.updatedAt || '',
  }
}

/**
 * 按海解析「数据目录 / 胎目录」。
 * 2026-12-28：迁移 deferred（旧根还在写、新根还没数据）时，非 main 旧海在新根没有目录；
 * 面板按海读取只读回退旧根 ~/.dsh/consciousness-seas/<海>（data + 本海 identity）。
 * 只在「默认新根 + active root 是旧根」时回退；显式 root / CONSCIOUSNESS_HOME 沙箱不回退。
 * 旧全局胎（~/.shitai）只归 main：非 main 回退时不读它，没有本海胎就显示空白/旧海名。
 */
function seaDirsFor(root, sea, opts = {}) {
  const s = String(sea || 'main')
  const lc = legacyContext(root, opts)
  if (s !== 'main') {
    const l = layoutFor(root, s)
    let legacyFallback = false
    let legacySeaDir = ''
    try {
      const hasNew = existsSync(join(l.evidence, 'data.json')) || existsSync(join(l.identity, 'identity.json'))
      if (!hasNew) {
        const active = resolveActiveRoot()
        // 默认线上新根：仍只在 deferred（active.source=legacy）时回退旧根；
        // 显式沙箱 / 显式 root：只回退该 root 推导出的旧根（且旧海存在），不读真实 HOME。
        const canFallback = lc.isDefault ? active.source === 'legacy' : true
        if (canFallback) {
          const old = join(lc.legacyRoot, s)
          if (existsSync(join(old, 'data.json'))) { legacyFallback = true; legacySeaDir = old }
        }
      }
    } catch {}
    const legacyMeta = legacyFallback ? (jread(join(legacySeaDir, 'meta.json'), {}) || {}) : null
    return {
      sea: s, isMain: false, layout: l,
      evidence: legacyFallback ? legacySeaDir : l.evidence,
      identity: legacyFallback ? join(legacySeaDir, 'identity') : l.identity,
      legacyFallback, legacySeaDir, legacyMeta,
    }
  }
  // 2026-12-28 收尾 E4：默认线上新根保持旧回退；显式 / 沙箱 main 只回退 root 对应的旧根（推导/显式指定），
  // 没有就留在 root 里读空，绝不回退模块级 HOME 的真实旧根。
  const legacyMain = lc.isDefault || existsSync(join(lc.legacyMain, 'data.json'))
  const legacyIdOk = lc.isDefault || existsSync(join(lc.legacyId, 'identity.json'))
  const mainDir = opts.main || (existsSync(join(root, 'seas/main/data.json')) ? join(root, 'seas/main') : (legacyMain ? lc.legacyMain : join(root, 'seas/main')))
  const idDir = opts.idRoot || (existsSync(join(root, 'identity/identity.json')) ? join(root, 'identity') : (legacyIdOk ? lc.legacyId : join(root, 'identity')))
  return { sea: 'main', isMain: true, layout: layoutFor(root, 'main'), evidence: mainDir, identity: idDir, legacyFallback: false, legacySeaDir: '', legacyMeta: null, legacyId: lc.legacyId, legacyRoot: lc.legacyRoot }
}

/** 旧根只读回退时的提案箱：直接读旧海自己的 proposals.jsonl，不经 ensureSea（避免读路径写盘）。 */
function readProposalsOnly(dir) {
  try {
    const rows = jl(join(dir, 'proposals.jsonl'))
    const byId = new Map()
    for (const r of rows) if (r && r.id) byId.set(r.id, r)
    const all = [...byId.values()].sort((a, b) => String(b.at || '').localeCompare(String(a.at || '')))
    return {
      asOf: new Date().toISOString(),
      pending: all.filter((r) => r.status === 'pending'),
      recent: all.filter((r) => r.status !== 'pending').slice(0, 20),
      total: all.length,
      note: '旧根只读回退：直接读本海 proposals.jsonl（不写盘）。',
    }
  } catch { return { pending: [], recent: [], total: 0 } }
}

/**
 * 迁移 deferred / 新根还没有 pins.json 时，main 只读回退旧钉住：
 * 旧 main 本海 pins.json + 旧全局 consciousness-pins.json（同 id 全局覆盖本海，与迁移合并口径一致）。
 * 旧全局 pins 只归 main；非 main 回退读自己旧海目录的 pins.json，不读这里。
 */
function readLegacyMainPins(root, opts = {}) {
  const lc = legacyContext(root, opts)
  const own = jread(join(lc.legacyMain, 'pins.json'), null)
  const global = jread(join(lc.globalPins), null)
  if (!own && !global) return null
  const byId = new Map()
  const loose = []
  for (const src of [own, global]) {
    for (const p of Array.isArray(src && src.pins) ? src.pins : []) {
      if (p && p.id != null) byId.set(String(p.id), p)
      else loose.push(p)
    }
  }
  return { pins: [...byId.values(), ...loose] }
}

export function buildData(opts = {}) {
  const now = opts.now instanceof Date ? opts.now : new Date()
  const root = opts.root || resolveRoot()
  const sea = opts.sea && isSafeSeaName(String(opts.sea)) ? String(opts.sea) : 'main'
  const isMainSea = sea === 'main'
  // 2026-12-28：按海解析数据/胎目录；迁移 deferred 时非 main 旧海只读回退旧根（见 seaDirsFor）。
  const dirs = seaDirsFor(root, sea, opts)
  const lc = legacyContext(root, opts)
  const dshDir = join(lc.homeNow, '.dsh')
  const mainDir = dirs.evidence
  const idDir = dirs.identity
  // 2026-12-28：每个海一套自己的运行态文件；非 main 只读本海，不读 main 的心跳 / 轮次 / 写入日志。
  const seaDir = join(root, 'seas', sea)
  // 迁移 deferred 的非 main 回退：旧引擎按活动根（旧根）把本海 inject.log 写在旧海目录里，这里只读回退它；
  // 行仍按 sea 精确过滤，不会把别的海的行带进来。心跳仍按新根 seas/<sea>/heart.json 读（写端走默认根）。
  // 2026-12-28 收尾 E4：main 的运行态日志/心跳也按「root 对应的 home」推导；沙箱不再读模块级 HOME 的真实 ~/.dsh。
  const injectLog = opts.injectLog || (isMainSea ? join(dshDir, 'consciousness-inject.log') : join(dirs.legacyFallback ? dirs.legacySeaDir : seaDir, 'inject.log'))
  const heartPath = opts.heart || (isMainSea ? join(dshDir, 'consciousness-heart.json') : join(seaDir, 'heart.json'))
  const pickLogPath = opts.pickLog || (isMainSea ? join(dshDir, 'consciousness-pick-log.jsonl') : join(seaDir, 'pick-log.jsonl'))
  const auditLogPath = opts.auditLog || (isMainSea ? join(dshDir, 'consciousness-audit.log') : join(seaDir, 'audit.log'))
  const auditReceiptPath = opts.auditReceipts || (isMainSea ? join(lc.legacyId, 'audit.jsonl') : join(seaDir, 'audit.jsonl'))
  // 2026-12-28 收尾 D1（测试隔离）：显式传了 root（沙箱/临时根）时，提案箱/轮次默认跟着 root，
  // 不再掉到 resolveRoot()（真实 live 根）；只有没传 root 时才按 env/默认根解析。
  // 这是「读路径不写 live」的根因修复：原来测试传 root=temp，但 proposalRoot 仍是 live，
  // buildData → panelProposals → listProposals → ensureSea 会把 fixture 海建到 live。
  const proposalRoot = opts.proposalRoot || process.env.C2_PROPOSAL_ROOT || (opts.root ? root : resolveRoot())
  const turnRoot = opts.turnRoot || process.env.C2_TURN_ROOT || (opts.root ? root : resolveRoot())
  const data = jread(join(mainDir, 'data.json'), { points: [], edges: [] })
  const pointsAll = Array.isArray(data.points) ? data.points : []
  const aliveAll = pointsAll.filter((p) => !p.dead && !p.archived)
  // 每海独立：别的海只认自己海目录里的 pins.json；main 保持旧全局钉住文件。
  // 迁移 deferred 的非 main 回退：读旧海目录自己的 pins.json；旧全局 pins 只归 main，不给非 main。
  // 2026-12-28：jread 的默认值原来写成 `{}`，导致「root/pins.json 不存在 → 回退旧全局 pins」永远走不到。
  // 改成 null 默认值；main 回退旧 main pins + 旧全局 pins（同 id 全局覆盖），非 main 只读本海 pins。
  const pinFile = isMainSea
    ? (jread(join(root, 'pins.json'), null) || readLegacyMainPins(root, opts) || {})
    : (jread(join(dirs.evidence, 'pins.json'), null) || {})
  const promiseIds = pointsAll.filter((p) => p.kind === 'promise' || p.promiseWhat || p.promise === true).map((p) => p.id)
  const c = {
    total: pointsAll.length, alive: aliveAll.length, edges: Array.isArray(data.edges) ? data.edges.length : 0,
    rules: aliveAll.filter((p) => p.rule === true).length,
    promises: promiseIds.length,
    promisesOpen: aliveAll.filter((p) => promiseIds.includes(p.id) && (p.promiseStatus ? p.promiseStatus === 'open' : (!p.promiseDone && !p.done))).length,
    needsReview: aliveAll.filter((p) => p.needsReview).length,
    superseded: aliveAll.filter((p) => p.supersededBy).length,
    evidenceBound: aliveAll.filter((p) => p.evidenceRef && (p.evidenceRef.file || p.evidenceRef.rawRef)).length,
    pins: Array.isArray(pinFile.pins) ? pinFile.pins.length : 0,
  }
  const pts = (data.points || []).filter((p) => !p.dead && !p.archived)
  // 停提（H143/C11a）：只读本海 mute.json，面板显示“已停提”与“恢复”按钮；不改原话/卡。
  const mutedRaw = jread(join(dirs.evidence, 'mute.json'), [])
  const mutedIds = new Set((Array.isArray(mutedRaw) ? mutedRaw : (Array.isArray(mutedRaw && mutedRaw.ids) ? mutedRaw.ids : [])).map((x) => Number(x && typeof x === 'object' ? x.id : x)).filter((n) => n > 0))
  const mutedCards = pts.filter((p) => mutedIds.has(Number(p.id))).map((p) => ({ id: Number(p.id), title: String(p.title || ('#' + p.id)).slice(0, 40) }))
  const epsRaw = jl(join(idDir, 'episodes.jsonl'))
  const selfsRaw = jl(join(idDir, 'self.jsonl'))
  const narrRaw = jl(join(idDir, 'narrative.jsonl'))
  const idjRaw = jread(join(idDir, 'identity.json'), {}) || {}
  // 旧非 main 海没有本海胎 → 用旧海名做中性空白胎（不继承旧全局胎，不冒充主海人格）。
  const idj = dirs.legacyFallback && !String(idjRaw.name || '').trim()
    ? legacyBlankIdentity(idjRaw, dirs.legacyMeta, sea)
    : idjRaw
  const per = jread(join(idDir, 'persona.json'), {}) || {}
  const mode = (p) => p.rule === true ? '规矩' : ((p.kind === 'promise' || p.promiseWhat) ? '承诺' : (p.needsReview ? '待复核' : (p.supersededBy ? '旧值' : '事实')))
  const rawOf = (p) => { const r = p && p.evidenceRef; if (!r) return null; if (r.file) return { file: r.file, line: Number(r.line) || 0 }; if (r.rawRef && r.rawRef.file) return { file: r.rawRef.file, line: Number(r.rawRef.line) || 0 }; return null }
  const noteOf = (p) => { const ns = Array.isArray(p && p.notes) ? p.notes : []; const last = ns[ns.length - 1]; return last ? String(last.text || '').slice(0, 120) : '' }
  const mk = (p, tag, body) => ({ id: p.id, title: p.title || ('#' + p.id), tag: tag || mode(p), born: Number(p.born) || 0, lastSeen: Number(p.lastSeen) || 0, ev: !!(p.evidenceRef && (p.evidenceRef.file || p.evidenceRef.rawRef)), why: [], body: body || String(p.text || '').replace(/\s+/g, ' ').slice(0, 130), src: '原卡 #' + p.id + ' · ' + (p.evidenceRef && (p.evidenceRef.file || p.evidenceRef.rawRef) ? '有原话指针' : '无原话指针'), rawRef: rawOf(p), quote: String((p.evidenceRef && p.evidenceRef.quote) || '').slice(0, 120), oldBy: Number(p.supersededBy) || 0, supersedes: Array.isArray(p.supersedes) ? p.supersedes : [], note: noteOf(p), muted: mutedIds.has(Number(p.id)) })
  const facts = pts.filter((p) => mode(p) === '事实').sort((a, b) => Number(b.strength || 0) - Number(a.strength || 0)).slice(0, 8).map((p) => mk(p, '事实'))
  const rules = pts.filter((p) => p.rule === true).map((p) => mk(p, '规矩'))
  const promises = pts.filter((p) => (p.kind === 'promise' || p.promiseWhat) && String(p.promiseStatus || 'open') === 'open').map((p) => mk(p, '承诺 · ' + (String(p.promiseWho || 'he') === 'he' ? '他答应' : '我答应'), String(p.promiseWhat || p.text || '').slice(0, 130)))
  // 2026-12-28 H3：已关承诺（done / forget 等非 open）单独成组，面板「承诺」页签里可见；PROMISES 仍只含 open，老字段与测试不变。
  const closedPromises = pts.filter((p) => (p.kind === 'promise' || p.promiseWhat) && String(p.promiseStatus || 'open') !== 'open').map((p) => {
    const st = String(p.promiseStatus || 'done')
    const label = st === 'done' ? '已兑现' : (st === 'forget' ? '已作罢' : st)
    return mk(p, '承诺 · 已关（' + label + '）', String(p.promiseWhat || p.text || '').slice(0, 130))
  })
  const reviews = pts.filter((p) => p.needsReview).map((p) => mk(p, '待复核'))
  const olds = pts.filter((p) => p.supersededBy).map((p) => ({ id: p.id, title: '旧说法（已由 #' + p.supersededBy + ' 接替）', tag: '旧值', born: Number(p.born) || 0, ev: false, why: [], body: oldValuePlaceholder(p.supersededBy, p, ''), src: '原卡 #' + p.id + ' · 已接替', rawRef: rawOf(p), quote: '', oldBy: Number(p.supersededBy) || 0, supersedes: [], note: noteOf(p) }))
  const allBy = new Map([...facts, ...rules, ...promises, ...reviews, ...olds].map((x) => [x.id, x]))
  // 最近一次注入（只取非空问句；没有就空，不伪造这一轮）
  let turnRows = [], tMeta = { query: '（还没有可用的注入记录）', n: 0, at: '—', ap: '答法未记' }, titles = {}
  let turnSource = 'inject.log（turn 账未接）', turnSourceLong = '本机 inject.log（turn 账未接）'
  // 2026-12-28 多海：inject.log 每行归哪个海——显式带 sea 的只认当前海；没有 sea 的老行只归 main。
  // main 仍读本机全局 inject.log；非 main 只读 seas/<sea>/inject.log；别的海的行一律不进本面板。
  const injSeaOf = (r) => { const s = r && r.sea != null ? String(r.sea).trim() : ''; return s || 'main' }
  const inj = jl(injectLog).filter((r) => r && injSeaOf(r) === sea)
  const lastRow = [...inj].reverse().find((r) => r && String(r.q || r.qh || '').trim() && Array.isArray(r.rows) && r.rows.length)
  if (lastRow) {
    const rows = lastRow.rows.slice(0, 5)
    turnRows = rows.map((r, i) => { const p = pts.find((x) => Number(x.id) === Number(r.id)); if (p) titles[String(r.id)] = p.title || ('#' + r.id); return { id: r.id, ord: String(i + 1).padStart(2, '0'), w: Array.isArray(r.w) ? r.w : [], ev: !!(p && p.evidenceRef) } })
  tMeta = { query: String(lastRow.q || lastRow.qh || ''), n: rows.length, at: fmt(new Date(Number(lastRow.t) || now)), ap: '答法未记（turn 账未接）' }
  }
  // 真 turn 账优先（C2_KERNEL=shadow 后会有）；没有就退回 inject.log，并明写来源
  try {
    const turns = readTurnsAny(turnRoot, sea)
    const t = [...turns].reverse().find((x) => x && Array.isArray(x.retrieval?.hitIds) && x.retrieval.hitIds.length)
    if (t) {
      const ids = t.retrieval.hitIds.slice(0, 5)
      turnRows = ids.map((id, i) => { const p = pts.find((x) => Number(x.id) === Number(id)); if (p) titles[String(id)] = p.title || ('#' + id); return { id, ord: String(i + 1).padStart(2, '0'), w: [], ev: !!(p && p.evidenceRef) } })
      tMeta = { query: t.qPreview || (t.qChars ? '（有问句；turn 只存预览）' : '（空问句）'), n: ids.length, at: fmt(new Date(t.startedAt || now)), ap: '答法未记' }
      turnSource = 'turn 账（影子）'; turnSourceLong = '本机 turn 账（影子）'
    }
  } catch {}
  // 2026-12-28：运行态真账——pick-log 的答法/候选分 + audit.log 的写入/写入闸 + audit.jsonl 的写回收据。
  // 只读本机日志，不改 live；没记到的项照旧写“未单记”，不补。
  // 2026-12-28 P1-1：非 main 的 pick-log / audit 写端仍在全局账本（行带 sea），读端不能只看本海文件。
  // 本海文件有就并进来；没有/不全时回退全局账本里带本海 sea 的行（不串读别海）。
  const pickLocal = jl(pickLogPath).filter((x) => x && Number(x.at) && String(x.q || x.qh || '').trim() && String(x.sea || 'main') === sea)
  const pickGlobal = isMainSea ? [] : jl(PICK_LOG).filter((x) => x && Number(x.at) && String(x.q || x.qh || '').trim() && String(x.sea || '') === sea)
  // 本海文件有记录就只认本海（避免与全局重复计数）；本海没有才回退全局带本海 sea 的行。
  const pickAll = pickLocal.length ? pickLocal : pickGlobal
  const auditLocal = jl(auditLogPath).filter((x) => x && x.t !== undefined && (isMainSea ? (!x.sea || x.sea === 'main') : x.sea === sea))
  const auditGlobal = isMainSea ? [] : jl(AUDIT_LOG).filter((x) => x && x.t !== undefined && String(x.sea || '') === sea)
  const auditLogAll = auditLocal.length ? auditLocal : auditGlobal
  const auditReceiptAll = jl(auditReceiptPath)
  const pickTurns = pickAll.slice().sort((a, b) => Number(a.at) - Number(b.at))
  const injAt = Number(lastRow && lastRow.t) || 0
  const turnPick = [...pickTurns].reverse().find((x) => Math.abs(Number(x.at) - injAt) <= 25000) || pickTurns[pickTurns.length - 1] || null
  const turnAt = Number(turnPick && turnPick.at) || injAt || now.getTime()
  const nextPick = pickTurns.find((x) => Number(x.at) > turnAt)
  const winEnd = nextPick ? Number(nextPick.at) : turnAt + 180000
  const inWin = (t) => { const n = Number(t); return Number.isFinite(n) && n >= turnAt - 3000 && n < winEnd }
  const evKinds = ['write', 'auto-extract-write', 'write-gate', 'memory-flat', 'human-score', 'conflict-shadow', 'auto-extract-skip']
  const turnEv = auditLogAll.filter((r) => inWin(r.t) && evKinds.includes(r.k))
  const writeEv = turnEv.filter((r) => r.k === 'write')
  const autoEv = turnEv.filter((r) => r.k === 'auto-extract-write')
  const gateEv = turnEv.filter((r) => r.k === 'write-gate')
  const flatEv = turnEv.filter((r) => r.k === 'memory-flat')
  const skipEv = turnEv.filter((r) => r.k === 'auto-extract-skip')
  const receiptsWin = auditReceiptAll.filter((r) => inWin(Date.parse(r.ts)))
  const allWrites = auditLogAll.filter((r) => r.k === 'write')
  const recentWrites = allWrites.slice(-6).reverse().map((r) => ({ title: String(r.title || ''), kind: String(r.kind || ''), mood: String(r.mood || ''), at: fmt(new Date(Number(r.t))), t: Number(r.t) }))
  const lastWrite = recentWrites[0] || null
  const AP_ZH = { direct: '直答', hedge: '先收着（没证据）', two: '两条并排', clarify: '先问清', soft: '软说', refuse: '不答', defer: '缓答', ask: '反问确认' }
  const apCode = String((turnPick && turnPick.ap) || '').trim()
  const apText = AP_ZH[apCode] || apCode || '答法未记'
  const apWhy = String((turnPick && turnPick.apWhy) || '').trim()
  const pickCore = ((turnPick && turnPick.core) || []).map(Number)
  const pickRel = ((turnPick && turnPick.rel) || []).map(Number)
  const relScore = new Map(((turnPick && turnPick.relScore) || []).map((x) => [Number(x[0]), x]))
  for (const id of [...pickCore, ...pickRel]) {
    if (turnRows.some((r) => Number(r.id) === id)) continue
    const p = pts.find((x) => Number(x.id) === id)
    if (!p) continue
    titles[String(id)] = p.title || ('#' + id)
    turnRows.push({ id, ord: String(turnRows.length + 1).padStart(2, '0'), w: [], ev: !!(p && p.evidenceRef) })
  }
  turnRows = turnRows.slice(0, 8).map((r, i) => {
    const id = Number(r.id); const sc = relScore.get(id)
    return { ...r, ord: String(i + 1).padStart(2, '0'), kind: pickCore.includes(id) ? '核心' : pickRel.includes(id) ? '相关' : '', score: sc ? Number(sc[1]) : null, rel: sc ? Number(sc[2]) : null }
  })
  if (turnPick) {
    tMeta = {
      query: String((lastRow && (lastRow.q || lastRow.qh)) || turnPick.q || turnPick.qh || ''), n: turnRows.length, at: fmt(new Date(turnAt)),
      ap: apText + (apWhy && apWhy !== apCode ? ' · ' + apWhy : ''),
    }
    turnSource = 'pick-log + inject.log'; turnSourceLong = '本机 pick-log + inject.log'
  }
  if (!isMainSea && !pickTurns.length && !(lastRow && (lastRow.q || lastRow.qh))) {
    tMeta = { query: '（这个海还没有自己的轮次记录；白板起步）', n: 0, at: '—', ap: '答法未记' }
    turnSource = '本海未接轮次日志（白板起步）'; turnSourceLong = '本海未接轮次日志（白板起步）'
  }
  const blankSea = !isMainSea && !pickTurns.length && !turnRows.length
  const TURN_REAL = {
    blank: blankSea, sea,
    q: String((lastRow && (lastRow.q || lastRow.qh)) || (turnPick && (turnPick.q || turnPick.qh)) || ''), at: turnAt, atText: fmt(new Date(turnAt)),
    apCode, ap: apText, apWhy, apLabel: apCode ? (apText + (apWhy && apWhy !== apCode ? ' · ' + apWhy : '')) : '未记',
    rows: turnRows, core: pickCore, rel: pickRel, pool: (lastRow && lastRow.pool) || null, cap: (lastRow && lastRow.cap) || null,
    writes: {
      n: writeEv.length,
      items: writeEv.map((r) => ({ title: String(r.title || ''), kind: String(r.kind || ''), mood: String(r.mood || ''), at: fmt(new Date(Number(r.t))) })),
      auto: autoEv.map((r) => ({ n: Number(r.n) || 0, ok: Number(r.ok) || 0, skippedDup: Number(r.skippedDup) || 0 })),
      // H14 起 write-gate 审计把 title 放在 title 字段、t 留给数字时间戳；旧行仍可能把标题放 t。
      gate: gateEv.map((r) => ({
        sc: r.sc,
        title: String(r.title || (typeof r.t === 'string' ? r.t : '') || '').slice(0, 24),
      })),
      flat: flatEv.map((r) => ({ id: r.id, human: r.human })),
      skipped: skipEv.length,
      receipts: receiptsWin.length,
      receiptsTotal: auditReceiptAll.length,
      receiptsLast: auditReceiptAll.length ? fmt(new Date(Date.parse(auditReceiptAll[auditReceiptAll.length - 1].ts))) : '',
    },
    recentWrites,
    totals: { write: allWrites.length, auto: auditLogAll.filter((r) => r.k === 'auto-extract-write').length, gate: auditLogAll.filter((r) => r.k === 'write-gate').length, receipts: auditReceiptAll.length },
    missing: dirs.legacyFallback
      ? ['旧根只读回退（迁移还没完成/旧进程还在写）：卡片、本海胎、本海钉子来自旧根；运行态等迁完再恢复', '不读别的海，也不继承旧全局胎；旧全局胎只归 main']
      : (blankSea
        ? ['这个海是独立白板：还没有自己的轮次/写入/心跳记录', '接入本海日志后才显示，不读别的海']
        : ['身份 load 未单记', '宿主模型 provider 未单记', '三守恒判据未逐轮落账（只记写入闸与写入日志）']),
  }
  // 自传自动拼接版（真值）
  const autoText = [selfsRaw[selfsRaw.length - 1]?.text || '', ...narrRaw.map((n) => String(n.text || n.content || ''))].filter(Boolean).join('\n').trim()
  // 2026-12-28 全修 C：自传统一（含 identity + 来源）；旧根回退/构建失败时退回旧拼接，不冒充。
  let auto = { chars: autoText.length, lines: autoText ? autoText.split(/\r?\n/).length : 0 }
  try {
    if (!dirs.legacyFallback) {
      const b = buildAutoFull({ root, sea, now })
      if (b && b.ok && b.chars > 0) auto = { chars: b.chars, lines: b.lines, source: b.source || null }
    }
  } catch {}
  let consLedger = null
  try { consLedger = panelConservation(root, { sea }) } catch {}
  const name = idj.name || '未写'
  const role = idj.relationship || '关系未写'
  const address = (idj.tone && typeof idj.tone === 'object' ? idj.tone.address : '') || ''
  const idVer = 'v' + (idj.version || 1)
  const upd = String(idj.updatedAt || '').slice(0, 10) || '未写'
  const cov = c.alive ? +(c.evidenceBound / c.alive * 100).toFixed(1) : 0
  const heart = jread(heartPath, {}) || {}
  const mood = heart.mood || '—'
  // 2026-12-28：情绪接真心跳文件（原来这里只写“离线快照”，其实本机一直有 consciousness-heart.json）。
  // 只作背景；超过 24h 没更新就如实退回“离线快照”，不冒充实时。
  const heartAt = Number(heart.updated) || 0
  const heartFresh = !!heartAt && (now.getTime() - heartAt) < 24 * 3600 * 1000
  const emoPctRaw = Number(heart.moodPct)
  const emoPct = Number.isFinite(emoPctRaw) ? Math.max(0, Math.min(100, Math.round(emoPctRaw))) : Math.round((Number(heart.moodStrength) || 0) * 100)
  const emoMoodText = String(heart.moodText || '').trim() || ({ holding: '稳着', calm: '平静', low: '低落', high: '上头' }[String(heart.mood || '')] || mood || '未写')
  const emoOctant = String(heart.octant || heart.moodKey || '').trim()
  const emoAt = heartAt ? fmt(new Date(heartAt)) : ''
  const HEARTV = { fresh: heartFresh, blank: !isMainSea, sea, at: heartAt, atText: emoAt, mood: String(heart.mood || ''), text: emoMoodText, octant: emoOctant, pct: emoPct }
  const IDENT = {
    version: idVer, name, role, updated: upd, aliases: (idj.aliases || []).length, boundaries: (idj.boundaries || []).length,
    relationshipNote: idj.relationship ? idj.relationship : '未写', goals: idj.goals || [], projects: idj.projects || [],
    episodes: epsRaw.length, lease: '无独立租约', provider: '宿主模型开口', selfKB: Math.round(JSON.stringify(selfsRaw).length / 1024), personaKB: Math.round(String(per.text || '').length / 1024), narrativeKB: Math.round(JSON.stringify(narrRaw).length / 1024),
  }
  const CONS = [
    { key: 'id', title: '身份 · 人格守恒', law: 'Φ_id = 轨迹等价', p: 100, gv: idVer, gs: '身份档版本', badge: '离线判据就绪', cls: 'ok', meta: '轨迹等价 · 人格守恒', rows: [['身份档', idVer + ' · 最近更新 ' + upd], ['自传 episodes', epsRaw.length.toLocaleString() + ' 条'], ['开口', '宿主模型 · 无独立租约'], ['边界', (idj.boundaries || []).length + ' 条' + ((idj.boundaries || []).length ? '' : '（待补）')]], note: '身份是轨迹等价类。身份只由人改；模型自动写、自动提取都进不了这一层。' },
    { key: 'mem', title: '记忆 · 证据守恒', law: 'Φ_mem = 检出纯度加权和', p: cov, gv: cov + '%', gs: '原话覆盖', badge: '账目可查', cls: 'ok', meta: '证据链 · 删除收据', rows: [['活着的记忆', c.alive.toLocaleString() + ' 条'], ['带原话', c.evidenceBound.toLocaleString() + ' 条'], ['待复核', c.needsReview + ' 条'], ['旧值 / 已接替', c.superseded + ' 条']], note: '检出纯度加权，不是 hit/miss 二元；卡能丢，raw 和收据不能丢；删只给收据，不冒充全清。' },
    { key: 'emo', title: '情绪 · 只作背景', law: 'Φ_emo = 可观测秩 obsRank', p: heartFresh ? emoPct : 0, gv: heartFresh ? (emoPct + '%') : '未接', gs: heartFresh ? '心境强度' : (isMainSea ? '离线快照' : '白板起步'), badge: heartFresh ? '心跳在线' : (isMainSea ? '离线快照' : '白板起步'), cls: heartFresh ? 'ok' : 'wait', meta: '情绪不顶替事实', rows: heartFresh ? [['当前心境', emoMoodText + (emoOctant ? ' · ' + emoOctant : '')], ['心境强度', emoPct + '%'], ['最近心跳', emoAt], ['权限', '只作背景，不改结论']] : (isMainSea ? [['当前心境', emoMoodText], ['最近心跳', emoAt || '未记到'], ['权限', '只作背景，不改结论'], ['运行态', '超过 24h 未更新']] : [['当前心境', '未写'], ['心跳', '这个海还没接自己的心跳'], ['权限', '只作背景，不改结论'], ['运行态', '白板起步']]), note: heartFresh ? '情绪来自本机心跳文件，只影响语气，不改事实、不替身份做决定；过 24 小时没更新就退回离线快照。' : (isMainSea ? '心跳文件超过 24 小时没更新，或还没接入；只显示离线快照，不当实时。' : '这个海是独立白板：不读别的海的心跳，也不显示别人的情绪；接入本海心跳后才显示。') },
  ]
  const TRACE = [
    { n: '01', t: '身份档', d: `${name} · ${idVer} · 本机可读`, st: '本轮未记 load', cls: 'gap', c: 'var(--gold)' },
    { n: '02', t: '规范 / 边界', d: `${c.rules} 条规矩 · ${c.pins ?? 0} 条钉住`, st: '注入有据', cls: 'ok', c: 'var(--gold)' },
    { n: '03', t: '三守恒', d: '身份 / 记忆 / 情绪', st: heartFresh ? '情绪心跳在线' : (isMainSea ? '情绪待接' : '白板起步 · 情绪未接'), cls: heartFresh ? 'ok' : 'gap', c: 'var(--rose)' },
    { n: '04', t: '识海', d: `${tMeta.n} 条入上下文`, st: lastRow ? 'inject.log 有记' : '没记到', cls: lastRow ? 'ok' : 'gap', c: 'var(--cyan)' },
    { n: '05', t: '宿主模型', d: '会话模型 · 不另配 provider', st: '未单记', cls: 'gap', c: 'var(--cyan)' },
    { n: '06', t: '写回', d: TURN_REAL.writes.n ? `本轮新记 ${TURN_REAL.writes.n} 条 · 收据 ${TURN_REAL.writes.receipts} 条` : `本轮新记 0 条 · 最近写回 ${lastWrite ? lastWrite.at : '未记'}`, st: lastWrite ? `写回可查 · 共 ${TURN_REAL.totals.write} 条` : '未记到', cls: lastWrite ? 'ok' : 'gap', c: 'var(--gold)' },
  ]
  const SHITAI = {
    at: now.toISOString(), health: { version: '0.8.0', provider: 'host', sea: true, lease: null },
    counts: { episodes: epsRaw.length, roles: { user: epsRaw.filter((e) => e.role === 'user').length, assistant: epsRaw.filter((e) => e.role === 'assistant').length }, selfVersions: selfsRaw.length, narrative: narrRaw.length, personaChars: String(per.text || '').length, aliases: (idj.aliases || []).length, boundaries: (idj.boundaries || []).length, goals: (idj.goals || []).length, projects: (idj.projects || []).length },
    identity: { version: idj.version || 1, name, relationship: role, address, goals: idj.goals || [], projects: idj.projects || [], updatedAt: idj.updatedAt || null, tone: typeof idj.tone === 'string' ? idj.tone : (idj.tone && (idj.tone.style || idj.tone.summary)) || '' },
    persona: { chars: String(per.text || '').length, updatedAt: per.updatedAt || null, source: per.source || null, basis: per.basis || null },
    self: selfsRaw.slice(-12).reverse().map((s) => ({ id: s.id, text: s.text || '', at: s.selfAt || s.at || null, basis: (s.basis || []).length, supersedes: s.supersedes || null, superseded: s.superseded || null })),
    episodes: epsRaw.slice(-40).reverse().map((e) => ({ id: e.id, role: e.role || '?', at: e.at || e.t || e.ts || null, text: String(e.text || ''), source: e.source || null })),
    narrative: narrRaw.slice(-3).reverse().map((n) => ({ at: n.at || n.t || null, text: String(n.text || n.summary || '').slice(0, 140) })),
    autobiography: { label: '自动拼接版', manualLabel: '人工精选版：未写', ...auto },
  }
  const V = {
    asOf: fmt(now), shortAsOf: fmt(now).slice(11), cards: { total: c.total, alive: c.alive, edges: c.edges, evidence: c.evidenceBound, cov, rules: c.rules, promises: c.promises, promisesOpen: c.promisesOpen, review: c.needsReview, old: c.superseded, pins: c.pins ?? 0, factN: facts.length, goalsN: (idj.goals || []).length, projectsN: (idj.projects || []).length, episodes: epsRaw.length },
    CARDS: facts, RULES: rules, PROMISES: promises, CLOSED_PROMISES: closedPromises, REVIEWS: reviews, OLDS: olds, TURN: turnRows, TITLES: titles, TURN_META: tMeta, IDENT, CONS, TRACE, SHITAI, AUTO: auto, HEART: HEARTV, TURN_REAL, CONS_LEDGER: consLedger,
    muted: [...mutedIds], mutedCards,
    TURN_SOURCE: turnSource, TURN_SOURCE_LONG: turnSourceLong,
    PROPOSALS: (() => {
      try {
        // 旧根只读回退：要读的是旧海自己的提案箱（不是新根/临时根的），所以直接读旧海目录、不写盘。
        if (dirs.legacyFallback) return readProposalsOnly(dirs.identity)
        return panelProposals(proposalRoot, sea)
      } catch { return { pending: [], recent: [], total: 0 } }
    })(),
    sea, seas: panelSeas(root, sea, opts), bindings: listBindings(root),
    // 2026-12-28：迁移 deferred 时非 main 旧海走旧根只读回退；页面/测试可据此标「只读回退」。
    LEGACY_FALLBACK: dirs.legacyFallback,
    LIFE: (() => { try { return lifeStatus({ root, sea }) } catch { return null } })(),
    header: { name, roleLine: role + ' · 本机身份档' }, idUpdated: upd,
    // 全部 = 去重并集（#132 既是已关承诺又是旧值，只算一条）
    allN: new Set([...facts, ...rules, ...promises, ...closedPromises, ...reviews, ...olds].map((x) => x.id)).size,
  }
  return V
}

export function renderHtml(opts = {}) {
  const V = buildData(opts); const c = V.cards
  let h = readFileSync(join(DIR, 'index.html'), 'utf8')
  const map = {
    TOTAL: c.total.toLocaleString(), ALIVE: c.alive.toLocaleString(), EDGES: c.edges.toLocaleString(), EVID: c.evidence.toLocaleString(), COV: c.cov + '%',
    EPISODES: c.episodes.toLocaleString(), REVIEW: String(c.review), OLD: String(c.old), RULES: String(c.rules), PROMISES: String(c.promises), PINS: String(c.pins), GOALS_N: String(c.goalsN), PROJECTS_N: String(c.projectsN), FACT_N: String(c.factN), ALL_N: String(V.allN),
    ASOF: V.asOf, SHORT_ASOF: V.shortAsOf, ID_UPDATED: V.idUpdated, IDVER: V.IDENT.version, SEA: encodeURIComponent(V.sea || 'main'), TURN_QUERY: esc(V.TURN_META.query), TURN_N: String(V.TURN_META.n), TURN_AP: esc(V.TURN_META.ap), TURN_AT: esc(V.TURN_META.at),
    TURN_SOURCE: esc(V.TURN_SOURCE), TURN_SOURCE_LONG: esc(V.TURN_SOURCE_LONG),
  }
  h = h.replace(/\{\{([A-Z0-9_]+)\}\}/g, (m, k) => (k in map ? map[k] : m))
  return { html: h, V }
}


export function dataJs(opts = {}) {
  const V = buildData(opts)
  return '/* 真数据（只读） ' + V.asOf + '；不进包、不写 live */\nwindow.__V04=' + JSON.stringify(V) + ';\nwindow.SHITAI=window.__V04.SHITAI;\n'
}
/** 自动拼接版自传（旧同步口径；当前 self + 全部叙事），只读。保持同步兼容旧测试/旧调用。 */
export function v04AutoText(opts = {}) {
  try {
    const root = opts.root || resolveRoot()
    const sea = opts.sea && isSafeSeaName(String(opts.sea)) ? String(opts.sea) : 'main'
    const idDir = seaDirsFor(root, sea, opts).identity
    const selfs = jl(join(idDir, 'self.jsonl')); const narr = jl(join(idDir, 'narrative.jsonl'))
    const text = [selfs[selfs.length - 1]?.text || '', ...narr.map((n) => String(n.text || n.content || ''))].filter(Boolean).join('\n').trim()
    return { label: '自动拼接版', manualLabel: '人工精选版：未写', chars: text.length, lines: text ? text.split(/\r?\n/).length : 0, text }
  } catch { return { label: '自动拼接版', manualLabel: '人工精选版：未写', chars: 0, lines: 0, text: '' } }
}
/** 自传（含 identity + 来源）：优先 fix-shitai 的 buildAutobiographyFull，未落盘时本地拼接；只读。 */
export async function v04AutoTextFull(opts = {}) {
  try {
    const root = opts.root || resolveRoot()
    const sea = opts.sea && isSafeSeaName(String(opts.sea)) ? String(opts.sea) : 'main'
    const a = await panelAutobiographyFull(root, { sea })
    return { ...a, label: a.label || '自动拼接版', manualLabel: a.manualLabel || '人工精选版：未写', chars: a.chars || 0, lines: a.lines || 0, text: a.text || '' }
  } catch { return { label: '自动拼接版', manualLabel: '人工精选版：未写', chars: 0, lines: 0, text: '', source: null } }
}
/** 读一条 raw 原话（只允许日期文件名 + 合法行号）；只读。 */
export function v04RawLine(opts = {}, file = '', line = 0) {
  try {
    if (!/^\d{4}-\d{2}-\d{2}\.jsonl$/.test(String(file || ''))) return { ok: false, error: 'bad file' }
    const root = opts.root || resolveRoot()
    const sea = opts.sea && isSafeSeaName(String(opts.sea)) ? String(opts.sea) : 'main'
    const mainDir = seaDirsFor(root, sea, opts).evidence
    const n = Number(line); if (!Number.isInteger(n) || n < 1 || n > 200000) return { ok: false, error: 'bad line' }
    const ls = readFileSync(join(mainDir, 'raw', file), 'utf8').replace(/^\uFEFF/, '').split(/\r?\n/)
    const row = ls[n - 1]; if (!row) return { ok: false, error: 'line not found' }
    let j = null; try { j = JSON.parse(row) } catch {}
    return { ok: true, file, line: n, who: j && j.who ? j.who : '', at: j && j.at ? j.at : null, text: String((j && j.text) || row).slice(0, 3000) }
  } catch (e) { return { ok: false, error: String((e && e.message) || e) } }
}
/** 全部自述版本（真数据；只读）。 */
export function v04SelfHistory(opts = {}) {
  try {
    const root = opts.root || resolveRoot()
    const sea = opts.sea && isSafeSeaName(String(opts.sea)) ? String(opts.sea) : 'main'
    const idDir = seaDirsFor(root, sea, opts).identity
    const rows = jl(join(idDir, 'self.jsonl'))
    const versions = rows.map((s, i) => ({ n: i + 1, id: s.id || '', text: s.text || '', at: s.selfAt || s.at || null, basis: Array.isArray(s.basis) ? s.basis.length : (Number(s.basis) || 0), supersedes: s.supersedes || null })).reverse()
    return { ok: true, count: versions.length, versions }
  } catch (e) { return { ok: false, error: String((e && e.message) || e), count: 0, versions: [] } }
}
/** 人格档原文（只读）。 */
export function v04Persona(opts = {}) {
  try {
    const root = opts.root || resolveRoot()
    const sea = opts.sea && isSafeSeaName(String(opts.sea)) ? String(opts.sea) : 'main'
    const idDir = seaDirsFor(root, sea, opts).identity
    const per = jread(join(idDir, 'persona.json'), {}) || {}
    const text = String(per.text || '')
    return { ok: true, chars: text.length, text, updatedAt: per.updatedAt || null, source: per.source || null, basis: per.basis || null }
  } catch (e) { return { ok: false, error: String((e && e.message) || e), chars: 0, text: '' } }
}
export { panelProposals, panelCreateProposal, panelApproveProposal, panelRejectProposal }
