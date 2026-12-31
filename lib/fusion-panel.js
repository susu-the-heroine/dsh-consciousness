/**
 * 识海更新 · 面板只读数据层（真接口的数据源）
 * 只读新根；所有数字来自文件+asOf；零写死；不把真实私卡/原文塞进静态 HTML。
 * 运行态三守恒未接时只返回 runtime:'not_connected'，不伪造“通过”。
 */
import { existsSync, readFileSync, statSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { layout, layoutFor, readJson, readJsonl, loadIdentity, writeJsonAtomic } from './fusion-root.js'
import { readTurns, latestTurn } from './fusion-turn.js'
import { conservationSummary, readConservationLedger } from './fusion-conservation.js'
import { listProposals, createProposal, approveProposal, rejectProposal } from './fusion-proposals.js'
import { appendConservationLedger } from './fusion-conservation.js'
import { readSeaHeart } from './fusion-heart.js'
import { writeSelf as writeSelfFile } from './fusion-self.js'
import { buildAutobiographyFull as buildAutoFull } from './fusion-identity-actions.js'
import { makeInsight } from './insight.js'

const seaOf = (sea) => (sea && String(sea) !== 'main' ? String(sea) : 'main')
function seaRoot(root, sea = 'main') {
  const s = seaOf(sea)
  return s === 'main' ? root : join(root, 'seas', s)
}
/** 每海轮次账：main 仍走 fusion-turn 旧路径；非 main 读 seas/<sea>/ops/turns（与 fix-conservation 落盘一致）。 */
function readTurnsSea(root, sea = 'main') {
  const s = seaOf(sea)
  if (s === 'main') { try { return readTurns(root) } catch { return [] } }
  const dir = join(seaRoot(root, s), 'ops', 'turns')
  const out = []
  try {
    for (const f of readdirSync(dir).filter((x) => /^\d{4}-\d{2}-\d{2}\.jsonl$/.test(x)).sort()) {
      for (const line of readFileSync(join(dir, f), 'utf8').split(/\r?\n/)) {
        if (!line.trim()) continue
        try { out.push(JSON.parse(line)) } catch {}
      }
    }
  } catch {}
  return out
}
function latestTurnSea(root, sea = 'main', { closedOnly = false } = {}) {
  const all = readTurnsSea(root, sea)
  if (!all.length) return null
  if (closedOnly) return [...all].reverse().find((x) => x && x.state === 'closed') || null
  return all[all.length - 1] || null
}
function readData(root, sea = 'main') {
  const p = join(layoutFor(root, seaOf(sea)).evidence, 'data.json')
  try { return { data: JSON.parse(readFileSync(p, 'utf8').replace(/^\uFEFF/, '')), mtime: statSync(p).mtime.toISOString(), path: p } } catch { return { data: null, mtime: null, path: p } }
}
export function readPins(root, sea = 'main') {
  const s = seaOf(sea)
  const cands = s === 'main' ? [join(root, 'pins.json'), join(layout(root).state, 'pins.json')] : [join(layoutFor(root, s).evidence, 'pins.json')]
  for (const p of cands) {
    try { const j = JSON.parse(readFileSync(p, 'utf8').replace(/^\uFEFF/, '')); return Array.isArray(j.pins) ? j.pins.length : null } catch {}
  }
  return null
}
export function evidenceCounts(data, pins = null) {
  const pts = Array.isArray(data?.points) ? data.points : []
  const alive = pts.filter((p) => !p.dead && !p.archived)
  const promiseIds = new Set(pts.filter((p) => p.kind === 'promise' || p.promiseWhat || p.promise === true).map((p) => p.id))
  return {
    total: pts.length, alive: alive.length, dead: pts.filter((p) => p.dead).length, archived: pts.filter((p) => p.archived && !p.dead).length,
    edges: Array.isArray(data?.edges) ? data.edges.length : 0,
    rules: alive.filter((p) => p.rule === true).length,
    pins: pins == null ? null : pins,
    promises: promiseIds.size,
    promisesOpen: alive.filter((p) => promiseIds.has(p.id) && (p.promiseStatus ? p.promiseStatus === 'open' : (!p.promiseDone && !p.done))).length,
    needsReview: alive.filter((p) => p.needsReview).length,
    superseded: alive.filter((p) => p.supersededBy).length,
    evidenceBound: alive.filter((p) => p.evidenceRef && (p.evidenceRef.file || p.evidenceRef.rawRef)).length,
    auto: alive.filter((p) => p.auto === true).length,
    oldValues: alive.reduce((s, p) => s + (Array.isArray(p.oldValues) ? p.oldValues.length : 0), 0),
  }
}

export function buildAutobiography(root, sea = 'main') {
  const id = loadIdentity(root, sea)
  const narr = readJsonl(join(layoutFor(root, seaOf(sea)).identity, 'narrative.jsonl'))
  const lines = []
  if (id.activeSelf?.text) lines.push('【现在的我】', String(id.activeSelf.text).trim(), '')
  for (const n of narr) if (n && (n.text || n.content)) lines.push(String(n.at || n.createdAt || '').slice(0, 10), String(n.text || n.content).trim(), '')
  const text = lines.join('\n').replace(/\n{3,}/g, '\n\n').trim()
  return {
    label: '自动拼接版', manualLabel: '人工精选版：未写', text,
    chars: text.length, lines: text ? text.split(/\r?\n/).length : 0,
    source: { activeSelf: id.activeSelf?.id || null, narrative: narr.length },
    generatedAt: new Date().toISOString(),
  }
}

export function panelState(root, { now = new Date(), sea = 'main' } = {}) {
  const s = seaOf(sea)
  const { data, mtime, path } = readData(root, s)
  const id = loadIdentity(root, s)
  const counts = evidenceCounts(data, readPins(root, s))
  const cons = conservationSummary(root, s)
  const turn = latestTurnSea(root, s, { closedOnly: true })
  const identity = id.identity || {}
  const addr = String(identity.address || identity.tone?.address || '')
  const dirty = {
    addressWrong: addr === '真名字太严肃了',
    addressValue: addr || null,
    relationshipEmpty: !identity.relationship,
    boundariesEmpty: !(identity.boundaries || []).length,
    personaTruncated: /被提醒“谈妥了”?$/.test(String(id.persona?.text || '').trim()),
  }
  return {
    sea: s,
    asOf: (now instanceof Date ? now : new Date(now)).toISOString(),
    source: { evidencePath: path, evidenceMtime: mtime, hasEvidence: !!data },
    migration: { evidencePresent: !!data, identityPresent: !!id.identity, done: !!(data && id.identity) },
    counts,
    identity: {
      version: identity.version ?? null, name: identity.name ?? null, relationship: identity.relationship ?? null,
      address: addr || null, boundaries: identity.boundaries || [], goals: identity.goals || [], projects: identity.projects || [],
      history: id.history.length, self: id.selfs.length, activeSelfId: id.activeSelf?.id || null, personaChars: String(id.persona?.text || '').length,
    },
    dirty,
    turn: turn ? { turnId: turn.turnId, state: turn.state, startedAt: turn.startedAt, closedAt: turn.closedAt || null, hasReply: !!turn.reply?.rawRef } : null,
    conservation: {
      runtime: cons.total ? 'ledger_only' : 'not_connected',
      ledger: cons, offline: { ready: true, note: '离线判据就绪；运行态未接时只显离线证据，不显实时通过' },
      singleBaseDeltaC: { value: null, note: '单底座未证；只内部记账' },
      emotion: { note: '只作背景；阈值需真实 ≥50 轮' },
    },
    proposals: { pending: listProposals(root, { status: 'pending' }).length },
    modes: { kernel: String(process.env.C2_KERNEL || 'off'), conservation: String(process.env.CONSERVATION_MODE || 'shadow') },
  }
}

export function panelTurn(root, turnId = null, { sea = 'main' } = {}) {
  const s = seaOf(sea)
  const all = readTurnsSea(root, s)
  const t = turnId ? all.find((x) => x.turnId === turnId) : ([...all].reverse().find((x) => x.state === 'closed') || null)
  if (!t) return { found: false, turn: null, sea: s }
  const { rawRef, ...rest } = t
  return {
    found: true,
    turn: { ...rest, hasQ: !!rawRef, preview: typeof t.preview === 'string' ? t.preview.slice(0, 80) : null },
    note: '不返回问答全文；原话请按 rawRef 到本机 raw 查看',
  }
}

export function panelCard(root, id, { sea = 'main' } = {}) {
  const { data } = readData(root, sea)
  const pts = Array.isArray(data?.points) ? data.points : []
  const p = pts.find((x) => String(x.id) === String(id) || String(x.pointId) === String(id))
  if (!p) return { found: false, card: null }
  return {
    found: true,
    card: {
      id: p.id, title: p.title || null, text: p.text || p.content || null, kind: p.kind || null, rule: p.rule === true,
      strength: p.strength ?? null, lastSeen: p.lastSeen ?? null, recallCount: p.recallCount ?? null,
      needsReview: !!p.needsReview, supersededBy: p.supersededBy ?? null, oldValues: p.oldValues || [],
      evidenceRef: p.evidenceRef || null, auto: !!p.auto, dead: !!p.dead, archived: !!p.archived,
    },
    note: '证据/原话解析走 /panel/evidence；不在状态接口里塞原文',
  }
}

export function panelCards(root, { limit = 20, aliveOnly = true, sea = 'main' } = {}) {
  const { data } = readData(root, sea)
  const pts = Array.isArray(data?.points) ? data.points : []
  const rows = pts
    .filter((p) => !aliveOnly || (!p.dead && !p.archived))
    .slice()
    .sort((a, b) => Number(b.strength ?? 0) - Number(a.strength ?? 0))
    .slice(0, Math.max(1, Math.min(200, Number(limit) || 20)))
    .map((p) => ({
      id: p.id, title: p.title || null, kind: p.kind || null, rule: p.rule === true,
      strength: p.strength ?? null, lastSeen: p.lastSeen ?? null, recallCount: p.recallCount ?? null,
      needsReview: !!p.needsReview, supersededBy: p.supersededBy ?? null, auto: !!p.auto,
      evidenceBound: !!(p.evidenceRef && (p.evidenceRef.file || p.evidenceRef.rawRef)),
      preview: String(p.text || p.content || '').slice(0, 120),
    }))
  return { asOf: new Date().toISOString(), total: pts.length, returned: rows.length, cards: rows, note: '只回预览；全文/证据走卡详情与证据接口' }
}

export function panelEpisodes(root, { limit = 30, sea = 'main' } = {}) {
  const rows = readJsonl(join(layoutFor(root, seaOf(sea)).identity, 'episodes.jsonl'))
  const lim = Math.max(1, Math.min(200, Number(limit) || 30))
  const last = rows.slice(-lim).reverse()
  return {
    asOf: new Date().toISOString(), total: rows.length, returned: last.length,
    counts: { user: rows.filter((r) => r.role === 'user').length, assistant: rows.filter((r) => r.role === 'assistant').length, legacy: rows.filter((r) => r.legacy).length },
    episodes: last.map((e) => ({ epId: e.epId, role: e.role, at: e.at, rawRef: e.rawRef || null, legacy: !!e.legacy, preview: e.preview || (e.legacyText ? String(e.legacyText).slice(0, 80) : '') })),
    note: '对话流水的正文以 raw 为唯一正本；这里只给预览与 rawRef',
  }
}

export function panelRawExcerpt(root, rawRef, { max = 500, sea = 'main' } = {}) {
  if (!rawRef || !rawRef.file || !rawRef.line) return { found: false, error: 'bad rawRef' }
  const fname = String(rawRef.file).replace(/[\\/]/g, '')
  if (!/^\d{4}-\d{2}-\d{2}\.jsonl$/.test(fname)) return { found: false, error: 'bad file' }
  const p = join(layoutFor(root, seaOf(sea)).raw, fname)
  try {
    const ls = readFileSync(p, 'utf8').replace(/^\uFEFF/, '').split(/\r?\n/)
    const line = ls[Number(rawRef.line) - 1]
    if (!line) return { found: false, error: 'line out of range' }
    const j = JSON.parse(line)
    const text = String(j.text ?? j.content ?? '')
    return { found: true, file: fname, line: Number(rawRef.line), who: j.who || j.role || null, at: j.at || null, excerpt: text.slice(0, Math.max(1, Math.min(2000, Number(max) || 500))), truncated: text.length > max, chars: text.length, hash: j.hash || null }
  } catch (e) { return { found: false, error: String(e && e.message || e) } }
}

export function panelIdentity(root, { sea = 'main' } = {}) {
  const s = seaOf(sea)
  const id = loadIdentity(root, s)
  const auto = buildAutobiography(root, s)
  const identity = id.identity || {}
  const addr = String(identity.address || identity.tone?.address || '')
  return {
    sea: s,
    asOf: new Date().toISOString(),
    identity: { ...identity, address: addr || null },
    persona: id.persona || null,
    activeSelf: id.activeSelf,
    history: id.history.map((h) => ({ version: h.version, at: h.at, basis: h.basis || [], by: h.by || null, diffKeys: Object.keys(h.diff || {}) })),
    selfCount: id.selfs.length,
    dirty: { addressWrong: addr === '真名字太严肃了', relationshipEmpty: !identity.relationship, boundariesEmpty: !(identity.boundaries || []).length, personaTruncated: /被提醒“谈妥了”?$/.test(String(id.persona?.text || '').trim()) },
    autobiography: { label: auto.label, manualLabel: auto.manualLabel, chars: auto.chars, lines: auto.lines, source: auto.source },
    note: '姓名/关系/边界/称呼只由本人补；面板/模型不代填',
  }
}

export function panelAutobiography(root, { offset = 0, limit = 4000, sea = 'main', full = false } = {}) {
  // 2026-12-28 全修 C2：旧 /consciousness/panel/autobiography 也可走统一版（含 identity + 来源）。
  let a
  if (full) {
    try {
      const b = buildAutoFull({ root, sea: seaOf(sea) })
      a = { label: '自动拼接版', manualLabel: '人工精选版：未写', text: b && b.ok ? (b.text || '') : '', chars: b && b.ok ? (b.chars || 0) : 0, lines: b && b.ok ? (b.lines || 0) : 0, source: (b && b.source) || null }
    } catch { a = buildAutobiography(root, sea) }
  } else a = buildAutobiography(root, sea)
  const off = Math.max(0, Number(offset) || 0)
  const lim = Math.max(1, Math.min(20000, Number(limit) || 4000))
  return { asOf: a.generatedAt || new Date().toISOString(), label: a.label, manualLabel: a.manualLabel, totalChars: a.chars, totalLines: a.lines, offset: off, limit: lim, chunk: a.text.slice(off, off + lim), source: a.source }
}

export function panelConservation(root, { sea = 'main' } = {}) {
  const s = seaOf(sea)
  const cons = conservationSummary(root, s)
  const rows = readConservationLedger(root, s).slice(-50)
  return {
    sea: s,
    asOf: new Date().toISOString(),
    runtime: cons.total ? 'ledger_only' : 'not_connected',
    summary: cons,
    recent: rows.map((r) => ({ at: r.at, kind: r.kind, tier: r.tier, verdict: r.verdict, code: r.code, turnId: r.turnId || null })),
    offline: { ready: true, note: '离线判据就绪；运行态未接时只显离线证据' },
    notes: ['单底座 ΔC 未证，只内部记账', 'obsRank 为 synthetic，不作实时分数', '聚合损失不当每轮闸（正常 0.21% > 故障 0.14%）'],
  }
}

export function panelProposals(root, sea = 'main') {
  const rows = listProposals(root, { sea })
  const byId = new Map(rows.map((r) => [r.id, r]))
  const all = [...byId.values()].sort((a, b) => String(b.at || '').localeCompare(String(a.at || '')))
  return {
    asOf: new Date().toISOString(),
    pending: all.filter((r) => r.status === 'pending'),
    recent: all.filter((r) => r.status !== 'pending').slice(0, 20),
    total: all.length,
    note: '模型只出提案；人批才落身份档；每轮≤1、7 天过期、无 basis 不落；默认不注入。',
  }
}

/** 面板动作：建提案（仍不直接改身份）。 */
export function panelCreateProposal(root, { target = 'identity', diff = {}, basis = [], turnId = null, sea = 'main' } = {}) {
  return createProposal(root, { target, diff, basis, turnId, sea })
}

/** 面板动作：人批提案 → 写身份档 version+1 + 历史 + 账本。 */
export function panelApproveProposal(root, id, { approvedBy = 'user', note = '', sea = 'main' } = {}) {
  const r = approveProposal(root, id, { approvedBy, note, sea })
  if (r.ok) {
    try {
      appendConservationLedger(root, { kind: 'id', tier: 'gate', verdict: 'ok', code: 'identity-proposal-approved', evidenceRefs: (r.proposal?.basis || []).map((b) => b && (b.cardId ?? (b.rawRef && b.rawRef.file) ?? '')), metrics: { proposalId: id, version: r.version } })
    } catch {}
  }
  return r
}

export function panelRejectProposal(root, id, { by = 'user', reason = '', sea = 'main' } = {}) {
  return rejectProposal(root, id, { by, reason, sea })
}

/* ========================================================================== *
 * v0.4 真动作（2026-12-28 全修 C）
 * 卡动作走 23 工具/同口径写盘；身份、自述、导入导出、租约、离线体检优先走
 * fix-shitai 的 lib/fusion-identity-actions.js（落盘后自动接管），未落盘时给
 * 最小兼容实现（只写当前 root/sea，不碰 live）。每个动作都回执，不用 toast 冒充。
 * ========================================================================== */
const ID_ACTIONS = './fusion-identity-actions.js'
async function identityActions() {
  try { return await import(ID_ACTIONS) } catch { return null }
}
async function tryAudit(k, detail) {
  try { const { audit } = await import('./log.js'); audit(k, detail) } catch {}
}
function stampName(now = new Date()) {
  const z = (n) => String(n).padStart(2, '0')
  return `${now.getFullYear()}${z(now.getMonth() + 1)}${z(now.getDate())}-${z(now.getHours())}${z(now.getMinutes())}${z(now.getSeconds())}`
}
/**
 * H228（R-P1-17）· 面板「待办」清单：待复核 / 隔离 / 修复账未结 / 认识候选 / 已沉淀认识 / 自动卡待验收。
 * 只读，不改库；面板和测试都能直接调。
 */
export async function reviewList(root, { sea = 'main' } = {}) {
  const s = seaOf(sea)
  // H250（T-P1-13）：最近一次自动写失败（6 小时内），面板也看得见——空海也要看得到
  let autoFail = null
  try {
    const fp = join(root, '..', 'consciousness-state', 'auto-fail-' + s + '.json')
    if (existsSync(fp)) {
      const fj = JSON.parse(readFileSync(fp, 'utf8'))
      if (fj && Date.now() - Number(fj.at || 0) < 6 * 3600 * 1000) autoFail = { at: Number(fj.at) || 0, why: String(fj.why || 'unknown').slice(0, 80) }
    }
  } catch {}
  try {
    const p = join(layoutFor(root, s).evidence, 'data.json')
    if (!existsSync(p)) return {
      ok: true, sea: s, needsReview: [], quarantined: [], repairOpen: [], insights: [], candidates: { n: 0, promotable: 0 },
      autoPending: 0, autoCards: [], autoFail, muted: [], candidateList: [],
      forget: { ok: true, total: 0, items: [], hostUncoveredN: 6, note: '只读回执；没回执不等于没删；删没删只认删完当次复扫 0 命中；宿主层 6 项永久未覆盖。' },
    }
    const data = JSON.parse(readFileSync(p, 'utf8').replace(/^\uFEFF/, ''))
    const pts = (data.points || []).filter((x) => x && !x.dead && !x.archived)
    const { deriveRepairLedger } = await import('./repair-ledger.js')
    const { findSedimentCandidates } = await import('./analysis.js')
    const { activeInsights } = await import('./insight.js')
    const cands = findSedimentCandidates(data)
    // H229（R-P1-17）：停提表跟着清单一起给，面板能看能撤；只读 id/note，不读正文
    let mutedIds = []
    try {
      const mp = join(layoutFor(root, s).evidence, 'mute.json')
      if (existsSync(mp)) {
        const mj = JSON.parse(readFileSync(mp, 'utf8').replace(/^\uFEFF/, '') || '{}')
        const arr = Array.isArray(mj) ? mj : (Array.isArray(mj.ids) ? mj.ids : [])
        mutedIds = arr.map((x) => Number(x && typeof x === 'object' ? x.id : x)).filter((x) => x > 0)
      }
    } catch {}
    const _muted = new Set(mutedIds)
    return {
      ok: true, sea: s,
      needsReview: pts.filter((x) => x.needsReview).slice(0, 20).map((x) => ({ id: Number(x.id), title: String(x.title || '').slice(0, 40), why: String(x.doubtWhy || (x.needsReview && x.needsReview.why) || '').slice(0, 80), muted: _muted.has(Number(x.id)) })),
      quarantined: pts.filter((x) => x.quarantined).slice(0, 20).map((x) => ({ id: Number(x.id), title: String(x.title || '').slice(0, 40), why: String(x.quarantineWhy || '').slice(0, 80), muted: _muted.has(Number(x.id)) })),
      repairOpen: (deriveRepairLedger(pts).entries || []).filter((e) => e.state === 'open').slice(0, 10).map((e) => ({ oldId: Number(e.oldId), newId: Number(e.newId), kind: String(e.kind || '') })),
      insights: activeInsights(pts, 8).map((x) => ({ id: Number(x.id), claim: String(x.claim || x.title || '').slice(0, 80), status: String(x.status || 'proposed'), evidenceIds: x.evidenceIds || [], falsifier: String(x.falsifier || '').slice(0, 60), muted: _muted.has(Number(x.id)) })),
      candidates: { n: cands.length, promotable: cands.filter((c) => c.promotable).length },
      candidateList: cands.filter((c) => c.promotable).slice(0, 5).map((c) => ({ key: c.key, hint: c.hint, why: c.why, evidenceIds: c.evidenceIds || [] })),
      autoPending: pts.filter((x) => String(x.writer || '') === 'auto-extract').length,
      autoFail,
      // H234（T-P1-13）：自动写的卡列出来给人看/撤——回执不只一个数字
      autoCards: pts.filter((x) => String(x.writer || '') === 'auto-extract').slice(0, 12).map((x) => ({ id: Number(x.id), title: String(x.title || '').slice(0, 40), muted: _muted.has(Number(x.id)) })),
      muted: mutedIds.slice(0, 30),
      // H244（T-P1-02）：真删最近回执 + 未覆盖清单（只读、不落正文；没回执不等于没删）
      forget: await forgetReceipts(root, { sea: s, limit: 3 }),
    }
  } catch (e) { return { ok: false, error: String((e && e.message) || e) } }
}

/**
 * H244（T-P1-02）：读最近真删回执——只给 manifestId/id/时间/全清标记/未覆盖项，不读不返回任何正文。
 * 目录：<root>/../consciousness-forget/<manifestId>/receipt.json（forget-execute 默认落盘处）。
 */
export async function forgetPlan(root, { sea = 'main', id = 0 } = {}) {
  const n = Number(id)
  if (!Number.isFinite(n) || n <= 0) return { ok: false, error: 'id 不对' }
  try {
    const { spawnSync } = await import('node:child_process')
    const { dirname } = await import('node:path')
    const home = dirname(dirname(root))
    const script = fileURLToPath(new URL('../scripts/forget-execute.mjs', import.meta.url))
    const r = spawnSync(process.execPath, [script, '--home', home, '--id', String(n), '--sea', String(sea), '--json'], { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024, timeout: 30000 })
    let j = null; try { j = JSON.parse(r.stdout) } catch {}
    if (!j) return { ok: false, error: '真删计划没跑出结果：' + String(r.stderr || r.stdout || '').replace(/\s+/g, ' ').slice(0, 140) }
    const mid = String(j.manifestId || '')
    const confirm = String(j.confirm_expected || ('FORGET ' + mid))
    const blockers = (Array.isArray(j.blockers) ? j.blockers : []).map((b) => ({ code: String((b && b.code) || ''), detail: String((b && b.detail) || '').slice(0, 160), soft: !!(b && b.soft) }))
    return {
      ok: true, action: 'forget-plan', dryRun: true, id: n, sea: String(sea), manifestId: mid, confirmExpected: confirm,
      blockers, canApply: !!j.can_apply,
      hostUncovered: (Array.isArray(j.host_uncovered) ? j.host_uncovered : []).map((u) => ({ layer: String((u && u.layer) || 'host'), path: String((u && u.path) || '').slice(0, 80) })),
      command: 'node scripts/forget-execute.mjs --home "' + home + '" --id ' + n + ' --sea ' + sea + ' --apply --confirm "' + confirm + '"',
      note: '这是计划，不是删；DSH 运行中会被阻断（见 blockers）；停写后按 command 执行，删完跑 forget-audit --verify 与 forget-verify 才算数；宿主层 6 项永不在范围内。',
    }
  } catch (e) { return { ok: false, error: String((e && e.message) || e) } }
}

export async function forgetReceipts(root, { sea = null, limit = 5 } = {}) {
  const dir = join(root, '..', 'consciousness-forget')
  const list = []
  try {
    for (const name of readdirSync(dir)) {
      const p = join(dir, name, 'receipt.json')
      if (!existsSync(p)) continue
      try {
        const r = JSON.parse(readFileSync(p, 'utf8').replace(/^\uFEFF/, ''))
        if (!r || r.kind !== 'forget-receipt') continue
        if (sea && String(r.sea || 'main') !== String(sea)) continue
        const hu = (Array.isArray(r.host_uncovered) ? r.host_uncovered : []).map((u) => ({
          layer: String((u && u.layer) || 'host'), path: String((u && u.path) || '').slice(0, 80), reason: String((u && u.reason) || '').slice(0, 80),
        }))
        list.push({
          manifestId: String(r.manifestId || name).slice(0, 60), id: Number(r.id) || 0, sea: String(r.sea || 'main'),
          at: Number(r.generatedAt || r.at || 0), allClear: !!(r.verify && r.verify.all_clear === true),
          hostUncovered: hu, uncoveredN: Array.isArray(r.uncovered) ? r.uncovered.length : 0,
          sidecarsIncluded: !!(r.sidecars && r.sidecars.included),
        })
      } catch {}
    }
  } catch {}
  list.sort((a, b) => b.at - a.at)
  return { ok: true, total: list.length, items: list.slice(0, Math.max(0, Number(limit) || 0)), hostUncoveredN: 6, note: '只读回执；没回执不等于没删；删没删只认删完当次复扫 0 命中；宿主层 6 项永久未覆盖。' }
}

/** 卡动作：确认/存疑/批注/归档/删（down-to-earth，data.json 层；raw/备份/向量不删）。 */
export async function panelCardAction(root, { sea = 'main', id, action, note = '', alias = '', why = '', claim = '', falsifier = '', scope = '', evidenceIds = [] } = {}) {
  const s = seaOf(sea)
  const n = Number(id)
  const act = String(action || '').trim().toLowerCase()
  if (act !== 'propose-insight' && (!Number.isFinite(n) || n <= 0)) return { ok: false, error: 'id 不对' }
  if (!['confirm', 'doubt', 'annotate', 'wrong', 'archive', 'delete', 'mute', 'unmute', 'quarantine', 'release', 'propose-insight', 'forget-plan'].includes(act)) return { ok: false, error: '不认识的动作：' + act }
  // H262（R-P1-17/R-P1-21）：面板出真删计划（只跑 dry-run，不写数据根；apply 仍需停写后按命令二次确认）
  if (act === 'forget-plan') {
    try {
      const fp = await forgetPlan(root, { sea: s, id: n })
      await tryAudit('forget-plan', { sea: s, id: n, ok: !!fp.ok, manifestId: fp.manifestId || '', blockers: (fp.blockers || []).length })
      return fp
    } catch (e) { return { ok: false, error: String((e && e.message) || e) } }
  }
  // H146（C12a）「不对」一键：来源条上点这条不对 → 标存疑（needsReview/doubted）+ 记 why；不删卡、不改正文、不动旧说法。
  // 直接在 root 的 data.json 层做（和 archive/delete 同一条路，尊重传入 root，测试不会写 live）。
  // H254（R-P1-17）：沉淀候选「写成认识」——面板直接落一条我推的认识（claim/falsifier/evidenceIds）
  if (act === 'propose-insight') {
    try {
      const _claim = String(claim || '').trim().slice(0, 200)
      const _fals = String(falsifier || '').trim().slice(0, 200)
      const _scope = String(scope || '').trim().slice(0, 120)
      const _evIn = Array.isArray(evidenceIds) ? evidenceIds.map(Number).filter((x) => x > 0) : []
      if (_claim.length < 4) return { ok: false, error: '认识至少写 4 个字（claim）' }
      if (_fals.length < 4) return { ok: false, error: '得写清「怎么算错」（falsifier）才能落；先只是猜，不能当结论' }
      const p = join(layoutFor(root, s).evidence, 'data.json')
      if (!existsSync(p)) return { ok: false, error: '没有这个识海的数据' }
      const data = JSON.parse(readFileSync(p, 'utf8').replace(/^\uFEFF/, ''))
      const ev = _evIn.filter((x) => (data.points || []).some((q) => Number(q.id) === x && !q.dead))
      const id2 = Math.max(0, ...(data.points || []).map((q) => Number(q.id) || 0)) + 1
      const now = Date.now()
      const pt = makeInsight({ id: id2, claim: _claim, evidenceIds: ev, counterIds: [], falsifier: _fals, scope: _scope, now, note: '面板写的' })
      data.points = data.points || []
      data.points.push(pt)
      const dir = join(root, 'backups', s)
      let backup = null
      try {
        const { mkdirSync, copyFileSync } = await import('node:fs')
        mkdirSync(dir, { recursive: true }); backup = stampName() + '.json'; copyFileSync(p, join(dir, backup))
      } catch { backup = null }
      writeJsonAtomic(p, data)
      await tryAudit('insight-propose', { sea: s, id: id2, from: 'panel', evidence: ev.length, backup })
      return {
        ok: true, action: 'propose-insight', id: id2, backup,
        message: '记下一条认识 #' + id2 + '（我推的，不是原话）：' + _claim + (ev.length ? '（证据 ' + ev.map((x) => '#' + x).join('、') + '）' : ''),
        receipt: { layer: 'data.json', id: id2, action: 'propose-insight', backup: backup ? ('backups/' + s + '/' + backup) : null },
      }
    } catch (e) { return { ok: false, error: String((e && e.message) || e) } }
  }
  if (act === 'wrong') {
    // H214（T-P0-04）：live 路径走写锁 + 锁内重读，防"不对"的标记被并发自动写覆盖（2026-12-30 01:52 实测 #34 被覆盖）。
    const p = join(layoutFor(root, s).evidence, 'data.json')
    if (!existsSync(p)) return { ok: false, error: '没有这个识海的数据' }
    let _lock = null
    try {
      const { SEAS_DIR } = await import('./paths.js')
      const { lockSea } = await import('./store-js.js')
      const _norm = (x) => String(x).replace(/\\/g, '/').toLowerCase()
      if (_norm(join(SEAS_DIR, s, 'data.json')) === _norm(p)) {
        _lock = lockSea(s)
        if (!_lock || _lock.ok === false) return { ok: false, error: '这个识海正在被别的窗口写，等几秒再试。' }
      }
    } catch {}
    try {
      const data = JSON.parse(readFileSync(p, 'utf8').replace(/^\uFEFF/, ''))
      const pt = (data.points || []).find((x) => Number(x.id) === n)
      if (!pt) return { ok: false, error: '没有这条记忆 #' + n }
      const dir = join(root, 'backups', s)
      let backup = null
      try {
        const { mkdirSync, copyFileSync } = await import('node:fs')
        mkdirSync(dir, { recursive: true }); backup = stampName() + '.json'; copyFileSync(p, join(dir, backup))
      } catch { backup = null }
      pt.needsReview = true; pt.doubted = true; pt.doubtAt = Date.now(); pt.doubtWhy = String(why || note || '来源条：这条不对').slice(0, 120)
      writeJsonAtomic(p, data)
      await tryAudit('panel-card-action', { sea: s, action: 'wrong', id: n, ok: true, backup })
      return {
        ok: true, action: 'wrong', id: n, backup,
        message: '已标不对 #' + n + '（先不当定论；原话/旧值保留，可再改回）',
        receipt: { layer: 'data.json', id: n, action: 'wrong', backup: backup ? ('backups/' + s + '/' + backup) : null, raw: 'untouched', card: 'marked:needsReview', trueDelete: false, note: '标存疑（不再当定论）；不删除、不改正文。' },
      }
    } catch (e) { return { ok: false, error: String((e && e.message) || e) } }
    finally {
      try {
        if (_lock) { const { unlockSea } = await import('./store-js.js'); unlockSea(_lock) }
      } catch {}
    }
  }
  // H143（C11a）：「别再提/停提」——写本海 mute.json；注入/自动想起/检索都不再带它；原话与卡保留；可撤（unmute）。
  if (act === 'mute' || act === 'unmute') {
    try {
      const m = await import('./mute.js')
      const r = act === 'mute' ? m.muteCard(s, n, { note }) : m.unmuteCard(s, n)
      await tryAudit('panel-card-action', { sea: s, action: act, id: n, ok: !!r.ok })
      if (!r.ok) return r
      const ids = m.readMute(s).map((x) => x.id)
      return {
        ok: true, action: act, id: n, muted: ids,
        receipt: {
          layer: 'mute.json', id: n, action: act,
          raw: 'untouched', card: 'untouched',
          note: act === 'mute'
            ? '停提：不再注入/自动想起/被检索；原话与卡片保留、可撤。不是删除。'
            : '已恢复：可再次注入/检索。',
        },
        message: act === 'mute'
          ? '已停提 #' + n + '（不再注入/主动提/被检索；原话保留；可撤）'
          : '已恢复 #' + n,
      }
    } catch (e) { return { ok: false, error: String((e && e.message) || e) } }
  }
  // H228（R-P1-17）：面板隔离/放回——不删卡，写 quarantined；和工具那条口径一致
  if (act === 'quarantine' || act === 'release') {
    try {
      const p = join(layoutFor(root, s).evidence, 'data.json')
      if (!existsSync(p)) return { ok: false, error: '没有这个识海的数据' }
      const data = JSON.parse(readFileSync(p, 'utf8').replace(/^\uFEFF/, ''))
      const pt = (data.points || []).find((x) => Number(x.id) === n)
      if (!pt) return { ok: false, error: '没有这条记忆 #' + n }
      const dir = join(root, 'backups', s)
      let backup = null
      try {
        const { mkdirSync, copyFileSync } = await import('node:fs')
        mkdirSync(dir, { recursive: true }); backup = stampName() + '.json'; copyFileSync(p, join(dir, backup))
      } catch { backup = null }
      if (act === 'quarantine') { pt.quarantined = true; pt.quarantineAt = Date.now(); pt.quarantineWhy = String(why || note || '面板隔离').slice(0, 120); pt.quarantineBy = 'panel' }
      else { delete pt.quarantined; delete pt.quarantineAt; delete pt.quarantineWhy; delete pt.quarantineBy }
      writeJsonAtomic(p, data)
      await tryAudit('panel-card-action', { sea: s, action: act, id: n, ok: true, backup })
      return { ok: true, action: act, id: n, backup, message: act === 'quarantine' ? '已隔离 #' + n + '（不删、不进注入/检索/列表/导出，可放回）' : '已放回 #' + n, receipt: { layer: 'data.json', id: n, action: act, backup: backup ? ('backups/' + s + '/' + backup) : null, raw: 'untouched' } }
    } catch (e) { return { ok: false, error: String((e && e.message) || e) } }
  }
  // H230（R-P1-17 / T-P1-11）：面板「确认」直接在 data 层做——清待复核/怀疑/缺槽、写 verifiedAt、关修复账；
  // 不再转 annotateTool（它只清 needsReview、不清 doubted，而且走全局 SEAS_DIR，和传入 root 不一致）。
  if (act === 'confirm') {
    try {
      const p = join(layoutFor(root, s).evidence, 'data.json')
      if (!existsSync(p)) return { ok: false, error: '没有这个识海的数据' }
      const data = JSON.parse(readFileSync(p, 'utf8').replace(/^\uFEFF/, ''))
      const pt = (data.points || []).find((x) => Number(x.id) === n)
      if (!pt) return { ok: false, error: '没有这条记忆 #' + n }
      const dir = join(root, 'backups', s)
      let backup = null
      try {
        const { mkdirSync, copyFileSync } = await import('node:fs')
        mkdirSync(dir, { recursive: true }); backup = stampName() + '.json'; copyFileSync(p, join(dir, backup))
      } catch { backup = null }
      const now = Date.now()
      delete pt.needsReview; delete pt.doubted; delete pt.doubtWhy; delete pt.doubtAt
      delete pt.gaps; delete pt.missingAsk; delete pt.loop
      pt.confidence = 0.95; pt.verifiedAt = now; pt.reviewedAt = now
      const closedRepair = !!(pt.repair && typeof pt.repair === 'object')
      if (closedRepair) { pt.repair.status = 'verified'; pt.repair.closedBy = 'user'; pt.repair.closedAt = now }
      writeJsonAtomic(p, data)
      await tryAudit('panel-card-action', { sea: s, action: 'confirm', id: n, ok: true, backup, repairClosed: closedRepair })
      return {
        ok: true, action: 'confirm', id: n, backup,
        message: '已确认 #' + n + '（待复核/怀疑/缺槽清掉，写 verifiedAt' + (closedRepair ? '，修复账关账' : '') + '）',
        receipt: { layer: 'data.json', id: n, action: 'confirm', backup: backup ? ('backups/' + s + '/' + backup) : null, raw: 'untouched', repairClosed: closedRepair },
      }
    } catch (e) { return { ok: false, error: String((e && e.message) || e) } }
  }
  if (act === 'confirm' || act === 'doubt' || act === 'annotate') {
    try {
      const { annotateTool } = await import('./tools-evolve.js')
      if (act === 'doubt') {
        const { doubtTool } = await import('./tools-uncertain.js')
        const r = await doubtTool.execute({ id: n, why: String(why || '面板：这条存疑').slice(0, 120), sea: s }, {})
        await tryAudit('panel-card-action', { sea: s, action: 'doubt', id: n, ok: !!r.ok })
        return { ok: !!r.ok, action: 'doubt', id: n, message: r.log || '', result: r }
      }
      const r = await annotateTool.execute({ id: n, note: String(note || '').trim(), alias: String(alias || '').trim() || undefined, sea: s }, {})
      await tryAudit('panel-card-action', { sea: s, action: 'annotate', id: n, ok: !!r.ok })
      return { ok: !!r.ok, action: 'annotate', id: n, message: r.log || '', result: r }
    } catch (e) { return { ok: false, error: String((e && e.message) || e) } }
  }
  // archive / delete：只改 data.json（同旧 /consciousness/delete 口径）；先留备份，raw/向量不动。
  try {
    const p = join(layoutFor(root, s).evidence, 'data.json')
    if (!existsSync(p)) return { ok: false, error: '没有这个识海的数据' }
    const data = JSON.parse(readFileSync(p, 'utf8').replace(/^\uFEFF/, ''))
    const pt = (data.points || []).find((x) => Number(x.id) === n)
    if (!pt) return { ok: false, error: '没有这条记忆 #' + n }
    if (pt.dead) return { ok: true, action: act, id: n, already: true, message: '这条已经沉底。' }
    const dir = join(root, 'backups', s)
    let backup = null
    try {
      const { mkdirSync, copyFileSync } = await import('node:fs')
      mkdirSync(dir, { recursive: true })
      backup = stampName() + '.json'
      copyFileSync(p, join(dir, backup))
    } catch { backup = null }
    if (act === 'archive') {
      if (pt.archived) return { ok: true, action: 'archive', id: n, already: true, message: '已经归档。' }
      pt.archived = true; pt.archivedAt = Date.now()
    } else {
      pt.dead = true; pt.deadAt = Date.now()
      pt.x = Number(pt.x || 0) * 0.05; pt.y = Number(pt.y || 0) * 0.05; pt.z = Number(pt.z || 0) * 0.05
    }
    writeJsonAtomic(p, data)
    await tryAudit('panel-card-action', { sea: s, action: act, id: n, ok: true, backup })
    return {
      ok: true, action: act, id: n, backup,
      receipt: {
        layer: 'data.json', id: n, action: act, backup: backup ? ('backups/' + s + '/' + backup) : null,
        raw: 'untouched', vectors: 'untouched', trueDelete: false,
        note: act === 'delete' ? '只把 data.json 这条沉底；raw / 备份 / 向量未删；真删除未做，收据如实。' : '只把 data.json 这条标为归档；raw / 备份 / 向量未动。',
      },
      message: act === 'delete' ? '已沉底 #' + n + '（≠真删：raw/备份/向量未删；真删走离线 CLI）' : '已归档 #' + n,
    }
  } catch (e) { return { ok: false, error: String((e && e.message) || e) } }
}

/**
 * H146（C12a）面板「记忆来源条」：读上一轮 pick-log + 卡元信息 → 一行 + sources[]。
 * root 是面板数据根；pick-log 在 root/.dsh（与 live 同构）。
 */
export async function panelSourceBar(root, { sea = 'main', home = root } = {}) {
  const s = seaOf(sea)
  try {
    const { readLastPick, buildSourceBar } = await import('./source-bar.js')
    const pick = readLastPick({ home, sea: s })
    let points = []
    try {
      const p = join(layoutFor(root, s).evidence, 'data.json')
      if (existsSync(p)) points = (JSON.parse(readFileSync(p, 'utf8').replace(/^\uFEFF/, '')) || {}).points || []
    } catch {}
    const bar = buildSourceBar({ pick, points })
    return { ok: true, sea: s, used: pick ? pick.ids.length : 0, at: pick ? pick.at : 0, ap: pick ? pick.ap : '', apWhy: pick ? pick.apWhy : '', ...bar }
  } catch (e) { return { ok: false, error: String((e && e.message) || e) } }
}

/** 保存身份档（本人显式；走 fix-shitai 的 saveIdentity，未落盘时最小兼容）。 */
export async function panelSaveIdentity(root, { sea = 'main', patch = {}, basis = [], note = '' } = {}) {
  const s = seaOf(sea)
  // 身份写闸要求有依据；面板是「本人显式确认」，没有卡/原话时用这条本人确认作 basis（不伪造证据卡）。
  const b = Array.isArray(basis) && basis.length ? basis : ['面板：本人显式确认保存']
  const mod = await identityActions()
  if (mod && typeof mod.saveIdentity === 'function') {
    const r = await mod.saveIdentity({ root, sea: s, patch: patch || {}, basis: b, note: String(note || '') })
    await tryAudit('panel-identity-save', { sea: s, ok: !!r.ok })
    return r
  }
  try {
    const idp = join(layoutFor(root, s).identity, 'identity.json')
    const cur = readJson(idp, {}) || {}
    const next = { ...cur }
    const p = patch && typeof patch === 'object' ? patch : {}
    for (const k of ['name', 'aliases', 'relationship', 'address', 'boundaries', 'goals', 'projects']) {
      if (!(k in p)) continue
      if (['aliases', 'boundaries', 'goals', 'projects'].includes(k)) {
        const arr = Array.isArray(p[k]) ? p[k] : String(p[k] || '').split(/[,，\n]/)
        next[k] = arr.map((x) => String(x).trim()).filter(Boolean).slice(0, 50)
      } else next[k] = String(p[k] == null ? '' : p[k]).trim().slice(0, 200)
    }
    if (p.tone && typeof p.tone === 'object') next.tone = { ...(cur.tone || {}), ...p.tone }
    if ('address' in p) next.tone = { ...(next.tone || {}), address: String(p.address == null ? '' : p.address).trim().slice(0, 200) }
    if (!String(next.name || '').trim()) return { ok: false, error: '名字不能为空' }
    const before = { name: cur.name || '', relationship: cur.relationship || '', address: (cur.tone && cur.tone.address) || cur.address || '' }
    const after = { name: next.name || '', relationship: next.relationship || '', address: (next.tone && next.tone.address) || next.address || '' }
    const version = (Number(cur.version) || 1) + 1
    next.version = version
    next.updatedAt = new Date().toISOString()
    writeJsonAtomic(idp, next)
    try {
      const diff = {}
      for (const k of ['name', 'relationship', 'address']) if (String(before[k]) !== String(after[k])) diff[k] = { before: before[k], after: after[k] }
      const line = JSON.stringify({ version, at: next.updatedAt, basis: b, by: 'user', note: String(note || ''), diff, fallback: true }) + '\n'
      writeFileSync(join(layoutFor(root, s).identity, 'identity.jsonl'), line, { flag: 'a' })
    } catch {}
    await tryAudit('panel-identity-save', { sea: s, ok: true, fallback: true, version })
    return { ok: true, identity: next, version, fallback: true, errors: [] }
  } catch (e) { return { ok: false, error: String((e && e.message) || e) } }
}

/** 写一条自述（旧版保留；走 fix-shitai 的 writeSelf，未落盘时退 fusion-self.writeSelf）。 */
export async function panelSelfWrite(root, { sea = 'main', text = '', basis = [], source = 'panel' } = {}) {
  const s = seaOf(sea)
  const t = String(text == null ? '' : text).trim()
  if (!t) return { ok: false, error: '自述正文不能为空' }
  if (t.length > 200) return { ok: false, error: '自述太长（≤200 字）' }
  const mod = await identityActions()
  if (mod && typeof mod.writeSelf === 'function') {
    const r = await mod.writeSelf({ root, sea: s, text: t, basis: Array.isArray(basis) ? basis : [], source })
    await tryAudit('panel-self-write', { sea: s, ok: !!r.ok })
    return r
  }
  try {
    const r = writeSelfFile({ root, sea: s, text: t, basis: Array.isArray(basis) ? basis : [], source })
    await tryAudit('panel-self-write', { sea: s, ok: !!r.ok, fallback: true })
    return r
  } catch (e) { return { ok: false, error: String((e && e.message) || e) } }
}

/** 长身份：走 fix-shitai 的 evolveIdentity；没有该模块时明确说未接（不假装成功）。 */
export async function panelEvolveIdentity(root, { sea = 'main', patch = {}, basis = [], force = false, ctx = null } = {}) {
  const s = seaOf(sea)
  const mod = await identityActions()
  if (mod && typeof mod.evolveIdentity === 'function') {
    const r = await mod.evolveIdentity({ root, sea: s, ctx, selection: patch || {}, force: !!force })

    // 无宿主模型/样例不足时原样回 skipped，不假装长成；前端按 skipped 说明。
    if (!r || !r.ok) {
      return { ...(r || {}), ok: false, skipped: (r && r.skipped) || 'skipped', error: (r && r.error) || (r && r.skipped) || '未长成' }
    }
    await tryAudit('panel-identity-evolve', { sea: s, ok: !!r.ok })
    return r
  }
  return { ok: false, error: '长身份后端（fusion-identity-actions.evolveIdentity）尚未落盘；不假装成功。', pending: true }
}

/** 读租约/实例状态（只读；fix-shitai 的 leaseInfo，未落盘时本机心跳/锁最小实现）。 */
export async function panelLease(root, { sea = 'main' } = {}) {
  const s = seaOf(sea)
  const mod = await identityActions()
  if (mod && typeof mod.leaseInfo === 'function') {
    const r = await mod.leaseInfo({ root, sea: s })
    return { ...r, ok: r.ok !== false }
  }
  const hb = readSeaHeart(root, s, null)
  let lock = null
  try {
    const lp = join(layout(root).lock)
    if (existsSync(lp)) {
      const j = JSON.parse(readFileSync(lp, 'utf8'))
      lock = { state: j.state || 'unknown', held: !!j.pid, holder: j.pid || null, at: j.at || null }
    }
  } catch {}
  return {
    ok: true, mode: 'in-process', daemon: false, sea: s,
    leaseFile: null, lock, heartbeat: hb ? { at: hb.updated || null, mood: hb.mood || null } : null,
    note: '融合后不单开 daemon/provider，无独立租约；宿主模型开口，不另配 key。',
  }
}

/** 导出识胎包（fix-shitai 的 exportIdentity，未落盘时读当前海 7 件 + audit）。 */
export async function panelIdentityExport(root, { sea = 'main' } = {}) {
  const s = seaOf(sea)
  const mod = await identityActions()
  if (mod && typeof mod.exportIdentity === 'function') return mod.exportIdentity({ root, sea: s })
  try {
    const dir = layoutFor(root, s).identity
    const readJ = (f, d) => { try { return JSON.parse(readFileSync(join(dir, f), 'utf8').replace(/^\uFEFF/, '')) } catch { return d } }
    const readL = (f) => readJsonl(join(dir, f))
    return {
      ok: true, format: 'dsh-identity-export-v2', at: new Date().toISOString(), fallback: true,
      bundle: { identity: readJ('identity.json', null), identityHistory: readL('identity.jsonl'), persona: readJ('persona.json', null), self: readL('self.jsonl'), narrative: readL('narrative.jsonl'), episodes: readL('episodes.jsonl'), audit: [] },
    }
  } catch (e) { return { ok: false, error: String((e && e.message) || e) } }
}

/** 导入识胎包（fix-shitai 的 importIdentity；未落盘时明确未接，不半写）。 */
export async function panelIdentityImport(root, { sea = 'main', bundle = null, dryRun = false } = {}) {
  const s = seaOf(sea)
  const mod = await identityActions()
  if (mod && typeof mod.importIdentity === 'function') {
    const r = await mod.importIdentity({ root, sea: s, bundle: bundle || {}, dryRun: !!dryRun })
    await tryAudit('panel-identity-import', { sea: s, ok: !!r.ok, dryRun: !!dryRun })
    return r
  }
  return { ok: false, error: '导入后端（fusion-identity-actions.importIdentity）尚未落盘；不半写、不覆盖旧史。', pending: true }
}

/** 人格档原文（fix-shitai 的 personaInfo，未落盘时读 persona.json）。 */
export async function panelPersonaInfo(root, { sea = 'main' } = {}) {
  const s = seaOf(sea)
  const mod = await identityActions()
  if (mod && typeof mod.personaInfo === 'function') return mod.personaInfo({ root, sea: s })
  try {
    const p = join(layoutFor(root, s).identity, 'persona.json')
    const j = readJson(p, {}) || {}
    return { ok: true, text: String(j.text || ''), chars: String(j.text || '').length, updatedAt: j.updatedAt || null, source: j.source || null, basis: j.basis || null, file: p }
  } catch (e) { return { ok: false, error: String((e && e.message) || e), text: '', chars: 0 } }
}

/** 离线体检：优先 fix-conservation 的 runOfflineCheck；未落盘时只读汇总（不冒充实时通过）。 */
export async function panelOfflineCheck(root, { sea = 'main' } = {}) {
  const s = seaOf(sea)
  let mod = null
  try { mod = await import('./fusion-conservation.js') } catch {}
  if (mod && typeof mod.runOfflineCheck === 'function') {
    const r = await mod.runOfflineCheck(root, s)
    return { ok: true, sea: s, ...r }
  }
  let summary = null
  try { summary = conservationSummary(root, s) } catch {}
  let recent = []
  try { recent = readConservationLedger(root, s).slice(-20) } catch {}
  return {
    ok: true, sea: s, asOf: new Date().toISOString(), runtime: summary && summary.total ? 'ledger_only' : 'not_connected',
    ledger: { total: summary ? summary.total : 0, byKind: summary ? summary.byKind || null : null, recent: recent.map((r) => ({ at: r.at, kind: r.kind, tier: r.tier, verdict: r.verdict, code: r.code })) },
    alarms: { total: 0, recent: [] }, thresholds: null,
    offline: { judgeBox: true, tests: ['conservation-mem.mjs', 'conservation-emo.mjs'], lastRun: null, note: '离线判据就绪；这不等于运行态每轮通过。' },
  }
}

/** 统一自传（含 identity + 来源）：fix-shitai 的 buildAutobiographyFull；未落盘时本地拼接。 */
export async function panelAutobiographyFull(root, { sea = 'main' } = {}) {
  const s = seaOf(sea)
  const mod = await identityActions()
  if (mod && typeof mod.buildAutobiographyFull === 'function') {
    const r = await mod.buildAutobiographyFull({ root, sea: s })
    return { ok: r.ok !== false, ...r, sea: s, label: '自动拼接版', manualLabel: '人工精选版：未写' }
  }
  const a = buildAutobiography(root, s)
  return { ok: true, ...a, sea: s, fallback: true }
}
