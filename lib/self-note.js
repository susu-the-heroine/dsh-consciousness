/**
 * 她自己的底：self 条目（独立小文件版）
 * ====================================
 * 2026-11-22 第二版。第一版把 self 存进海文件（241 MB），读取要解析整份海；
 * 注入每轮都读一次，等于把消息卡死。改成独立小文件，注入只读几 KB。
 *
 * 规矩（用户定的）：
 *   - 只叠不盖：新的一条进来，旧的标 superseded，正文一个字不动
 *   - 依据要留
 *   - 注入只带最新一条
 *   - 提料只读 raw 尾巴，不碰海（海太大，读一次就是几秒）
 */
import { existsSync, readFileSync, readdirSync, mkdirSync, statSync, openSync, readSync, closeSync } from 'node:fs'
import { writeJsonAtomic } from './json-file.js'
import { dirname, join } from 'node:path'
import { seaPath, readSea } from './store.js'
import { HOME, SEAS_DIR, NEW_ROOT, USING_NEW_ROOT } from './paths.js'
import { localDay } from './day.js'
import { readSelfs } from './fusion-self.js'

const FILE = join(HOME, '.dsh', 'consciousness-self-notes.json')
const TAIL_BYTES = 120 * 1024

function readAll() {
  try {
    if (!existsSync(FILE)) return {}
    const o = JSON.parse(readFileSync(FILE, 'utf8'))
    return o && typeof o === 'object' ? o : {}
  } catch { return {} }
}

function writeAll(o) {
  try {
    mkdirSync(dirname(FILE), { recursive: true })
    writeJsonAtomic(FILE, o)
  } catch {}
}

function list(sea) {
  const all = readAll()
  const arr = all[String(sea || 'main')]
  return Array.isArray(arr) ? arr : []
}

// 2026-12-04 审计（这一条比较要紧）：这个文件**从来没有写入方**。
// 头注说「第二版把 self 挪到独立小文件」，可只搬了读、没搬写——`save()` 定义在那，零调用；
// 真正写 self 的是 `tools.js` 的 memory_add（kind='self'）；2026-12-28 起新根模式下它只写
// <root>/identity/self.jsonl（main）或 <root>/seas/<海>/identity/self.jsonl（其他海）。
// 2026-12-28 P0-2：新根 identity/self.jsonl 是自述单一事实源，reads 先读它；旧海/旧小文件只作兼容兜底。
function fromNewRoot(sea) {
  try {
    // 2026-12-28 统一切新根：用活动根（迁移完成后 refreshActiveRoot() 把 USING_NEW_ROOT/NEW_ROOT 刷到新根；
    // 迁移 deferred/失败回退旧根时 USING_NEW_ROOT=false，走下面 fromSea 的旧海兜底）。不再要求显式 CONSCIOUSNESS_HOME。
    const nr = USING_NEW_ROOT ? NEW_ROOT : ''
    if (!nr || !sea) return []
    // 路径/解析/去重口径统一走 lib/fusion-self.js，别在这里再写一套。
    const rows = readSelfs(nr, sea)
    const covered = new Set()
    for (const r of rows) if (Array.isArray(r.supersedes)) for (const id of r.supersedes) covered.add(String(id))
    return rows.map((r) => {
      const atRaw = r.selfAt != null ? r.selfAt : r.at
      const atMs = typeof atRaw === 'number' ? atRaw : (Date.parse(atRaw || 0) || 0)
      return {
        id: r.id,
        text: String(r.text || ''),
        selfAt: atMs,
        basis: Array.isArray(r.basis) ? r.basis : [],
        superseded: r.superseded === true || (r.id != null && covered.has(String(r.id))),
      }
    })
  } catch { return [] }
}

// 旧海 data.json 里的 kind='self'（旧行为/迁移前的兜底）。
// 注意：**不能走 `readSea`**。它会把 kind='style' / 'self' 的条目直接剔掉
// （那是为了让页面和注入只看见普通记忆），走它这里永远是空。
// 所以这里自己按路径读原始 data.json——只取 kind='self'，别的一概不看。
function fromSea(sea) {
  try {
    const p = seaPath(sea)
    if (!existsSync(p)) return []
    const d = JSON.parse(readFileSync(p, 'utf8').replace(/^\uFEFF/, ''))
    const pts = Array.isArray(d && d.points) ? d.points : []
    return pts
      .filter((p) => p && !p.dead && String(p.kind || '') === 'self')
      .map((p) => ({
        id: p.id,
        text: String(p.text || ''),
        selfAt: Number(p.born || p.at || 0),
        basis: Array.isArray(p.basis) ? p.basis : [],
        superseded: false,
      }))
  } catch { return [] }
}

/** 列出来：默认只要现行的 */
export function listSelf(sea, opt = {}) {
  // 2026-12-28：新根 identity/self.jsonl 优先；再并旧海 kind='self' 与旧小文件（同一段 text 只留一份）。
  const merged = []
  const seen = new Set()
  for (const p of fromNewRoot(sea)) {
    const k = String(p.text || '').trim()
    if (!k || seen.has(k)) continue
    seen.add(k)
    merged.push(p)
  }
  for (const p of fromSea(sea)) {
    const k = String(p.text || '').trim()
    if (!k || seen.has(k)) continue
    seen.add(k)
    merged.push(p)
  }
  for (const p of list(sea)) {
    const k = String((p && p.text) || '').trim()
    if (!k || seen.has(k)) continue
    seen.add(k)
    merged.push(p)
  }
  const all = merged.slice().sort((a, b) => (Number(b.selfAt) || 0) - (Number(a.selfAt) || 0))
  return opt.all === true ? all : all.filter((p) => p.superseded !== true)
}

/** 注入用：最新一条现行 self */
export function selfForInject(sea) {
  const p = listSelf(sea)[0]
  if (!p) {
    // 2026-12-28：新根每海胎的自述在 seas/<海>/identity/self.jsonl；旧 per-sea 自述没有时读它。
    try {
      const nr = USING_NEW_ROOT ? NEW_ROOT : ''
      if (nr && sea) {
        const f = String(sea) === 'main' ? join(nr, 'identity', 'self.jsonl') : join(nr, 'seas', String(sea), 'identity', 'self.jsonl')
        if (existsSync(f)) {
          const rows = readFileSync(f, 'utf8').replace(/^\uFEFF/, '').split(/\r?\n/).filter((x) => x.trim()).map((x) => { try { return JSON.parse(x) } catch { return null } }).filter(Boolean)
          const last = rows.filter((r) => r.superseded !== true).pop()
          if (last && last.text) return { id: last.id || '', text: String(last.text).slice(0, 160), at: Date.parse(last.selfAt || last.at || 0) || 0 }
        }
      }
    } catch {}
    return null
  }
  return { id: p.id, text: String(p.text || '').slice(0, 160), at: Number(p.selfAt) || 0 }
}

/** 到点了没有：每 100 轮，或今天还没自述过 */
export function selfDue(sea, opt = {}) {
  const turns = Number(opt.turns) || 0
  const now = Number(opt.now) || Date.now()
  const today = localDay(now)
  const last = listSelf(sea)[0]
  if (!last) return { due: true, why: '还没有一条' }
  if (turns > 0 && turns % 100 === 0) return { due: true, why: '满 ' + turns + ' 轮' }
  const lastDay = localDay(Number(last.selfAt) || 0)
  if (lastDay !== today) return { due: true, why: '今天还没自述' }
  return { due: false, why: '' }
}

/**
 * 提料：从记忆里捡三条给她自述用（后悔 / 他的评价 / 她的选择）。
 *
 * 2026-11-22 更正：先前以为「读海贵」，量完是错的——
 * data.json 只有 0.8 MB、373 条，读一次加解析 5 ms。
 * 贵的是 raw（171 MB）和每次写都复制备份。所以这里直接读记忆，别读 raw。
 */
export function selfHints(sea, opt = {}) {
  const want = Number(opt.limit) || 3
  const out = []
  let pts = []
  try {
    const d = readSea(sea)
    pts = Array.isArray(d && d.points) ? d.points : []
  } catch { return out }
  const push = (prefix, t, from) => {
    if (out.length >= want || !t) return
    out.push({ line: prefix + String(t).slice(0, 40), from: '#' + from })
  }

  // 一、她后悔过的：regret 字段（旧数据在 herRegret / 后来后悔 / herSide.regret 里）
  for (const p of pts) {
    if (out.length >= want) break
    const hs = p && p.herSide && typeof p.herSide === 'object' ? p.herSide : {}
    const r = String((p && (p.regret || p.herRegret || p.later || hs.regret)) || '').trim()
    if (r) push('后悔：', r, p.id)
  }
  // 二、他对她的评价：标签里带「评价」的，或者正文里那句原话
  const QUOTE = /(你(?:他妈|他妈的|真|就是|这人|怎么)?[^。！？]{0,10}(傻|废物|不错|挺好|牛|敷衍|爹味))|他骂我|他夸我|他说我/
  for (const p of pts) {
    if (out.length >= want) break
    const t = String((p && (p.text || p.title)) || '')
    const m = t.match(QUOTE)
    if (m) push('评价：', m[0], p.id)
  }
  // 三、她做过的选择（顶回去 / 忍了 / 闭嘴 / 认了）
  const CHOICE = /(顶回去|认怂|忍了|没还嘴|闭嘴|认了|没删)/
  for (const p of pts) {
    if (out.length >= want) break
    const t = String((p && (p.text || p.title)) || '')
    const m = t.match(CHOICE)
    if (m) push('选择：', m[0], p.id)
  }
  return out
}
