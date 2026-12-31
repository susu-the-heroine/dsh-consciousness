/**
 * 每海心跳（2026-12-28）
 * =====================
 *
 * 面板 v0.4 已经按海读心跳：
 *   main → 全局 ~/.dsh/consciousness-heart.json（旧引擎一直写这里）
 *   其它海 → <root>/seas/<sea>/heart.json
 * 但生产者只有 mood.js 的 writeHeart，写的还是全局那一份——非 main 海于是永远白板。
 * 这里把「路径 / 读 / 写 / 当前是哪个海」收成一处，给 mood.js 和 index 共用；不写 live、不联网。
 *
 * 约定：
 *   - main 仍只认全局文件：读、写都不落 seas/main/heart.json，避免同一个 main 写两份；
 *   - 非 main 走 json-file.js 的原子写（tmp + rename），写时补 updated；
 *   - 坏文件 / 坏绑定表只降级，不抛；函数出错用返回值或 audit 说话；
 *   - mirrorHeartToSea 对 main 直接跳过（返回 skipped:'main'），不重复写全局；
 *     要写 main 的全局心跳请用 writeHeart 或 writeSeaHeart(root, 'main', heart)。
 */
import { dirname, join, resolve } from 'node:path'
import { resolveRoot, isSafeSeaName } from './fusion-root.js'
import { readJsonSafe, writeJsonAtomic } from './json-file.js'
import { HEART_FILE, HOME, SEAS_DIR } from './paths.js'
import { audit } from './log.js'
import { traceHintForSid } from './trace.js'
import { resolveDefaultSea } from './sea-policy.js'

const MAIN = 'main'
const ENV_SEA_KEYS = ['C2_CURRENT_SEA', 'DSH_SEA']

const cleanSea = (v) => {
  const s = String(v == null ? '' : v).trim()
  return s && isSafeSeaName(s) ? s : ''
}

function defaultRootFor(env) {
  try {
    const ch = env && String(env.CONSCIOUSNESS_HOME || '').trim()
    if (ch) return resolve(ch)
    return resolve(resolveRoot())
  } catch {
    return ''
  }
}

function rootFor(opts, env) {
  try {
    if (opts && opts.root != null && opts.root !== '') return resolve(String(opts.root))
    return defaultRootFor(env)
  } catch {
    return ''
  }
}

/**
 * 某个海的心跳文件路径。
 *   main → 全局 HEART_FILE（~/.dsh/consciousness-heart.json）
 *   其它 → <root>/seas/<sea>/heart.json（与 fusion-v04.js 的读路径一致）
 * 海名不合法 / root 解析失败返回 null；不抛。
 */
export function heartPathFor(root, sea = MAIN) {
  try {
    const name = String(sea == null || sea === '' ? MAIN : sea)
    if (!isSafeSeaName(name)) return null
    if (name === MAIN) return HEART_FILE
    const r = rootFor({ root }, process.env)
    if (!r) return null
    return join(r, 'seas', name, 'heart.json')
  } catch {
    return null
  }
}

/**
 * 读某个海的心跳。文件不存在 / 坏 JSON / 不是对象 → 返回 fallback（默认 null）。
 * 不补默认值、不改字段：面板要看的原样给；要默认值由调用方自己兜。
 */
export function readSeaHeart(root, sea = MAIN, fallback = null) {
  try {
    const p = heartPathFor(root, sea)
    if (!p) return fallback
    const j = readJsonSafe(p, null)
    return j && typeof j === 'object' && !Array.isArray(j) ? j : fallback
  } catch {
    return fallback
  }
}

/** 写前补齐：只补 updated，别的字段原样；原对象不原地改。 */
function heartPayload(heart, now = Date.now()) {
  const h = heart && typeof heart === 'object' && !Array.isArray(heart) ? { ...heart } : {}
  const u = Number(h.updated)
  if (!Number.isFinite(u) || u <= 0) h.updated = now
  return h
}

/**
 * 原子写某个海的心跳。main 写全局；其它海写 seas/<sea>/heart.json。
 * 成功 true，失败 false（不抛；目录会自动建）。
 */
export function writeSeaHeart(root, sea = MAIN, heart) {
  try {
    const name = String(sea == null || sea === '' ? MAIN : sea)
    if (!isSafeSeaName(name)) return false
    const p = heartPathFor(root, name)
    if (!p) return false
    return writeJsonAtomic(p, heartPayload(heart)) === true
  } catch {
    return false
  }
}

/**
 * 把一份心跳镜像到某个海（供 writeHeart 和 index 后续显式调用）。
 *   - main：跳过，不重复写全局（返回 { ok:true, skipped:'main' }）；
 *   - 其它海：原子写 seas/<sea>/heart.json；失败记 audit('heart-mirror-fail')；
 *   - 永不抛，永远返回 { ok, sea, path, skipped?, error? }。
 */
export function mirrorHeartToSea(root, sea, heart) {
  const name = String(sea == null ? '' : sea).trim()
  try {
    if (name === MAIN) {
      return { ok: true, sea: MAIN, path: heartPathFor(root, MAIN), skipped: 'main' }
    }
    if (!isSafeSeaName(name)) {
      const fail = { ok: false, sea: name, path: null, error: '非法海名' }
      try { audit('heart-mirror-fail', { sea: name, err: fail.error }) } catch {}
      return fail
    }
    const p = heartPathFor(root, name)
    if (!writeSeaHeart(root, name, heart)) {
      const fail = { ok: false, sea: name, path: p, error: '写入失败' }
      try { audit('heart-mirror-fail', { sea: name, path: p || '', err: fail.error }) } catch {}
      return fail
    }
    return { ok: true, sea: name, path: p }
  } catch (e) {
    const msg = String((e && e.message) || e).slice(0, 160)
    try { audit('heart-mirror-fail', { sea: name, err: msg }) } catch {}
    return { ok: false, sea: name, path: null, error: msg }
  }
}

function seaFromBindings(file, sid) {
  try {
    const j = readJsonSafe(file, null)
    const bySid = j && j.bySid && typeof j.bySid === 'object' ? j.bySid : null
    if (!bySid) return ''
    const hit = bySid[String(sid)]
    // 正常是 { sea, at }；老表偶尔直接写字符串，顺手兼容。
    const raw = typeof hit === 'string' ? hit : (hit && typeof hit === 'object' ? hit.sea : '')
    return cleanSea(raw)
  } catch {
    return ''
  }
}

/**
 * 当前这个进程 / 窗口属于哪个海（写心跳镜像、index 显式接入都用它）。
 * 解析顺序（先命中先算，命中后都校验海名，非法就当没写）：
 *   1. opts.sea（调用方显式指定）
 *   2. env C2_CURRENT_SEA
 *   3. env DSH_SEA
 *   4. 窗口绑定：
 *        opts.seaForSession(sid)（调用方注入的解析器，如 lib/session.js 的 seaForSession）
 *        → <root>/state/bindings.json（新根）
 *        → 旧绑定表 <dirname(SEAS_DIR)>/consciousness-bindings.json、~/.dsh/consciousness-bindings.json（仅 root 为默认根时）
 *   5. 都没有 → 'main'
 * 窗口 id 取 opts.sid / opts.windowId / opts.sessionId / env C2_SESSION_ID / env DSH_SESSION_ID。
 * 坏文件、坏 JSON、非法海名、异常一律降级回 'main'，不抛。
 */
function _activeSeaFor(opts = {}) {
  try {
    const o = opts && typeof opts === 'object' ? opts : {}
    const env = (o.env && typeof o.env === 'object') ? o.env : process.env
    const explicit = cleanSea(o.sea)
    if (explicit) return explicit
    // 2026-12-28 全修 C2（多窗口 env 竞态）：同一进程多窗口时 C2_CURRENT_SEA/DSH_SEA 是进程级 env，
    // 不能压过「显式 sid 的窗口绑定」；显式给了 sid 时先认绑定，_env 只给没 sid 的旧调用/显式 env 用。
    const explicitSid = String(o.sid || o.windowId || o.sessionId || '').trim()
    const byBindings = (sid) => {
      if (!sid) return ''
      if (typeof o.seaForSession === 'function') {
        try { const s = cleanSea(o.seaForSession(sid)); if (s) return s } catch {}
      }
      const root = rootFor(o, env)
      const tables = []
      if (root) tables.push(join(root, 'state', 'bindings.json'))
      const defRoot = defaultRootFor(env)
      if (root && defRoot && root === defRoot) {
        for (const p of [
          join(dirname(SEAS_DIR), 'consciousness-bindings.json'),
          join(HOME, '.dsh', 'consciousness-bindings.json'),
        ]) if (p && !tables.includes(p)) tables.push(p)
      }
      for (const file of tables) {
        const s = seaFromBindings(file, sid)
        if (s) return s
      }
      return ''
    }
    if (explicitSid) {
      const bound = byBindings(explicitSid)
      if (bound) return bound
    }
    for (const k of ENV_SEA_KEYS) {
      const s = cleanSea(env && env[k])
      if (s) return s
    }
    const sid = String(
      o.sid || o.windowId || o.sessionId ||
      (env && (env.DSH_SESSION_ID || env.C2_SESSION_ID)) || '',
    ).trim()
    if (!sid) return MAIN
    const bound = byBindings(sid)
    if (bound) return bound
    // T-P1-12：没绑定的新窗口按默认海策略解析（main / last-used / workspace；默认 main 不变）。
    // 入口 /consciousness、/shitai 与注入用同一口径；这里只读，真正落绑定在 ensureWindowSea/seaForSession。
    try {
      const root = rootFor(o, env)
      if (root) {
        const r = resolveDefaultSea({ root, sid, env })
        if (r && r.sea && isSafeSeaName(r.sea)) return r.sea
      }
    } catch {}
    return MAIN
  } catch {
    return MAIN
  }
}

/**
 * T-P2-03：注入开头 buildText 第一件事就是 activeSeaFor({sid,...})。
 * trace 开启时在这里先领一个 trace id（同一轮复用、开轮时 consume 当 turnId）；
 * 这样注入阶段的 audit / shadow-inject 都落在同一条 trace 上；off 时 traceHintForSid 立即返回。
 */
export function activeSeaFor(opts = {}) {
  const sea = _activeSeaFor(opts)
  try {
    const o = opts && typeof opts === 'object' ? opts : {}
    const env = (o.env && typeof o.env === 'object') ? o.env : process.env
    const sid = String(o.sid || o.windowId || o.sessionId || '').trim()
    // 只有注入开头 buildText 会传 seaForSession；其它面板/后台调用 activeSeaFor 不领 trace hint，
    // 免得没有后续开轮的调用留下孤儿 trace 上下文。
    if (sid && typeof o.seaForSession === 'function') traceHintForSid(sid, { root: rootFor(o, env), sea })
  } catch {}
  return sea
}
