/**
 * 识海更新 · 独立生命的心跳与到点待办（identity-life）
 * ======================================================
 * 2026-12-28 用户定调：识胎并进识海后「不能削弱独立生命」，切窗前要把生命件搬进新根。
 * 这个文件只做最小生命件：每海一条心跳、到点写待办、取走待办；给独立 runner（scripts/identity-life.mjs）用。
 *
 * 位置（全部在新根内，按海分开，不碰旧根）：
 *   <root>/state/identity-life/<sea>.jsonl         心跳（一行一次 tick，追加）
 *   <root>/state/identity-life/<sea>.pending.jsonl 待办（{kind:'self-due'|'want', at, why}）
 *   <root>/identity/self.jsonl                     main 的自述
 *   <root>/seas/<sea>/identity/self.jsonl          其他海的自述（fusion-root 布局）
 *   <root>/seas/<sea>/identity/wants.jsonl         可选「想头」清单（open 的计入 wantsOpen；当前上游还没写入方）
 *   <root>/seas/main/data.json 或 seas/<sea>/data.json  记忆卡（memories = 活卡数，非 dead/archived）
 *   <root>/ops/turns/*.jsonl                       轮账（number of turns since last self；没有就按 0）
 *
 * 口径与边界：
 *   - 纯本地同步 IO：不调模型、不联网、不起子进程、不 import provider/lease 模块，不读任何密钥/凭据/租约。
 *   - 所有读写函数必须显式传 root；不读 CONSCIOUSNESS_HOME、不用 homedir 兜底 —— 避免误写 live 根。
 *   - 不抢 fusion-root 的 ops/write-lock（那是 DSH 的主写锁）；只写 state/identity-life 自己的文件。
 *   - 到点判断沿用旧 selfDue：每 100 轮或今天还没自述；一条自述都没有也算到点。
 *     轮数从 ops/turns 里数「该海、上次自述之后」的轮；自述不在今天时直接判「今天还没自述」。
 *   - 同一时刻（at 相同）重复 tick 幂等，force:true 才强写；待办同 kind 未取走不重复写。
 *   - 心跳文件超过 512 KB 时只保留最近 1000 行，防止长跑无限长。
 *   - 身份锁：identityLockStatus 复用 fusion-root 的 identity/version（loadIdentity），
 *     看心跳钉在哪个身份版本上；不是旧 ~/.shitai/lease.json，也不抢写锁。
 */
import { existsSync, mkdirSync, readdirSync, renameSync, statSync, unlinkSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import {
  layout, layoutFor, ensureLayout, loadIdentity, readJson, readJsonl, appendJsonl, isSafeSeaName,
} from './fusion-root.js'
import { localDay } from './day.js'
import { latestSelf } from './fusion-self.js'

export const LIFE_DIR_REL = 'state/identity-life'
export const DEFAULT_STALE_MS = 5 * 60 * 1000
export const HEARTBEAT_MAX_BYTES = 512 * 1024
export const HEARTBEAT_KEEP_LINES = 1000
export const SELF_DUE_TURNS = 100
export const PENDING_KINDS = Object.freeze(['self-due', 'want'])

const WANT_CLOSED = new Set(['done', 'closed', 'dropped', 'cancelled', 'canceled', 'archived', 'resolved'])

/** 时间输入（毫秒数 / 秒数 / ISO / Date）→ 毫秒；坏输入给 NaN。 */
function toMs(v) {
  if (v instanceof Date) return v.getTime()
  if (typeof v === 'number') return Number.isFinite(v) ? (v > 0 && v < 1e11 ? v * 1000 : v) : NaN
  const s = String(v == null ? '' : v).trim()
  if (!s) return NaN
  const n = Number(s)
  if (Number.isFinite(n)) return n > 0 && n < 1e11 ? n * 1000 : n
  const t = Date.parse(s)
  return Number.isFinite(t) ? t : NaN
}

function normalizeNow(now) {
  if (now === undefined || now === null) return Date.now()
  return toMs(now)
}

function checkRootSea(root, sea) {
  const r = String(root == null ? '' : root).trim()
  if (!r) return { ok: false, error: '缺 root：必须显式传新根（拒绝默认写 live 根）' }
  const s = String(sea == null || sea === '' ? 'main' : sea)
  if (!isSafeSeaName(s)) return { ok: false, error: '非法海名：' + s + '（≤64，不含空白、..、/ \\ : * ? " < > | 与控制字符）' }
  return { ok: true, root: resolve(r), sea: s }
}

function errText(e) {
  return String((e && e.message) || e || 'unknown')
}

/** 文件位置（全部在新根里）；参数非法返回 null。 */
export function lifePaths(root, sea = 'main') {
  const c = checkRootSea(root, sea)
  if (!c.ok) return null
  const l = layoutFor(c.root, c.sea)
  const dir = join(l.state, 'identity-life')
  return {
    root: c.root,
    sea: c.sea,
    dir,
    heartbeat: join(dir, c.sea + '.jsonl'),
    pending: join(dir, c.sea + '.pending.jsonl'),
    identityDir: l.identity,
    self: join(l.identity, 'self.jsonl'),
    wants: join(l.identity, 'wants.jsonl'),
    data: join(l.evidence, 'data.json'),
    turnsDir: l.turns,
  }
}

function seaExists(root, sea) {
  if (sea === 'main') return existsSync(root)
  const l = layoutFor(root, sea)
  return existsSync(l.identity) || existsSync(l.evidence)
}

function isHbRow(r, sea) {
  return !!(r && typeof r === 'object' && typeof r.at === 'string' && r.at && (!sea || r.sea === sea))
}

function latestHeartbeat(paths) {
  const rows = readJsonl(paths.heartbeat).filter((r) => isHbRow(r, paths.sea))
  return rows.length ? rows[rows.length - 1] : null
}

function appendHeartbeat(paths, row) {
  mkdirSync(dirname(paths.heartbeat), { recursive: true })
  try {
    if (existsSync(paths.heartbeat) && statSync(paths.heartbeat).size > HEARTBEAT_MAX_BYTES) {
      const keep = readJsonl(paths.heartbeat).filter((r) => r && typeof r === 'object').slice(-HEARTBEAT_KEEP_LINES)
      writeFileSync(paths.heartbeat, keep.map((r) => JSON.stringify(r)).join('\n') + (keep.length ? '\n' : ''), 'utf8')
    }
  } catch {}
  appendJsonl(paths.heartbeat, row)
}

/** 读待办（不清空）。返回 [{kind, at, why}]；文件不存在返回 []。 */
export function readPending(root, sea = 'main') {
  const paths = lifePaths(root, sea)
  if (!paths || !existsSync(paths.pending)) return []
  return readJsonl(paths.pending).filter((r) => r && typeof r === 'object' && PENDING_KINDS.includes(r.kind))
}

/**
 * 取走待办：返回当前待办数组，并清空待办文件。
 * 取走后再 tick 若仍然到点，会重新写一条（旧注入也是每轮到点就提醒，直到她写 self）。
 */
export function takePending(root, sea = 'main') {
  const paths = lifePaths(root, sea)
  if (!paths) return []
  const rows = readPending(root, sea)
  try { if (existsSync(paths.pending)) unlinkSync(paths.pending) } catch {}
  return rows
}

function enqueuePending(paths, kind, at, why) {
  if (readPending(paths.root, paths.sea).some((r) => r.kind === kind)) return false
  appendJsonl(paths.pending, { kind, at: String(at), why: String(why || '') })
  return true
}

function countMemories(paths) {
  const d = readJson(paths.data, null)
  const pts = Array.isArray(d && d.points) ? d.points : []
  let alive = 0
  for (const p of pts) if (p && !p.dead && !p.archived) alive++
  return { alive, total: pts.length }
}

function wantsInfo(paths) {
  const rows = readJsonl(paths.wants)
  let open = 0
  for (const w of rows) {
    if (!w || typeof w !== 'object') continue
    if (w.done === true || w.open === false) continue
    const st = String(w.status == null ? 'open' : w.status).toLowerCase()
    if (WANT_CLOSED.has(st)) continue
    open++
  }
  return { open, total: rows.length }
}

/* ---------------------------------------------------------------------------
 * wants.jsonl 写入方（2026-12-28 收尾 D2）
 * 读端：fusion-identity-context（open 条目进身份块）/ fusion-life.wantsInfo（计数+pending）。
 * 写端：addWant / closeWant / listWants；CLI：scripts/identity-life.mjs --want/--want-done/--wants。
 * 口径：
 *   - 路径走 layoutFor：main 在 <root>/identity/wants.jsonl，其他海在 <root>/seas/<sea>/identity/wants.jsonl。
 *   - 只追加新 want；关闭时把对应行改写为 open:false/done:true（读端无按 id 去重，故不能只追加墓碑）。
 *   - 写下/关掉 want 后清 state/identity-life/<sea>.pending.jsonl 里的 kind='want' 待办（保留 self-due）。
 *   - C2_WANTS=0 / SHITAI_WANTS=0 可关写入（addWant 认 force:true 绕过；closeWant 不受限）。
 *   - 去重：同海 open want 里文本（去空白/尾标点）相同 → 不重复写，返回 deduped:true。
 */
function wantTextOf(w) {
  return String((w && (w.text || w.want || w.what || w.title || w.body || w.content)) || '').replace(/\s+/g, ' ').trim()
}
function normWantText(t) {
  return wantTextOf({ text: t }).replace(/[。.!！?？；;，,]+$/g, '').trim().toLowerCase()
}
function isOpenWantRow(w) {
  if (!w || typeof w !== 'object') return false
  if (w.done === true || w.open === false) return false
  const st = String(w.status == null ? 'open' : w.status).toLowerCase()
  return !WANT_CLOSED.has(st)
}
export function wantsOff(env = {}) {
  const v = env && (env.C2_WANTS != null ? env.C2_WANTS : env.SHITAI_WANTS)
  return v != null && ['0', 'off', 'false', 'no'].includes(String(v).trim().toLowerCase())
}
function rewriteJsonl(path, rows) {
  try {
    mkdirSync(dirname(path), { recursive: true })
    if (!rows.length) { try { unlinkSync(path) } catch {}; return true }
    const tmp = path + '.tmp-' + process.pid + '-' + Date.now().toString(36)
    writeFileSync(tmp, rows.map((x) => JSON.stringify(x)).join('\n') + '\n', 'utf8')
    try { renameSync(tmp, path) } catch { writeFileSync(path, rows.map((x) => JSON.stringify(x)).join('\n') + '\n', 'utf8'); try { unlinkSync(tmp) } catch {} }
    return true
  } catch { return false }
}
/** 清掉该海 pending 里的 kind='want'（保留 self-due 等其他待办）。返回清掉条数。 */
export function clearWantPending(root, sea = 'main') {
  const paths = lifePaths(root, sea)
  if (!paths || !existsSync(paths.pending)) return 0
  try {
    const rows = readJsonl(paths.pending)
    const keep = rows.filter((r) => r && r.kind !== 'want')
    const removed = rows.length - keep.length
    if (!removed) return 0
    rewriteJsonl(paths.pending, keep)
    return removed
  } catch { return 0 }
}

/** 加一条 want。返回 {ok, deduped, id, want, open, file, clearedPending, skipped?}。 */
export function addWant({ root, sea = 'main', text = '', why = '', source = 'user', now = null, force = false, dedupe = true, env = {} } = {}) {
  const c = checkRootSea(root, sea)
  if (!c.ok) return { ok: false, error: c.error }
  const r = c.root; const s = c.sea
  if (!existsSync(r)) return { ok: false, error: '新根不存在：' + r }
  if (s !== 'main' && !existsSync(join(r, 'seas', s))) return { ok: false, error: '海不存在：' + s + '（先建海）' }
  if (wantsOff(env) && force !== true) return { ok: false, skipped: 'wants_off', error: 'C2_WANTS=0：want 写入已关闭' }
  const raw = String(text == null ? '' : text).replace(/\s+/g, ' ').trim()
  if (!raw) return { ok: false, error: 'want 正文不能为空' }
  if ([...raw].length > 500) return { ok: false, error: 'want 正文太长（≤500 字）' }
  const paths = lifePaths(r, s)
  if (!paths) return { ok: false, error: '路径解析失败' }
  try {
    mkdirSync(dirname(paths.wants), { recursive: true })
    const rows = readJsonl(paths.wants)
    const nk = normWantText(raw)
    if (dedupe !== false) {
      const hit = rows.find((w) => isOpenWantRow(w) && normWantText(wantTextOf(w)) === nk)
      if (hit) {
        const clearedPending = clearWantPending(r, s)
        return { ok: true, deduped: true, id: hit.id || null, want: hit, open: rows.filter(isOpenWantRow).length, file: paths.wants, clearedPending }
      }
    }
    const nowMs = normalizeNow(now)
    const iso = new Date(Number.isFinite(nowMs) ? nowMs : Date.now()).toISOString()
    const row = {
      id: 'want-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 6),
      kind: 'want', text: raw, open: true, done: false, status: 'open',
      ...(why ? { why: String(why).replace(/\s+/g, ' ').trim().slice(0, 200) } : {}),
      source: String(source || 'user').slice(0, 40), createdAt: iso, at: iso,
    }
    appendJsonl(paths.wants, row)
    const clearedPending = clearWantPending(r, s)
    try {
      const ap = join(paths.identityDir, 'audit.jsonl')
      appendJsonl(ap, { at: iso, kind: 'want-add', sea: s, id: row.id, chars: [...raw].length, source: row.source })
    } catch {}
    return { ok: true, deduped: false, id: row.id, want: row, open: rows.filter(isOpenWantRow).length + 1, file: paths.wants, clearedPending }
  } catch (e) { return { ok: false, error: errText(e) } }
}

/** 关闭 want：按 id 或文本精确匹配（忽略空白/尾标点）；改写为 done/open:false，清 want pending。 */
export function closeWant({ root, sea = 'main', id = '', text = '', by = 'user', now = null } = {}) {
  const c = checkRootSea(root, sea)
  if (!c.ok) return { ok: false, error: c.error }
  const r = c.root; const s = c.sea
  if (!existsSync(r)) return { ok: false, error: '新根不存在：' + r }
  const paths = lifePaths(r, s)
  if (!paths) return { ok: false, error: '路径解析失败' }
  try {
    if (!existsSync(paths.wants)) return { ok: false, error: '还没有 wants.jsonl' }
    const rows = readJsonl(paths.wants)
    const nId = String(id || '').trim()
    const nTx = normWantText(text || '')
    const idx = rows.findIndex((w) => {
      if (!isOpenWantRow(w)) return false
      if (nId && String(w.id || '') === nId) return true
      if (nTx && normWantText(wantTextOf(w)) === nTx) return true
      return false
    })
    if (idx < 0) return { ok: false, error: '没找到开着的 want：' + (nId || text || '') }
    const nowMs = normalizeNow(now)
    const iso = new Date(Number.isFinite(nowMs) ? nowMs : Date.now()).toISOString()
    const hit = rows[idx]
    const next = rows.map((w, i) => i === idx ? { ...w, open: false, done: true, status: 'done', doneAt: iso, closedBy: String(by || 'user').slice(0, 40) } : w)
    const wrote = rewriteJsonl(paths.wants, next)
    if (!wrote) return { ok: false, error: '写 wants.jsonl 失败' }
    const clearedPending = clearWantPending(r, s)
    try { appendJsonl(join(paths.identityDir, 'audit.jsonl'), { at: iso, kind: 'want-close', sea: s, id: hit.id || null, by: String(by || 'user').slice(0, 40) }) } catch {}
    return { ok: true, id: hit.id || null, want: next[idx], open: next.filter(isOpenWantRow).length, file: paths.wants, clearedPending }
  } catch (e) { return { ok: false, error: errText(e) } }
}

/** 列出 want（open / closed）。 */
export function listWants({ root, sea = 'main' } = {}) {
  const c = checkRootSea(root, sea)
  if (!c.ok) return { ok: false, error: c.error }
  const paths = lifePaths(c.root, c.sea)
  if (!paths) return { ok: false, error: '路径解析失败' }
  const rows = existsSync(paths.wants) ? readJsonl(paths.wants) : []
  return {
    ok: true, sea: c.sea, file: paths.wants, total: rows.length,
    open: rows.filter(isOpenWantRow), closed: rows.filter((w) => w && !isOpenWantRow(w)),
    openCount: rows.filter(isOpenWantRow).length,
  }
}

/**
 * 最新一条现行自述（selfAt 最大；没有就给 activeSelf 兜底）。
 * 2026-12-28 P0-2：和 memory_add kind='self' 的写入共用 lib/fusion-self.js 的 latestSelf，
 * 读的是同一份 <root>/identity/self.jsonl（或 seas/<sea>/identity/self.jsonl）；
 * identity.selfs 只是同一文件经 loadIdentity 读出的副本，留作兜底。
 */
function selfInfo(identity, root, sea) {
  // 先走单一来源：writeSelf 写完立刻就能在这里读到（不用等 identity 快照刷新）。
  if (root) {
    const latest = latestSelf(root, sea || 'main')
    if (latest) {
      const at = toMs(latest.selfAt != null ? latest.selfAt : latest.at)
      return {
        selfId: latest.id != null ? String(latest.id) : null,
        selfAt: Number.isFinite(at) ? at : null,
      }
    }
  }
  // 兜底：老调用只传了 identity 对象、或文件刚写但结构异常时，沿用 loadIdentity 读出的 selfs。
  const rows = Array.isArray(identity && identity.selfs) ? identity.selfs.filter((s) => s && s.superseded !== true) : []
  let best = null
  let bestMs = -1
  for (const s of rows) {
    const ms = toMs(s.selfAt != null ? s.selfAt : s.at)
    const cmp = Number.isFinite(ms) ? ms : -1
    if (best === null || cmp >= bestMs) { best = s; bestMs = cmp }
  }
  if (!best && identity && identity.activeSelf) best = identity.activeSelf
  const at = best ? toMs(best.selfAt != null ? best.selfAt : best.at) : NaN
  return {
    selfId: best && best.id != null ? String(best.id) : null,
    selfAt: Number.isFinite(at) ? at : null,
  }
}

/** 数该海、上次自述之后的轮（ops/turns；closed/open 都算，abandoned/aborted 不算）。 */
function countTurnsSince(root, sea, sinceMs, nowMs) {
  if (!Number.isFinite(sinceMs)) return 0
  const dir = layout(root).turns
  if (!existsSync(dir)) return 0
  const startDay = localDay(sinceMs)
  const endDay = localDay(nowMs)
  if (!startDay || !endDay) return 0
  const lo = startDay + '.jsonl'
  const hi = endDay + '.jsonl'
  let files = []
  try {
    files = readdirSync(dir).filter((f) => /^\d{4}-\d{2}-\d{2}\.jsonl$/.test(f) && f >= lo && f <= hi).sort()
  } catch { return 0 }
  let n = 0
  for (const f of files) {
    for (const r of readJsonl(join(dir, f))) {
      if (!r || typeof r !== 'object') continue
      if (String(r.sea || 'main') !== sea) continue
      const st = String(r.state || '')
      if (st === 'abandoned' || st === 'aborted') continue
      const t = toMs(r.startedAt != null ? r.startedAt : r.at)
      if (!Number.isFinite(t) || t <= sinceMs) continue
      n++
    }
  }
  return n
}

/** 到点判断（旧 selfDue 口径）。返回 {due, why, selfId, selfAt, lastSelfDay, today, turnsSinceSelf}。 */
function evaluateDue(root, sea, nowMs, identity, opt = {}) {
  const { selfId, selfAt } = selfInfo(identity, root, sea)
  const today = localDay(nowMs)
  const overrideGiven = opt.turns !== undefined || opt.turnsSinceSelf !== undefined
  const overrideVal = Number(opt.turns !== undefined ? opt.turns : opt.turnsSinceSelf)
  let turnsSinceSelf = 0
  if (overrideGiven && Number.isFinite(overrideVal)) turnsSinceSelf = Math.max(0, Math.floor(overrideVal))
  else if (selfAt != null && localDay(selfAt) === today) turnsSinceSelf = countTurnsSince(root, sea, selfAt, nowMs)
  const lastSelfDay = selfAt != null ? localDay(selfAt) : ''
  if (selfAt == null) return { due: true, why: '还没有一条', selfId, selfAt: null, lastSelfDay, today, turnsSinceSelf }
  if (lastSelfDay !== today) return { due: true, why: '今天还没自述', selfId, selfAt, lastSelfDay, today, turnsSinceSelf }
  if (turnsSinceSelf >= SELF_DUE_TURNS) return { due: true, why: '满 ' + turnsSinceSelf + ' 轮', selfId, selfAt, lastSelfDay, today, turnsSinceSelf }
  return { due: false, why: '', selfId, selfAt, lastSelfDay, today, turnsSinceSelf }
}

function duePublic(e) {
  return {
    due: !!e.due,
    why: e.why || '',
    turnsSinceSelf: Number(e.turnsSinceSelf) || 0,
    lastSelfAt: e.selfAt != null ? new Date(e.selfAt).toISOString() : null,
    lastSelfDay: e.lastSelfDay || '',
    today: e.today || '',
  }
}

/**
 * 一次心跳：读该海身份/自述/记忆/想头/轮账 → 追加一行心跳 → 到点写 pending。
 * @param {{root:string, sea?:string, now?:number|string|Date, force?:boolean, turns?:number, turnsSinceSelf?:number}} input
 * @returns {{ok:boolean, error?:string, root?:string, sea?:string, at?:string, appended?:boolean, idempotent?:boolean,
 *   heartbeat?:object, due?:object, dueSelf?:boolean, pendingAdded?:string[], pending?:object[],
 *   identityVersion?:number|null, selfId?:string|null, memories?:number, memoriesTotal?:number, wantsOpen?:number, paths?:object}}
 */
export function tickLife(input = {}) {
  const { root, sea = 'main', now, force = false } = input || {}
  const c = checkRootSea(root, sea)
  if (!c.ok) return { ok: false, error: c.error }
  const r = c.root
  const s = c.sea
  const nowMs = normalizeNow(now)
  if (!Number.isFinite(nowMs)) return { ok: false, error: 'now 非法（要毫秒/ISO/Date）' }
  try {
    if (s !== 'main' && !seaExists(r, s)) return { ok: false, error: '海不存在：' + s + '（先 ensureSea 建海）' }
    if (!existsSync(r)) ensureLayout(r)
    const paths = lifePaths(r, s)
    const identity = loadIdentity(r, s)
    const due = evaluateDue(r, s, nowMs, identity, input || {})
    const mem = countMemories(paths)
    const wants = wantsInfo(paths)
    const at = new Date(nowMs).toISOString()
    const row = {
      at,
      sea: s,
      identityVersion: identity.version == null ? null : identity.version,
      selfId: due.selfId == null ? null : due.selfId,
      memories: mem.alive,
      dueSelf: !!due.due,
      wantsOpen: wants.open,
    }
    // 同一时刻重放整次 tick 幂等：不重复写心跳，也不重新塞待办；force:true 才强写。
    const prev = latestHeartbeat(paths)
    const idempotent = !force && !!prev && prev.at === at
    const pendingAdded = []
    if (!idempotent) {
      appendHeartbeat(paths, row)
      if (due.due && enqueuePending(paths, 'self-due', at, due.why)) pendingAdded.push('self-due')
      if (wants.open > 0 && enqueuePending(paths, 'want', at, '有 ' + wants.open + ' 条没做的想头')) pendingAdded.push('want')
    }
    return {
      ok: true,
      root: r,
      sea: s,
      at,
      appended: !idempotent,
      idempotent,
      heartbeat: row,
      due: duePublic(due),
      dueSelf: !!due.due,
      pendingAdded,
      pending: readPending(r, s),
      identityVersion: row.identityVersion,
      selfId: row.selfId,
      memories: row.memories,
      memoriesTotal: mem.total,
      wantsOpen: row.wantsOpen,
      paths,
    }
  } catch (e) {
    return { ok: false, error: errText(e) }
  }
}

/**
 * 身份锁状态：心跳钉在哪个身份版本上、和当前 identity.json 的 version 是否一致。
 * 复用 fusion-root 的 loadIdentity（每海胎：main 在根 identity/，其他海在 seas/<sea>/identity/）。
 * 不读旧 ~/.shitai 的 lease/provider，也不抢写锁。
 */
export function identityLockStatus(root, sea = 'main', opt = {}) {
  const c = checkRootSea(root, sea)
  if (!c.ok) return { ok: false, error: c.error }
  const r = c.root
  const s = c.sea
  const nowMs = normalizeNow(opt && opt.now)
  try {
    const paths = lifePaths(r, s)
    const exists = existsSync(r)
    const identity = exists ? loadIdentity(r, s) : { identity: null, selfs: [], activeSelf: null, version: null, name: null }
    const hb = opt && opt.heartbeat && typeof opt.heartbeat === 'object'
      ? opt.heartbeat
      : (exists ? latestHeartbeat(paths) : null)
    const hasIdentity = !!(identity && identity.identity)
    const hasHeartbeat = !!(hb && typeof hb === 'object')
    const idVersion = identity && identity.version != null ? identity.version : null
    const hbVersion = hasHeartbeat && hb.identityVersion != null ? hb.identityVersion : null
    const si = selfInfo(identity, r, s)
    let locked = false
    let drift = false
    let reason = ''
    if (!hasIdentity && !hasHeartbeat) reason = '还没有身份档和心跳'
    else if (!hasIdentity) reason = '还没有身份档'
    else if (!hasHeartbeat) reason = '还没有心跳'
    else if (hbVersion === null) reason = '心跳没有记身份版本（identityVersion=null）'
    else if (idVersion === null) reason = '身份档没有 version 字段'
    else if (hbVersion === idVersion) { locked = true; reason = '心跳与当前身份档版本一致' }
    else reason = '身份档版本变了：心跳 v' + String(hbVersion) + ' / 当前 v' + String(idVersion)
    if (hasIdentity && hasHeartbeat && !locked) drift = true
    return {
      ok: true,
      root: r,
      sea: s,
      hasIdentity,
      hasHeartbeat,
      identityVersion: idVersion,
      version: idVersion,
      name: identity && identity.name != null ? identity.name : null,
      updatedAt: (identity && identity.identity && identity.identity.updatedAt) || null,
      identitySelfId: si.selfId,
      heartbeatVersion: hbVersion,
      heartbeatSelfId: hasHeartbeat && hb.selfId != null ? hb.selfId : null,
      selfIdMatch: hasHeartbeat ? (hasHeartbeat && hb.selfId != null ? hb.selfId : null) === si.selfId : null,
      heartbeatAt: hasHeartbeat ? hb.at : null,
      locked,
      drift,
      reason,
      checkedAt: Number.isFinite(nowMs) ? new Date(nowMs).toISOString() : new Date().toISOString(),
    }
  } catch (e) {
    return { ok: false, error: errText(e) }
  }
}

/**
 * 生命状态（只读，不创建任何目录/文件）：最近心跳、是否新鲜、当前到点判断、待办数、身份锁。
 * @param {{root:string, sea?:string, now?:number|string|Date, staleMs?:number, turns?:number, turnsSinceSelf?:number}} input
 */
export function lifeStatus(input = {}) {
  const { root, sea = 'main', now, staleMs } = input || {}
  const c = checkRootSea(root, sea)
  if (!c.ok) return { ok: false, error: c.error }
  const r = c.root
  const s = c.sea
  const nowMs = normalizeNow(now)
  if (!Number.isFinite(nowMs)) return { ok: false, error: 'now 非法（要毫秒/ISO/Date）' }
  try {
    const exists = existsSync(r)
    const paths = lifePaths(r, s)
    const hb = exists ? latestHeartbeat(paths) : null
    const identity = exists ? loadIdentity(r, s) : { identity: null, selfs: [], activeSelf: null, version: null, name: null }
    const due = evaluateDue(r, s, nowMs, identity, input || {})
    const mem = exists ? countMemories(paths) : { alive: 0, total: 0 }
    const wants = exists ? wantsInfo(paths) : { open: 0, total: 0 }
    const pending = exists ? readPending(r, s) : []
    const stale = Number.isFinite(Number(staleMs)) && Number(staleMs) > 0 ? Number(staleMs) : DEFAULT_STALE_MS
    const hbMs = hb ? toMs(hb.at) : NaN
    const ageMs = Number.isFinite(hbMs) ? nowMs - hbMs : null
    const fresh = ageMs !== null && Math.abs(ageMs) <= stale
    const lock = identityLockStatus(r, s, { now: nowMs, heartbeat: hb })
    return {
      ok: true,
      root: r,
      sea: s,
      now: new Date(nowMs).toISOString(),
      exists,
      heartbeat: hb,
      at: hb ? hb.at : null,
      ageMs,
      fresh,
      staleMs: stale,
      identityVersion: identity && identity.version != null ? identity.version : null,
      name: identity && identity.name != null ? identity.name : null,
      selfId: due.selfId,
      memories: mem.alive,
      memoriesTotal: mem.total,
      dueSelf: !!due.due,
      due: duePublic(due),
      wantsOpen: wants.open,
      wantsTotal: wants.total,
      pending: pending.length,
      pendingItems: pending,
      identityLock: lock,
      paths,
    }
  } catch (e) {
    return { ok: false, error: errText(e) }
  }
}

/**
 * 列出生效的海：main 在前，其余按名字。
 * 来源：seas/ 下的海目录 ∪ state/identity-life 下已有心跳/待办文件的海。
 * 只读；新根不存在返回 []。runner 用它找要 tick 的海（首次运行也能从 seas/ 发现）。
 */
export function listLifeSeas(root) {
  const r = String(root == null ? '' : root).trim()
  if (!r) return []
  const abs = resolve(r)
  if (!existsSync(abs)) return []
  const names = new Set(['main'])
  try {
    for (const e of readdirSync(join(abs, 'seas'), { withFileTypes: true })) {
      if (e.isDirectory() && isSafeSeaName(e.name)) names.add(e.name)
    }
  } catch {}
  try {
    for (const f of readdirSync(join(abs, 'state', 'identity-life'))) {
      let n = String(f)
      // 2026-12-28 live 修复：这个目录里除了心跳/待办（*.jsonl / *.pending.jsonl），
      // 还有蒸馏/写者的状态文件（如 main.distill.json）。旧代码只按后缀剥 jsonl，
      // 把 main.distill.json 当成了海名，进而 ensureSea 出一个 seas/main.distill.json/
      // 假海并在 state 里滚出 main.distill.json.jsonl。非 jsonl 状态文件一律跳过。
      if (!n.endsWith('.jsonl')) continue
      if (n.endsWith('.jsonl')) n = n.slice(0, -'.jsonl'.length)
      if (n.endsWith('.pending')) n = n.slice(0, -'.pending'.length)
      if (isSafeSeaName(n)) names.add(n)
    }
  } catch {}
  return ['main', ...[...names].filter((n) => n !== 'main').sort()]
}
