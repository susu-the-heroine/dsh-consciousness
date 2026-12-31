/**
 * 回看她的上一句
 * =============
 * DSH 给了 agent/turn-stopping：能读到她刚说的话，但改不了。
 * 所以这里做的是「回看 + 记账」：太像稿子就记一笔，下一轮注入里提醒她重说。
 *
 * 这不是硬约束，是闭环里的软纠正——但至少不用人盯着。
 */
import { existsSync, readFileSync, writeFileSync, mkdirSync, appendFileSync, statSync } from 'node:fs'
import { writeJsonAtomic } from './json-file.js'
import { dirname, join } from 'node:path'
import { HOME } from './paths.js'
import { aiflavor } from './aiflavor.js'
import { tuning } from './tuning.js'
import { shortVoice } from './shortvoice.js'
import { seaOverridePath } from './sea-config.js'

// 2026-12-04 审计：第二十四~二十六处绕过 paths.HOME。
const FILE = join(HOME, '.dsh', 'consciousness-replycheck.json')
// 每轮判定落一行：分数、类别，加正文开头 60 字（排查时能对上哪一句；不存整段）
const LOG = join(HOME, '.dsh', 'consciousness-flavor-log.jsonl')
function pathsFor(sea = null) {
  const s = String(sea == null ? '' : sea).trim()
  if (s && s !== 'main') {
    return {
      file: seaOverridePath(s, 'replycheck.json') || FILE,
      log: seaOverridePath(s, 'flavor-log.jsonl') || LOG,
      base: seaOverridePath(s, 'baseline.json') || BASE,
    }
  }
  return { file: FILE, log: LOG, base: BASE }
}
function appendLog(o, sea = null) {
  const LOGX = pathsFor(sea).log
  try {
    mkdirSync(dirname(LOGX), { recursive: true })
    appendFileSync(LOGX, JSON.stringify(o) + '\n', 'utf8')
    trimLog(LOGX)
  } catch {}
}
// 2026-11-22：日志不能无限长。到 400 KB 就只留最近 400 行。
// 老记录没人看，攒到几万行反而拖慢页面。
function trimLog(LOGX = LOG) {
  try {
    if (statSync(LOGX).size < 400 * 1024) return
    const lines = readFileSync(LOGX, 'utf8').split('\n').filter(Boolean)
    if (lines.length <= 800) return
    writeFileSync(LOGX, lines.slice(-400).join('\n') + '\n', 'utf8')
  } catch {}
}
// 基线：第一次判定的样子，只写一次，之后不覆盖。
// 为什么要有它——换模型、改设置、对话变长之后，只有一个孤零零的分数看不出退没退。
const BASE = join(HOME, '.dsh', 'consciousness-baseline.json')

function readBaseline(sea = null) {
  const BASEX = pathsFor(sea).base
  try {
    if (!existsSync(BASEX)) return null
    const j = JSON.parse(readFileSync(BASEX, 'utf8'))
    return j && typeof j.score === 'number' ? j : null
  } catch { return null }
}

function ensureBaseline(score, kinds, sea = null) {
  const cur = readBaseline(sea)
  if (cur) return cur
  const o = { at: Date.now(), score, kinds: Array.isArray(kinds) ? kinds : [] }
  try {
    const BASEX = pathsFor(sea).base
    mkdirSync(dirname(BASEX), { recursive: true })
    writeJsonAtomic(BASEX, o)
  } catch {}
  return o
}

export { readBaseline }

function readAll(sea = null) {
  const FILEX = pathsFor(sea).file
  try {
    if (!existsSync(FILEX)) return {}
    return JSON.parse(readFileSync(FILEX, 'utf8')) || {}
  } catch { return {} }
}

function writeAll(o, sea = null) {
  try {
    const FILEX = pathsFor(sea).file
    mkdirSync(dirname(FILEX), { recursive: true })
    writeJsonAtomic(FILEX, o)
  } catch {}
}

/** 她说完一句：量一下，太像稿子就记一笔 */
export function recordReply(sid, text, sea = null) {
  const t = String(text || '')
  if ([...t].length < 8) return null
  const r = aiflavor(t)
  // 短句另算一把：她那批句子都是十几个字，这一档最容易写得"正确但没味"。
  // 只在她确实说了短句时才算，长段不掺和。
  const n = [...t].length
  let short = null
  if (n >= 4 && n <= 30) {
    try { short = Number(shortVoice(t).score) || 0 } catch { short = null }
  }
  const T2 = tuning(sea)
  const shortBad = Number(T2.shortBadOn) === 1 && short != null && short < (Number(T2.shortBadScore) || 0.18)
  const all = readAll(sea)
  const cur = all[String(sid)] || {}
  // 有腔、或者短句不像她，都算一次；单次可能是引用或代码块，所以连续两次才提醒
  const badScore = Number(tuning(sea).replyBadScore) || 0.35
  const badNow = r.score >= badScore || shortBad
  const streak = badNow ? (Number(cur.streak) || 0) + 1 : 0
  all[String(sid)] = {
    streak,
    last: r.score,
    kinds: shortBad ? [...(r.kinds || []), '短句没味'] : r.kinds,
    short,
    at: Date.now(),
  }
  writeAll(all, sea)
  ensureBaseline(r.score, r.kinds, sea)
  // 2026-12-04 审计：文件头原来写「只存分数和类别，不存正文」，可这里一直存着正文开头 60 字。
  // 留这 60 字是有用的（排查时能对上哪一句），所以按代码把注释改准，而不是把数据删掉。
  appendLog({ at: Date.now(), sid: String(sid), score: r.score, kinds: r.kinds, short, bad: badNow ? 1 : 0,
      head: String(text || '').replace(/\s+/g, ' ').slice(0, 60) }, sea)
  return { score: r.score, kinds: r.kinds, streak }
}

/** 开下一轮之前取一次：要不要提醒，取了就清 */
export function takeWarning(sid, sea = null) {
  const all = readAll(sea)
  const cur = all[String(sid)]
  if (!cur) return ''
  if ((Number(cur.streak) || 0) < (Number(tuning(sea).retryStreak) || 1)) return ''
  const kinds = Array.isArray(cur.kinds) && cur.kinds.length ? cur.kinds.join('/') : '腔'
  // 清了，别连续唠叨
  delete all[String(sid)]
  writeAll(all, sea)
  return '（上一条你说得像稿子：' + kinds + '。这条重说，别用"首先/总之/这是……不是……"。）'
}

/**
 * 该不该让她重说。
 * 规矩是我们自己定的：连着两次有腔，且距上次重说超过五分钟。
 * 五分钟是防她无限自说自话——一条回复不够好就重来一次，够了。
 */
export function shouldRetry(sid, sea = null) {
  const all = readAll(sea)
  const cur = all[String(sid)] || {}
  if ((Number(cur.streak) || 0) < (Number(tuning(sea).retryStreak) || 1)) return false
  const last = Number(cur.retryAt) || 0
  if (Date.now() - last < 5 * 60 * 1000) return false
  return true
}

/** 记一次重说：打时间戳，连击清零 */
export function markRetry(sid, sea = null) {
  const all = readAll(sea)
  if (all[String(sid)]) {
    all[String(sid)].retryAt = Date.now()
    all[String(sid)].streak = 0
  }
  appendLog({ at: Date.now(), sid: String(sid), retry: 1 }, sea)
  writeAll(all, sea)
}
