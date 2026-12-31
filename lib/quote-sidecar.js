/**
 * H149（C13a）· 原文句 sidecar（G1 证言层）：把卡片的「用户原话」逐字挂回卡片上。
 * 来源：卡片已有 evidenceRef（file/line/quote，写入时从 rawref 挂的）+ raw 原文行。
 * 规则（紧）：只收 raw 行 who='user'；quote 必须是 raw 行 text 的**逐字子串**；rowHash 记 raw 行 sha256；
 *   role='user'（他的原话）；who=memory/me 一律不收（不冒充原话）；每条 ≤240 字、每卡 1–3 条；不编不补。
 * 开关：C2_QUOTE_SIDECAR=off|store|on（默认 off；store=只存，on=答案层也吃 quotes；on 要求 C2_ANSWER_V2 开）。
 * 本模块不写 live：由 backfill 脚本在指定 root 上跑；先干跑、备份、再原子写。
 */
import { existsSync, readFileSync, writeFileSync, renameSync, mkdirSync, copyFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { createHash } from 'node:crypto'

const sha = (b) => createHash('sha256').update(b).digest('hex')
const MAX_CHARS = 240
const MAX_PER_CARD = 3

export function rawLineAt(rawDir, file, line) {
  try {
    const p = join(rawDir, String(file || ''))
    if (!existsSync(p)) return null
    const lines = readFileSync(p, 'utf8').split(/\r?\n/)
    const idx = Number(line) - 1
    if (idx < 0 || idx >= lines.length) return null
    const raw = lines[idx]
    if (!raw) return null
    let row = null
    try { row = JSON.parse(raw) } catch { return null }
    return { raw, row, file: String(file), line: Number(line) }
  } catch { return null }
}

/** 单卡 → quotes（无可用原话返回 {quotes:[], reason}）。 */
export function quotesForCard({ card, rawDir } = {}) {
  const ev = card && card.evidenceRef
  if (!ev || !ev.file || !ev.line) return { quotes: [], reason: 'no-evidenceRef' }
  const hit = rawLineAt(rawDir, ev.file, ev.line)
  if (!hit) return { quotes: [], reason: 'raw-line-missing' }
  const who = String(hit.row && hit.row.who || '')
  if (who !== 'user') return { quotes: [], reason: 'not-user-raw:' + (who || '?') }
  const text = String(hit.row && hit.row.text || '')
  const q = String(ev.quote || '')
  if (!q || q.length < 4) return { quotes: [], reason: 'empty-quote' }
  const at = text.indexOf(q)
  if (at < 0) return { quotes: [], reason: 'quote-not-verbatim-in-raw' }
  const take = q.slice(0, MAX_CHARS)
  return {
    quotes: [{
      text: take, role: 'user', rawFile: hit.file, rawLine: hit.line,
      start: at, length: take.length, rowHash: sha(Buffer.from(hit.raw, 'utf8')), at: Number(hit.row.at) || 0,
    }],
    reason: null,
  }
}

/** 回填（在给定 root/seas/<sea> 上；dryRun 只读）。 */
export function backfillQuotes({ root, sea = 'main', dryRun = true, now = Date.now() } = {}) {
  const seaDir = join(String(root || ''), 'seas', String(sea || 'main'))
  const dataPath = join(seaDir, 'data.json')
  const rawDir = join(seaDir, 'raw')
  const out = { root, sea, dryRun: !!dryRun, exists: existsSync(dataPath), cards: 0, eligible: 0, withQuotes: 0, added: 0, already: 0, skipped: {}, samples: [] }
  if (!out.exists) return out
  const data = JSON.parse(readFileSync(dataPath, 'utf8').replace(/^\uFEFF/, ''))
  const pts = Array.isArray(data.points) ? data.points : []
  out.cards = pts.length
  let changed = false
  for (const p of pts) {
    if (p.evidenceRef) out.eligible++
    const cur = Array.isArray(p.quotes) ? p.quotes : []
    if (cur.length) { out.already++; continue }
    const r = quotesForCard({ card: p, rawDir })
    if (!r.quotes.length) { out.skipped[r.reason || 'skip'] = (out.skipped[r.reason || 'skip'] || 0) + 1; continue }
    out.withQuotes++
    if (out.samples.length < 5) out.samples.push({ id: Number(p.id), title: String(p.title || '').slice(0, 24), quote: r.quotes[0].text.slice(0, 60), rawFile: r.quotes[0].rawFile, rawLine: r.quotes[0].rawLine })
    if (!dryRun) { p.quotes = r.quotes.slice(0, MAX_PER_CARD); p.quotesAt = now; changed = true }
    out.added++
  }
  if (!dryRun && changed) {
    const bkDir = join(String(root || ''), 'backups', String(sea || 'main')); mkdirSync(bkDir, { recursive: true })
    const bk = join(bkDir, 'quotes-backfill-' + new Date(now).toISOString().replace(/[:.]/g, '-') + '.json')
    try { copyFileSync(dataPath, bk) } catch {}
    const tmp = dataPath + '.tmp'; writeFileSync(tmp, JSON.stringify(data), 'utf8'); renameSync(tmp, dataPath)
    out.backup = bk
  }
  return out
}

/** 读卡上的 quotes（给答案层/面板用）；坏形状过滤。 */
export function quotesOf(card) {
  if (!card || !Array.isArray(card.quotes)) return []
  return card.quotes.filter((q) => q && typeof q.text === 'string' && q.text.length >= 4 && q.role === 'user').slice(0, MAX_PER_CARD)
}
