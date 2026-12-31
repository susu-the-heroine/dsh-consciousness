/**
 * 证据层
 * ======
 *
 * 每轮对话原文按天落 raw/YYYY-MM-DD.jsonl，一行一条，只追加不修改。
 * 记忆里的 evidence 是 {file, line, quote}——指向原文，不复制。
 *
 * 为什么：之前 evidence 是写入那一刻从 text 抄的副本，不在可追溯链上。
 * 记歪了查不到原文，说错话拿不出「在第几行」。
 */
import {
  appendFileSync, closeSync, existsSync, mkdirSync, openSync, readFileSync, readdirSync,
  renameSync, statSync, unlinkSync, writeFileSync,
} from 'node:fs'
import { join } from 'node:path'
import { createHash } from 'node:crypto'
import { SEAS_DIR } from './paths.js'
import { mask } from './privacy.js'
import { appendEpisode } from './episodes-tap.js'

export function rawDir(sea) {
  return join(SEAS_DIR, sea, 'raw')
}

export function rawFileFor(sea, ts) {
  const d = new Date(ts || Date.now())
  const pad = (n) => String(n).padStart(2, '0')
  const name = d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()) + '.jsonl'
  return { dir: rawDir(sea), name, path: join(rawDir(sea), name) }
}

/**
 * 一行原文的指纹。
 *
 * 哈希不是防破解——文件在本地，谁都改得动。
 * 它防的是「悄悄改」：删一行、换顺序、改一个字，链就断在这一行。
 * 每行还记着上一行的哈希（prev），所以断哪儿一目了然。
 */
function hashOf(prev, at, who, text, attribution) {
  return createHash('sha256')
    .update(String(prev || '') + '|' + String(at) + '|' + String(who) + '|' + String(text) + (attribution ? '|' + String(attribution) : ''))
    .digest('hex')
    .slice(0, 32)
}

/** 读一整个文件，按行拆（去掉空行） */
function readLines(path) {
  const out = []
  try {
    const cur = readFileSync(path, 'utf8')
    for (const ln of cur.split('\n')) {
      const s = ln.trim()
      if (s) out.push(s)
    }
  } catch {}
  return out
}

/** 这一行上一行的哈希（没有就是空） */
function lastHashOf(path) {
  const lines = readLines(path)
  for (let i = lines.length - 1; i >= 0; i--) {
    try {
      const j = JSON.parse(lines[i])
      if (j && j.hash) return String(j.hash)
    } catch {}
  }
  return ''
}

/**
 * H431（R-P2-06）：raw 半截尾行自动修复——上次进程在追加中被杀时，文件尾可能没有换行/JSON 不完整。
 * 只截掉最后一条不完整行；完整行一条不动。返回 {repaired, dropped}。
 */
export function repairRawTail(path) {
  try {
    if (!existsSync(path)) return { repaired: false, dropped: 0 }
    const t = readFileSync(path, 'utf8')
    if (!t) return { repaired: false, dropped: 0 }
    const lines = t.split(/\r?\n/)
    let last = -1
    for (let i = lines.length - 1; i >= 0; i--) if (lines[i].trim()) { last = i; break }
    if (last < 0) return { repaired: false, dropped: 0 }
    let bad = false
    try { JSON.parse(lines[last]) } catch { bad = true }
    const need = bad || !t.endsWith('\n')
    if (!need) return { repaired: false, dropped: 0 }
    const keep = bad ? lines.slice(0, last) : lines.slice(0, last + 1)
    const tmp = path + '.repair-tmp'
    writeFileSync(tmp, keep.filter((x, i) => i < keep.length).join('\n').replace(/\n*$/, '') + '\n', 'utf8')
    renameSync(tmp, path)
    return { repaired: true, dropped: bad ? 1 : 0 }
  } catch { return { repaired: false, dropped: 0 } }
}

/** 追加一行原文。返回 {file, line, attribution} 供 evidence 指向。 */
export function appendRaw(sea, who, text, ts, attribution) {
  // 原话照记，但证件号、密钥这类换成稳定 token——事实留着，号码没有
  const s = mask(String(text || '').trim())
  if (!s) return null
  const now = ts || Date.now()
  const f = rawFileFor(sea, now)
  try {
    mkdirSync(f.dir, { recursive: true })
    const lockPath = f.path + '.lock'
    // 2026-12-26：12-07 的 raw 里有 63 处「分叉」——两条同时写、都读了同一个 prev。
    // 加一把只锁 raw 追加的小文件锁：拿锁 → 数行/读 prev → 追加 → 放锁。
    // 只锁当天这个 raw 文件，不和 data.json 的写锁混在一起；拿不到就等，3 秒还拿不到才无锁兜底。
    const _sleep = (ms) => { try { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms) } catch {} }
    let _fd = -1
    const _start = Date.now()
    while (true) {
      try {
        _fd = openSync(lockPath, 'wx')
        break
      } catch (e) {
        if (!e || e.code !== 'EEXIST') break
        if (Date.now() - _start > 3000) break
        try {
          const st = statSync(lockPath)
          if (Date.now() - st.mtimeMs > 10000) { try { unlinkSync(lockPath) } catch {}; continue }
        } catch {}
        _sleep(6 + Math.floor(Math.random() * 12))
      }
    }
    try {
      // H431（R-P2-06）：先修半截尾行，再数行/取 prev；被杀后的残行不会污染下一条。
      try { repairRawTail(f.path) } catch {}
      // 数一下现在有几行，用来定位
      let line = 0
      if (existsSync(f.path)) {
        const cur = readFileSync(f.path, 'utf8')
        line = cur.split('\n').filter(Boolean).length
      }
      const prev = lastHashOf(f.path)
      const w = String(who || 'user')
      // 2026-12-26：归属写进 raw。旧行没有 attribution，hash 公式保持兼容；
      // 新行把 attribution 一起入链，混进别的AI/转贴/材料时查得出来。
      const a = String(attribution || (w === 'me' || w === 'assistant' ? 'assistant' : w === 'memory' ? 'memory' : 'user'))
      const hash = hashOf(prev, now, w, s, a)
  // H209（R-P0-10）：新 raw 行带 source.kind（与 attribution 同口径）；hash 公式不变，旧行链仍可验。
  const rec = JSON.stringify({ at: now, who: w, text: s, attribution: a, source: { kind: a }, prev, hash }) + '\n'
      appendFileSync(f.path, rec, 'utf8')
  const ref = { file: f.name, line: line + 1, quote: s.slice(0, 200), at: now, attribution: a, sourceKind: a }
      // 2026-12-28 H7：raw 写成功后，user/me/assistant 顺手落一条对话流水；memory/system 跳过。
      // H13（P2）：实时 tap 也认 assistant，与 CLI 口径统一（旧 raw 的 who:'assistant' 不再漏）。
      // 流水失败不回滚 raw、不抛——raw 是唯一正文，流水只是面板视图。
      if (w === 'user' || w === 'me' || w === 'assistant') {
        try { appendEpisode(sea, w, s, now, { attribution, raw: s }) } catch {}
      }
      return ref
    } finally {
      try { if (_fd >= 0) closeSync(_fd) } catch {}
      try { unlinkSync(lockPath) } catch {}
    }
  } catch {
    return null
  }
}

/** 从证据指针里把原话取回来。 */
export function readRaw(sea, ref) {
  if (!ref || !ref.file) return null
  try {
    const path = join(rawDir(sea), String(ref.file))
    if (!existsSync(path)) return null
    // 2026-12-04 审计：写入时行号按「非空行」数（appendRaw 用 filter(Boolean)），
    // 这里却拿原始 split 的下标去取——文件里只要有一个空行（手工编辑、断电留下半行），
    // 后面每条证据都会错位，指到别的对话上去。两边口径统一成非空行。
    const lines = readFileSync(path, 'utf8').split('\n').filter((x) => x.trim())
    const ln = lines[Number(ref.line) - 1]
    if (!ln) return null
    return JSON.parse(ln)
  } catch {
    return null
  }
}

/**
 * 查一遍链有没有断。
 *
 * 分开报，因为意思完全不同：
 *   broken_chain      上一行的哈希对不上——中间被删了行，或者顺序被换了
 *   content_mismatch  这一行内容跟自己的哈希对不上——被改过字
 *   fork              这行的 prev 指向同文件更早的一行（并发追加留下的分叉；内容哈希仍对）
 *   legacyHashed      2026-11-08/09 的 9 条 self-check 老行：链接着，但用的旧哈希，内容校验不了
 *
 * 老行没有 hash 字段，直接跳过并计数，不用迁移。
 */
export function verifyRaw(sea, only) {
  const dir = rawDir(sea)
  const out = {
    ok: true, linear: true, files: 0, lines: 0, hashed: 0, legacy: 0,
    legacyHashed: 0, forks: 0, forkList: [], problems: [],
  }
  try {
    if (!existsSync(dir)) return out
    let files = readdirSync(dir).filter((f) => f.endsWith('.jsonl')).sort()
    if (only) files = files.filter((f) => f === only)
    out.files = files.length
    for (const f of files) {
      const path = join(dir, f)
      const lines = readLines(path)
      let prevHash = ''
      const seen = new Map()
      for (let i = 0; i < lines.length; i++) {
        out.lines++
        let j = null
        try { j = JSON.parse(lines[i]) } catch {
          out.problems.push({ file: f, line: i + 1, problem: 'bad_json' })
          out.ok = false
          continue
        }
        if (!j || !j.hash) { out.legacy++; continue }   // 老行：没链接，不计入
        out.hashed++
        const want = hashOf(j.prev, j.at, j.who, j.text, j.attribution || '')
        if (want !== String(j.hash)) {
          // 那 9 条老 self-check 行是旧哈希，链还连着，但内容无法复核；单列，不冒充被改。
          if (j.selfEcho !== undefined) {
            out.legacyHashed++
            out.ok = false
          } else {
            out.problems.push({ file: f, line: i + 1, problem: 'content_mismatch' })
            out.ok = false
          }
        }
        if (String(j.prev || '') !== prevHash) {
          if (j.prev && seen.has(String(j.prev))) {
            // prev 指向同文件更早的一行：两条写同时读了同一 prev，留下分叉。
            out.forks++
            out.linear = false
            out.ok = false
            if (out.forkList.length < 80) out.forkList.push({ file: f, line: i + 1, prevLine: seen.get(String(j.prev)) })
          } else {
            out.problems.push({ file: f, line: i + 1, problem: 'broken_chain' })
            out.ok = false
          }
        }
        seen.set(String(j.hash), i + 1)
        prevHash = String(j.hash)
      }
    }
  } catch (e) {
    out.ok = false
    out.error = String((e && e.message) || e)
  }
  return out
}

/** 统计证据层：多少天、多少行、覆盖了哪些记忆 */
export function rawStats(sea) {
  const dir = rawDir(sea)
  try {
    if (!existsSync(dir)) return { days: 0, lines: 0, bytes: 0, files: [] }
    const files = readdirSync(dir).filter((f) => f.endsWith('.jsonl'))
    let lines = 0
    let bytes = 0
    for (const f of files) {
      const p2 = join(dir, f)
      const st = statSync(p2)
      bytes += st.size
      lines += readFileSync(p2, 'utf8').split('\n').filter(Boolean).length
    }
    return { days: files.length, lines, bytes, files: files.sort() }
  } catch {
    return { days: 0, lines: 0, bytes: 0, files: [] }
  }
}

/**
 * 2026-12-26：证据来源按 attribution 收口。
 * 只有本人原话（self/user/无标签）才叫 user；转贴/别的AI/材料等保留原归属，别冒充他的原话。
 */
export function evidenceSourceOf(ref) {
  const a = String((ref && ref.attribution) || '').trim()
  if (!a || a === 'self' || a === 'user') return 'user'
  return a
}
