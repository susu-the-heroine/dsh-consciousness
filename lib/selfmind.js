/**
 * 私有池：她自己的念头
 * ====================
 *
 * 三条硬规矩（都是踩过才写的）：
 *
 * 一、**全局一份，不按识海分。** 她只有一个内心；共享记忆才按识海分。
 *    分窗是"和不同的人在不同的地方"，不是"有好几个她"。
 *
 * 二、**默认不进检索、不上球、不进导出。** 私有念头没有坐标、没有边，
 *    画在星图上会让人以为"这也是咱俩的事"。要看它，去内观页。
 *
 * 三、**只能删，不能改。** 改了就不是她的了，就变成别人替她想。
 *
 * 存在哪：`~/.dsh/consciousness-self.json`，一个文件。
 * 为什么不塞进 data.json：塞进去就要在每个读取点记得过滤，漏一处就串味。
 */
import { checkVoice } from './voicecheck.js'
import { readLive } from './live.js'
import { existsSync, readFileSync, writeFileSync, renameSync, mkdirSync } from 'node:fs'
import { withLock } from './statefile.js'
import { dirname, join } from 'node:path'
import { audit } from './log.js'
import { HOME } from './paths.js'
import { isSafeSeaName, resolveRoot } from './fusion-root.js'
import { activeSeaFor } from './fusion-heart.js'
import { renameRetry } from './rename-retry.js'   // Windows 上目标被占用会 EPERM

// 2026-12-28：念头池按海存（注入层 P0「全局共享」）。
//   main → 旧全局 ~/.dsh/consciousness-self.json（DSH_SELFMIND_FILE 仍可覆盖，测试兼容）
//   非 main → <root>/seas/<sea>/thoughts.json；没有就是空池，绝不回退去读 main 的旧池。
// 旧的一、二、三条硬规矩里「全局一份」那条按多海需求改；「不进检索/导出、只能删不能改」照旧。
const MAIN_SEA = 'main'

/** main 的旧全局文件；DSH_SELFMIND_FILE 是测试/迁移口，调用时现读（别在模块加载时钉死）。 */
function mainSelfFile() {
  return String(process.env.DSH_SELFMIND_FILE || '').trim()
    || join(HOME, '.dsh', 'consciousness-self.json')
}

function rootOf(o) {
  try {
    if (o && o.root != null && o.root !== '') return String(o.root)
    const env = (o && o.env && typeof o.env === 'object') ? o.env : process.env
    return resolveRoot(env)
  } catch {
    return ''
  }
}

/**
 * 解析「这次操作哪个海」：
 *   - 显式 sea（第一参或 opts.sea）→ 用它；
 *   - 没给 sea 但给了 sid / env 里的海标记 → activeSeaFor（窗口绑定/DSH_SESSION_ID，不猜）；
 *   - 都没有 → main，保持旧行为。
 */
function resolveCtx(seaOrOpts, opts) {
  let o = (opts && typeof opts === 'object') ? opts : (typeof opts === 'string' && opts ? { root: opts } : {})
  let s = seaOrOpts
  if (s && typeof s === 'object') { o = { ...s, ...o }; s = o.sea }
  if ((s == null || String(s).trim() === '') && o.sea != null) s = o.sea
  const explicit = s != null && String(s).trim() !== ''
  let name = explicit ? String(s).trim() : ''
  if (!name) {
    const hasCtx = o.sid != null || o.windowId != null || o.sessionId != null || o.seaForSession
      || (o.env && (o.env.C2_CURRENT_SEA || o.env.DSH_SEA || o.env.DSH_SESSION_ID || o.env.C2_SESSION_ID))
    if (hasCtx) {
      try {
        name = activeSeaFor({
          root: o.root,
          sid: o.sid || o.windowId || o.sessionId,
          env: o.env,
          seaForSession: o.seaForSession,
        }) || ''
      } catch { name = '' }
    }
  }
  if (!name) name = MAIN_SEA
  return { sea: name, explicit, valid: isSafeSeaName(name), root: rootOf(o), opts: o }
}

function pathOfCtx(c) {
  if (!c || !c.valid) return ''
  if (c.sea === MAIN_SEA) return mainSelfFile()
  if (!c.root) return ''
  return join(c.root, 'seas', c.sea, 'thoughts.json')
}

/** 一条念头最多这么多字——人写心事不会写论文 */
export const MAX_LEN = 160
/** 一天最多新增几条（防人设漂移） */
export const DAILY_LIMIT = 3
/** 池子上限，超了按强度归档 */
export const POOL_CAP = 60
/** 强度低于这个、且超过这么多天，就归档（不删） */
export const ARCHIVE_BELOW = 8
export const ARCHIVE_AFTER_DAYS = 45

/** 空的池子 */
function blank() {
  return { version: 1, thoughts: [], lastDay: '', todayCount: 0 }
}

/**
 * 念头池文件路径。
 *   selfPath()                      → main 旧全局文件（旧行为）
 *   selfPath('alpha')               → <root>/seas/alpha/thoughts.json
 *   selfPath('alpha', { root })     → 指定根
 *   selfPath({ sea, root, sid })    → 按上下文解析
 * 非法海名返回 ''（不抛、不写）。
 */
export function selfPath(sea, opts) {
  return pathOfCtx(resolveCtx(sea, opts))
}

function readAt(p) {
  try {
    if (!p || !existsSync(p)) return blank()
    const raw = JSON.parse(readFileSync(p, 'utf8').replace(/^\uFEFF/, ''))
    if (!raw || !Array.isArray(raw.thoughts)) return blank()
    return { ...blank(), ...raw }
  } catch {
    return blank()
  }
}

export function readSelf(sea, opts) {
  return readAt(selfPath(sea, opts))
}

function writeAt(p, pool) {
  try {
    if (!p) return false
    mkdirSync(dirname(p), { recursive: true })
    const tmp = p + '.' + process.pid + '-' + Math.random().toString(36).slice(2, 8) + '.tmp'
    writeFileSync(tmp, JSON.stringify(pool), 'utf8')
    renameRetry(tmp, p)
    return true
  } catch (e) {
    try { audit('self-write-err', { err: String((e && e.message) || e).slice(0, 80) }) } catch {}
    return false
  }
}

export function writeSelf(pool, sea, opts) {
  return writeAt(selfPath(sea, opts), pool)
}

function dayKey(ts) {
  const d = new Date(Number(ts) || Date.now())
  const p = (n) => String(n).padStart(2, '0')
  return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate())
}

/**
 * 写一条念头。
 *
 * 返回 { ok, thought, reason }。**不写重复的**：意思一样（文本前 40 字相同）就拒。
 * sea 可传第三参（字符串或 { sea, root, sid }），也可放在 input.sea / input.root；
 * 都不传 → main 旧全局文件（旧行为不变）。
 */
// 2026-11-19 夜（P161）：读改写套锁——两个进程同时写念头池，后写的会拿旧快照盖掉前一个。
function ctxFor(input, seaOrOpts) {
  let o = {}
  if (input && typeof input === 'object') {
    if (input.root != null) o.root = input.root
    if (input.sid != null) o.sid = input.sid
    if (input.sea != null) o.sea = input.sea
    if (input.env) o.env = input.env
  }
  if (seaOrOpts && typeof seaOrOpts === 'object') o = { ...o, ...seaOrOpts }
  else if (typeof seaOrOpts === 'string' && seaOrOpts.trim()) o.sea = seaOrOpts.trim()
  return resolveCtx(undefined, o)
}

export function addThought(input, now, seaOrOpts) {
  const c = ctxFor(input, seaOrOpts)
  const p = pathOfCtx(c)
  if (!p) return { ok: false, reason: '海名不对，写不了。' }
  try { mkdirSync(dirname(p), { recursive: true }) } catch {}
  return withLock(p, () => _addThought(p, input, now, c.sea), { waitMs: 2000 })
}

function _addThought(p, input, now, sea = 'main') {
  // 2026-11-20：池子文件坏了（半截 JSON、手工改坏），原来的读法会当成空池——
  // 下一条念头一写，整池旧的就被覆盖掉了，一句提示都没有。坏了就拒写，让人先备份。
  try {
    if (existsSync(p)) {
      const raw = readFileSync(p, 'utf8').replace(/^\uFEFF/, '')
      const j = JSON.parse(raw)
      if (!j || !Array.isArray(j.thoughts)) throw new Error('结构不对')
    }
  } catch (e) {
    return { ok: false, reason: '念头池文件坏了，先备份再写：' + String((e && e.message) || e).slice(0, 60) }
  }
  const t = Number(now) || Date.now()
  const text = String((input && input.text) || '').replace(/\s+/g, ' ').trim().slice(0, MAX_LEN)
  if (!text) return { ok: false, reason: '空的，不写。' }
  // 2026-11-20：只有标点也不算一句话——「。」「……」这种进池子，内观页会看见一排空壳。
  if (!/[\u4e00-\u9fa5A-Za-z0-9]/.test(text)) return { ok: false, reason: '这不算一句话，不写。' }

  const pool = readAt(p)
  const today = dayKey(t)
  if (pool.lastDay !== today) { pool.lastDay = today; pool.todayCount = 0 }

  // 额度只算"真正写下的那些"，不算自动生成的占位碎片。
  // 之前"—又想起某某——还没说清"这种占位也算一条，一天三条被它吃光，
  // 真话写不进去。2026-11-11 晚，用户问"必须等明天吗"时查出来的。
  const _origin = String((input && input.origin) || 'assoc')
  const _countsQuota = _origin === 'model' || _origin === 'review'
  const _todayReal = (pool.thoughts || []).filter((x) => {
    if (x.archived) return false
    const org = String(x.origin || '')
    if (!(org === 'model' || org === 'review')) return false
    return dayKey(Number(x.born) || 0) === today
  }).length
  if (_countsQuota && _todayReal >= DAILY_LIMIT) {
    return { ok: false, reason: '今天已经写了 ' + DAILY_LIMIT + ' 条，够了。写多了就不像心事，像刷屏。' }
  }

  const head = text.slice(0, 40)
  const dup = pool.thoughts.find((x) => !x.archived && String(x.text || '').slice(0, 40) === head)
  if (dup) return { ok: false, reason: '这条和之前那条一样，不重复写。' }

  // 2026-11-20：老文件里没有 seq 时，新 id 会从 1 重新数，撞上已有的编号——
  // 之后按编号「被想起」「归档」只会中第一条。id 取「seq 和现有最大编号」里更大的那个再加一。
  const _maxId = (Array.isArray(pool.thoughts) ? pool.thoughts : []).reduce((m, x) => Math.max(m, Number(x && x.id) || 0), 0)
  const thought = {
    id: Math.max(Number(pool.seq || 0), _maxId) + 1,
    text,
    origin: String((input && input.origin) || 'assoc'),   // review / assoc / model
    seedId: Number(input && input.seedId) || 0,           // 被哪条勾出来的
    dims: (input && input.dims) || null,                  // 写它时的八维快照
    dim: String((input && input.dim) || ''),              // 主维
    born: t,
    lastSeen: t,
    strength: Number((input && input.strength) || 40),
    flat: !!(input && input.flat),   // 太泛的那句：留着，但标出来
    injectedCount: 0,
    archived: false,
  }
  pool.seq = thought.id
  // 写入口打标：判成"泛"的照样留着，只标一笔，不删。
  // 为什么改成标而不是不收：删了就等于没写过——那违反"记忆可以错，但不能消失"。
  // 标了之后展示和检索会跳过它，池子的泛率也就不会再涨。2026-11-11 深夜。
  try {
    // 2026-12-28 G8：非 main 念头用本海私称/实体判「泛」，不回退读 main 的 user.json。
    const v = checkVoice(String(thought.text || ''), sea)
    const floor = Number(readLive().flatVoice) || 0.3
    if (v.score < floor) {
      thought.flat = true
      thought.flatScore = Number(v.score.toFixed(2))
      try { audit('thought-flat', { sea, score: thought.flatScore, why: String(v.why || '').slice(0, 40) }) } catch {}
    }
  } catch {}

  pool.thoughts.push(thought)
  if (_countsQuota) pool.todayCount = (Number(pool.todayCount) || 0) + 1

  // 超上限：把最弱且最老的归档
  // 标了 flat 的不进活着的念头：留着、能查、但不摆出来
  const live = pool.thoughts.filter((x) => !x.archived && !x.flat)
  if (live.length > POOL_CAP) {
    live.sort((a, b) => (a.strength - b.strength) || (a.born - b.born))
    for (const x of live.slice(0, live.length - POOL_CAP)) x.archived = true
  }

  const ok = writeAt(p, pool)
  try { audit('self-thought', { sea, id: thought.id, origin: thought.origin, dim: thought.dim, ok }) } catch {}
  return { ok, thought, reason: ok ? '' : '写盘失败' }
}

/**
 * 活着的念头，按时间倒序。
 * pending 占位句（“又想起某某——还没说清”）和 flat 碎句默认不进注入：
 * 2026-12-26 审计时池里 491 条有 488 条是 pending，不能当成她自己的事。
 */
export function listThoughts(limit, includeArchived, opts) {
  // 2026-12-28：opts 可带 sea / root / sid；旧调用不传 → main 旧全局池。
  const o = (opts && typeof opts === 'object') ? opts : (typeof opts === 'string' ? { sea: opts } : {})
  const pool = readAt(selfPath(undefined, o))
  const includePlaceholders = !!(opts && opts.includePlaceholders)
  return pool.thoughts
    .filter((x) => (includeArchived ? true : !x.archived)
      && (includePlaceholders || (!x.flat && String(x.origin || '') !== 'pending')))
    .sort((a, b) => b.born - a.born)
    .slice(0, Math.max(1, Number(limit) || 20))
}

/** 归档：久远的、没被想起来的，沉下去（不删） */
function _poolIsCorrupt(p) {
  // 2026-11-20：写念头、扫念头都堵了「坏的当空的」；被想起和删这两条也是读改写，一起堵。
  try {
    if (!p || !existsSync(p)) return false
    const j = JSON.parse(readFileSync(p, 'utf8').replace(/^\uFEFF/, ''))
    return !(j && Array.isArray(j.thoughts))
  } catch { return true }
}

/** 被想起一次：强度加一点，记下时间（复用它自己的衰减引擎口径） */
// 2026-11-19 夜（P161）：同样套锁
export function touchThought(id, now, seaOrOpts) {
  const p = selfPath(seaOrOpts)
  if (!p) return null
  try { mkdirSync(dirname(p), { recursive: true }) } catch {}
  return withLock(p, () => _touchThought(p, id, now), { waitMs: 2000 })
}

function _touchThought(p, id, now) {
  if (_poolIsCorrupt(p)) return null
  const t = Number(now) || Date.now()
  const pool = readAt(p)
  const x = pool.thoughts.find((it) => Number(it.id) === Number(id))
  if (!x) return null
  x.lastSeen = t
  x.strength = Math.min(100, Number(x.strength || 0) + 12)
  // 写不进去就别回「想起来了」——上一版这里不看结果。
  if (!writeAt(p, pool)) return null
  return x
}

/**
 * 挑一条最该被想起来的老念头（给后台步进用）。
 *
 * 不是纯随机：强度越高、越久没想起，越容易被捞。
 * 这就是「突触游走」的最低配版——**随机但要受状态影响**。
 */
export function pickForRecall(rand = Math.random, now, seaOrOpts) {
  const t = Number(now) || Date.now()
  const live = readAt(selfPath(seaOrOpts)).thoughts.filter((x) => !x.archived)
  if (!live.length) return null
  const weights = live.map((x) => {
    const days = Math.max(0, (t - (Number(x.lastSeen) || t)) / 86400000)
    return Math.max(0.05, Number(x.strength) / 100) * (1 + Math.min(3, days / 7))
  })
  const total = weights.reduce((a, b) => a + b, 0)
  let r = rand() * total
  for (let i = 0; i < live.length; i++) {
    r -= weights[i]
    if (r <= 0) return live[i]
  }
  return live[live.length - 1]
}

/**
 * 删掉一条（只删，不改）
 * 2026-11-20：这里原来没套锁、也不看写盘结果——后台正在写念头时删一条，两边互相盖；
 * 盘写不进去时还回「删掉了」。改成套锁 + 写不住就回 false（宁可说没删成，别骗人）。
 */
