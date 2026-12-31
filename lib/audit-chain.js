/**
 * 审计防篡改链（T-P2-13）
 * ======================
 *
 * 审计日志原来是「一行一条 JSON，只追加、超 2MB 滚 5 份」——能看，但改一个字、删一行、
 * 换两行顺序，没人看得出来。这里给每一行补一条链：
 *
 *   { t, k, ...明细, _v:1, _seq:1, _prev:"", _hash:"sha256(前一行去掉hash字段的 JSON)", _hmac:"HMAC-SHA256(key, 同一段)" }
 *
 * 能发现什么（实测见 tests/fusion-audit-chain-tp213.mjs）：
 *   · 改一行   → 这一行 _hash / _hmac 对不上
 *   · 删一行   → 后一行 _prev 接不上、_seq 断号
 *   · 换顺序   → 后一行 _prev 指不回上一行、_seq 断号
 *   · 删尾行   → 锚点（*.head.json，HMAC 签名）里的 head 在链里找不到
 *   · 整链重写 → 没有 HMAC 密钥就签不出新的 _hmac（密钥在同机 0600 文件里，不是 HSM）
 *
 * 边界（写在前面，不冒充）：本机单用户模型下，能同时改日志 + 读密钥文件的人可以重签整条链；
 * 哈希链只防「悄悄改」，不防「整链重写」。要防整链重写需要把锚点送到别的机器/只追加存储。
 * 日志 TTL 删旧行会改文件：pruneAuditChainPrefix() 只删**最老的前缀**，并把删到哪一行写进
 * HMAC 签名的 *.checkpoint.json，校验时把检查点当作链头，所以 TTL 裁剪不会把链剪断。
 *
 * 约定：所有对外返回的校验结果都不含正文/查询词/令牌；只有文件名、行号、原因。
 */
import {
  appendFileSync, chmodSync, closeSync, existsSync, mkdirSync, openSync, readFileSync,
  readSync, renameSync, statSync, unlinkSync, writeFileSync,
} from 'node:fs'
import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto'
import { dirname, join } from 'node:path'

export const AUDIT_CHAIN_VERSION = 1
export const AUDIT_RESERVED = ['_v', '_seq', '_prev', '_hash', '_hmac', '_kid']
const MAX_ROTATED = 5
const TAIL_BYTES = 64 * 1024

const sha256 = (s) => createHash('sha256').update(String(s)).digest('hex')
const hmacHex = (key, s) => createHmac('sha256', String(key)).update(String(s)).digest('hex')
const sameHex = (a, b) => {
  try {
    const x = Buffer.from(String(a || ''), 'utf8')
    const y = Buffer.from(String(b || ''), 'utf8')
    return x.length > 0 && x.length === y.length && timingSafeEqual(x, y)
  } catch { return false }
}

function sleep(ms) {
  try { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms) } catch {}
}

/** 审计日志的配套文件：滚动件按时间从旧到新；密钥/锚点/检查点/锁跟主文件同目录。 */
export function chainPathsFor(file) {
  const f = String(file || '')
  const dir = dirname(f)
  const base = f.split(/[\\/]/).pop() || 'consciousness-audit.log'
  const stem = base.replace(/\.log$/i, '')
  return {
    file: f,
    dir,
    rotated: [5, 4, 3, 2, 1].map((i) => f + '.' + i), // 旧 → 新
    anchor: join(dir, stem + '.head.json'),
    checkpoint: join(dir, stem + '.checkpoint.json'),
    keyFile: join(dir, stem + '.key'),
    lock: f + '.lock',
  }
}

/** 本次校验/追加要用的 HMAC 密钥。env C2_AUDIT_HMAC_KEY 优先；否则同目录 <stem>.key（0600，首次自动生成）。 */
export function resolveAuditKey({ file, env = process.env, write = false } = {}) {
  const p = chainPathsFor(file)
  const fromEnv = String((env && env.C2_AUDIT_HMAC_KEY) || '').trim()
  if (fromEnv) return { key: fromEnv, keyId: sha256(fromEnv).slice(0, 12), source: 'env', keyFile: null }
  try {
    if (existsSync(p.keyFile)) {
      const k = readFileSync(p.keyFile, 'utf8').trim()
      if (k) {
        try { chmodSync(p.keyFile, 0o600) } catch {}
        return { key: k, keyId: sha256(k).slice(0, 12), source: 'file', keyFile: p.keyFile }
      }
    }
    if (write) {
      mkdirSync(dirname(p.keyFile), { recursive: true })
      const k = randomBytes(32).toString('hex')
      writeFileSync(p.keyFile, k + '\n', { encoding: 'utf8', mode: 0o600 })
      try { chmodSync(p.keyFile, 0o600) } catch {}
      return { key: k, keyId: sha256(k).slice(0, 12), source: 'generated', keyFile: p.keyFile }
    }
  } catch (e) {
    return { key: null, keyId: null, source: 'error', error: String((e && e.message) || e).slice(0, 120), keyFile: p.keyFile }
  }
  return { key: null, keyId: null, source: 'missing', keyFile: p.keyFile }
}

/** 链上签名覆盖的内容：整行去掉 _hash / _hmac 后的紧凑 JSON（键序按写入时，逐字复算）。 */
export function chainCanonical(record) {
  const o = {}
  for (const [k, v] of Object.entries(record || {})) {
    if (k === '_hash' || k === '_hmac') continue
    o[k] = v
  }
  return JSON.stringify(o)
}

export function hashOfChainRecord(record) {
  return sha256(chainCanonical(record))
}

export function hmacOfChainRecord(record, key) {
  return key ? hmacHex(key, chainCanonical(record)) : null
}

/** 读文件尾部最后一条可解析 JSON 行（不整份读）。 */
function lastJsonLine(file, tailBytes = TAIL_BYTES) {
  try {
    const size = statSync(file).size
    if (!size) return null
    const len = Math.min(tailBytes, size)
    const fd = openSync(file, 'r')
    const buf = Buffer.alloc(len)
    try { readSync(fd, buf, 0, len, size - len) } finally { closeSync(fd) }
    let text = buf.toString('utf8')
    // 从文件中间开始读时，第一行可能是半截——丢掉
    if (len < size) { const nl = text.indexOf('\n'); if (nl >= 0) text = text.slice(nl + 1) }
    const lines = text.split(/\r?\n/).filter((l) => l.trim())
    for (let i = lines.length - 1; i >= 0; i--) {
      try {
        const j = JSON.parse(lines[i])
        if (j && typeof j === 'object') return j
      } catch {}
    }
  } catch {}
  return null
}

/**
 * 上一行链尾：优先主文件；主文件空/不在时看 .1（刚滚动完，新主文件还没写）；
 * 主文件有老式无链尾行 → 从这里起新链（prev 空、seq 从 1）；.1 里有链尾 → 跨滚动接着写。
 */
export function lastChainInfo(file) {
  try {
    if (existsSync(file) && statSync(file).size > 0) {
      const j = lastJsonLine(file)
      if (j && j._hash && Number.isFinite(Number(j._seq))) return { hash: String(j._hash), seq: Number(j._seq), file }
      return { hash: '', seq: 0, file, legacy: true }
    }
  } catch {}
  try {
    if (existsSync(file + '.1') && statSync(file + '.1').size > 0) {
      const j = lastJsonLine(file + '.1')
      if (j && j._hash && Number.isFinite(Number(j._seq))) return { hash: String(j._hash), seq: Number(j._seq), file: file + '.1' }
    }
  } catch {}
  return { hash: '', seq: 0, file: '' }
}

// 进程内缓存：同一进程连续写审计时不用每次读 64KB 尾巴；别的进程写过（size/mtime 变）就失效。
let _tailCache = { file: '', size: -1, mtimeMs: -1, hash: '', seq: 0 }
function cachedLastInfo(file) {
  try {
    const st = statSync(file)
    if (_tailCache.file === file && _tailCache.size === st.size && _tailCache.mtimeMs === st.mtimeMs) {
      return { hash: _tailCache.hash, seq: _tailCache.seq, file }
    }
  } catch {}
  const info = lastChainInfo(file)
  try {
    const st = statSync(file)
    _tailCache = { file, size: st.size, mtimeMs: st.mtimeMs, hash: info.hash, seq: info.seq }
  } catch {}
  return info
}

function rotateIfNeeded(file, maxBytes) {
  try {
    if (!existsSync(file) || statSync(file).size <= maxBytes) return false
    for (let i = MAX_ROTATED - 1; i >= 1; i--) {
      const from = i === 1 ? file : file + '.' + (i - 1)
      const to = file + '.' + i
      try { if (existsSync(from)) renameSync(from, to) } catch {}
    }
    return true
  } catch { return false }
}

function writeJsonAtomic(path, obj) {
  try {
    mkdirSync(dirname(path), { recursive: true })
    const tmp = path + '.tmp-' + process.pid
    writeFileSync(tmp, JSON.stringify(obj) + '\n', { encoding: 'utf8', mode: 0o600 })
    renameSync(tmp, path)
    try { chmodSync(path, 0o600) } catch {}
    return true
  } catch { return false }
}

/** 锚点：最后一次成功追加的链尾；HMAC 签名。删尾行/整段截断时，锚点里的 head 在链里找不到。 */
export function writeAnchor({ file, head, seq, key, keyId, now = Date.now() } = {}) {
  const p = chainPathsFor(file)
  const body = { v: 1, head: String(head || ''), seq: Number(seq) || 0, at: Number(now) || Date.now(), keyId: keyId || null }
  const sig = key ? hmacHex(key, JSON.stringify(body)) : null
  return writeJsonAtomic(p.anchor, sig ? { ...body, sig } : body)
}

export function readAnchor({ file } = {}) {
  const p = chainPathsFor(file)
  try {
    if (!existsSync(p.anchor)) return { present: false }
    const j = JSON.parse(readFileSync(p.anchor, 'utf8').replace(/^\uFEFF/, ''))
    if (!j || typeof j !== 'object') return { present: true, ok: false, error: 'bad-anchor' }
    return { present: true, ok: true, ...j }
  } catch (e) {
    return { present: true, ok: false, error: String((e && e.message) || e).slice(0, 80) }
  }
}

export function verifyAnchorSig(anchor, key) {
  if (!anchor || !anchor.present) return { ok: true, checked: false }
  if (!anchor.ok) return { ok: false, reason: 'anchor_unreadable' }
  if (!anchor.sig) return { ok: true, checked: false, unsigned: true }
  if (!key) return { ok: false, reason: 'anchor_key_missing' }
  const body = { v: anchor.v, head: anchor.head, seq: anchor.seq, at: anchor.at, keyId: anchor.keyId }
  const want = hmacHex(key, JSON.stringify(body))
  const same = sameHex(anchor.sig, want)
  return { ok: same, checked: true, reason: same ? '' : 'anchor_hmac_mismatch' }
}

export function readCheckpoint({ file } = {}) {
  const p = chainPathsFor(file)
  try {
    if (!existsSync(p.checkpoint)) return { present: false }
    const j = JSON.parse(readFileSync(p.checkpoint, 'utf8').replace(/^\uFEFF/, ''))
    if (!j || typeof j !== 'object') return { present: true, ok: false, error: 'bad-checkpoint' }
    return { present: true, ok: true, ...j }
  } catch (e) {
    return { present: true, ok: false, error: String((e && e.message) || e).slice(0, 80) }
  }
}

export function writeCheckpoint({ file, head, seq, removed = 0, key, keyId, now = Date.now() } = {}) {
  const p = chainPathsFor(file)
  const body = {
    v: 1, kind: 'audit-prune-checkpoint', prunedThrough: String(head || ''), prunedSeq: Number(seq) || 0,
    removed: Number(removed) || 0, at: Number(now) || Date.now(), keyId: keyId || null,
  }
  const sig = key ? hmacHex(key, JSON.stringify(body)) : null
  return writeJsonAtomic(p.checkpoint, sig ? { ...body, sig } : body)
}

export function verifyCheckpointSig(cp, key) {
  if (!cp || !cp.present) return { ok: true, checked: false }
  if (!cp.ok) return { ok: false, reason: 'checkpoint_unreadable' }
  if (!cp.sig) return { ok: true, checked: false, unsigned: true }
  if (!key) return { ok: false, reason: 'checkpoint_key_missing' }
  const body = {
    v: cp.v, kind: cp.kind, prunedThrough: cp.prunedThrough, prunedSeq: cp.prunedSeq,
    removed: cp.removed, at: cp.at, keyId: cp.keyId,
  }
  const want = hmacHex(key, JSON.stringify(body))
  const same = sameHex(cp.sig, want)
  return { ok: same, checked: true, reason: same ? '' : 'checkpoint_hmac_mismatch' }
}

/**
 * 追一行审计（链式）。record 是 { t, k, ...明细 }；返回 { ok, seq, hash, hmac, rotated, lock }。
 * 全程同步、失败不抛给业务（log.js 外面还有一层 catch）。拿锁最多等 250ms；拿不到也照写，宁可链上留痕。
 */
export function appendAuditRecord({ file, maxBytes = 2 * 1024 * 1024, record, env = process.env, now = Date.now(), anchor = true } = {}) {
  const p = chainPathsFor(file)
  const t = Number(now) || Date.now()
  try { mkdirSync(p.dir, { recursive: true }) } catch {}
  const clean = {}
  for (const [k, v] of Object.entries(record || {})) {
    if (AUDIT_RESERVED.includes(k)) continue
    clean[k] = v
  }
  if (clean.t == null) clean.t = t
  if (clean.k == null) clean.k = 'audit'
  // 明细里如果混进了保留字段，已剔除；下面追加链字段全部覆盖写
  const keyInfo = resolveAuditKey({ file, env, write: true })
  let lockFd = -1
  const lockStart = Date.now()
  while (true) {
    try { lockFd = openSync(p.lock, 'wx'); try { writeFileSync(p.lock, String(process.pid)) } catch {} ; break } catch (e) {
      if (!e || e.code !== 'EEXIST') break
      try {
        if (Date.now() - statSync(p.lock).mtimeMs > 5000) { try { unlinkSync(p.lock) } catch {}; continue }
      } catch {}
      if (Date.now() - lockStart > 250) break
      sleep(3 + Math.floor(Math.random() * 5))
    }
  }
  try {
    let tail = cachedLastInfo(file)
    // TTL 把链裁空后（14 天没写），下一行要接在检查点声明的链尾后面，不能从 seq=1 重开（否则校验会判断链）。
    if (!tail.hash && !tail.seq) {
      try {
        const cp = readCheckpoint({ file })
        if (cp && cp.present && cp.ok && cp.prunedThrough) tail = { hash: String(cp.prunedThrough), seq: Number(cp.prunedSeq) || 0, file: '' }
      } catch {}
    }
    const seq = Number(tail.seq || 0) + 1
    const body = { ...clean, _v: AUDIT_CHAIN_VERSION, _seq: seq, _prev: String(tail.hash || '') }
    const hash = hashOfChainRecord(body)
    const sig = keyInfo && keyInfo.key ? hmacOfChainRecord(body, keyInfo.key) : null
    const line = JSON.stringify(sig ? { ...body, _hash: hash, _hmac: sig } : { ...body, _hash: hash }) + '\n'
    const rotated = rotateIfNeeded(file, maxBytes)
    appendFileSync(file, line, 'utf8')
    // 缓存新的链尾（滚动后主文件就是这一行）
    try {
      const st = statSync(file)
      _tailCache = { file, size: st.size, mtimeMs: st.mtimeMs, hash, seq }
    } catch {}
    if (anchor) {
      try { writeAnchor({ file, head: hash, seq, key: keyInfo && keyInfo.key, keyId: keyInfo && keyInfo.keyId, now: t }) } catch {}
    }
    return { ok: true, seq, hash, hmac: !!sig, rotated, lock: lockFd >= 0, keySource: keyInfo ? keyInfo.source : 'none' }
  } catch (e) {
    return { ok: false, error: String((e && e.message) || e).slice(0, 160), lock: lockFd >= 0 }
  } finally {
    if (lockFd >= 0) { try { closeSync(lockFd) } catch {}; try { unlinkSync(p.lock) } catch {} }
  }
}

/** 按时间从旧到新列出存在的审计文件（.5 … .1 → 主文件）。 */
export function auditFilesChronological(file) {
  const p = chainPathsFor(file)
  const out = []
  for (const f of [...p.rotated, p.file]) {
    try { if (existsSync(f)) out.push(f) } catch {}
  }
  return out
}

/**
 * 校验整条链。返回 { ok, files, lines, legacy, chained, hmacChecked, hmacMissing, hmacUnchecked,
 *   problems:[{file,line,reason}], warnings:[...], head, lastSeq, anchor, checkpoint, key }。
 * 不返回任何日志正文。
 */
export function verifyAuditChain({ file, env = process.env, key = undefined, requireKey = false, strict = false } = {}) {
  const p = chainPathsFor(file)
  const keyInfo = key !== undefined ? { key, source: key ? 'arg' : 'none', keyId: key ? sha256(key).slice(0, 12) : null } : resolveAuditKey({ file, env, write: false })
  const k = keyInfo && keyInfo.key ? keyInfo.key : null
  const files = auditFilesChronological(file)
  const out = {
    ok: true, file: p.file, files: files.length, lines: 0, legacy: 0, legacyBad: 0, chained: 0,
    segments: 0, legacyAfterChain: 0,
    hmacChecked: 0, hmacMissing: 0, hmacUnchecked: 0,
    problems: [], warnings: [], head: '', lastSeq: 0,
    anchor: { present: false, ok: null, matched: null },
    checkpoint: { present: false, ok: null, matched: null },
    key: { source: keyInfo ? keyInfo.source : 'none', keyId: keyInfo ? keyInfo.keyId : null, present: !!(keyInfo && keyInfo.key) },
  }
  const problem = (f, line, reason, detail) => {
    out.problems.push({ file: f ? f.split(/[\\/]/).pop() : '', line: Number(line) || 0, reason, ...(detail ? { detail: String(detail).slice(0, 80) } : {}) })
    out.ok = false
  }
  const known = new Map() // 当前段的 hash -> seq（fork 检测用）
  const allKnown = new Map() // 所有段的 hash -> seq（锚点/检查点对账用）
  let firstChained = null
  let lastHash = ''
  let lastSeq = 0
  let seenInSeg = false
  let chainStarted = false
  let segments = 0
  let legacyAfterChain = 0
  let curFile = ''
  let curLine = 0
  for (const f of files) {
    curFile = f
    let raw = ''
    try { raw = readFileSync(f, 'utf8') } catch { continue }
    const lines = raw.split(/\r?\n/)
    curLine = 0
    for (let i = 0; i < lines.length; i++) {
      const ln = lines[i]
      if (!ln.trim()) continue
      curLine = i + 1
      out.lines++
      let j = null
      try { j = JSON.parse(ln) } catch {
        // 链开始之前的坏行算历史遗留（live 老日志实测有 1 行），只计数不判篡改；
        // 链开始之后的坏行可能是被改坏/替换的链行——由后续 _prev / 锚点兜底，同时这里直接记问题。
        if (chainStarted) problem(f, curLine, 'bad_json')
        else out.legacyBad++
        continue
      }
      if (!j || typeof j !== 'object' || Array.isArray(j)) {
        if (chainStarted) problem(f, curLine, 'bad_json')
        else out.legacyBad++
        continue
      }
      if (!j._hash) {
        out.legacy++
        if (chainStarted) {
          // 升级过渡期很常见：旧进程还在写无链老行，新代码（CLI/脚本/测试）在中间插了一条带链行。
          // 这里把老行视作「段间隔」：当前段收尾，后面若再有链行必须从 seq=1/空 prev 另起一段，
          // 每段的 hash/HMAC 照样逐条验；默认只记 warning（strict 模式才判问题）。
          chainStarted = false
          seenInSeg = false
          known.clear()
          lastHash = ''
          lastSeq = 0
          legacyAfterChain++
          if (strict) problem(f, curLine, 'chain_then_legacy')
        }
        continue
      }
      out.chained++
      const seq = Number(j._seq)
      const prev = String(j._prev || '')
      const recHash = String(j._hash)
      if (!chainStarted) {
        chainStarted = true
        segments++
        seenInSeg = false
        if (!firstChained) firstChained = { file: f, line: curLine, seq, prev, hash: recHash }
      }
      // 1) 内容哈希
      const wantHash = hashOfChainRecord(j)
      if (wantHash !== recHash) problem(f, curLine, 'hash_mismatch')
      // 2) HMAC
      if (j._hmac) {
        if (k) {
          const wantH = hmacOfChainRecord(j, k)
          const same = sameHex(j._hmac, wantH)
          if (same) out.hmacChecked++
          else problem(f, curLine, 'hmac_mismatch')
        } else { out.hmacUnchecked++ }
      } else if (k) {
        out.hmacMissing++
        problem(f, curLine, 'hmac_missing')
      }
      // 3) 链连接：_prev 必须接上一行，_seq 必须 +1
      if (!seenInSeg) {
        // 段首：第一段的边界（seq=1/空 prev，还是接 TTL 检查点）等扫完统一判；
        // 后续段（被老行隔开）必须从 seq=1/空 prev 另起，否则说明段内被删了头。
        if (segments > 1 && !(Number.isFinite(seq) && seq === 1 && prev === '')) problem(f, curLine, 'chain_segment_head_missing')
        seenInSeg = true
      } else {
        if (prev !== lastHash) {
          if (known.has(prev)) problem(f, curLine, 'fork_or_reorder')
          else problem(f, curLine, 'prev_mismatch')
        }
        if (!(Number.isFinite(seq) && seq === lastSeq + 1)) problem(f, curLine, 'seq_mismatch')
      }
      known.set(recHash, Number.isFinite(seq) ? seq : null)
      allKnown.set(recHash, Number.isFinite(seq) ? seq : null)
      lastHash = recHash
      lastSeq = Number.isFinite(seq) ? seq : lastSeq
    }
  }
  out.head = lastHash
  out.lastSeq = lastSeq
  out.segments = segments
  out.legacyAfterChain = legacyAfterChain

  // 检查点：TTL 裁剪只删最老前缀；检查点声明「prunedThrough 之前都按 TTL 删了」
  const cp = readCheckpoint({ file })
  const cpSig = verifyCheckpointSig(cp, k)
  if (cp.present) {
    out.checkpoint = { present: true, ok: cpSig.ok, checked: cpSig.checked, matched: null, prunedSeq: Number(cp.prunedSeq) || 0, head: String(cp.prunedThrough || '').slice(0, 16) }
    if (!cp.ok) problem('', 0, 'checkpoint_unreadable')
    if (!cpSig.ok) problem('', 0, cpSig.reason || 'checkpoint_hmac_mismatch')
    if (cp.ok && cpSig.ok) {
      const inChain = allKnown.has(String(cp.prunedThrough || ''))
      const boundaryOk = !!firstChained && String(firstChained.prev) === String(cp.prunedThrough) && Number(firstChained.seq) === (Number(cp.prunedSeq) || 0) + 1
      const newSegStart = !!firstChained && String(firstChained.prev) === '' && Number(firstChained.seq) === 1
      const allPruned = !firstChained
      const matched = inChain ? 'in-chain' : boundaryOk ? 'boundary' : newSegStart ? 'new-segment' : allPruned ? 'all-pruned' : 'mismatch'
      out.checkpoint.matched = matched
      if (matched === 'mismatch') problem('', 0, 'checkpoint_boundary_mismatch')
    }
  } else if (firstChained && (String(firstChained.prev) !== '' || Number(firstChained.seq) !== 1)) {
    // 没有检查点、第一行链又接不回空链头：前面被删了
    const already = out.problems.some((x) => x.reason === 'chain_head_missing')
    if (!already) problem(firstChained.file, firstChained.line, 'chain_head_missing')
  }

  // 锚点：防「删尾行 / 整段截断」；锚点比检查点旧（都被 TTL 剪掉了）不算错
  const an = readAnchor({ file })
  const anSig = verifyAnchorSig(an, k)
  if (an.present) {
    out.anchor = { present: true, ok: anSig.ok, checked: anSig.checked, matched: null, head: String(an.head || '').slice(0, 16), seq: Number(an.seq) || 0 }
    if (!an.ok) problem('', 0, 'anchor_unreadable')
    if (!anSig.ok) problem('', 0, anSig.reason || 'anchor_hmac_mismatch')
    if (an.ok && anSig.ok) {
      const inChain = allKnown.has(String(an.head || ''))
      const prunedPast = cp.present && cp.ok && Number(an.seq) <= (Number(cp.prunedSeq) || 0)
      const matched = inChain ? 'in-chain' : prunedPast ? 'pruned-past-anchor' : 'missing'
      out.anchor.matched = matched
      if (matched === 'missing') problem('', 0, 'anchor_head_missing')
      if (inChain) {
        const seqAt = allKnown.get(String(an.head))
        if (seqAt != null && Number(an.seq) !== Number(seqAt)) problem('', 0, 'anchor_seq_mismatch')
      }
    }
  } else {
    out.warnings.push('anchor_missing')
  }
  if (out.chained > 0 && !out.key.present) {
    const hasHmac = out.hmacUnchecked > 0
    out.warnings.push('audit_key_missing')
    if (hasHmac || requireKey) problem('', 0, 'hmac_key_missing')
  }
  if (out.hmacUnchecked > 0 && out.key.present) {
    // 正常不会到这（有 key 时会走 checked 或 missing 分支）
    out.warnings.push('hmac_unchecked')
  }
  if (out.legacyBad > 0) out.warnings.push('legacy_bad_json:' + out.legacyBad)
  if (segments > 1) out.warnings.push('chain_segments:' + segments)
  if (legacyAfterChain > 0 && !strict) out.warnings.push('legacy_after_chain:' + legacyAfterChain + '（升级过渡/老进程仍写入；链式行逐段已验）')
  return out
}

/**
 * TTL 用的「删最老前缀」：按时间从旧文件到新文件，只删连续过期（t < cutoff）的行；
 * 遇到第一行没过期/没时间戳/坏行就停，后面的都不动（保住链的连续性）。
 * 删掉的最后一条链行写进 HMAC 签名检查点；没有链行被删就不写检查点（老日志兼容）。
 */
export function pruneAuditChainPrefix({ file, cutoff, now = Date.now(), env = process.env } = {}) {
  const p = chainPathsFor(file)
  const files = auditFilesChronological(file)
  const out = { files: 0, changed: 0, removed: 0, kept: 0, skipped: 0, chainedRemoved: 0, checkpoint: false }
  const oldCp = readCheckpoint({ file })
  let lastRemoved = null
  let removedTotal = 0
  for (const f of files) {
    let raw = ''
    try { raw = readFileSync(f, 'utf8') } catch { out.skipped++; continue }
    if (!raw) continue
    out.files++
    const eol = raw.includes('\r\n') ? '\r\n' : '\n'
    const lines = raw.split(/\r?\n/)
    const trailing = lines.length && lines[lines.length - 1] === '' ? 1 : 0
    const body = trailing ? lines.slice(0, -1) : lines
    // 每条去掉行尾 \r（split \r?\n 后一般没有）
    let cut = 0
    for (let i = 0; i < body.length; i++) {
      const ln = body[i]
      if (!ln.trim()) { cut = i + 1; continue } // 空行在过期前缀里跟着删
      let j = null
      try { j = JSON.parse(ln) } catch { break }
      const ts = j && typeof j === 'object' ? Number(j.t || j.at || j.ts || 0) : 0
      if (!ts || !(ts < cutoff)) break
      if (j && j._hash) { out.chainedRemoved++; lastRemoved = { hash: String(j._hash), seq: Number(j._seq) || 0 } }
      out.removed++
      cut = i + 1
    }
    const keep = body.slice(cut)
    out.kept += keep.length
    if (cut > 0) {
      try {
        const tmp = f + '.prune.tmp'
        writeFileSync(tmp, keep.join(eol) + (keep.length ? eol : ''), 'utf8')
        renameSync(tmp, f)
        out.changed++
      } catch { out.skipped++ }
    }
  }
  // 检查点：只有删到链行才需要；保留旧的 prunedSeq 如果这次只删了老日志
  if (lastRemoved) {
    // 注意：这里不自动生成新密钥。链行可能是用 env 密钥或同目录 key 文件签的；
    // 如果当前进程拿不到同一把密钥，就写无签名检查点（校验端会标 unsigned），
    // 绝不能拿一把新密钥去签检查点——那会让整条链判成 checkpoint_hmac_mismatch。
    const keyInfo = resolveAuditKey({ file, env, write: false })
    const removedCount = (Number(oldCp && oldCp.removed) || 0) + out.removed
    const ok = writeCheckpoint({ file, head: lastRemoved.hash, seq: lastRemoved.seq, removed: removedCount, key: keyInfo && keyInfo.key, keyId: keyInfo && keyInfo.keyId, now })
    out.checkpoint = !!ok
    out.checkpointSigned = !!(keyInfo && keyInfo.key)
    out.prunedThrough = lastRemoved.hash
    out.prunedSeq = lastRemoved.seq
  } else if (oldCp.present) {
    out.checkpoint = true
    out.prunedThrough = oldCp.prunedThrough || ''
    out.prunedSeq = Number(oldCp.prunedSeq) || 0
  }
  return out
}

/** 读审计行（只给统计/核验脚本用，不经网络返回正文；调用方自己决定打印什么）。 */
export function readAuditRecords({ file } = {}) {
  const rows = []
  for (const f of auditFilesChronological(file)) {
    let raw = ''
    try { raw = readFileSync(f, 'utf8') } catch { continue }
    for (const ln of raw.split(/\r?\n/)) {
      if (!ln.trim()) continue
      try { const j = JSON.parse(ln); if (j && typeof j === 'object') rows.push({ ...j, _file: f.split(/[\\/]/).pop() }) } catch {}
    }
  }
  return rows
}

export default {
  AUDIT_CHAIN_VERSION, chainPathsFor, resolveAuditKey, appendAuditRecord, verifyAuditChain,
  pruneAuditChainPrefix, readAnchor, writeAnchor, readCheckpoint, writeCheckpoint,
  auditFilesChronological, readAuditRecords, lastChainInfo, chainCanonical, hashOfChainRecord, hmacOfChainRecord,
}
