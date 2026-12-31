/**
 * 自己会想：不等谁点按钮。
 *
 * 每过一阵，它自己挑一条线索，跑一遍十种动作，把"该想什么"记下来。
 * 面板上的「联想」只是看结果的窗户，不是开关。
 *
 * 挑线索的规矩（学着人的偏向，但不装人）：
 *   - 久没被提起的、情绪重的、最近刚写下的，优先
 *   - 同一条两天内不重复挑
 *
 * 2026-12-28：pending 念头/题面与"该不该想"的闸门都按海存（注入层 P0「全局共享」收口）。
 *   main → ~/.dsh/consciousness-thoughts.json + ~/.dsh/consciousness-thinkgate.json（旧全局，行为不变）
 *   非 main → <root>/seas/<sea>/thinkauto.json + <root>/seas/<sea>/thinkgate.json
 *   非 main 绝不读写 main 旧全局的念头/闸门。
 *
 * 传 sea 的写法（三种都认）：
 *   readThoughts('alpha', { root }) / readThoughts({ sea: 'alpha', root })
 *   autoThinkOnce(points, { sea: 'alpha', root })
 *   markThought(now, { sea: 'alpha', root }) / pickSeed(points, now, { sea: 'alpha', root })
 * 不传 sea、也没给 sid/env 海标记 → main 旧全局（旧调用不变）。
 * 2026-11-11 深夜。用户问："为什么想需要我点呢？"
 */
import { existsSync, readFileSync, writeFileSync, mkdirSync, statSync } from 'node:fs'
import { withLock } from './statefile.js'
import { dirname, join } from 'node:path'
import { HOME, SEAS_DIR } from './paths.js'
import { think } from './thinkops.js'
import { isSafeSeaName, resolveRoot } from './fusion-root.js'
import { activeSeaFor } from './fusion-heart.js'
import { tickOnce } from './tick.js'
import { readSea, writeSea } from './store.js'
import { readHeart } from './mood.js'
import { readMode } from './selfmode.js'
import { shouldReview, consolidate } from './consolidate.js'
import { audit } from './log.js'
import { listLifeSeas } from './fusion-life.js'

const MAIN_SEA = 'main'
const MAX = 60
const FAIL_TTL = 2 * 24 * 3600 * 1000

function mainThoughtsFile() {
  return join(HOME, '.dsh', 'consciousness-thoughts.json')
}
function mainGateFile() {
  return join(HOME, '.dsh', 'consciousness-thinkgate.json')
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

/** 解析这次操作哪个海：显式 sea > opts/input 里的 sea > sid/env 上下文（activeSeaFor）> main。 */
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

function pathOfCtx(c, kind) {
  if (!c || !c.valid) return ''
  if (c.sea === MAIN_SEA) return kind === 'gate' ? mainGateFile() : mainThoughtsFile()
  if (!c.root) return ''
  return join(c.root, 'seas', c.sea, kind === 'gate' ? 'thinkgate.json' : 'thinkauto.json')
}

/** 某片海的 pending 念头/题面文件路径；main 是旧全局，非 main 是 seas/<sea>/thinkauto.json。 */
export function thoughtsPath(sea, opts) {
  return pathOfCtx(resolveCtx(sea, opts), 'thoughts')
}

/** 某片海的"该不该想"闸门文件路径；main 是旧全局，非 main 是 seas/<sea>/thinkgate.json。 */
export function gatePath(sea, opts) {
  return pathOfCtx(resolveCtx(sea, opts), 'gate')
}

// 2026-11-20：原来用 ISO（UTC）算「今天」，中国时间早上八点才换日——
// 凌晨写的那几次会算到前一天头上，一天的配额被劈成两半。改成按本地日期。
function _localDay(d = new Date()) {
  return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0')
}

function readThoughtsAt(p) {
  try {
    if (!p || !existsSync(p)) return []
    const j = JSON.parse(readFileSync(p, 'utf8').replace(/^\uFEFF/, ''))
    return Array.isArray(j.items) ? j.items : []
  } catch { return [] }
}

function writeThoughtsAt(p, items) {
  try {
    if (!p) return false
    mkdirSync(dirname(p), { recursive: true })
    writeFileSync(p, JSON.stringify({ at: Date.now(), items: items.slice(0, MAX) }, null, 1), 'utf8')
    return true
  } catch { return false }
}

/** 读某片海的 pending 念头/题面（不传 sea → main 旧全局）。 */
export function readThoughts(sea, opts) {
  return readThoughtsAt(thoughtsPath(sea, opts))
}

// 2026-12-04 审计：原来是「锁外先读、锁内只写」——两个 autoThinkOnce 并发时，
// 后写的那个拿的是同一份旧快照，前一条记录直接被盖掉。改成读改写都在锁里。
function appendThought(record, c) {
  const p = pathOfCtx(c, 'thoughts')
  if (!p) return
  try {
    mkdirSync(dirname(p), { recursive: true })
    withLock(p, () => {
      const cur = readThoughtsAt(p)
      cur.unshift(record)
      writeThoughtsAt(p, cur)
    })
  } catch {}
}

/** 挑一条线索：久没想、情绪重、近的优先，两天内不重复（不传 sea → main 旧全局）。 */
export function pickSeed(points, now = Date.now(), sea, opts) {
  const c = resolveCtx(sea, opts)
  const failed = readFailed(now, c)
  const alive = (Array.isArray(points) ? points : []).filter((p) => p && !p.dead && !p.archived && !failed[String(p.id)])
  if (!alive.length) return null
  const recent = new Set(readThoughtsAt(pathOfCtx(c, 'thoughts')).filter((x) => now - (x.at || 0) < 2 * 86400000).map((x) => String(x.seedId)))
  const cand = alive.filter((p) => !recent.has(String(p.id)))
  const pool = cand.length ? cand : alive
  const score = (p) => {
    const days = p.lastSeen ? (now - Number(p.lastSeen)) / 86400000 : 30
    const ar = (Number(p.arousal) || 0) / 10
    const imp = Number(p.imp) || 0
    return Math.min(days, 60) * 0.02 + ar * 1.2 + imp * 0.8
  }
  pool.sort((a, b) => score(b) - score(a))
  return pool[0]
}

/**
 * 想一次。返回这一次想了什么（也写进盘）。
 * @param points 全部记忆
 * @param opt { seedId?, now?, max?, sea?, root?, sid? }
 */
export async function autoThinkOnce(points, opt = {}) {
  const o = (opt && typeof opt === 'object') ? opt : {}
  const c = resolveCtx(undefined, o)
  if (!c.valid) return { ok: false, reason: '海名不对，想不了' }
  const now = o.now || Date.now()
  const alive = (Array.isArray(points) ? points : []).filter((p) => p && !p.dead && !p.archived)
  const seed = o.seedId != null
    ? alive.find((p) => String(p.id) === String(o.seedId))
    : pickSeed(alive, now, c)
  if (!seed) return { ok: false, reason: '库里没东西可想' }

  const r = think(alive, { id: seed.id }, { max: o.max || 5 })
  if (!r.ops.length) {
    markFailedAt(c, seed.id, now)
    return { ok: false, reason: '这条想不出动作', seedId: seed.id }
  }
  clearFailedAt(c, seed.id)

  // 顺手把"这句该写成什么"的题面也备好：走已有的那一层，不重复造。
  let prompt = ''
  try {
    const th = await import('./think.js')
    // 只问题面，不占额度：真正写念头那一步在别的路上。
    const plan = th.planThink(now, { text: String(seed.text || seed.title || '').slice(0, 60) }, { reserve: false, sea: c.sea, root: c.root })
    if (plan && plan.ok) prompt = plan.prompt
  } catch {}

  const record = {
    at: now,
    prompt,
    seedId: seed.id,
    seedTitle: String(seed.title || '').slice(0, 40),
    opened: r.opened,
    closed: r.closed,
    ops: r.ops.map((o2) => ({
      op: o2.op,
      label: o2.label,
      hint: o2.hint,
      items: o2.items.map((x) => ({ id: x.id, title: x.title, why: x.why })),
    })),
  }
  appendThought(record, c)
  try { markThoughtAt(c, now) } catch {}
  return { ok: true, thought: record }
}

/* ───── 什么时候该想 ─────
 * 不是按整点。人不是钟表驱动的。
 * 四种撞上才想：
 *   一、刚有人来过（识海文件刚被写过，说明在说话）
 *   二、空下来了（有一阵没人来）
 *   三、有件事悬着（库里有没闭环的）
 *   四、情绪顶着头（心脏能量高）
 * 再压两条闸：一天最多 8 次、同一条两天不重复。
 * 2026-11-11 深夜，用户问"什么时候会想什么时候该想"。
 */

function readGate(c) {
  try {
    const p = pathOfCtx(c, 'gate')
    if (!p || !existsSync(p)) return { day: '', count: 0, last: 0, failed: {} }
    const j = JSON.parse(readFileSync(p, 'utf8').replace(/^\uFEFF/, '')) || {}
    const today = _localDay()
    if (j.day !== today) return { day: today, count: 0, last: Number(j.last) || 0, failed: (j.failed && typeof j.failed === 'object') ? j.failed : {} }
    return { day: today, count: Number(j.count) || 0, last: Number(j.last) || 0, failed: (j.failed && typeof j.failed === 'object') ? j.failed : {} }
  } catch { return { day: _localDay(), count: 0, last: 0, failed: {} } }
}

function saveGate(g, c) {
  try {
    const p = pathOfCtx(c, 'gate')
    if (!p) return
    mkdirSync(dirname(p), { recursive: true })
    writeFileSync(p, JSON.stringify(g), 'utf8')
  } catch {}
}

/** 想不出动作的种子，两天内别再挑它；之前 1,343 次放行只成 42 次，就是死种子反复撞。 */
function readFailed(now = Date.now(), c) {
  try {
    const p = pathOfCtx(c, 'gate')
    if (!p || !existsSync(p)) return {}
    const j = JSON.parse(readFileSync(p, 'utf8').replace(/^\uFEFF/, '')) || {}
    const src = (j.failed && typeof j.failed === 'object') ? j.failed : {}
    const out = {}
    for (const [k, v] of Object.entries(src)) {
      if (now - (Number(v) || 0) < FAIL_TTL) out[k] = Number(v) || 0
    }
    return out
  } catch { return {} }
}

function markFailedAt(c, seedId, now = Date.now()) {
  try {
    const p = pathOfCtx(c, 'gate')
    if (!p) return
    mkdirSync(dirname(p), { recursive: true })
    withLock(p, () => {
      const g = readGate(c)
      g.failed = g.failed && typeof g.failed === 'object' ? g.failed : {}
      g.failed[String(seedId)] = now
      saveGate(g, c)
    })
  } catch {}
}

function clearFailedAt(c, seedId) {
  try {
    const p = pathOfCtx(c, 'gate')
    if (!p) return
    mkdirSync(dirname(p), { recursive: true })
    withLock(p, () => {
      const g = readGate(c)
      if (g.failed && g.failed[String(seedId)]) {
        delete g.failed[String(seedId)]
        saveGate(g, c)
      }
    })
  } catch {}
}

/** 该不该现在想。返回 { ok, why }
 *
 * 三次改法，记下来免得又绕回去：
 *   一版：每两小时一次（按钟表，不像人）
 *   二版：没人说话就不想（反了，人最闲的时候脑子最吵）
 *   三版（现在）：不数次数，数"有没有新东西"。
 *     有新材料、或还有件悬着的事，就想；两样都没有，就是想到腻了，不想。
 *     再留一个兜底上限（一天 20 次），防跑飞——这不是心理学，是怕烧钱。
 *
 * sea（可选，默认 main）+ opts { root }：闸门按海读；data.json 的"有人来过"也按海看。
 */
export function shouldThinkNow(points, heart, now = Date.now(), sea = 'main', opts) {
  const c = resolveCtx(sea, opts)
  const g = readGate(c)
  if (g.count >= 20) return { ok: false, why: '兜底上限（20 次），防跑飞' }

  // 识海文件什么时候被写过：既是"有人来过"，也是"有没有新料"
  let quietMin = 999
  let changedAt = 0
  try {
    // 2026-12-04 审计：这里原来把海名写死成 'main'——别的海在想事时，「有人来过」和「有没有新料」
    // 读的都是 main 那片的修改时间，于是永远判断成「没新料」。改成跟着传进来的海走。
    const _dataRoot = (c.opts && c.opts.root != null && c.opts.root !== '') ? String(c.opts.root) : ''
    const f = _dataRoot
      ? join(_dataRoot, 'seas', String(c.sea || 'main'), 'data.json')
      : join(SEAS_DIR, String(c.sea || 'main'), 'data.json')
    if (existsSync(f)) {
      const st = statSync(f)
      quietMin = (now - st.mtimeMs) / 60000
      changedAt = st.mtimeMs
    }
  } catch {}

  const gapMin = (now - g.last) / 60000
  const fresh = changedAt > (g.last || 0)        // 上次想过之后，库里添了新东西

  // 有件悬着的事
  let pending = false
  try {
    const alive = (Array.isArray(points) ? points : []).filter((p) => p && !p.dead && !p.archived)
    pending = alive.some((p) => /缺|还没|待|下一步|差/.test(String(p.text || '')))
  } catch {}

  // 刚说过话：别插嘴，隔久一点
  if (quietMin < 40) {
    if (gapMin < 90) return { ok: false, why: '刚说过话，别插嘴' }
    if (!fresh && !pending) return { ok: false, why: '没有新料，也没什么悬着' }
    return { ok: true, why: fresh ? '库里有新东西' : '有件事还悬着', mode: 'chat' }
  }

  // 安静着：想事的主要时候
  if (gapMin < 40) return { ok: false, why: '刚想过' }
  if (fresh) return { ok: true, why: '安静着，库里又有新料', mode: 'idle' }
  if (pending) return { ok: true, why: '安静着，有件事还悬着', mode: 'idle' }
  return { ok: false, why: '安静了很久，但库里没添新事——想到头了' }
}

/** 记一次：想过了（读改写套锁，两个进程同时记不会丢次数；不传 sea → main 旧全局） */
export function markThought(now = Date.now(), sea, opts) {
  const c = resolveCtx(sea, opts)
  markThoughtAt(c, now)
}

function markThoughtAt(c, now = Date.now()) {
  try {
    const p = pathOfCtx(c, 'gate')
    if (!p) return
    mkdirSync(dirname(p), { recursive: true })
    withLock(p, () => {
      const g = readGate(c)
      g.count += 1
      g.last = now
      saveGate(g, c)
    })
  } catch {}
}

/** 把最新一条带题面的念头标成「已递过一次」，别每轮都重复塞「有一句还没写下来」。 */
export function markPromptOffered(now = Date.now(), sea, opts) {
  markPromptAt(now, sea, opts, 'offered')
}

/** 主模型真的写了记忆时，把最新那条题面标成「已写」；之后不再提醒。 */
export function markPromptWritten(now = Date.now(), sea, opts) {
  markPromptAt(now, sea, opts, 'written')
}

function markPromptAt(now, sea, opts, flag) {
  const c = resolveCtx(sea, opts)
  const p = pathOfCtx(c, 'thoughts')
  if (!p) return
  try {
    mkdirSync(dirname(p), { recursive: true })
    withLock(p, () => {
      const cur = readThoughtsAt(p)
      const r = cur.find((x) => x && x.prompt && !x.written)
      if (!r) return
      if (flag === 'offered' && r.offered) return
      r[flag] = now
      writeThoughtsAt(p, cur)
    })
  } catch {}
}

/**
 * 2026-12-28 G8 · 自心/念头后台按海遍历（index.js 定时器调用；也供测试直接调）。
 * 每海按本海 selfmode（high/max 才跑）、tickOnce(sea)、readSea(sea)、readHeart(sea)、
 * shouldReview/consolidate/writeSea(sea)；main 只跑一次；审计带 sea。
 * 不传 seas → listLifeSeas(root)（main 在前 + seas/ 与 state/identity-life 里发现的海）。
 * 不调模型、不写任何全局文件；失败只记 audit 不抛。
 */
export async function runSelfmindBackground({ seas = null, root = null, env = process.env, now = Date.now(), doConsolidate = true } = {}) {
  let rootDir = ''
  try { rootDir = root ? String(root) : resolveRoot(env) } catch { rootDir = root ? String(root) : '' }
  let list = Array.isArray(seas) ? seas.map((x) => String(x == null ? '' : x)).filter(isSafeSeaName) : null
  if (!list || !list.length) {
    try { list = listLifeSeas(rootDir) } catch { list = ['main'] }
  }
  if (!list || !list.length) list = ['main']
  // main 只跑一次 + 保序
  list = [...new Set(['main', ...list])]
  const results = []
  for (const sea of list) {
    let mode = null
    try { mode = readMode(sea) } catch {}
    const on = !!(mode && (mode.level === 'high' || mode.level === 'max'))
    if (!on) { results.push({ sea, on: false, skipped: 'selfmode_off' }); continue }
    let ticked = null; let tickErr = null
    try { ticked = tickOnce(sea, now) } catch (e) {
      tickErr = String((e && e.message) || e)
      try { audit('selfmind-tick-err', { sea, err: tickErr.slice(0, 80) }) } catch {}
    }
    let consolidated = null; let consErr = null
    if (doConsolidate) {
      try {
        const data = readSea(sea)
        const h = readHeart(sea)
        if (data && shouldReview(data, h && h.updated)) {
          const r = consolidate(data)
          if (r && r.n > 0) {
            // 2026-12-04：writeSea 拒绝时返回 false、不抛——原来照样记「合并成功」。
            const ok = writeSea(sea, data)
            if (ok === false) throw new Error('写库拒绝了')
            try { audit('consolidate', { sea, n: r.n, ids: (r.done || []).map((x) => x.id).slice(0, 12) }) } catch {}
            consolidated = { n: r.n }
          } else {
            try { audit('consolidate-empty', { sea, reason: r && r.reason }) } catch {}
            consolidated = { n: 0, reason: r && r.reason }
          }
        } else {
          consolidated = { skipped: 'not_due' }
        }
      } catch (e) {
        consErr = String((e && e.message) || e)
        try { audit('consolidate-err', { sea, err: consErr.slice(0, 80) }) } catch {}
      }
    }
    results.push({ sea, on: true, ticked, tickErr, consolidated, consErr })
  }
  return { ok: results.every((r) => !r.tickErr && !r.consErr), at: new Date(Number(now) || Date.now()).toISOString(), seas: list, results }
}
