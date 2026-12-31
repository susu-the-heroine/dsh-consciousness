/**
 * 信念修正账本与回滚（R-P2-09 / 10 §3.7）
 * ==========================================
 *
 * 1) 每次 L5/L6 状态变更前，先拍「状态快照」：只存状态字段（supersededBy/validUntil/
 *    needsReview/assertions 的 state 等）+ 证据 id + 门结果，**不存正文、不存 PII**；
 * 2) 账本放 audit sidecar：<root>/state/belief-revisions/<sea>.jsonl，append-only + 哈希链；
 * 3) rollback(revId) 只还原状态字段（before 快照），不碰 raw、不删证据；回滚本身也追加一条
 *    `type:'rollback'` 记录；
 * 4) live 根默认拒绝写（allowLive:true 才放行）；回滚演练只在临时沙箱跑。
 */
import {
  copyFileSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync,
} from 'node:fs'
import { createHash } from 'node:crypto'
import { homedir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { cardSupersedeGate, markAssertionsStale, substantiveAssertionsOf } from './provenance.js'

export const REV_VERSION = 1
export const REVISION_DIR_REL = 'state/belief-revisions'
export const REVISION_STATE_FIELDS = Object.freeze([
  'supersededBy', 'supersededAt', 'prevSupersededBy', 'validUntil', 'partialStaleBy',
  'needsReview', 'needsReviewWhy', 'supersedes', 'lastRev', 'lastRevAt',
])
export const REVISION_ASSERTION_FIELDS = Object.freeze(['state', 'stateAt', 'supersededBy', 'validUntil', 'needsReview'])

function sha256(s) { return createHash('sha256').update(String(s || '')).digest('hex') }
function shortHash(s) { return sha256(s).slice(0, 32) }
function clone(v) { return v === undefined ? undefined : JSON.parse(JSON.stringify(v)) }
function stableStringify(v) {
  if (v === null || typeof v !== 'object') return JSON.stringify(v)
  if (Array.isArray(v)) return '[' + v.map(stableStringify).join(',') + ']'
  const keys = Object.keys(v).sort()
  return '{' + keys.map((k) => JSON.stringify(k) + ':' + stableStringify(v[k])).join(',') + '}'
}
function isSafeSea(sea) {
  const s = String(sea == null ? '' : sea)
  if (!s || s.length > 64) return false
  if (/[\\/:*?"<>|\x00-\x1f\x7f]/.test(s) || s.includes('..')) return false
  if (s.startsWith('.') || s.endsWith('.') || /\s/.test(s)) return false
  return true
}

/** 真实 live 根（新根 + 旧根）：任何写操作默认拒绝。 */
export function liveRoots() {
  const h = homedir()
  return [resolve(join(h, '.dsh', 'consciousness')), resolve(join(h, '.dsh', 'consciousness-seas'))]
}

export function isLiveRoot(root) {
  try {
    const r = resolve(String(root || ''))
    return liveRoots().some((x) => x.toLowerCase() === r.toLowerCase())
  } catch { return false }
}

export function revisionLedgerPath(root, sea = 'main') {
  if (!isSafeSea(sea)) throw new Error('bad sea name: ' + String(sea).slice(0, 40))
  return join(resolve(String(root || '')), REVISION_DIR_REL, String(sea) + '.jsonl')
}

export function dataPathFor(root, sea = 'main') {
  if (!isSafeSea(sea)) throw new Error('bad sea name: ' + String(sea).slice(0, 40))
  return join(resolve(String(root || '')), 'seas', String(sea), 'data.json')
}

function recHash(prevHash, rec) {
  const body = { ...rec }
  delete body.hash
  return sha256(String(prevHash || '') + '\n' + stableStringify(body)).slice(0, 32)
}

export function readRevisionLog(root, sea = 'main') {
  const p = revisionLedgerPath(root, sea)
  if (!existsSync(p)) return { file: p, lines: [], bad: [] }
  const lines = []
  const bad = []
  for (const ln of readFileSync(p, 'utf8').split(/\r?\n/)) {
    if (!ln.trim()) continue
    try { lines.push(JSON.parse(ln)) } catch { bad.push(ln.slice(0, 80)) }
  }
  return { file: p, lines, bad }
}

export function verifyRevisionLog(root, sea = 'main') {
  const { lines, bad } = readRevisionLog(root, sea)
  const broken = []
  let prev = ''
  for (let i = 0; i < lines.length; i++) {
    const rec = lines[i]
    if (!rec || typeof rec !== 'object') { broken.push({ i, why: 'not-object' }); continue }
    if (String(rec.prevHash || '') !== prev) broken.push({ i, revId: rec.revId || null, why: 'prev-mismatch' })
    if (String(rec.hash || '') !== recHash(rec.prevHash, rec)) broken.push({ i, revId: rec.revId || null, why: 'hash-mismatch' })
    prev = String(rec.hash || '')
  }
  return { ok: bad.length === 0 && broken.length === 0, count: lines.length, badLines: bad.length, bad, broken }
}

/** 追加一条修订/回滚记录。默认拒绝 live 根；写前不建备份（账本本身 append-only）。 */
export function appendRevision(root, sea, record, opts = {}) {
  try {
    if (!isSafeSea(sea)) return { ok: false, error: 'bad-sea' }
    const r = resolve(String(root || ''))
    if (isLiveRoot(r) && opts.allowLive !== true) return { ok: false, error: 'live-root-guard' }
    const now = Number(opts.now) || Date.now()
    const file = revisionLedgerPath(r, sea)
    mkdirSync(dirname(file), { recursive: true })
    const prevHash = opts.prevHash != null ? String(opts.prevHash) : (() => {
      const ls = readRevisionLog(r, sea).lines
      for (let i = ls.length - 1; i >= 0; i--) if (ls[i] && ls[i].hash) return String(ls[i].hash)
      return ''
    })()
    const rec = clone(record || {})
    rec.v = REV_VERSION
    rec.sea = String(sea)
    rec.at = Number(rec.at) || now
    if (!rec.revId) rec.revId = 'rev-' + rec.at.toString(36) + '-' + shortHash(JSON.stringify(rec)).slice(0, 8)
    rec.prevHash = prevHash
    rec.hash = recHash(prevHash, rec)
    writeFileSync(file, JSON.stringify(rec) + '\n', { encoding: 'utf8', flag: 'a' })
    return { ok: true, record: rec, file }
  } catch (e) {
    return { ok: false, error: String((e && e.message) || e) }
  }
}

/** 只快照状态字段 + 断言状态；不存正文/PII。 */
export function snapshotCardState(card) {
  if (!card || typeof card !== 'object') return null
  const present = {}
  const fields = {}
  for (const k of REVISION_STATE_FIELDS) {
    if (Object.prototype.hasOwnProperty.call(card, k)) { present[k] = true; fields[k] = clone(card[k]) }
  }
  const hadAssertions = Array.isArray(card.assertions)
  const assertions = hadAssertions
    ? card.assertions.map((a) => {
      const o = { aid: String((a && a.aid) || '') }
      for (const k of REVISION_ASSERTION_FIELDS) {
        if (a && Object.prototype.hasOwnProperty.call(a, k)) o[k] = clone(a[k])
      }
      return o
    })
    : null
  const snap = { id: Number(card.id) || 0, present, fields, hadAssertions, assertions }
  snap.stateHash = stateHashOfSnapshot(snap)
  return snap
}

export function stateHashOfSnapshot(snap) {
  if (!snap) return ''
  return shortHash(stableStringify({
    id: snap.id, present: snap.present, fields: snap.fields,
    hadAssertions: !!snap.hadAssertions, assertions: snap.assertions || null,
  }))
}

/** 按快照还原状态字段（不碰正文/raw）。 */
export function restoreCardState(card, snap) {
  if (!card || !snap) return false
  for (const k of REVISION_STATE_FIELDS) {
    if (snap.present && snap.present[k]) card[k] = clone(snap.fields[k])
    else if (Object.prototype.hasOwnProperty.call(card, k)) delete card[k]
  }
  if (snap.hadAssertions === false) {
    if (Object.prototype.hasOwnProperty.call(card, 'assertions')) delete card.assertions
  } else if (Array.isArray(snap.assertions)) {
    if (!Array.isArray(card.assertions)) card.assertions = []
    const byAid = new Map(card.assertions.map((a, i) => [String((a && a.aid) || ''), { a, i }]))
    for (const sa of snap.assertions) {
      const hit = byAid.get(String(sa.aid))
      if (!hit || !hit.a) continue
      for (const k of REVISION_ASSERTION_FIELDS) {
        if (Object.prototype.hasOwnProperty.call(sa, k)) hit.a[k] = clone(sa[k])
        else if (Object.prototype.hasOwnProperty.call(hit.a, k)) delete hit.a[k]
      }
    }
    // 本层不新增断言；若当前比快照多（异常/外部污染），只裁到快照长度（不删正文）
    if (card.assertions.length > snap.assertions.length) card.assertions.length = snap.assertions.length
  }
  return true
}

/**
 * 在 data 上执行一次 L5（断言级）或 L6（整卡）修订，并返回修订记录。
 * - cardLevel:true 必须先过 cardSupersedeGate（全卡实质断言 stale）；否则拒；
 * - cardLevel:false 只把 staleAids 标 stale，卡级 supersededBy/validUntil 不写；
 * - 不删正文、不动 raw；新卡只补 supersedes（cardLevel 时）并同样入快照，便于回滚。
 */
export function buildCardRevision(data, opts = {}) {
  if (!data || !Array.isArray(data.points)) return { ok: false, error: 'bad-data' }
  const now = Number(opts.now) || Date.now()
  const oldId = Number(opts.oldId)
  const newId = Number(opts.newId)
  const old = data.points.find((p) => p && Number(p.id) === oldId)
  const nw = data.points.find((p) => p && Number(p.id) === newId)
  if (!old) return { ok: false, error: 'old-card-missing' }
  if (newId && !nw) return { ok: false, error: 'new-card-missing' }
  const cardLevel = opts.cardLevel === true
  const mode = ['manual', 'auto', 'factKey'].includes(String(opts.mode || '')) ? String(opts.mode) : 'manual'
  const as = substantiveAssertionsOf(old)
  let staleAids = (Array.isArray(opts.staleAids) ? opts.staleAids : []).map(String)
  let gate = opts.gate || null
  if (cardLevel) {
    if (!gate) gate = cardSupersedeGate(old, nw || { id: newId, text: '', title: '' }, { mode, now, ...(opts.gateOpts || {}) })
    if (!gate.allow) return { ok: false, error: 'card-supersede-gate-denied:' + gate.reason, gate }
    staleAids = gate.staleAids && gate.staleAids.length ? gate.staleAids : as.filter((a) => a.hasStored).map((a) => a.aid)
    // 没有 assertions[] 的单句旧卡：只写卡级字段，不物化断言（旧卡 0 迁移）
    if (!Array.isArray(old.assertions) || !old.assertions.length) staleAids = []
  } else {
    if (!staleAids.length) return { ok: false, error: 'no-stale-aids' }
    if (!Array.isArray(old.assertions) || !old.assertions.length) return { ok: false, error: 'old-card-has-no-assertions' }
    const valid = new Set(old.assertions.map((a) => String((a && a.aid) || '')))
    const bad = staleAids.filter((aid) => !valid.has(aid))
    if (bad.length) return { ok: false, error: 'unknown-aid:' + bad.join(',') }
    if (staleAids.length >= as.length && as.length > 1) {
      // 全句旧不是断言级动作；要走整卡必须过全旧闸。
      return { ok: false, error: 'all-assertions-stale-use-card-level' }
    }
  }
  const revId = String(opts.revId || ('rev-' + now.toString(36) + '-' + oldId + '-' + (newId || 0)))
  const changedCards = []
  const oldBefore = snapshotCardState(old)
  changedCards.push({ cardId: oldId, before: oldBefore })

  // 1) 断言级 stale（仅已落盘 assertions[]；兄弟句不动）
  const marked = markAssertionsStale(old, staleAids, {
    at: now, newId, why: String(opts.why || (cardLevel ? '整卡旧：全卡实质断言 stale' : '断言级改口')).slice(0, 120),
    validUntil: cardLevel ? (() => {
      const nf = Number(nw && (nw.validFrom != null ? nw.validFrom : nw.born)) || 0
      return nf > 0 && nf <= now ? nf : now
    })() : undefined,
  })
  // 2) 整卡字段（仅 cardLevel；all-stale 已由 gate 证明）
  if (cardLevel) {
    const nf = Number(nw && (nw.validFrom != null ? nw.validFrom : nw.born)) || 0
    const until = nf > 0 && nf <= now ? nf : now
    old.prevSupersededBy = old.supersededBy ?? null
    old.supersededBy = newId
    old.supersededAt = now
    if (!(Number(old.validUntil) > 0)) old.validUntil = until
    if (old.needsReview === undefined) old.needsReview = null
  }
  old.lastRev = revId
  old.lastRevAt = now

  // 3) 新卡 supersedes 指针（仅在整卡旧时补；断言级不动卡级关系）
  let newBefore = null
  if (cardLevel && nw) {
    newBefore = snapshotCardState(nw)
    changedCards.push({ cardId: newId, before: newBefore })
    const prev = Array.isArray(nw.supersedes) ? nw.supersedes.map(Number).filter((x) => Number.isFinite(x)) : []
    if (!prev.includes(oldId)) nw.supersedes = [...prev, oldId]
  }

  const afterCards = []
  for (const ch of changedCards) {
    const p = data.points.find((x) => x && Number(x.id) === Number(ch.cardId))
    afterCards.push({ cardId: ch.cardId, before: ch.before, after: snapshotCardState(p) })
  }
  const record = {
    v: REV_VERSION, type: 'revise', revId, at: now, sea: String(opts.sea || ''),
    by: String(opts.by || (mode === 'auto' ? 'auto' : mode === 'manual' ? 'user' : 'manual')),
    mode,
    op: cardLevel ? 'L6-card-stale' : 'L5-assertion-stale',
    cardId: oldId, newId: newId || null, oldId, newCardId: newId || null,
    aids: marked.slice(),
    evidenceIds: (Array.isArray(opts.ev) ? opts.ev : []).map(String).slice(0, 12),
    gates: (Array.isArray(opts.gates) ? opts.gates : []).map((g) => (typeof g === 'string' ? g : ({ id: g.id, ok: !!g.ok }))).slice(0, 12),
    why: String(opts.why || '').slice(0, 160),
    reversible: true,
    before: { cards: changedCards.map((x) => ({ cardId: x.cardId, snap: x.before })) },
    after: { cards: afterCards.map((x) => ({ cardId: x.cardId, snap: x.after })) },
  }
  return { ok: true, record, revId, gate, cardLevel, staleAids: marked }
}

/** 原子写 data.json（sandbox/显式 allowLive 才允许）。 */
export function writeDataAtomic(root, sea, data, opts = {}) {
  try {
    if (!isSafeSea(sea)) return { ok: false, error: 'bad-sea' }
    const r = resolve(String(root || ''))
    if (isLiveRoot(r) && opts.allowLive !== true) return { ok: false, error: 'live-root-guard' }
    const p = dataPathFor(r, sea)
    mkdirSync(dirname(p), { recursive: true })
    let backup = null
    if (opts.backup !== false && existsSync(p)) {
      const ts = new Date(Number(opts.now) || Date.now()).toISOString().replace(/[:.]/g, '-')
      backup = p + '.bak-belief-' + ts
      try { copyFileSync(p, backup) } catch { backup = null }
    }
    const tmp = p + '.tmp-belief-' + process.pid + '-' + Date.now()
    writeFileSync(tmp, JSON.stringify(data, null, 1), 'utf8')
    renameSync(tmp, p)
    return { ok: true, path: p, backup }
  } catch (e) {
    return { ok: false, error: String((e && e.message) || e) }
  }
}

/**
 * 执行一次修订：读 data → buildCardRevision → 写盘 → 写 revisionLog。
 * 默认拒绝 live 根；调用方要显式 allowLive:true（本任务不写 live）。
 */
export function applyBeliefRevision({ root, sea = 'main', allowLive = false, backup = false, now = Date.now(), ...planOpts } = {}) {
  try {
    if (!isSafeSea(sea)) return { ok: false, error: 'bad-sea' }
    const r = resolve(String(root || ''))
    if (isLiveRoot(r) && allowLive !== true) return { ok: false, error: 'live-root-guard' }
    const dataPath = dataPathFor(r, sea)
    if (!existsSync(dataPath)) return { ok: false, error: 'data-missing' }
    const data = JSON.parse(readFileSync(dataPath, 'utf8'))
    const built = buildCardRevision(data, { ...planOpts, sea, now })
    if (!built.ok) return built
    const written = writeDataAtomic(r, sea, data, { allowLive, backup, now })
    if (!written.ok) return { ok: false, error: 'write-failed:' + written.error }
    const ap = appendRevision(r, sea, built.record, { allowLive, now })
    if (!ap.ok) return { ok: false, error: 'ledger-failed:' + ap.error, backup: written.backup, record: built.record }
    return {
      ok: true, revId: built.revId, record: ap.record, ledger: ap.file,
      dataPath, backup: written.backup || null, cardLevel: built.cardLevel, staleAids: built.staleAids,
      gate: built.gate || null, rawTouched: false,
    }
  } catch (e) {
    return { ok: false, error: String((e && e.message) || e) }
  }
}

function findRevision(log, revId) {
  return (log.lines || []).find((x) => x && String(x.revId) === String(revId)) || null
}

function alreadyRolledBack(log, revId) {
  return (log.lines || []).some((x) => x && x.type === 'rollback' && String(x.rollbackOf) === String(revId))
}

/**
 * 按 revId 回滚：恢复 before 快照（状态字段/断言状态），追加 rollback 记录。
 * 默认 dryRun；apply:true 才写盘；live 根需 allowLive:true。
 */
export function rollbackRevision({ root, sea = 'main', revId, apply = false, allowLive = false, force = false, now = Date.now() } = {}) {
  try {
    if (!isSafeSea(sea)) return { ok: false, error: 'bad-sea' }
    const r = resolve(String(root || ''))
    if (apply && isLiveRoot(r) && allowLive !== true) return { ok: false, error: 'live-root-guard' }
    if (!revId) return { ok: false, error: 'missing-revId' }
    const log = readRevisionLog(r, sea)
    const rec = findRevision(log, revId)
    if (!rec) return { ok: false, error: 'revision-not-found' }
    if (rec.type === 'rollback') return { ok: false, error: 'cannot-rollback-rollback' }
    if (alreadyRolledBack(log, revId)) return { ok: false, error: 'already-rolled-back' }
    const dataPath = dataPathFor(r, sea)
    if (!existsSync(dataPath)) return { ok: false, error: 'data-missing' }
    const data = JSON.parse(readFileSync(dataPath, 'utf8'))
    const conflicts = []
    if (!force) {
      for (const ch of (rec.after && rec.after.cards) || []) {
        const cur = (data.points || []).find((p) => p && Number(p.id) === Number(ch.cardId))
        if (!cur) { conflicts.push({ cardId: ch.cardId, why: 'card-missing' }); continue }
        const nowSnap = snapshotCardState(cur)
        if (nowSnap.stateHash !== ch.snap.stateHash) conflicts.push({ cardId: ch.cardId, why: 'card-changed-since-rev' })
      }
    }
    if (conflicts.length && !force) return { ok: false, error: 'state-conflict', conflicts }
    const rollbackId = 'rb-' + now.toString(36) + '-' + shortHash(revId + '|' + now).slice(0, 8)
    const beforeRollback = ((rec.after && rec.after.cards) || []).map((ch) => {
      const cur = (data.points || []).find((p) => p && Number(p.id) === Number(ch.cardId))
      return { cardId: ch.cardId, snap: snapshotCardState(cur) }
    })
    // 还原 before 快照
    for (const ch of (rec.before && rec.before.cards) || []) {
      const cur = (data.points || []).find((p) => p && Number(p.id) === Number(ch.cardId))
      if (!cur) continue
      restoreCardState(cur, ch.snap)
    }
    const rbRecord = {
      v: REV_VERSION, type: 'rollback', revId: rollbackId, rollbackOf: String(revId), at: Number(now) || Date.now(),
      sea, by: 'rollback', mode: String(rec.mode || 'manual'), op: 'L7-rollback',
      cardId: rec.cardId, newId: rec.newId || null,
      why: '按 revId 回滚：' + String(revId),
      reversible: true,
      before: { cards: beforeRollback },
      after: { cards: (rec.before && rec.before.cards) || [] },
      rawTouched: false,
    }
    if (!apply) {
      return {
        ok: true, dryRun: true, revId: String(revId), rollbackId, cards: (rec.before && rec.before.cards || []).map((x) => x.cardId),
        conflicts: force ? conflicts : [], rollbackRecord: rbRecord, rawTouched: false,
      }
    }
    const written = writeDataAtomic(r, sea, data, { allowLive, backup: false, now })
    if (!written.ok) return { ok: false, error: 'write-failed:' + written.error }
    const ap = appendRevision(r, sea, rbRecord, { allowLive, now })
    if (!ap.ok) return { ok: false, error: 'rollback-applied-but-ledger-failed:' + ap.error, record: rbRecord }
    return {
      ok: true, dryRun: false, revId: String(revId), rollbackId, cards: rbRecord.after.cards.map((x) => x.cardId),
      rollbackRecord: ap.record, ledger: ap.file, dataPath, rawTouched: false,
    }
  } catch (e) {
    return { ok: false, error: String((e && e.message) || e) }
  }
}

/**
 * 回滚窗口内自动修订（只回 mode=auto 的 revise；不动人工/用户动作）。
 * apply 默认 false；live 根需 allowLive:true。
 */
export function rollbackSince({ root, sea = 'main', since, apply = false, allowLive = false, now = Date.now() } = {}) {
  try {
    if (!isSafeSea(sea)) return { ok: false, error: 'bad-sea' }
    const r = resolve(String(root || ''))
    if (apply && isLiveRoot(r) && allowLive !== true) return { ok: false, error: 'live-root-guard' }
    const t = Number(since) || 0
    const log = readRevisionLog(r, sea)
    const targets = (log.lines || []).filter((x) => x && x.type === 'revise' && x.mode === 'auto' && Number(x.at) >= t && !alreadyRolledBack(log, x.revId))
    if (!apply) return { ok: true, dryRun: true, count: targets.length, revIds: targets.map((x) => x.revId), rawTouched: false }
    const done = []
    for (const rec of targets.reverse()) {
      const rb = rollbackRevision({ root: r, sea, revId: rec.revId, apply: true, allowLive, now })
      if (rb.ok) done.push({ revId: rec.revId, rollbackId: rb.rollbackId })
      else done.push({ revId: rec.revId, error: rb.error })
    }
    return { ok: done.every((x) => !x.error), count: targets.length, done, rawTouched: false }
  } catch (e) {
    return { ok: false, error: String((e && e.message) || e) }
  }
}

export default {
  REVISION_STATE_FIELDS, revisionLedgerPath, dataPathFor, isLiveRoot, liveRoots,
  readRevisionLog, verifyRevisionLog, appendRevision, snapshotCardState, restoreCardState,
  buildCardRevision, writeDataAtomic, applyBeliefRevision, rollbackRevision, rollbackSince,
}
