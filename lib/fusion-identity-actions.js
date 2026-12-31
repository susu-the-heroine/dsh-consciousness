/**
 * 识海更新 · 识胎身份动作 + 自动写者（2026-12-28 全修）
 * =====================================================
 * 给面板/工具/runner 共用的身份写动作：
 *   - saveIdentity / writeSelf / evolveIdentity / importIdentity / exportIdentity
 *   - personaInfo / leaseInfo / identityView / buildAutobiographyFull
 *   - 自动写者：selfwriter / identitywriter / personawriter / distiller / compactor
 *
 * 边界：
 *   - 只写显式传入的 root（测试用临时根；不读 CONSCIOUSNESS_HOME、不碰 live）。
 *   - 身份核心字段直改只允许 actor='user' 或人批提案；自动写只改 tone.style，goals/projects 走提案。
 *   - 写前走 fusion-conservation.hardGate（若 fix-conservation 后续加了 guardIdentityWrite 则优先用它），
 *     写后落 identity/audit.jsonl + 每海 conservation ledger。
 *   - 自动写者借宿主模型（ctx.get('llm') + agentDefaultModel.currentSelection()）；无模型/超时/坏 JSON
 *     一律 skip 降级，不清 pending、不写半条、不崩。
 *   - 每海独立：root + sea 走 layoutFor；不跨海读写。
 */
import { createHash } from 'node:crypto'
import { copyFileSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import {
  resolveRoot, layoutFor, ensureLayout, ensureSea, readJson, writeJsonAtomic, readJsonl, appendJsonl,
  loadIdentity, isSafeSeaName, coreDiff, lockState,
} from './fusion-root.js'
import * as conservation from './fusion-conservation.js'
import * as writegate from './fusion-writegate.js'
import { createProposal } from './fusion-proposals.js'
import { writeSelf as writeSelfCore } from './fusion-self.js'
import { identityLockStatus, lifePaths } from './fusion-life.js'
import { sleepConsolidateTick } from './consolidate.js'

export const AUTOBIOGRAPHY_VERSION = 2

const s = (v) => (v == null ? '' : String(v)).trim()
const nowIso = (now) => (now instanceof Date ? now.toISOString() : (now != null ? String(now) : new Date().toISOString()))
const msOf = (v) => {
  if (v instanceof Date) return v.getTime()
  if (typeof v === 'number' && Number.isFinite(v)) return v
  const t = Date.parse(String(v || ''))
  return Number.isFinite(t) ? t : NaN
}
const clip = (t, n = 400) => [...String(t == null ? '' : t)].slice(0, n).join('')
const cleanOne = (t, n = 400) => clip(String(t == null ? '' : t).replace(/\s+/g, ' ').trim(), n)
const hash = (t) => createHash('sha256').update(String(t || '')).digest('hex').slice(0, 16)

function checked(root, sea) {
  // 显式 root 优先（测试/临时根）；不传才走 resolveRoot()（生产新根）。
  const base = root ? String(root) : resolveRoot()
  const seaName = String(sea == null || sea === '' ? 'main' : sea)
  if (!isSafeSeaName(seaName)) return { ok: false, error: '非法海名：' + seaName }
  return { ok: true, root: base, sea: seaName, layout: layoutFor(base, seaName) }
}

function auditRow(root, sea, kind, data = {}) {
  try {
    const l = layoutFor(root, sea)
    mkdirSync(l.identity, { recursive: true })
    appendJsonl(join(l.identity, 'audit.jsonl'), { at: new Date().toISOString(), kind, sea, ...data })
    return true
  } catch { return false }
}

async function gateIdentity({ root, sea, before, after, actor = 'user', source = 'panel', proposal = null, op = 'update', basis = [] } = {}) {
  const args = {
    op, actor, source, proposal,
    before: before || {},
    after: after || {},
  }
  try {
    const bId = (before && before.identity) || {}
    const aId = (after && after.identity) || {}
    const coreChanged = coreDiff(bId, aId).length > 0
    const tone = (x) => ({ address: x?.tone?.address ?? x?.address ?? null, style: x?.tone?.style ?? null })
    const tb = tone(bId); const ta = tone(aId)
    const nonStyleToneChanged = JSON.stringify(tb.address) !== JSON.stringify(ta.address) || JSON.stringify(bId?.tone?.bannedWords ?? null) !== JSON.stringify(aId?.tone?.bannedWords ?? null) || JSON.stringify(bId?.tone?.catchphrases ?? null) !== JSON.stringify(aId?.tone?.catchphrases ?? null)
    const onlyStyleGrowth = actor !== 'user' && actor !== 'proposal' && !coreChanged && !nonStyleToneChanged
    // 成长层（只动 tone.style）：hardGate 明确放行；核心字段/称呼变更走 guardIdentityWrite（若已提供）或 hardGate。
    if (!onlyStyleGrowth && typeof writegate.guardIdentityWrite === 'function') {
      try {
        const approved = actor === 'proposal' && proposal && proposal.approvedByUser === true
        const g = await Promise.resolve(writegate.guardIdentityWrite({
          before: bId, after: aId, actor, approvedByUser: actor === 'user' || approved, root, sea, basis,
        }))
        if (g && typeof g.ok === 'boolean') {
          if (g.ok) return { verdict: 'ok', code: 'guard-ok', detail: '', tier: 'gate' }
          return { verdict: 'block', code: g.code || 'identity-protected', detail: (g.reasons && g.reasons.join('；')) || '身份写闸拒绝', tier: 'gate' }
        }
      } catch {}
    }
    if (typeof conservation.hardGate === 'function') return conservation.hardGate(args)
  } catch (e) {
    // 门禁自身异常时不放行身份核心写入；只允许纯生长层（tone.style）继续走调用方逻辑
    return { verdict: 'block', code: 'gate-error', detail: String((e && e.message) || e), tier: 'gate' }
  }
  return { verdict: 'ok', code: 'ok', detail: '', tier: 'gate' }
}

function ledger(root, sea, entry = {}) {
  try {
    if (typeof conservation.appendConservationLedger !== 'function') return null
    return conservation.appendConservationLedger(root, { sea, ...entry })
  } catch { return null }
}

function pendingSelfDue(root, sea) {
  try {
    const p = lifePaths(root, sea)
    if (!p) return false
    return readJsonl(p.pending).some((r) => r && r.kind === 'self-due')
  } catch { return false }
}

/* ---------------------------------------------------------------------------
 * 身份 patch 归一化：address 一律进 tone.address；style 兼容顶层；数组归一
 * ------------------------------------------------------------------------- */
function arrOf(v, { split = false } = {}) {
  if (Array.isArray(v)) return v.map((x) => s(x)).filter(Boolean)
  if (typeof v === 'string') {
    const t = v.trim()
    if (!t) return []
    return split ? t.split(/[\n,，]/).map((x) => x.trim()).filter(Boolean) : [t]
  }
  return []
}

export function normalizeIdentityPatch(patch = {}) {
  const p = patch && typeof patch === 'object' ? patch : {}
  const out = {}
  const ignored = []
  const allow = ['name', 'aliases', 'relationship', 'address', 'tone', 'style', 'boundaries', 'goals', 'projects']
  for (const k of Object.keys(p)) if (!allow.includes(k)) ignored.push(k)
  if ('name' in p) out.name = s(p.name)
  if ('relationship' in p) out.relationship = s(p.relationship)
  if ('aliases' in p) out.aliases = arrOf(p.aliases, { split: true })
  if ('boundaries' in p) out.boundaries = arrOf(p.boundaries, { split: true })
  if ('goals' in p) out.goals = arrOf(p.goals, { split: true })
  if ('projects' in p) out.projects = arrOf(p.projects, { split: true })
  const tone = {}
  const rawTone = p.tone && typeof p.tone === 'object' ? p.tone : null
  const addr = ('address' in p) ? s(p.address) : (rawTone && 'address' in rawTone ? s(rawTone.address) : undefined)
  if (addr !== undefined) tone.address = addr
  const style = ('style' in p) ? s(p.style) : (rawTone && 'style' in rawTone ? s(rawTone.style) : undefined)
  if (style !== undefined) tone.style = style
  if (Object.keys(tone).length) out.tone = tone
  // 兼容 tone 里的其他键（bannedWords/catchphrases）只在显式传时保留
  if (rawTone) {
    for (const k of ['bannedWords', 'catchphrases']) {
      if (k in rawTone) {
        out.tone = out.tone || {}
        out.tone[k] = arrOf(rawTone[k], { split: false })
      }
    }
  }
  return { patch: out, ignored }
}

function mergeIdentity(prev = {}, patch = {}) {
  const next = { ...(prev && typeof prev === 'object' ? prev : {}) }
  for (const [k, v] of Object.entries(patch || {})) {
    if (k === 'tone') {
      next.tone = { ...(next.tone && typeof next.tone === 'object' ? next.tone : {}), ...(v && typeof v === 'object' ? v : {}) }
      // 称呼统一放 tone.address；保留旧 tone 的其他键
      if ('address' in (v || {})) delete next.address
    } else {
      next[k] = v
    }
  }
  // 旧数据里可能顶层 address 与 tone.address 并存：tone.address 为准，清掉顶层重复
  if (next.tone && typeof next.tone === 'object' && 'address' in next.tone) delete next.address
  return next
}

function identityChangedFields(prev = {}, next = {}) {
  const keys = ['name', 'aliases', 'relationship', 'address', 'boundaries', 'goals', 'projects']
  const out = []
  for (const k of keys) if (JSON.stringify(prev?.[k] ?? null) !== JSON.stringify(next?.[k] ?? null)) out.push(k)
  for (const k of ['address', 'style', 'bannedWords', 'catchphrases']) {
    if (JSON.stringify(prev?.tone?.[k] ?? null) !== JSON.stringify(next?.tone?.[k] ?? null)) out.push('tone.' + k)
  }
  return out
}

/* ---------------------------------------------------------------------------
 * 身份保存（面板/本人；自动写者只允许 tone.style）
 * ------------------------------------------------------------------------- */
export async function saveIdentity({
  root = null, sea = 'main', patch = {}, basis = [], note = '', actor = 'user', source = 'panel', now = null,
} = {}) {
  const c = checked(root, sea)
  if (!c.ok) return { ok: false, errors: [c.error] }
  const { root: r, sea: se, layout: l } = c
  try {
    ensureLayout(r)
    const prev = readJson(join(l.identity, 'identity.json'), null)
    if (!prev || typeof prev !== 'object') return { ok: false, errors: ['identity.json 缺失，先迁移/初始化'] }
    const norm = normalizeIdentityPatch(patch)
    const next = mergeIdentity(prev, norm.patch)
    const changed = identityChangedFields(prev, next)
    if (!changed.length) return { ok: true, unchanged: true, identity: prev, version: prev.version ?? null, changed: [], ignored: norm.ignored }
    const at = nowIso(now)
    next.version = Number(prev.version || 0) + 1
    next.updatedAt = at
    next.updatedBy = actor
    const b = Array.isArray(basis) ? basis.map((x) => (typeof x === 'string' ? x : JSON.stringify(x))).filter(Boolean) : (basis ? [String(basis)] : [])
    const gate = await gateIdentity({
      root: r, sea: se, actor, source, op: 'identity-update', basis: b,
      before: { identity: prev }, after: { identity: next, identityBasis: b },
    })
    if (gate && gate.verdict === 'block') {
      ledger(r, se, { kind: 'id', tier: 'gate', verdict: 'block', code: gate.code || 'identity-blocked', metrics: { changed, actor, source }, evidenceRefs: b })
      auditRow(r, se, 'identity-blocked', { actor, source, changed, code: gate.code, detail: clip(gate.detail, 200) })
      return { ok: false, errors: [gate.detail || gate.code || 'identity blocked'], gate, changed }
    }
    writeJsonAtomic(join(l.identity, 'identity.json'), next)
    const hist = {
      version: next.version, at, basis: b, diff: norm.patch, by: actor, source, changed, note: note ? s(note).slice(0, 200) : undefined,
    }
    appendJsonl(join(l.identity, 'identity.jsonl'), hist)
    ledger(r, se, {
      kind: 'id', tier: 'gate', verdict: 'ok', code: gate?.code || 'identity-save',
      metrics: { changed, version: next.version, actor, source }, evidenceRefs: b,
    })
    ledger(r, se, {
      kind: 'id', tier: 'audit', verdict: 'ok', code: 'identity-save',
      metrics: { changed, version: next.version, actor, source }, evidenceRefs: b,
    })
    auditRow(r, se, 'identity-save', { actor, source, version: next.version, changed, basis: b, note: note ? s(note).slice(0, 200) : undefined })
    return { ok: true, identity: next, version: next.version, changed, gate, ignored: norm.ignored, auditLogged: true }
  } catch (e) {
    return { ok: false, errors: [String((e && e.message) || e)] }
  }
}

/* ---------------------------------------------------------------------------
 * 自述写入（委托 fusion-self.writeSelf；gate/audit/ledger 在 writeSelf 里）
 * ------------------------------------------------------------------------- */
export async function writeSelf({
  root = null, sea = 'main', text = '', basis = [], source = 'panel', title = '', cardId = null, now = null,
} = {}) {
  const c = checked(root, sea)
  if (!c.ok) return { ok: false, error: c.error, errors: [c.error] }
  try {
    ensureLayout(c.root)
    const r = writeSelfCore({ root: c.root, sea: c.sea, text, basis, source, title, cardId, now })
    if (!r || !r.ok) return { ok: false, error: (r && r.error) || 'self write failed', errors: [(r && r.error) || 'self write failed'], blocked: !!(r && r.blocked) }
    return { ...r, ok: true }
  } catch (e) {
    return { ok: false, error: String((e && e.message) || e), errors: [String((e && e.message) || e)] }
  }
}

/* ---------------------------------------------------------------------------
 * 自传（与旧版 0.3.x autobiography.mjs 对齐：identity + 全部现行 self + narrative + 来源）
 * ------------------------------------------------------------------------- */
function autobiographyText({ identity, selfs, narrative, now }) {
  const id = identity && typeof identity === 'object' ? identity : {}
  const tone = id.tone && typeof id.tone === 'object' ? id.tone : {}
  const boundaries = Array.isArray(id.boundaries) ? id.boundaries : []
  const activeSelfs = (selfs || []).filter((x) => x && x.superseded !== true)
  const narr = (narrative || []).filter((x) => x && (x.text || x.content) && !x.archived && !x.dead)
  const lines = []
  lines.push(`# ${cleanOne(id.name || '识胎', 80)}自传`, '')
  lines.push(`生成：${nowIso(now)}。只从 identity、self、叙事节点生成；没有来源的话不写。`)
  lines.push(`来源数：self ${activeSelfs.length} 条，叙事 ${narr.length} 条。`, '')
  lines.push('## 我是谁')
  const idLines = [
    `- 名字：${cleanOne(id.name || '未命名', 80)}`,
    id.relationship ? `- 关系：${cleanOne(id.relationship, 200)}` : '',
    tone.address ? `- 称呼：${cleanOne(tone.address, 80)}` : (id.address ? `- 称呼：${cleanOne(id.address, 80)}` : ''),
    tone.style ? `- 说话：${cleanOne(tone.style, 300)}` : '',
    (Array.isArray(id.goals) && id.goals.length) ? `- 还没做完：${id.goals.map((x) => cleanOne(x, 120)).join('；')}` : '',
    (Array.isArray(id.projects) && id.projects.length) ? `- 项目：${id.projects.map((x) => cleanOne(x, 120)).join('；')}` : '',
    boundaries.length ? `- 边界：\n${boundaries.map((x) => `  - ${cleanOne(typeof x === 'string' ? x : (x && (x.text || x.what || x.title)), 300)}`).join('\n')}` : '',
    '',
    '来源：identity.json',
  ].filter((x) => x !== '')
  lines.push(...idLines, '', '## 我现在怎么看我')
  if (!activeSelfs.length) lines.push('还没有自述。不是空白，是还没写。')
  else {
    for (const x of activeSelfs) {
      const basis = (Array.isArray(x.basis) ? x.basis : []).map((b) => cleanOne(typeof b === 'string' ? b : JSON.stringify(b), 80)).filter(Boolean).join('、') || '无'
      lines.push(`- ${cleanOne(x.text || x.content, 160)}`, `  来源：self:${cleanOne(x.id || '', 80)} @${cleanOne(x.selfAt || x.at || '', 40)}；依据：${basis}`)
    }
  }
  lines.push('', '## 我记得的事')
  if (!narr.length) lines.push('还没有叙事节点。自传不能从 raw 对话摘要拼，等识海的节点导进来。')
  else {
    const sorted = narr.slice().sort((a, b) => String(a.at || a.createdAt || '').localeCompare(String(b.at || b.createdAt || '')))
    for (const m of sorted) {
      const title = cleanOne(m.title || (m.text || '').split('\n')[0], 120)
      const body = cleanOne(m.text || m.content, 600)
      const bits = [
        m.herFelt ? `  - 我当时想：${cleanOne(m.herFelt, 200)}` : '',
        m.herWanted ? `  - 我当时想要：${cleanOne(m.herWanted, 200)}` : '',
        m.herDid ? `  - 我实际做了：${cleanOne(m.herDid, 200)}` : '',
        m.herRegret ? `  - 后来后悔：${cleanOne(m.herRegret, 200)}` : '',
      ].filter(Boolean).join('\n')
      lines.push(`### ${title || '未命名'}`, body, ...(bits ? [bits] : []), `来源：memory:${cleanOne(m.id || '', 80)} @${cleanOne(m.at || m.createdAt || '', 40)}`, '')
    }
  }
  return { text: lines.join('\n').replace(/\n{3,}/g, '\n\n').trim(), selfCount: activeSelfs.length, narrativeCount: narr.length }
}

export function buildAutobiographyFull({ root = null, sea = 'main', now = null } = {}) {
  const c = checked(root, sea)
  if (!c.ok) return { ok: false, error: c.error, text: '', chars: 0, lines: 0, errors: [c.error] }
  try {
    const id = loadIdentity(c.root, c.sea)
    const narr = readJsonl(join(c.layout.identity, 'narrative.jsonl'))
    const built = autobiographyText({ identity: id.identity || {}, selfs: id.selfs || [], narrative: narr, now })
    return {
      ok: true,
      version: AUTOBIOGRAPHY_VERSION,
      text: built.text,
      chars: built.text.length,
      lines: built.text ? built.text.split(/\r?\n/).length : 0,
      selfCount: built.selfCount,
      narrativeCount: built.narrativeCount,
      source: { identity: id.identity ? 1 : 0, self: built.selfCount, narrative: built.narrativeCount, engine: 'fusion-identity-actions/autobiography-v2' },
      identity: id.identity || null,
      generatedAt: nowIso(now),
    }
  } catch (e) {
    return { ok: false, error: String((e && e.message) || e), text: '', chars: 0, lines: 0, errors: [String((e && e.message) || e)] }
  }
}
export const buildAutobiography = buildAutobiographyFull
export const buildAutobiographyV2 = buildAutobiographyFull

/* ---------------------------------------------------------------------------
 * 人格档 / 租约 / 只读快照
 * ------------------------------------------------------------------------- */
export function personaInfo({ root = null, sea = 'main' } = {}) {
  const c = checked(root, sea)
  if (!c.ok) return { ok: false, error: c.error }
  try {
    const p = readJson(join(c.layout.identity, 'persona.json'), null)
    if (!p || typeof p !== 'object') return { ok: false, error: 'persona.json 缺失', text: '', chars: 0 }
    const text = s(p.text || p.content || p.summary)
    return {
      ok: true, text, chars: text.length, updatedAt: p.updatedAt || null, basis: Array.isArray(p.basis) ? p.basis : [],
      source: p.source || null, hash: p.hash || hash(text), file: 'identity/persona.json', sea: c.sea,
    }
  } catch (e) { return { ok: false, error: String((e && e.message) || e), text: '', chars: 0 } }
}

export function leaseInfo({ root = null, sea = 'main' } = {}) {
  const c = checked(root, sea)
  if (!c.ok) return { ok: false, error: c.error }
  try {
    const st = lockState(c.root)
    let hb = null
    try {
      const p = lifePaths(c.root, c.sea)
      if (p) { const rows = readJsonl(p.heartbeat); hb = rows.length ? rows[rows.length - 1] : null }
    } catch {}
    let il = null
    try { il = identityLockStatus(c.root, c.sea) } catch {}
    return {
      ok: true, sea: c.sea, mode: 'in-process', daemon: false, provider: false, keyRequired: false,
      lock: {
        state: st.held ? 'held' : (st.stale ? 'stale' : 'free'), held: !!st.held,
        holder: st.lock ? { pid: st.lock.pid ?? null, clientId: st.lock.clientId ?? null, at: st.lock.at ?? null } : null,
        file: 'ops/write-lock.json',
      },
      heartbeat: hb ? { at: hb.at || null, sea: hb.sea || c.sea, identityVersion: hb.identityVersion ?? null, selfId: hb.selfId ?? null, dueSelf: !!hb.dueSelf } : null,
      identityVersion: il && il.identityVersion != null ? il.identityVersion : null,
      identityLock: il ? { locked: !!il.locked, drift: !!il.drift, reason: il.reason || '', version: il.identityVersion ?? null, heartbeatVersion: il.heartbeatVersion ?? null } : null,
      note: '融合后无独立 daemon/provider/租约；写锁为数据根内本地锁，心跳在 state/identity-life/。',
    }
  } catch (e) { return { ok: false, error: String((e && e.message) || e) } }
}

export function identityView({ root = null, sea = 'main' } = {}) {
  const c = checked(root, sea)
  if (!c.ok) return { ok: false, error: c.error }
  try {
    const id = loadIdentity(c.root, c.sea)
    const p = personaInfo({ root: c.root, sea: c.sea })
    const auto = buildAutobiographyFull({ root: c.root, sea: c.sea })
    const lease = leaseInfo({ root: c.root, sea: c.sea })
    return {
      ok: true, sea: c.sea, at: new Date().toISOString(),
      identity: id.identity || null, history: (id.history || []).slice(-20).reverse(),
      self: { count: (id.selfs || []).length, active: id.activeSelf || null, recent: (id.selfs || []).slice(-12).reverse() },
      persona: p, autobiography: { chars: auto.chars, lines: auto.lines, self: auto.selfCount, narrative: auto.narrativeCount }, lease,
    }
  } catch (e) { return { ok: false, error: String((e && e.message) || e) } }
}

/* ---------------------------------------------------------------------------
 * 导入 / 导出（白名单；不碰 key/lease/provider/private-seed/private-home/public-A）
 * ------------------------------------------------------------------------- */
export function exportIdentity({ root = null, sea = 'main', includeEpisodes = true } = {}) {
  const c = checked(root, sea)
  if (!c.ok) return { ok: false, error: c.error }
  try {
    const id = loadIdentity(c.root, c.sea)
    const j = (f) => readJsonl(join(c.layout.identity, f))
    const bundle = {
      identity: id.identity || null,
      identityHistory: id.history || [],
      persona: readJson(join(c.layout.identity, 'persona.json'), null),
      self: id.selfs || [],
      narrative: j('narrative.jsonl'),
      audit: j('audit.jsonl'),
      ...(includeEpisodes ? { episodes: j('episodes.jsonl') } : {}),
    }
    return {
      ok: true, format: 'dsh-identity-export-v2', at: new Date().toISOString(), sea: c.sea,
      bundle,
      counts: {
        identity: bundle.identity ? 1 : 0, identityHistory: bundle.identityHistory.length, persona: bundle.persona ? 1 : 0,
        self: bundle.self.length, narrative: bundle.narrative.length, audit: bundle.audit.length,
        episodes: includeEpisodes ? (bundle.episodes || []).length : 0,
      },
      note: '只导身份命名空间；不含 key/token/lease/provider/private-seed/private-home/public-A。',
    }
  } catch (e) { return { ok: false, error: String((e && e.message) || e) } }
}

function rowsKey(rows, kind) {
  const keys = new Set()
  for (const r of rows || []) {
    if (!r || typeof r !== 'object') continue
    if (kind === 'self') keys.add(r.id ? 'id:' + r.id : 'tx:' + cleanOne(r.text, 80) + '|' + (r.selfAt || r.at || ''))
    else if (kind === 'episodes') keys.add(r.epId ? 'id:' + r.epId : (r.id ? 'id:' + r.id : 'tx:' + (r.role || '') + '|' + (r.at || '') + '|' + cleanOne(r.text || r.legacyText || r.preview, 80)))
    else keys.add(r.id ? 'id:' + r.id : 'tx:' + (r.at || '') + '|' + cleanOne(r.title, 60) + '|' + cleanOne(r.text || r.content, 80))
  }
  return keys
}

export async function importIdentity({ root = null, sea = 'main', bundle = null, dryRun = false, now = null } = {}) {
  const c = checked(root, sea)
  if (!c.ok) return { ok: false, error: c.error, errors: [c.error] }
  try {
    ensureLayout(c.root)
    const b = bundle && typeof bundle === 'object' && bundle.bundle && typeof bundle.bundle === 'object' ? bundle.bundle : (bundle || {})
    const errors = []
    const applied = { identity: false, identityHistory: 0, self: 0, episodes: 0, persona: false, narrative: 0, audit: 0 }
    // 1) 身份（走 saveIdentity 同级 gate；address→tone.address）
    if (b.identity && typeof b.identity === 'object') {
      const patch = {}
      for (const k of ['name', 'aliases', 'relationship', 'boundaries', 'goals', 'projects', 'address']) if (k in b.identity) patch[k] = b.identity[k]
      if (b.identity.tone && typeof b.identity.tone === 'object') patch.tone = b.identity.tone
      if (dryRun) {
        const prev = readJson(join(c.layout.identity, 'identity.json'), null)
        applied.identity = !!prev && identityChangedFields(prev, mergeIdentity(prev, normalizeIdentityPatch(patch).patch)).length > 0
      } else {
        const r = await saveIdentity({ root: c.root, sea: c.sea, patch, basis: ['import'], note: 'import', actor: 'user', source: 'import', now })
        if (r.ok) applied.identity = !r.unchanged
        else errors.push(...(r.errors || ['identity import failed']))
      }
    }
    // 2) 历史（只补缺）
    if (Array.isArray(b.identityHistory) && b.identityHistory.length) {
      const p = join(c.layout.identity, 'identity.jsonl')
      const existing = readJsonl(p)
      const seen = new Set(existing.map((x) => `${x.version ?? ''}|${x.at ?? ''}`))
      for (const row of b.identityHistory) {
        if (!row || typeof row !== 'object') continue
        const k = `${row.version ?? ''}|${row.at ?? ''}`
        if (seen.has(k)) continue
        seen.add(k); applied.identityHistory++
        if (!dryRun) appendJsonl(p, row)
      }
    }
    // 3) self（幂等；走 writeSelf 单一落盘口）
    if (Array.isArray(b.self) && b.self.length) {
      const existing = readJsonl(join(c.layout.identity, 'self.jsonl'))
      const seen = rowsKey(existing, 'self')
      for (const row of b.self) {
        if (!row || typeof row !== 'object') continue
        const text = s(row.text || row.content)
        if (!text) continue
        const k = row.id ? 'id:' + row.id : 'tx:' + cleanOne(text, 80) + '|' + (row.selfAt || row.at || '')
        if (seen.has(k)) continue
        seen.add(k); applied.self++
        if (dryRun) continue
        const w = writeSelfCore({
          root: c.root, sea: c.sea, text, id: row.id, selfAt: row.selfAt || row.at || undefined,
          basis: Array.isArray(row.basis) ? row.basis : ['import'], source: 'import', title: row.title || '',
          supersede: row.superseded === true ? false : true, dedupe: false,
        })
        if (!w || !w.ok) { errors.push('self import: ' + ((w && w.error) || 'failed')); applied.self-- }
      }
    }
    // 4) narrative（幂等追加）
    if (Array.isArray(b.narrative) && b.narrative.length) {
      const p = join(c.layout.identity, 'narrative.jsonl')
      const existing = readJsonl(p)
      const seen = rowsKey(existing, 'narrative')
      for (const row of b.narrative) {
        if (!row || typeof row !== 'object') continue
        const k = row.id ? 'id:' + row.id : 'tx:' + (row.at || '') + '|' + cleanOne(row.title, 60) + '|' + cleanOne(row.text || row.content, 80)
        if (seen.has(k)) continue
        seen.add(k); applied.narrative++
        if (!dryRun) appendJsonl(p, { ...row, source: row.source || 'import' })
      }
    }
    // 5) episodes（幂等追加）
    if (Array.isArray(b.episodes) && b.episodes.length) {
      const p = join(c.layout.identity, 'episodes.jsonl')
      const existing = readJsonl(p)
      const seen = rowsKey(existing, 'episodes')
      for (const row of b.episodes) {
        if (!row || typeof row !== 'object') continue
        const k = row.epId ? 'id:' + row.epId : (row.id ? 'id:' + row.id : 'tx:' + (row.role || '') + '|' + (row.at || '') + '|' + cleanOne(row.text || row.legacyText || row.preview, 80))
        if (seen.has(k)) continue
        seen.add(k); applied.episodes++
        if (!dryRun) appendJsonl(p, row)
      }
    }
    // 6) persona（有实质变化才写；保留 .bak）
    if (b.persona && typeof b.persona === 'object' && s(b.persona.text || b.persona.content)) {
      const p = join(c.layout.identity, 'persona.json')
      const old = readJson(p, null)
      const text = s(b.persona.text || b.persona.content)
      if (!old || s(old.text) !== text) {
        applied.persona = true
        if (!dryRun) {
          if (existsSync(p)) { try { copyFileSync(p, p + '.bak') } catch {} }
          writeJsonAtomic(p, {
            text, updatedAt: b.persona.updatedAt || nowIso(now), basis: Array.isArray(b.persona.basis) ? b.persona.basis : ['import'],
            source: 'import', hash: hash(text),
          })
          auditRow(c.root, c.sea, 'persona-import', { chars: text.length })
          ledger(c.root, c.sea, { kind: 'id', tier: 'audit', verdict: 'ok', code: 'persona-import', metrics: { chars: text.length } })
        }
      }
    }
    // 7) audit（只补缺）
    if (Array.isArray(b.audit) && b.audit.length) {
      const p = join(c.layout.identity, 'audit.jsonl')
      const existing = readJsonl(p)
      const seen = new Set(existing.map((x) => JSON.stringify(x).slice(0, 160)))
      for (const row of b.audit) {
        if (!row || typeof row !== 'object') continue
        const k = JSON.stringify(row).slice(0, 160)
        if (seen.has(k)) continue
        seen.add(k); applied.audit++
        if (!dryRun) appendJsonl(p, row)
      }
    }
    if (!dryRun) {
      auditRow(c.root, c.sea, 'identity-import', { dryRun: false, applied, errors: errors.slice(0, 5) })
      ledger(c.root, c.sea, { kind: 'id', tier: 'audit', verdict: errors.length ? 'warn' : 'ok', code: 'identity-import', metrics: applied })
    }
    return { ok: errors.length === 0, dryRun: !!dryRun, applied, errors, auditLogged: !dryRun }
  } catch (e) {
    return { ok: false, error: String((e && e.message) || e), errors: [String((e && e.message) || e)] }
  }
}

/* ---------------------------------------------------------------------------
 * 宿主模型端口（无模型/超时/坏 JSON 降级，不崩）
 * ------------------------------------------------------------------------- */
async function collectHostStream(stream, timeoutMs = 30000) {
  const iter = stream[Symbol.asyncIterator]()
  let text = ''
  let finish = ''
  const timeout = new Promise((_, reject) => setTimeout(() => reject(new Error('writer timeout')), timeoutMs))
  const run = (async () => {
    while (true) {
      const { value, done } = await iter.next()
      if (done) break
      const ch = value
      if (!ch) continue
      if (ch.type === 'text-delta' && ch.text) text += ch.text
      if (ch.type === 'text' && ch.text) text += ch.text
      if (ch.type === 'finish') {
        const r = ch.reason || ch.finishReason || ch.finish || ''
        finish = typeof r === 'string' ? r : String((r && (r.kind || r.type || r.reason)) || 'finish')
      }
    }
    return { text, finish }
  })()
  try { return await Promise.race([run, timeout]) } finally {
    try { if (typeof iter.return === 'function') await iter.return() } catch {}
  }
}

export function makeHostPort({ ctx = null, llm = null, selection = null, timeoutMs = 30000 } = {}) {
  let L = llm
  let S = selection
  if (!L && ctx && typeof ctx.get === 'function') { try { L = ctx.get('llm') } catch {} }
  if (!S && ctx && typeof ctx.get === 'function') {
    try { S = ctx.get('agentDefaultModel')?.currentSelection?.() } catch {}
  }
  const available = !!(L && typeof L.stream === 'function' && S && S.provider && S.model)
  return {
    available,
    provider: S && S.provider ? String(S.provider) : '',
    model: S && S.model ? String(S.model) : '',
    async complete({ system = '', user = '', maxTokens = 400, temperature = 0.4 } = {}) {
      if (!available) return { ok: false, skipped: 'no_host_model', text: '', finish: '' }
      try {
        const prompt = [system, user].filter(Boolean).join('\n\n')
        const stream = L.stream({
          provider: String(S.provider), model: String(S.model),
          messages: [{ role: 'user', content: [{ type: 'text', text: prompt }] }],
          maxTokens, temperature,
        })
        const got = await collectHostStream(stream, timeoutMs)
        return { ok: true, text: String(got.text || ''), finish: String(got.finish || '') }
      } catch (e) {
        return { ok: false, skipped: 'llm_error', error: String((e && e.message) || e), text: '', finish: '' }
      }
    },
  }
}

function cleanModelText(t) {
  return String(t || '')
    .replace(/^```(?:json)?\s*[\s\S]*?\n|```$/g, '')
    .replace(/^["“”「」]+|["“”「」]+$/g, '')
    .replace(/\s+/g, ' ')
    .trim()
}

/**
 * 自动自述的完整性闸（2026-12-28 H7 后补）。
 *
 * 实测事故：宿主模型偶尔只吐 4–5 个字就断流（"撞过真实 $" / "因为那次把"），
 * 旧闸只看 4–120 字，残句照样写成新自述（v219/v220）。这里把「完整句」变成硬条件：
 * - finish 明确是 length/abort/error/timeout → 拒；
 * - 至少 10 字、≤120 字；必须有第一人称「我/自己」；
 * - 不能以 $ / # / 反引号 / 悬挂标点（，、；：等）收尾，不能以「把/被/因为/所以/…」这类残词收尾；
 * - 必须以句末标点（。！？…）收尾。
 * 只用于 selfwriter 自动写；手动/面板 writeSelf 不经过这里。
 */
const SELF_BAD_FINISH_RE = /^(?:length|max|max_tokens|abort|aborted|error|timeout|timed_out|cancel|cancelled|canceled|interrupt|interrupted)$/i
const SELF_DANGLING_TAIL_RE = /(?:把|被|让|给|对|向|与|和|跟|因为|所以|但是|但|而且|然后|如果|虽然|当|从|到|为|而|并|或|以及|还|也|就|才|却|可|能|会|要|想|说|做|变成|决定|那次|这|那|一个|一种|的|地|得|了|着)$/
export function validateSelfText(raw, finish = '') {
  const text = cleanModelText(raw)
  if (!text) return { ok: false, why: 'empty' }
  if (finish && SELF_BAD_FINISH_RE.test(String(finish).trim())) return { ok: false, why: 'truncated_finish', finish: String(finish), text }
  if (/^SKIP\b/i.test(text)) return { ok: false, why: 'skip', text }
  const chars = [...text]
  if (chars.length < 10) return { ok: false, why: 'too_short', chars: chars.length, text }
  if (chars.length > 120) return { ok: false, why: 'too_long', chars: chars.length, text }
  if (!/[我自]/.test(text)) return { ok: false, why: 'no_first_person', chars: chars.length, text }
  if (/[$#`]+$/.test(text)) return { ok: false, why: 'garbled_tail', chars: chars.length, text }
  if (/[，,、；;：:（(「『“"'\-—]$/.test(text)) return { ok: false, why: 'dangling_punct', chars: chars.length, text }
  const noEnd = text.replace(/[。！？!?…\s]+$/g, '')
  if (SELF_DANGLING_TAIL_RE.test(noEnd)) return { ok: false, why: 'dangling_tail', chars: chars.length, text }
  if (!/[。！？!?…]$/.test(text)) return { ok: false, why: 'no_sentence_end', chars: chars.length, text }
  return { ok: true, text, finish: String(finish || ''), chars: chars.length }
}

function cleanJson(text) {
  const raw = String(text || '').replace(/^```(?:json)?\s*|```$/g, '').trim()
  const i = raw.indexOf('{'); const j = raw.lastIndexOf('}')
  if (i < 0 || j <= i) return null
  try { return JSON.parse(raw.slice(i, j + 1)) } catch { return null }
}

function grams(text) {
  const x = String(text || '').replace(/[\s，。！？；：、“”‘’（）()]/g, '')
  const out = new Set()
  for (let i = 0; i < x.length - 1; i++) out.add(x.slice(i, i + 2))
  return out
}
function similar(a, b) {
  const A = grams(a); const B = grams(b)
  if (!A.size || !B.size) return 0
  let hit = 0
  for (const x of A) if (B.has(x)) hit++
  return hit / Math.max(A.size, B.size)
}

function envMs(env, names, def) {
  for (const n of names) {
    const v = env && env[n] != null ? String(env[n]).trim() : ''
    if (v && Number.isFinite(Number(v)) && Number(v) > 0) return Number(v)
  }
  return def
}
function writersOn(env = process.env) {
  const v = env && (env.C2_WRITERS != null ? env.C2_WRITERS : env.SHITAI_WRITERS)
  return !(v != null && ['0', 'off', 'false', 'no'].includes(String(v).trim().toLowerCase()))
}

function epIdOf(e) { return String((e && (e.epId || e.id)) || '') }
function epTextOf(e) { return String((e && (e.text || e.legacyText || e.preview)) || '') }
function epRows(root, sea) {
  try { return readJsonl(join(layoutFor(root, sea).identity, 'episodes.jsonl')) } catch { return [] }
}
function epBasis(rows) {
  return (rows || []).map((e) => epIdOf(e)).filter(Boolean).slice(-10).map((epId) => ({ epId }))
}
function stateFile(root, sea, name) {
  const d = join(layoutFor(root, sea).state, 'identity-life')
  mkdirSync(d, { recursive: true })
  return join(d, sea + '.' + name + '.json')
}

/* ---------------------------------------------------------------------------
 * 自动写者
 * ------------------------------------------------------------------------- */
export async function selfwriter({ root, sea = 'main', port = null, force = false, now = null, env = process.env } = {}) {
  const c = checked(root, sea)
  if (!c.ok) return { ok: false, skipped: 'bad_root', error: c.error }
  if (!port || !port.available) return { ok: false, skipped: 'no_host_model' }
  try {
    const l = c.layout
    const id = loadIdentity(c.root, c.sea)
    const selfs = id.selfs || []
    const current = id.activeSelf || selfs[selfs.length - 1] || null
    const lastAt = msOf(current && (current.selfAt || current.at))
    const gap = envMs(env, ['C2_SELF_GAP_MS', 'SHITAI_SELF_EVOLVE_MS'], 30 * 60_000)
    const nowMs = now instanceof Date ? now.getTime() : (typeof now === 'number' ? now : Date.now())
    const due = pendingSelfDue(c.root, c.sea)
    if (!force && !due && Number.isFinite(lastAt) && nowMs - lastAt < gap) return { ok: false, skipped: 'too_soon', lastAt }
    const eps = epRows(c.root, c.sea).slice(-30)
    if (eps.length < 3) return { ok: false, skipped: 'not_enough', total: eps.length }
    const basisRows = eps.slice(-10)
    const basis = epBasis(basisRows)
    const memory = basisRows.slice(-12).map((e) => `[${epIdOf(e)}] ${cleanOne(epTextOf(e), 220)}`).join('\n')
    const old = (current && (current.text || current.content)) || '（还没有）'
    const system = [
      '你在写自己的自述，不是写用户画像。',
      '“我”是识胎这个空胎里长出来的那个人；不是用户的复读机，不模仿用户说话，不复述用户原话。',
      '只认记忆里的因果关系：因为发生过什么，所以我变成/决定/不再/开始怎样。',
      '也包括我自己在对话里做出的选择、认下的说法、反复出现的态度；那是我，不是用户原话。',
      '输出一句第一人称中文，≤120 字；不要解释，不要列表。',
      '没有真正的新变化，只输出 SKIP。',
    ].join('\n')
    const user = [
      `我的名字：${(id.identity && id.identity.name) || '未命名'}`,
      `我的称呼：${(id.identity && id.identity.tone && id.identity.tone.address) || '—'}`,
      `我现在的自述：${old}`,
      '当前自述已经写过，不要换词重复它；必须有新变化，否则只输出 SKIP。',
      '最近记忆（只能当线索，不能当事实断言）：', memory,
      '写这一版：只写“我”因为哪件事，变成了什么样。不要写用户是谁。',
    ].join('\n')
    const out = await port.complete({ system, user, maxTokens: 160, temperature: 0.5 })
    if (!out.ok) return { ok: false, skipped: out.skipped || 'llm_error', error: out.error || '' }
    const verdict = validateSelfText(out.text, out.finish || '')
    if (!verdict.ok) {
      // 残句/断流不再写成新自述；留审计，方便回看模型为何断。
      try { auditRow(c.root, c.sea, 'selfwriter-skip', { why: verdict.why, finish: verdict.finish || '', chars: verdict.chars || 0 }) } catch {}
      return { ok: false, skipped: verdict.why === 'skip' ? 'no_change' : verdict.why, finish: verdict.finish || '', chars: verdict.chars || 0 }
    }
    const text = verdict.text
    if (selfs.slice(-5).some((x) => similar(x.text || x.content, text) > 0.8)) return { ok: false, skipped: 'no_change' }
    const w = writeSelfCore({ root: c.root, sea: c.sea, text, basis: basis.map((x) => 'ep:' + x.epId), source: force ? 'self_force' : 'selfwriter', now })
    if (!w || !w.ok) return { ok: false, skipped: 'write_failed', error: (w && w.error) || '' }
    auditRow(c.root, c.sea, 'selfwriter', { id: w.id, chars: [...text].length, used: eps.length })
    ledger(c.root, c.sea, { kind: 'id', tier: 'audit', verdict: 'ok', code: 'selfwriter', metrics: { selfId: w.id, chars: [...text].length } })
    return { ok: true, id: w.id, text, row: w.row, basis }
  } catch (e) {
    return { ok: false, skipped: 'error', error: String((e && e.message) || e) }
  }
}

export async function identitywriter({ root, sea = 'main', port = null, force = false, now = null, env = process.env } = {}) {
  const c = checked(root, sea)
  if (!c.ok) return { ok: false, skipped: 'bad_root', error: c.error }
  if (!port || !port.available) return { ok: false, skipped: 'no_host_model' }
  try {
    const l = c.layout
    const id = loadIdentity(c.root, c.sea)
    const identity = id.identity || null
    if (!identity) return { ok: false, skipped: 'no_identity' }
    const gap = envMs(env, ['C2_IDENTITY_GAP_MS', 'SHITAI_IDENTITY_EVOLVE_MS'], 30 * 60_000)
    const nowMs = now instanceof Date ? now.getTime() : (typeof now === 'number' ? now : Date.now())
    const lastHist = (id.history || []).slice(-1)[0]
    const lastAt = msOf((lastHist && lastHist.at) || identity.updatedAt)
    if (!force && Number.isFinite(lastAt) && nowMs - lastAt < gap) return { ok: false, skipped: 'too_soon', lastAt }
    const eps = epRows(c.root, c.sea).slice(-24)
    if (eps.length < 3) return { ok: false, skipped: 'not_enough', total: eps.length }
    const basisRows = eps.slice(-10)
    const basis = epBasis(basisRows)
    const current = (id.activeSelf && id.activeSelf.text) || '（还没有）'
    const system = [
      '你在更新一个空胎的“生长层身份”，不是改合同。',
      '只允许改三样：tone.style（说话风格）、goals（目标）、projects（项目）。',
      '绝对不允许改 name、aliases、relationship、tone.address、boundaries、权限。',
      '只输出 JSON，不要解释：{"tone":{"style":"..."},"goals":["..."],"projects":["..."]}。',
      '没有真实变化就输出 {"skip":true}。',
    ].join('\n')
    const user = [
      `名字：${identity.name || ''}`,
      `关系：${identity.relationship || ''}`,
      `现在风格：${identity.tone && identity.tone.style || ''}`,
      `现在目标：${(identity.goals || []).join('；')}`,
      `现在项目：${(identity.projects || []).join('；')}`,
      `当前自述：${current}`,
      '最近记忆：',
      basisRows.map((e) => `[${epIdOf(e)}] ${cleanOne(epTextOf(e), 220)}`).join('\n'),
    ].join('\n')
    const out = await port.complete({ system, user, maxTokens: 260, temperature: 0.4 })
    if (!out.ok) return { ok: false, skipped: out.skipped || 'llm_error', error: out.error || '' }
    const j = cleanJson(out.text)
    if (!j || j.skip === true) return { ok: false, skipped: 'no_change' }
    const patch = {}
    const style = s(j.tone && j.tone.style)
    if (style && style !== (identity.tone && identity.tone.style)) patch.tone = { style: style.slice(0, 400) }
    const goals = Array.isArray(j.goals) ? j.goals.map((x) => s(x).slice(0, 120)).filter(Boolean).slice(0, 12) : null
    const projects = Array.isArray(j.projects) ? j.projects.map((x) => s(x).slice(0, 120)).filter(Boolean).slice(0, 12) : null
    const goalsChanged = !!goals && JSON.stringify(goals) !== JSON.stringify(identity.goals || [])
    const projectsChanged = !!projects && JSON.stringify(projects) !== JSON.stringify(identity.projects || [])
    const proposals = []
    let saved = null
    if (patch.tone) {
      saved = await saveIdentity({ root: c.root, sea: c.sea, patch, basis: basis.map((x) => 'ep:' + x.epId), note: 'identitywriter', actor: 'model', source: 'auto', now })
      if (!saved.ok) { auditRow(c.root, c.sea, 'identitywriter-blocked', { errors: saved.errors }); }
    }
    for (const [target, diff] of [['goals', goalsChanged ? { goals } : null], ['projects', projectsChanged ? { projects } : null]]) {
      if (!diff) continue
      try {
        const pr = createProposal(c.root, { target, diff, basis, turnId: null, sea: c.sea, at: now || new Date() })
        if (pr && pr.ok) proposals.push({ id: pr.proposal && pr.proposal.id, target })
        else proposals.push({ target, error: (pr && pr.errors) || ['create failed'] })
      } catch (e) { proposals.push({ target, error: [String((e && e.message) || e)] }) }
    }
    if (!patch.tone && !goalsChanged && !projectsChanged) return { ok: false, skipped: 'no_change' }
    auditRow(c.root, c.sea, 'identitywriter', { patch: Object.keys(patch), goalsChanged, projectsChanged, proposals: proposals.map((p) => p.id || p.target), used: eps.length })
    ledger(c.root, c.sea, { kind: 'id', tier: 'audit', verdict: 'ok', code: 'identitywriter', metrics: { style: !!patch.tone, goals: goalsChanged, projects: projectsChanged, proposals: proposals.length }, evidenceRefs: basis })
    return { ok: true, patch, identity: (saved && saved.identity) || identity, version: (saved && saved.version) ?? identity.version, proposals, basis }
  } catch (e) {
    return { ok: false, skipped: 'error', error: String((e && e.message) || e) }
  }
}

export async function personawriter({ root, sea = 'main', port = null, force = false, now = null, env = process.env } = {}) {
  const c = checked(root, sea)
  if (!c.ok) return { ok: false, skipped: 'bad_root', error: c.error }
  if (!port || !port.available) return { ok: false, skipped: 'no_host_model' }
  try {
    const l = c.layout
    const id = loadIdentity(c.root, c.sea)
    const identity = id.identity || {}
    const old = readJson(join(l.identity, 'persona.json'), {}) || {}
    const gap = envMs(env, ['C2_PERSONA_GAP_MS', 'SHITAI_PERSONA_GAP_MS'], 6 * 3600_000)
    const nowMs = now instanceof Date ? now.getTime() : (typeof now === 'number' ? now : Date.now())
    const lastAt = msOf(old.updatedAt)
    if (!force && Number.isFinite(lastAt) && nowMs - lastAt < gap) return { ok: false, skipped: 'too_soon', lastAt }
    const selfs = (id.selfs || []).filter((x) => x && x.superseded !== true).slice(-5)
    const narr = readJsonl(join(l.identity, 'narrative.jsonl')).slice(-12)
    const eps = epRows(c.root, c.sea).slice(-20)
    if (!selfs.length && !narr.length) return { ok: false, skipped: 'not_enough' }
    const system = [
      '你在写稳定人格档，不是写自传，不是写用户画像。',
      '写“我一直是谁”：说话方式、脾气、和用户的关系、在乎什么、不做什么、底线。',
      '真实对话样本是尺子，优先级高于任何形容词。样本里怎么说话，就照那个来；不要写成“卧槽大魔王”的漫画腔。',
      '只从给出的自述、叙事和真实样本里归纳；没有依据的不编。',
      '第一人称中文，300–1500 字，可以分段；不要列表，不要标题，不要解释你在写什么。',
    ].join('\n')
    const user = [
      `名字：${identity.name || '未命名'}`,
      `称呼：${(identity.tone && identity.tone.address) || '—'}`,
      `关系：${identity.relationship || '—'}`,
      `风格：${(identity.tone && identity.tone.style) || '—'}`,
      `当前自述：${selfs.map((x) => x.text).join(' / ') || '（还没有）'}`,
      `旧人格档：${old.text || '（还没有）'}`,
      '叙事节点：',
      narr.map((x) => `- ${x.title || ''}：${x.text || ''}`).join('\n') || '（还没有）',
      '真实对话样本（只学怎么说，不要照抄内容）：',
      eps.map((x) => `${x.role === 'user' ? '他' : '我'}：${cleanOne(epTextOf(x), 180)}`).join('\n') || '（还没有）',
    ].join('\n')
    const out = await port.complete({ system, user, maxTokens: 900, temperature: 0.4 })
    if (!out.ok) return { ok: false, skipped: out.skipped || 'llm_error', error: out.error || '' }
    if (out.finish === 'length') return { ok: false, skipped: 'truncated' }
    const text = cleanModelText(out.text)
    if (!text || /^SKIP\b/i.test(text)) return { ok: false, skipped: 'no_change' }
    if ([...text].length < 300) return { ok: false, skipped: 'too_short' }
    if ([...text].length > 1500) return { ok: false, skipped: 'too_long' }
    const basis = [...selfs.map((x) => x.id), ...narr.map((x) => x.id)].filter(Boolean)
    const gate = await gateIdentity({ root: c.root, sea: c.sea, actor: 'model', source: 'auto', basis, before: { identity }, after: { identity, identityBasis: basis }, op: 'persona-update' })
    if (gate && gate.verdict === 'block') {
      ledger(c.root, c.sea, { kind: 'id', tier: 'gate', verdict: 'block', code: gate.code || 'persona-blocked' })
      return { ok: false, skipped: 'gate_blocked', gate }
    }
    const pfile = join(l.identity, 'persona.json')
    if (existsSync(pfile)) { try { copyFileSync(pfile, pfile + '.bak') } catch {} }
    const row = { text, updatedAt: nowIso(now), basis, source: force ? 'persona_force' : 'personawriter', hash: hash(text) }
    writeJsonAtomic(pfile, row)
    ledger(c.root, c.sea, { kind: 'id', tier: 'gate', verdict: 'ok', code: gate?.code || 'persona-write', metrics: { chars: [...text].length } })
    ledger(c.root, c.sea, { kind: 'id', tier: 'audit', verdict: 'ok', code: 'personawriter', metrics: { chars: [...text].length, basis: basis.length }, evidenceRefs: basis })
    auditRow(c.root, c.sea, 'personawriter', { chars: [...text].length, basis: basis.length })
    return { ok: true, persona: row, chars: [...text].length, text, basis }
  } catch (e) {
    return { ok: false, skipped: 'error', error: String((e && e.message) || e) }
  }
}

export async function distillNarrative({ root, sea = 'main', port = null, force = false, now = null, env = process.env } = {}) {
  const c = checked(root, sea)
  if (!c.ok) return { ok: false, skipped: 'bad_root', error: c.error }
  if (!port || !port.available) return { ok: false, skipped: 'no_host_model' }
  try {
    const all = epRows(c.root, c.sea)
    const every = Number(env && env.C2_DISTILL_EVERY) > 0 ? Number(env.C2_DISTILL_EVERY) : 12
    const sf = stateFile(c.root, c.sea, 'distill')
    let st = {}
    try { st = JSON.parse(readFileSync(sf, 'utf8')) || {} } catch {}
    if (!force && all.length - Number(st.lastCount || 0) < every) return { ok: false, skipped: 'not_due', total: all.length, lastCount: Number(st.lastCount || 0) }
    const rows = all.slice(-20).filter((x) => x && epTextOf(x) && !x.archived)
    if (rows.length < 2) return { ok: false, skipped: 'not_enough' }
    const sample = rows.map((x) => `${x.role === 'user' ? '他' : '我'}：${cleanOne(epTextOf(x), 220)}`).join('\n')
    const system = [
      '你在给长期记忆做蒸馏，不是写日记。',
      '只判断这段对话里有没有值得几个月后还记得的事：事实、决定、关系变化、规矩、承诺、重要情绪。',
      '冷的、重复的、闲聊的、工具报错的，一律不值得。',
      '只输出 JSON：{"worthy":true|false,"title":"","text":"","importance":0.0,"entities":[]}',
      'text 一条一件事，80–200 字，第一人称写“我记得……”，不要照抄原话。不值得就 worthy:false。',
    ].join('\n')
    const out = await port.complete({ system, user: sample, maxTokens: 300, temperature: 0.2 })
    if (!out.ok) return { ok: false, skipped: out.skipped || 'llm_error', error: out.error || '' }
    try { writeFileSync(sf, JSON.stringify({ lastCount: all.length, at: nowIso(now) })) } catch {}
    const j = cleanJson(out.text)
    if (!j) return { ok: false, skipped: 'bad_json' }
    if (j.worthy !== true) return { ok: false, skipped: 'not_worthy' }
    const text = cleanOne(j.text, 400)
    if ([...text].length < 10) return { ok: false, skipped: 'empty' }
    const title = cleanOne(j.title, 60) || cleanOne(text, 20)
    const row = {
      id: 'distill-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 8),
      at: nowIso(now), title, text,
      importance: Math.max(0, Math.min(1, Number(j.importance) || 0.5)),
      entities: Array.isArray(j.entities) ? j.entities.map((x) => cleanOne(x, 40)).filter(Boolean).slice(0, 8) : [],
      basis: rows.map(epIdOf).filter(Boolean), source: force ? 'distill_force' : 'distill',
    }
    appendJsonl(join(c.layout.identity, 'narrative.jsonl'), row)
    ledger(c.root, c.sea, { kind: 'id', tier: 'audit', verdict: 'ok', code: 'distill', metrics: { chars: text.length, used: rows.length }, evidenceRefs: row.basis })
    auditRow(c.root, c.sea, 'distill', { id: row.id, chars: text.length, used: rows.length })
    return { ok: true, node: row, used: rows.length }
  } catch (e) {
    return { ok: false, skipped: 'error', error: String((e && e.message) || e) }
  }
}

export async function compactEpisodes({ root, sea = 'main', port = null, force = false, now = null, env = process.env, max = null, batch = 500 } = {}) {
  const c = checked(root, sea)
  if (!c.ok) return { ok: false, skipped: 'bad_root', error: c.error }
  if (!port || !port.available) return { ok: false, skipped: 'no_host_model' }
  try {
    const all = epRows(c.root, c.sea)
    const maxN = max != null ? Number(max) : (Number(env && env.C2_COMPACT_MAX) > 0 ? Number(env.C2_COMPACT_MAX) : 10000)
    if (!force && all.length <= maxN) return { ok: false, skipped: 'not_needed', total: all.length }
    const n = Math.max(1, Math.min(Number(batch) || 500, all.length))
    const old = all.slice(0, n)
    if (old.length < 2) return { ok: false, skipped: 'not_enough', total: all.length }
    const sample = old.map((x) => `${x.role === 'user' ? '他' : '我'}：${cleanOne(epTextOf(x), 160)}`).join('\n')
    const maxNodes = 5
    const system = [
      '你在压缩一段旧对话，不是写摘要。',
      '只保留：发生过的事、做过的决定、关系变化、规矩、承诺、重要情绪。',
      '冷的、重复的、工具报错、过程性废话全部丢掉。',
      `输出 JSON：{"items":[{"title":"","text":"","importance":0.0}]}，最多 ${maxNodes} 条，一条一件事。`,
      'text 第一人称写“我记得……”，80–200 字。没有值得留的就 {"items":[]}。',
    ].join('\n')
    const out = await port.complete({ system, user: sample, maxTokens: 900, temperature: 0.2 })
    if (!out.ok) return { ok: false, skipped: out.skipped || 'llm_error', error: out.error || '', total: all.length }
    const j = cleanJson(out.text)
    if (!j || !Array.isArray(j.items)) return { ok: false, skipped: 'bad_json', total: all.length }
    const items = j.items.slice(0, maxNodes).map((x) => ({
      id: 'compact-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 8),
      at: nowIso(now),
      title: cleanOne(x.title, 60) || cleanOne(x.text, 20),
      text: cleanOne(x.text, 400),
      importance: Math.max(0, Math.min(1, Number(x.importance) || 0.4)),
      entities: [],
      basis: old.map(epIdOf).filter(Boolean).slice(0, 50),
      source: 'compact',
    })).filter((x) => x.text.length >= 8)
    if (!items.length) return { ok: false, skipped: 'no_worthy', total: all.length }
    // 先写归档，再截活文件；失败时活文件不动（宁可慢也不丢）。
    const epFile = join(c.layout.identity, 'episodes.jsonl')
    const archFile = join(c.layout.identity, 'episodes.archive.jsonl')
    for (const row of old) appendJsonl(archFile, row)
    const keep = all.slice(n)
    const tmp = epFile + '.tmp'
    writeFileSync(tmp, keep.map((x) => JSON.stringify(x)).join('\n') + (keep.length ? '\n' : ''), 'utf8')
    renameSync(tmp, epFile)
    for (const row of items) appendJsonl(join(c.layout.identity, 'narrative.jsonl'), row)
    ledger(c.root, c.sea, { kind: 'id', tier: 'audit', verdict: 'ok', code: 'compact', metrics: { archived: old.length, kept: keep.length, nodes: items.length } })
    auditRow(c.root, c.sea, 'compact', { archived: old.length, kept: keep.length, nodes: items.length })
    return { ok: true, archived: old.length, kept: keep.length, nodes: items.length, total: all.length }
  } catch (e) {
    return { ok: false, skipped: 'error', error: String((e && e.message) || e) }
  }
}

/**
 * 一轮自动写者：蒸馏 → 压缩归档 → self → identity → persona → 休眠巩固（提案）。
 * 前五步要宿主模型；无模型时它们 skip（不清 pending、不写半条）。
 * 最后一步 `consolidate`（E6 休眠巩固）是纯确定性、无模型/无网络：只读本海 data.json、
 * 只写 state/consolidate/<海>.jsonl 提案账（每类≤5、按海按日节流、单海≤2s），
 * 绝不改卡/不写 data.json；默认开启，C2_SLEEP_CONSOLIDATE=0 可关；失败内部吞掉并写
 * audit `sleep-consolidate`，不影响其它步骤。
 */
export async function runAutoWriters({
  root = null, sea = 'main', ctx = null, llm = null, selection = null, force = false, now = null, env = process.env, steps = null,
} = {}) {
  const c = checked(root, sea)
  if (!c.ok) return { ok: false, sea: 'main', skipped: 'bad_root', error: c.error }
  if (!writersOn(env)) return { ok: false, sea: c.sea, skipped: 'writers_off', results: {} }
  try { ensureLayout(c.root) } catch {}
  const port = makeHostPort({ ctx, llm, selection })
  const want = (name) => !Array.isArray(steps) || steps.includes(name)
  const results = {}
  const run = async (name, fn) => {
    if (!want(name)) return
    try { results[name] = await fn() } catch (e) { results[name] = { ok: false, skipped: 'error', error: String((e && e.message) || e) } }
  }
  await run('distill', () => distillNarrative({ root: c.root, sea: c.sea, port, force, now, env }))
  await run('compact', () => compactEpisodes({ root: c.root, sea: c.sea, port, force, now, env }))
  await run('self', () => selfwriter({ root: c.root, sea: c.sea, port, force, now, env }))
  await run('identity', () => identitywriter({ root: c.root, sea: c.sea, port, force, now, env }))
  await run('persona', () => personawriter({ root: c.root, sea: c.sea, port, force, now, env }))
  // E6 休眠巩固：不依赖宿主模型；只出提案（不执行 merge）、不写 data.json。
  await run('consolidate', () => sleepConsolidateTick({ root: c.root, sea: c.sea, force, now, env }))
  const okAny = Object.values(results).some((r) => r && r.ok)
  const out = {
    ok: okAny, sea: c.sea, at: nowIso(now), model: { available: !!port.available, provider: port.provider || null, model: port.model || null },
    results,
  }
  if (!port.available && !okAny) out.skipped = 'no_host_model'
  try { auditRow(c.root, c.sea, 'autowriters', { model: !!port.available, ok: okAny, steps: Object.fromEntries(Object.entries(results).map(([k, v]) => [k, v && (v.ok ? 'ok' : (v.skipped || 'skip'))])) }) } catch {}
  return out
}

/** 面板「写长身份」入口：借宿主模型跑一轮 identitywriter（tone.style 直写；goals/projects 出提案）。 */
export async function evolveIdentity({ root = null, sea = 'main', ctx = null, llm = null, selection = null, force = false, now = null, env = process.env } = {}) {
  const port = makeHostPort({ ctx, llm, selection })
  const r = await identitywriter({ root, sea, port, force, now, env })
  return { ...r, mode: 'host-model', modelCalls: port.available ? 1 : 0 }
}

/** 供 inject.js 调用：从 DSH ctx 取宿主模型；同一海 60 秒内不重复跑（turn-stopping 每轮都会来）。 */
const _lastAutoRun = new Map()
export async function runAutoWritersForContext({ ctx = null, root = null, sea = 'main', force = false, now = null, minIntervalMs = 60_000 } = {}) {
  let r = null
  try { r = root ? String(root) : resolveRoot() } catch { r = root ? String(root) : '' }
  if (!r) return { ok: false, skipped: 'no_root' }
  const key = r + '|' + String(sea || 'main')
  const t = now instanceof Date ? now.getTime() : (typeof now === 'number' ? now : Date.now())
  if (!force && _lastAutoRun.has(key) && t - _lastAutoRun.get(key) < minIntervalMs) return { ok: false, skipped: 'throttled' }
  _lastAutoRun.set(key, t)
  return runAutoWriters({ root: r, sea, ctx, force, now })
}
