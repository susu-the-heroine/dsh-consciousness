/**
 * 对话流水 tap（2026-12-28 H7）
 * ==============================
 * 面板识胎页「对话流水」读 `<root>/identity/episodes.jsonl`（非 main 读 `seas/<sea>/identity/episodes.jsonl`）。
 * 旧胎 writer 没并进 0.8.0，raw 一直在写、episodes 停在旧时间。这里补上写入端：
 *   `appendRaw` 成功写 raw 之后，仅 user/me 顺手落一条 episode（memory/system 跳过）；
 *   回填用 `scripts/sync-episodes.mjs`（幂等、只追加、保留旧行）。
 *
 * 旧 schema 保持（照 live 旧行）：
 *   id, ts(ISO), session, role(user|assistant), text, raw(原文), mood, intent, entities, aliases,
 *   supersedes, importance, lastSeen, archived, replyTo, confidence
 * 去重：尾 N 条（默认 30）里，同 role、|Δt| < 5s、文本前 80 字相同 → 视为重复，跳过。
 * 回填 CLI 需要跨全量幂等，可把 dedupeTail 传大（或由 CLI 用全量行判断）。
 * 失败不抛给 raw：appendEpisode 内部 catch，raw 已经写成功就算成功；失败记 audit。
 */
import { appendFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { isSafeSeaName } from './fusion-root.js'
import { ROOT_INFO, USING_NEW_ROOT, LEGACY_ROOT, LEGACY_ID } from './paths.js'
import { withLock } from './statefile.js'
import { audit } from './log.js'

const MAIN_SEA = 'main'
export const DEDUPE_TAIL = 30
export const DEDUPE_WINDOW_MS = 5000
export const DEDUPE_HEAD = 80

/** who → episode role；memory/system/未知返回 ''（不写流水）。 */
export function roleOfWho(who) {
  const w = String(who == null ? '' : who).trim().toLowerCase()
  if (w === 'user') return 'user'
  if (w === 'me' || w === 'assistant') return 'assistant'
  return ''
}

/**
 * 2026-12-28 H13 P1-1：旧根/deferred 下 tap 必须跟 evidence.rawDir() 的 active-root 布局同源。
 * - 新根：raw `<root>/seas/<sea>/raw`；main episodes `<root>/identity/episodes.jsonl`，非 main `<root>/seas/<sea>/identity/…`
 * - 旧根（新根无数据、回退旧根；SEAS_DIR=旧根）：raw `<旧根>/<sea>/raw`；
 *   main 旧胎在 `~/.shitai`（legacyId）或 `<旧根>/main/identity`，非 main 在 `<旧根>/<sea>/identity`。
 * 显式 root（CLI/测试）按 raw 布局探测：有 `<root>/<sea>/raw` 且无 `<root>/seas/<sea>/raw` → 旧布局；否则新布局。
 */
function identityDirFor(sea, { root = null, legacyId = null } = {}) {
  const s = String(sea == null || sea === '' ? MAIN_SEA : sea).trim()
  if (root != null && root !== '') {
    const r = String(root)
    const oldRaw = existsSync(join(r, s, 'raw'))
    const newRaw = existsSync(join(r, 'seas', s, 'raw'))
    const legacy = oldRaw && !newRaw
    if (!legacy) return s === MAIN_SEA ? join(r, 'identity') : join(r, 'seas', s, 'identity')
    const lid = String(legacyId || LEGACY_ID)
    if (s === MAIN_SEA) {
      const cands = [lid, join(r, 'main', 'identity'), join(r, 'identity')]
      return cands.find((d) => existsSync(join(d, 'episodes.jsonl'))) || cands[0]
    }
    const cands = [join(r, s, 'identity'), join(r, 'seas', s, 'identity')]
    return cands.find((d) => existsSync(join(d, 'episodes.jsonl'))) || cands[0]
  }
  if (USING_NEW_ROOT) {
    const r = String(ROOT_INFO.root || '')
    return s === MAIN_SEA ? join(r, 'identity') : join(r, 'seas', s, 'identity')
  }
  // 旧根 active：raw 走 SEAS_DIR=LEGACY_ROOT；胎走旧布局（main 旧胎 legacyId，其它海 <旧根>/<sea>/identity）。
  if (s === MAIN_SEA) {
    const cands = [String(LEGACY_ID), join(LEGACY_ROOT, 'main', 'identity'), join(LEGACY_ROOT, 'identity')]
    return cands.find((d) => existsSync(join(d, 'episodes.jsonl'))) || cands[0]
  }
  const cands = [join(LEGACY_ROOT, s, 'identity'), join(LEGACY_ROOT, 'seas', s, 'identity')]
  return cands.find((d) => existsSync(join(d, 'episodes.jsonl'))) || cands[0]
}

/** 某个海的 episodes.jsonl 路径；非法海名返回 ''。 */
export function episodesPath(sea = MAIN_SEA, { root = null, env = process.env, legacyId = null } = {}) {
  try {
    const s = String(sea == null || sea === '' ? MAIN_SEA : sea).trim()
    if (!isSafeSeaName(s)) return ''
    return join(identityDirFor(s, { root, legacyId }), 'episodes.jsonl')
  } catch {
    return ''
  }
}

/**
 * raw 候选目录（与 evidence.rawDir() 同源/兼容新旧两种布局）：
 *   新布局 `<root>/seas/<sea>/raw`；旧布局 `<root>/<sea>/raw`。
 * 不给 root 时按 active root（旧根回退时 root=LEGACY_ROOT，rawDir=LEGACY_ROOT/<sea>/raw）。
 */
export function rawDirsFor(sea = MAIN_SEA, { root = null } = {}) {
  const s = String(sea == null || sea === '' ? MAIN_SEA : sea).trim()
  if (!isSafeSeaName(s)) return []
  const r = root != null && root !== '' ? String(root) : (USING_NEW_ROOT ? String(ROOT_INFO.root || '') : String(LEGACY_ROOT))
  return [...new Set([join(r, 'seas', s, 'raw'), join(r, s, 'raw')])]
}

function readAt(p) {
  const out = []
  try {
    if (!p || !existsSync(p)) return out
    for (const ln of readFileSync(p, 'utf8').replace(/^\uFEFF/, '').split(/\r?\n/)) {
      const s = ln.trim()
      if (!s) continue
      try { const j = JSON.parse(s); if (j && typeof j === 'object') out.push(j) } catch {}
    }
  } catch {}
  return out
}

export function readEpisodes(sea = MAIN_SEA, opts = {}) {
  return readAt(episodesPath(sea, opts))
}

function headOf(text) {
  return String(text == null ? '' : text).replace(/\s+/g, ' ').trim().slice(0, DEDUPE_HEAD)
}

function timeOf(ep) {
  const raw = ep && (ep.ts != null ? ep.ts : (ep.at != null ? ep.at : ep.t))
  if (typeof raw === 'number' && Number.isFinite(raw)) return raw
  const n = Date.parse(String(raw || ''))
  return Number.isFinite(n) ? n : NaN
}

/**
 * 在 rows 尾部查重：同 role、|Δt| < windowMs、文本前 80 字相同。
 * tail 默认 30（实时写入）；回填要跨全量幂等，传 rows.length / Infinity。
 */
export function findDuplicate(rows, role, ts, text, { tail = DEDUPE_TAIL, windowMs = DEDUPE_WINDOW_MS } = {}) {
  const arr = Array.isArray(rows) ? rows : []
  if (!arr.length) return null
  const t = Number(ts)
  const head = headOf(text)
  if (!Number.isFinite(t) || !head) return null
  const n = Number(tail)
  const start = Number.isFinite(n) ? Math.max(0, arr.length - Math.max(1, Math.floor(n))) : 0
  for (let i = arr.length - 1; i >= start; i--) {
    const r = arr[i]
    if (!r || String(r.role || '') !== role) continue
    const rt = timeOf(r)
    if (!Number.isFinite(rt) || Math.abs(rt - t) >= windowMs) continue
    if (headOf(r.text) === head) return r
  }
  return null
}

/** 造一条旧 schema episode；who 不认识/空文本返回 null。 */
export function buildEpisode({ who, role, text, ts, session = '', raw = null } = {}) {
  const r = role === 'user' || role === 'assistant' ? role : roleOfWho(who)
  if (!r) return null
  const s = String(text == null ? '' : text).trim()
  if (!s) return null
  const t = Number(ts) || Date.now()
  return {
    id: randomUUID(),
    ts: new Date(t).toISOString(),
    session: String(session || ''),
    role: r,
    text: s,
    raw: raw == null ? s : String(raw),
    mood: null,
    intent: null,
    entities: [],
    aliases: [],
    supersedes: [],
    importance: 0,
    lastSeen: null,
    archived: false,
    replyTo: null,
    confidence: null,
  }
}

function sessionOf(opts) {
  let s = String((opts && opts.session) || '').trim()
  const a = opts && opts.attribution
  if (!s && a && typeof a === 'object') s = String(a.sid || a.session || '').trim()
  return s
}

/**
 * 追加一条 episode。
 * @param sea 海 id
 * @param who user/me（memory/system 跳过）
 * @param text 原文（调用方已 mask 最好；这里只 trim）
 * @param ts ms 或可被 Date 解析
 * @param opts { root?, env?, attribution?, session?, raw?, tail? }
 * @returns {{ok:boolean, skipped?:boolean, duplicate?:boolean, episode?:object, error?:string}}
 */
export function appendEpisode(sea, who, text, ts, opts = {}) {
  const role = roleOfWho(who)
  if (!role) return { ok: true, skipped: true, reason: 'who' }
  const body = String(text == null ? '' : text).trim()
  if (!body) return { ok: true, skipped: true, reason: 'empty' }
  const p = episodesPath(sea, { root: opts.root, env: opts.env })
  if (!p) return { ok: false, error: '海名不对，写不了流水' }
  const t = Number(ts) || Date.now()
  const session = sessionOf(opts)
  try {
    return withLock(p, () => {
      const rows = readAt(p)
      const dup = findDuplicate(rows, role, t, body, { tail: opts.tail != null ? opts.tail : DEDUPE_TAIL })
      if (dup) return { ok: true, skipped: true, duplicate: true, id: dup.id, episode: dup }
      const ep = buildEpisode({ role, text: body, ts: t, session, raw: opts.raw })
      if (!ep) return { ok: true, skipped: true, reason: 'build' }
      try { mkdirSync(dirname(p), { recursive: true }) } catch {}
      appendFileSync(p, JSON.stringify(ep) + '\n', 'utf8')
      return { ok: true, skipped: false, episode: ep }
    }, { waitMs: 2000 })
  } catch (e) {
    try { audit('episodes-tap-err', { sea: String(sea || ''), err: String((e && e.message) || e).slice(0, 100) }) } catch {}
    return { ok: false, error: String((e && e.message) || e) }
  }
}

/**
 * 批量追加（回填 CLI 用）：一次锁内读、全量去重、一次追加；比逐条 appendEpisode 快得多。
 * items: [{ who, text, ts, raw? }]；默认跨全量去重（tail=rows.length），保证重复跑幂等。
 */
export function appendEpisodes(sea, items, opts = {}) {
  if (!Array.isArray(items) || !items.length) return { ok: true, added: 0, duplicates: 0, episodes: [] }
  const p = episodesPath(sea, { root: opts.root, env: opts.env })
  if (!p) return { ok: false, added: 0, duplicates: 0, episodes: [], error: '海名不对，写不了流水' }
  try {
    return withLock(p, () => {
      const rows = readAt(p)
      const added = []
      let duplicates = 0
      const tail = opts.tail != null ? opts.tail : rows.length
      for (const it of items) {
        if (!it) continue
        const ep = buildEpisode({ who: it.who, role: it.role, text: it.text, ts: it.ts, session: it.session, raw: it.raw == null ? it.text : it.raw })
        if (!ep) continue
        if (findDuplicate(rows, ep.role, Number(it.ts), ep.text, { tail })) { duplicates++; continue }
        rows.push(ep)
        added.push(ep)
      }
      if (added.length) {
        try { mkdirSync(dirname(p), { recursive: true }) } catch {}
        appendFileSync(p, added.map((e) => JSON.stringify(e)).join('\n') + '\n', 'utf8')
      }
      return { ok: true, added: added.length, duplicates, episodes: added }
    }, { waitMs: 3000 })
  } catch (e) {
    try { audit('episodes-tap-err', { sea: String(sea || ''), err: String((e && e.message) || e).slice(0, 100), batch: true }) } catch {}
    return { ok: false, added: 0, duplicates: 0, episodes: [], error: String((e && e.message) || e) }
  }
}
