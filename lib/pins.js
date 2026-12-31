/**
 * T-P2-06 · 钉住（pins）复核：带 why / reviewAt；最多 15 条；第 16 条直接拒
 * =====================================================================
 * 背景（认知记忆巩固 M8）：钉住是“常驻”不是“免复核”。
 *   · 现有 pins 只有 {id, why?, until?}，没有 reviewAt；注入显示 5/15，但没人知道什么时候该复核；
 *   · 规则/身份/承诺/边界才该钉；高情绪事件默认不钉（忘了的代价 ≠ 情绪强度）。
 *
 * 口径（2026-12-31）：
 *   1. 新 pin 必带 `why`（为什么钉）+ `reviewAt`（到期复核时间，毫秒或日期串）；
 *      旧 pin 没有 reviewAt → `legacy: true`，**不自动续、不自动拔**；复核由 `pinsReviewDue` 提示人工。
 *   2. 上限沿用现有 15 条（`hottext.pinsLine` 的 15）。已有 15 条再加第 16 条 → 直接拒，
 *      提示先拔一条/合并/给已有 pin 补 why+reviewAt 续期；不静默截断。
 *   3. 只钉规矩/身份/承诺/边界；高情绪事件（事件/事实/情绪卡且 arousal≥7）默认不钉。
 *      传了 card 才校验；不传 card（运维补录）只校验格式。
 *   4. 写盘只改 pins 文件（原子写、保留文件里其它字段）；不碰 data.json / live 卡。
 *   5. 注入只提示“到期复核”，**不自动拔**；默认不开新行（无到期即逐字不变），`C2_PIN_REVIEW=off` 可关。
 */
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { pinsFileFor, readPins } from './hottext.js'

export const PIN_LIMIT = 15
export const PIN_DEFAULT_REVIEW_DAYS = 90
export const PIN_WHY_MAX = 160

const DAY = 86400000

/** 解析复核时间：毫秒 / ISO / YYYY-MM-DD / 数字日期串；无效返回 null。 */
export function parseReviewAt(v) {
  if (v == null || v === '') return null
  if (typeof v === 'number' || /^\d{10,}$/.test(String(v))) {
    const n = Number(v)
    if (!Number.isFinite(n) || n <= 0) return null
    return n < 1e12 ? n * 1000 : n
  }
  const s = String(v).trim()
  const t = Date.parse(s)
  return Number.isFinite(t) && t > 0 ? t : null
}

export function fmtReviewDate(ms) {
  try {
    const d = new Date(Number(ms))
    const p = (x) => String(x).padStart(2, '0')
    return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate())
  } catch { return '' }
}

/** 只读归一化一条 pin；legacy = 缺 why 或 reviewAt。 */
export function normalizePin(entry, now = Date.now()) {
  if (!entry || typeof entry !== 'object') return null
  const id = Number(entry.id)
  if (!Number.isFinite(id) || id <= 0) return null
  const why = String(entry.why || '').trim().slice(0, PIN_WHY_MAX)
  const reviewAt = parseReviewAt(entry.reviewAt)
  const legacy = !why || !reviewAt
  return {
    id,
    why,
    reviewAt,
    until: entry.until != null ? String(entry.until).slice(0, 80) : '',
    legacy,
    raw: entry,
  }
}

/** 盘点：条数/上限/是否满/到期/历史遗留。 */
export function pinSummary(pins = [], now = Date.now()) {
  const rows = (Array.isArray(pins) ? pins : []).map((p) => normalizePin(p, now)).filter(Boolean)
  const due = rows.filter((p) => p.reviewAt && p.reviewAt <= now)
  const legacy = rows.filter((p) => p.legacy)
  return {
    count: rows.length, limit: PIN_LIMIT, full: rows.length >= PIN_LIMIT,
    due: due.map((x) => x.id), dueN: due.length,
    legacy: legacy.map((x) => x.id), legacyN: legacy.length,
    rows,
  }
}

/** 可钉资格：只钉规矩/身份/承诺/边界；高情绪事件默认不钉。 */
export function pinEligibility(card = null) {
  if (!card || typeof card !== 'object') return { ok: true, reason: '' }
  const kind = String(card.kind || '')
  const cat = [].concat(card.category || []).join(' ')
  const allowed = card.rule === true || kind === 'taboo' || kind === 'promise' || !!card.promiseWhat
    || kind === 'setting' || kind === 'self' || kind === 'profile'
    || /身份|规矩|承诺|边界|约定|自述|禁区/.test(cat)
  const highEmotionEvent = !allowed && (kind === 'fact' || kind === 'feeling') && Number(card.arousal) >= 7
  if (highEmotionEvent) return { ok: false, code: 'PIN_HIGH_EMOTION', reason: '高情绪事件默认不钉（只钉规矩/身份/承诺/边界）；这条 arousal=' + Number(card.arousal) }
  if (!allowed) return { ok: false, code: 'PIN_NOT_ELIGIBLE', reason: '只钉规矩/身份/承诺/边界；这条 kind=' + (kind || '?') + '，不在可钉范围' }
  return { ok: true, reason: '' }
}

/**
 * 加/续一条 pin（纯函数，不改入参）。
 * @param {Array} pins
 * @param {{id:number, why:string, reviewAt?:number|string, reviewInDays?:number, until?:string, card?:object}} input
 * @param {{now?:number, card?:object}} [opts]
 * @returns {{ok:boolean, code?:string, error?:string, updated?:boolean, pins?:Array, pin?:object}}
 */
export function addPin(pins = [], input = {}, opts = {}) {
  const now = Number(opts.now) || Date.now()
  const list = Array.isArray(pins) ? pins : []
  const id = Number(input.id)
  if (!Number.isFinite(id) || id <= 0) return { ok: false, code: 'PIN_BAD_ID', error: '钉住要一个有效的卡 id（正整数）' }
  const why = String(input.why == null ? '' : input.why).trim().slice(0, PIN_WHY_MAX)
  if (!why) return { ok: false, code: 'PIN_NO_WHY', error: '钉住必须写 why：为什么钉这条、忘了会怎样（哪怕一句话）' }
  let reviewAt = parseReviewAt(input.reviewAt)
  if (!reviewAt && Number.isFinite(Number(input.reviewInDays)) && Number(input.reviewInDays) > 0) {
    reviewAt = now + Math.round(Number(input.reviewInDays) * DAY)
  }
  if (!reviewAt) return { ok: false, code: 'PIN_NO_REVIEW_AT', error: '钉住必须带 reviewAt（复核时间）：给日期或 reviewInDays' }
  if (reviewAt <= now - 3650 * DAY) return { ok: false, code: 'PIN_BAD_REVIEW_AT', error: 'reviewAt 太旧/无效：' + String(input.reviewAt) }

  const card = input.card || opts.card || null
  const elig = pinEligibility(card)
  if (!elig.ok) return { ok: false, code: elig.code, error: elig.reason }

  const idx = list.findIndex((p) => Number(p && p.id) === id)
  if (idx >= 0) {
    const old = list[idx]
    const nextPin = {
      ...old,
      id,
      why,
      reviewAt,
      ...(input.until != null ? { until: String(input.until).slice(0, 80) } : (old.until != null ? { until: old.until } : {})),
      renewedAt: now,
      renewalCount: (Number(old.renewalCount) || 0) + 1,
    }
    const next = list.slice()
    next[idx] = nextPin
    return { ok: true, updated: true, pins: next, pin: nextPin }
  }
  if (list.length >= PIN_LIMIT) {
    return {
      ok: false,
      code: 'PIN_LIMIT',
      error: '钉住已满 ' + list.length + '/' + PIN_LIMIT + '：第 ' + (list.length + 1) + ' 条不加。先拔一条（removePin）、合并两条，或给已有 pin 补 why+reviewAt 续期后再加。',
      count: list.length,
      limit: PIN_LIMIT,
    }
  }
  const pin = {
    id,
    why,
    reviewAt,
    ...(input.until != null ? { until: String(input.until).slice(0, 80) } : {}),
    pinnedAt: now,
  }
  return { ok: true, updated: false, pins: [...list, pin], pin }
}

/** 拔一条（返回新数组；不自动做，供人工/脚本调用）。 */
export function removePin(pins = [], id) {
  const n = Number(id)
  const list = Array.isArray(pins) ? pins : []
  const next = list.filter((p) => Number(p && p.id) !== n)
  return { ok: next.length !== list.length, removed: list.length - next.length, pins: next }
}

/** 到期该复核的 pin（只提示人工，不自动拔）。 */
export function pinsReviewDue(pins = [], now = Date.now()) {
  return pinSummary(pins, now).rows
    .filter((p) => p.reviewAt && p.reviewAt <= now)
    .sort((a, b) => a.reviewAt - b.reviewAt)
    .map((p) => ({ id: p.id, why: p.why, reviewAt: p.reviewAt, date: fmtReviewDate(p.reviewAt), overdueDays: Math.floor((now - p.reviewAt) / DAY), until: p.until }))
}

/** 无 why/reviewAt 的旧 pin（不续；需人工补）。 */
export function legacyPins(pins = [], now = Date.now()) {
  return pinSummary(pins, now).rows.filter((p) => p.legacy).map((p) => ({ id: p.id, why: p.why, missing: [p.why ? '' : 'why', p.reviewAt ? '' : 'reviewAt'].filter(Boolean), until: p.until }))
}

/**
 * 注入用：只渲染“到期复核”提示；没有到期 → ''（注入逐字不变）。
 * 默认 C2_PIN_REVIEW=off 时不出；on 才出。
 */
export function pinReviewLine(pins = [], { now = Date.now(), max = 3, env = process.env } = {}) {
  if (String((env && env.C2_PIN_REVIEW) || 'on').trim().toLowerCase() === 'off') return ''
  const due = pinsReviewDue(pins, now)
  if (!due.length) return ''
  const parts = due.slice(0, Math.max(1, max)).map((x) => '#' + x.id + '（' + x.date + ' 到期' + (x.why ? '：' + x.why.slice(0, 24) : '') + '）')
  return '\n【钉住复核】' + due.length + '/' + PIN_LIMIT + ' 条到期该复核：' + parts.join('；') + (due.length > max ? ' 等' : '') + '；只提示人工复核，不自动拔。'
}

/* ---------------- 文件读写（原子；只动 pins 文件） ---------------- */

export function pinsFileForSea(seaOrOpts, opts) {
  return pinsFileFor(seaOrOpts, opts)
}

/** 读 pins 文件原始对象（保留其它字段）；文件不存在/坏 JSON → {pins:[]}。 */
export function readPinsFile(seaOrOpts, opts) {
  try {
    const f = pinsFileFor(seaOrOpts, opts)
    if (!f || !existsSync(f)) return { file: f || '', obj: { pins: [] }, pins: [] }
    const obj = JSON.parse(readFileSync(f, 'utf8').replace(/^\uFEFF/, ''))
    const pins = Array.isArray(obj && obj.pins) ? obj.pins : []
    return { file: f, obj: { ...(obj && typeof obj === 'object' ? obj : {}), pins }, pins }
  } catch { return { file: pinsFileFor(seaOrOpts, opts) || '', obj: { pins: [] }, pins: [] } }
}

/** 原子写 pins 文件（临时文件 + rename）；只写 pins 文件，不碰 data.json。 */
export function writePinsFile(seaOrOpts, pins = [], opts = {}) {
  const f = pinsFileFor(seaOrOpts, opts)
  if (!f) return { ok: false, error: 'invalid pins file' }
  try {
    mkdirSync(dirname(f), { recursive: true })
    const cur = readPinsFile(seaOrOpts, opts)
    const obj = { ...(cur.obj || {}), pins: Array.isArray(pins) ? pins : [] }
    const tmp = f + '.tmp-' + process.pid + '-' + Date.now()
    writeFileSync(tmp, JSON.stringify(obj, null, 1), 'utf8')
    renameSync(tmp, f)
    return { ok: true, file: f, count: obj.pins.length }
  } catch (e) {
    return { ok: false, error: String((e && e.message) || e) }
  }
}

export { readPins, DAY as PIN_DAY_MS }
