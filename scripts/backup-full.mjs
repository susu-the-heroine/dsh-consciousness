#!/usr/bin/env node
/**
 * H40 · 整根加密备份（AES-256-GCM + scrypt；零新依赖）
 * =====================================================
 * 用途：把识海数据根做成单文件加密备份（manifest 在密文内，逐文件 sha256）；只读 root，不写 root/live/旧根。
 *
 * 用法：
 *   $env:C2_BACKUP_PASSPHRASE = '<口令>'          # 口令只走环境变量；不要写命令行
 *   node scripts/backup-full.mjs --root <root> --out <dir> [--passphrase-env C2_BACKUP_PASSPHRASE] [--include pat]... [--exclude pat]... [--dry-run] [--json]
 *
 * 安全：
 *   - 不接收 --passphrase/--password 等命令行明文口令（会直接报错）；只读 --passphrase-env 指定的环境变量。
 *   - 口令不写日志、不写 manifest、不进密文；--json/输出只含计数/路径/摘要。
 *   - 默认排除：backups/、缓存/临时/锁、*.bak*、key/credentials/secret 类文件、符号链接（记录为 excluded，不跟随）。
 *   - --root 必填；--out 不得在 root 或 live/旧根内（默认拒绝写 live）；root 只读；不产生明文临时文件。
 *   - 不保证跨文件原子快照：live 进程仍可能写盘；要一致快照请先停 DSH/自动写。详见 docs/备份恢复-加密-20261229.md。
 */
import { createCipheriv, createDecipheriv, createHash, randomBytes, scryptSync } from 'node:crypto'
import {
  existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, unlinkSync, writeFileSync,
} from 'node:fs'
import { homedir } from 'node:os'
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { gzipSync, gunzipSync } from 'node:zlib'

export const FORMAT = 'shihai-backup-v1'
export const MAGIC = Buffer.from('SHBAK1\0\0', 'latin1') // 8 bytes
export const BACKUP_EXT = '.shbak'
export const DEFAULT_PASSPHRASE_ENV = 'C2_BACKUP_PASSPHRASE'
export const MANIFEST_MAX = 512 * 1024 * 1024 // 512MB 上限保护（manifest 本身很小）
export const KDF = Object.freeze({ name: 'scrypt', N: 32768, r: 8, p: 1, maxmem: 64 * 1024 * 1024, keyLen: 32 })
export const DEFAULT_EXCLUDES = Object.freeze([
  // 旧备份 / 缓存 / 临时 / 锁
  'backups', 'cache', '.cache', 'tmp', '.tmp', 'temp', '.temp', 'node_modules',
  '*.bak', '*.bak-*', '*.bak.*', '*.tmp', '*.lock', '*.lock.*', '.lock-*', '*~', '*.swp', '*.swo',
  'ops/write-lock.json',
  // key / 凭证 / secret（不把密钥收进备份；按文件名/目录名保守排除）
  '.credentials', '.credentials*', '*credentials*', '*api-token*', '*.key', '*.pem', '*.p12', '*.pfx', '*.jks',
  '*.secret', '*.secret.*', 'id_rsa*', 'id_ed25519*', 'authorized_keys', 'keys', 'key', 'credentials', '.credentials',
  'secrets', '.secrets', '.ssh', '.aws', '.gnupg',
])

const sha256Hex = (buf) => createHash('sha256').update(buf).digest('hex')
export const sha256Buf = sha256Hex
export const sha256File = (p) => sha256Hex(readFileSync(p))

/** Windows 大小写不敏感的路径包含判断：child 是否等于/位于 parent 内。 */
export function isInside(parent, child) {
  const p = resolve(String(parent || ''))
  const c = resolve(String(child || ''))
  if (!p || !c) return false
  const a = process.platform === 'win32' ? p.toLowerCase() : p
  const b = process.platform === 'win32' ? c.toLowerCase() : c
  return b === a || b.startsWith(a + sep)
}

/** live/旧根（绝不允许备份输出/恢复写进去）；脚本本身只读 root，不写 live。 */
export function liveRoots(env = process.env) {
  const base = resolve(homedir())
  const list = [
    join(base, '.dsh', 'consciousness'),
    join(base, '.dsh', 'consciousness-seas'),
    join(base, '.shitai'),
  ]
  if (env && env.CONSCIOUSNESS_HOME) list.push(resolve(String(env.CONSCIOUSNESS_HOME)))
  return [...new Set(list.map((x) => resolve(x)))]
}

/** 把 glob 转成正则：`*` 不跨 `/`，`**` 跨段，`?` 单字符；`dir/` 视作 `dir/**`。 */
export function globToRegExp(pattern) {
  let p = String(pattern == null ? '' : pattern).replace(/\\/g, '/').trim()
  if (!p) return null
  if (p.endsWith('/')) p += '**'
  let re = '^'
  for (let i = 0; i < p.length; i++) {
    const c = p[i]
    if (c === '*') {
      if (p[i + 1] === '*') {
        i++
        if (p[i + 1] === '/') { i++; re += '(?:.*/)?' } else re += '.*'
      } else re += '[^/]*'
    } else if (c === '?') re += '[^/]'
    else re += c.replace(/[.+^${}()|[\]\\]/g, '\\$&')
  }
  re += '$'
  return new RegExp(re)
}

/** 模式匹配：含 `/` 按整路径；不含 `/` 时也匹配任一路径段（如 `*.key` 匹配嵌套目录里的 key）。 */
export function matchesPattern(pattern, rel) {
  const p = String(pattern == null ? '' : pattern).replace(/\\/g, '/').trim()
  if (!p) return false
  const r = String(rel || '').replace(/\\/g, '/')
  const re = globToRegExp(p)
  if (!re) return false
  if (re.test(r)) return true
  if (!p.includes('/')) {
    for (const seg of r.split('/')) if (re.test(seg)) return true
  }
  return false
}

/** 校验 manifest 内相对路径：只允许 POSIX 相对路径；拒绝绝对、盘符、`..`、反斜杠、NUL、控制符、Windows 非法字符/设备名。 */
export function validateRelPath(p) {
  if (typeof p !== 'string' || !p || p.length > 1024) throw new Error('非法文件路径（空/超长）')
  if (p.includes('\0') || p.includes('\\')) throw new Error('非法文件路径（含 NUL/反斜杠）：' + p.slice(0, 80))
  if (p.startsWith('/') || /^[A-Za-z]:/.test(p) || isAbsolute(p)) throw new Error('非法文件路径（绝对路径）：' + p.slice(0, 80))
  const segs = p.split('/')
  for (const s of segs) {
    if (!s || s === '.' || s === '..') throw new Error('非法文件路径（空/./.. 段）：' + p.slice(0, 80))
    if (/[\x00-\x1f\x7f<>:"|?*]/.test(s)) throw new Error('非法文件路径（控制符/Windows 非法字符）：' + p.slice(0, 80))
    if (/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\.|$)/i.test(s)) throw new Error('非法文件路径（Windows 设备名）：' + p.slice(0, 80))
    if (/[. ]$/.test(s)) throw new Error('非法文件路径（段尾点/空格）：' + p.slice(0, 80))
  }
  return p
}

function assertRootLooks(rootAbs) {
  if (!existsSync(rootAbs) || !statSync(rootAbs).isDirectory()) throw new Error('--root 不存在或不是目录：' + rootAbs)
  const markers = ['seas', 'identity', 'state', 'ledger']
  if (!markers.some((m) => existsSync(join(rootAbs, m)))) {
    throw new Error('--root 不像识海数据根（缺 seas/identity/state/ledger）：' + rootAbs)
  }
}

/** 解析口令：只从 --passphrase-env 指定环境变量读取；绝不接受命令行明文。 */
export function resolvePassphrase(envName, env = process.env, { required = true } = {}) {
  const name = String(envName || DEFAULT_PASSPHRASE_ENV)
  if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(name)) throw new Error('--passphrase-env 不是合法环境变量名')
  if (!required) return ''
  const v = env ? env[name] : ''
  if (typeof v !== 'string' || !v) {
    throw new Error(`缺少口令：请设置环境变量 ${name}（或用 --passphrase-env 指定变量名）；不接受命令行明文口令`)
  }
  if (v.length < 8) throw new Error(`口令太短：${name} 至少 8 个字符`)
  return v
}

/** 读取 root 生成 manifest + 文件 Buffer（只读；不写 root；符号链接跳过并记录）。 */
export function buildManifest(root, { include = [], exclude = [], now = new Date() } = {}) {
  const rootAbs = resolve(String(root || ''))
  assertRootLooks(rootAbs)
  const includePatterns = (Array.isArray(include) ? include : []).map(String).filter(Boolean)
  const excludePatterns = [...DEFAULT_EXCLUDES, ...(Array.isArray(exclude) ? exclude : []).map(String).filter(Boolean)]
  const entries = []
  const dirs = []
  const excluded = []
  const files = new Map()
  const excludedMatch = (rel) => excludePatterns.some((p) => matchesPattern(p, rel))
  const walk = (abs, rel) => {
    let list
    try { list = readdirSync(abs, { withFileTypes: true }) } catch (e) { excluded.push({ path: rel || '.', reason: 'unreadable' }); return }
    list.sort((a, b) => String(a.name).localeCompare(String(b.name)))
    for (const e of list) {
      const r = rel ? rel + '/' + e.name : e.name
      const a = join(abs, e.name)
      let ls
      try { ls = lstatSync(a) } catch { excluded.push({ path: r, reason: 'stat-failed' }); continue }
      if (ls.isSymbolicLink()) { excluded.push({ path: r, reason: 'symlink' }); continue }
      if (ls.isDirectory()) {
        if (excludedMatch(r)) { excluded.push({ path: r, reason: 'excluded-dir' }); continue }
        dirs.push(r)
        walk(a, r)
      } else if (ls.isFile()) {
        if (excludedMatch(r)) { excluded.push({ path: r, reason: 'excluded' }); continue }
        if (includePatterns.length && !includePatterns.some((p) => matchesPattern(p, r))) {
          excluded.push({ path: r, reason: 'not-included' }); continue
        }
        let buf
        try { buf = readFileSync(a) } catch { excluded.push({ path: r, reason: 'unreadable' }); continue }
        entries.push({ path: r, sha256: sha256Hex(buf), size: buf.length, mode: ls.mode & 0o777, mtimeMs: Math.round(ls.mtimeMs) })
        files.set(r, buf)
      } else {
        excluded.push({ path: r, reason: 'not-regular' })
      }
    }
  }
  walk(rootAbs, '')
  entries.sort((a, b) => a.path.localeCompare(b.path))
  // include 过滤时，dirs 只保留被选文件祖先 + 匹配的目录；默认保留全部非排除目录（含空目录）。
  let outDirs = dirs.slice().sort()
  if (includePatterns.length) {
    const anc = new Set()
    for (const e of entries) {
      const segs = e.path.split('/'); let cur = ''
      for (let i = 0; i < segs.length - 1; i++) { cur = cur ? cur + '/' + segs[i] : segs[i]; anc.add(cur) }
    }
    outDirs = dirs.filter((d) => anc.has(d) || includePatterns.some((p) => matchesPattern(p, d))).sort()
  }
  excluded.sort((a, b) => (a.path + '|' + a.reason).localeCompare(b.path + '|' + b.reason))
  const totalBytes = entries.reduce((n, e) => n + e.size, 0)
  const manifest = {
    format: FORMAT,
    version: 1,
    createdAt: now.toISOString(),
    root: rootAbs,
    fileCount: entries.length,
    totalBytes,
    dirCount: outDirs.length,
    include: includePatterns,
    exclude: (Array.isArray(exclude) ? exclude : []).map(String),
    defaultExcludes: [...DEFAULT_EXCLUDES],
    entries,
    dirs: outDirs,
    excluded,
  }
  return { manifest, files }
}

/* ---------------- 加密容器 ---------------- */
function u32(n) { const b = Buffer.alloc(4); b.writeUInt32LE(n >>> 0, 0); return b }

/** plaintext payload = u32(manifestLen) + manifestJson + concat(files in entries order)，再 gzip。 */
export function encodePayload(manifest, files) {
  const m = JSON.stringify(manifest)
  const mb = Buffer.from(m, 'utf8')
  const bufs = []
  for (const e of manifest.entries || []) {
    const f = files instanceof Map ? files.get(e.path) : files && files[e.path]
    bufs.push(Buffer.isBuffer(f) ? f : Buffer.alloc(0))
  }
  const raw = Buffer.concat([u32(mb.length), mb, ...bufs])
  return gzipSync(raw, { level: 6 })
}

export function decodePayload(payloadBuf, header = {}) {
  let raw
  try { raw = header.compression === 'gzip' ? gunzipSync(payloadBuf) : payloadBuf } catch { throw new Error('备份内容解压失败（文件损坏）') }
  if (!Buffer.isBuffer(raw) || raw.length < 4) throw new Error('备份内容过短/损坏')
  const mlen = raw.readUInt32LE(0)
  if (mlen <= 0 || mlen > MANIFEST_MAX || 4 + mlen > raw.length) throw new Error('manifest 长度非法/损坏')
  let manifest
  try { manifest = JSON.parse(raw.subarray(4, 4 + mlen).toString('utf8')) } catch { throw new Error('manifest 解析失败（损坏）') }
  let off = 4 + mlen
  const files = new Map()
  const entries = Array.isArray(manifest.entries) ? manifest.entries : []
  for (const e of entries) {
    const sz = Number(e && e.size)
    if (!Number.isFinite(sz) || sz < 0 || off + sz > raw.length) throw new Error('备份数据缺少文件内容/长度不符：' + String(e && e.path).slice(0, 80))
    files.set(String(e.path), raw.subarray(off, off + sz))
    off += sz
  }
  if (off !== raw.length) throw new Error('备份含多余/缺失字节（长度不符）')
  return { manifest, files }
}

function deriveKey(passphrase, salt) {
  const buf = scryptSync(Buffer.from(String(passphrase), 'utf8'), salt, KDF.keyLen, { N: KDF.N, r: KDF.r, p: KDF.p, maxmem: KDF.maxmem })
  return buf
}

/** 加密封装：明文 gzip payload → AES-256-GCM；返回完整 .shbak Buffer。 */
export function encryptBackup(plainGzip, passphrase, { createdAt = new Date().toISOString() } = {}) {
  if (typeof passphrase !== 'string' || passphrase.length < 8) throw new Error('口令无效（至少 8 字符）')
  if (!Buffer.isBuffer(plainGzip)) throw new Error('内部错误：明文载荷不是 Buffer')
  const salt = randomBytes(16)
  const nonce = randomBytes(12)
  const header = {
    format: FORMAT, version: 1, cipher: 'aes-256-gcm', tagLength: 16,
    kdf: { name: KDF.name, N: KDF.N, r: KDF.r, p: KDF.p, keyLen: KDF.keyLen },
    salt: salt.toString('base64'), nonce: nonce.toString('base64'),
    compression: 'gzip', createdAt: String(createdAt),
  }
  const hb = Buffer.from(JSON.stringify(header), 'utf8')
  const lb = u32(hb.length)
  const aad = Buffer.concat([MAGIC, lb, hb])
  const key = deriveKey(passphrase, salt)
  try {
    const cipher = createCipheriv('aes-256-gcm', key, nonce, { authTagLength: 16 })
    cipher.setAAD(aad)
    const ct = Buffer.concat([cipher.update(plainGzip), cipher.final()])
    const tag = cipher.getAuthTag()
    return Buffer.concat([MAGIC, lb, hb, ct, tag])
  } finally {
    key.fill(0)
    salt.fill(0); nonce.fill(0)
  }
}

/** 解密 .shbak：校验 magic/header/GCM tag；失败抛「口令错误或文件损坏」。返回 {header, plain}。 */
export function decryptBackup(fileBuf, passphrase) {
  if (!Buffer.isBuffer(fileBuf) || fileBuf.length < MAGIC.length + 4 + 16) throw new Error('备份文件过短/损坏')
  if (!fileBuf.subarray(0, MAGIC.length).equals(MAGIC)) throw new Error('不是识海加密备份文件（magic 不匹配）')
  const hlen = fileBuf.readUInt32LE(MAGIC.length)
  if (!hlen || hlen > 64 * 1024 || MAGIC.length + 4 + hlen + 16 > fileBuf.length) throw new Error('备份头损坏/文件截断')
  let header
  try {
    header = JSON.parse(fileBuf.subarray(MAGIC.length + 4, MAGIC.length + 4 + hlen).toString('utf8'))
  } catch { throw new Error('备份头解析失败（损坏）') }
  if (!header || header.format !== FORMAT || header.version !== 1 || header.cipher !== 'aes-256-gcm') throw new Error('不支持的备份格式/版本')
  if (header.compression !== 'gzip') throw new Error('不支持的压缩/明文格式（拒绝）')
  if (!header.kdf || header.kdf.name !== KDF.name || header.kdf.N !== KDF.N || header.kdf.r !== KDF.r || header.kdf.p !== KDF.p || header.kdf.keyLen !== KDF.keyLen) throw new Error('不支持的 KDF 参数（拒绝）')
  if (Number(header.tagLength) !== 16) throw new Error('不支持的认证标签长度')
  const salt = Buffer.from(String(header.salt || ''), 'base64')
  const nonce = Buffer.from(String(header.nonce || ''), 'base64')
  if (salt.length !== 16 || nonce.length !== 12) throw new Error('备份头 salt/nonce 非法')
  const hb = fileBuf.subarray(MAGIC.length + 4, MAGIC.length + 4 + hlen)
  const lb = fileBuf.subarray(MAGIC.length, MAGIC.length + 4)
  const aad = Buffer.concat([MAGIC, lb, hb])
  const tagStart = fileBuf.length - 16
  const ct = fileBuf.subarray(MAGIC.length + 4 + hlen, tagStart)
  const tag = fileBuf.subarray(tagStart)
  const key = deriveKey(passphrase, salt)
  try {
    const decipher = createDecipheriv('aes-256-gcm', key, nonce, { authTagLength: 16 })
    decipher.setAAD(aad)
    decipher.setAuthTag(tag)
    const plain = Buffer.concat([decipher.update(ct), decipher.final()])
    return { header, plain }
  } catch {
    throw new Error('认证失败：口令错误或备份文件损坏（未写入任何文件）')
  } finally {
    key.fill(0)
  }
}

/** 低层封装：给任意 manifest+files 打加密包（测试用于构造恶意/损坏样本；CLI 不暴露）。 */
export function sealBackup({ manifest, files, passphrase, createdAt = new Date().toISOString() }) {
  const payload = encodePayload(manifest, files)
  try { return encryptBackup(payload, passphrase, { createdAt }) } finally { payload.fill(0) }
}

/** 打开备份：解密 + 解压 + manifest/文件校验；返回 {manifest, files, header}。 */
export function openBackup(fileBuf, passphrase, { verifyHashes = true } = {}) {
  const { header, plain } = decryptBackup(fileBuf, passphrase)
  try {
    const { manifest, files } = decodePayload(plain, header)
    validateManifest(manifest, files, { verifyHashes })
    return { header, manifest, files }
  } finally {
    plain.fill(0)
  }
}

/** 校验 manifest 结构/路径/大小/哈希；任何异常都抛（不写半截）。 */
export function validateManifest(manifest, files, { verifyHashes = true } = {}) {
  if (!manifest || typeof manifest !== 'object' || Array.isArray(manifest)) throw new Error('manifest 非法')
  if (manifest.format !== FORMAT || manifest.version !== 1) throw new Error('manifest 格式/版本不支持')
  if (!Array.isArray(manifest.entries)) throw new Error('manifest.entries 缺失')
  if (!Array.isArray(manifest.dirs || [])) throw new Error('manifest.dirs 非法')
  if (!Array.isArray(manifest.excluded || [])) throw new Error('manifest.excluded 非法')
  if (manifest.entries.length !== Number(manifest.fileCount)) throw new Error('manifest 文件数不一致')
  const seen = new Set()
  const dirSet = new Set()
  for (const d of manifest.dirs || []) {
    const p = validateRelPath(d)
    if (dirSet.has(p)) throw new Error('manifest 目录重复：' + p)
    dirSet.add(p)
  }
  let total = 0
  for (const e of manifest.entries) {
    if (!e || typeof e !== 'object') throw new Error('manifest 条目非法')
    const p = validateRelPath(e.path)
    if (seen.has(p)) throw new Error('manifest 文件路径重复：' + p)
    if (dirSet.has(p)) throw new Error('manifest 文件与目录冲突：' + p)
    seen.add(p)
    const sz = Number(e.size)
    if (!Number.isFinite(sz) || sz < 0 || Math.floor(sz) !== sz) throw new Error('manifest 文件大小非法：' + p)
    total += sz
    if (!/^[0-9a-f]{64}$/.test(String(e.sha256 || ''))) throw new Error('manifest sha256 非法：' + p)
    const buf = files instanceof Map ? files.get(p) : files && files[p]
    if (!Buffer.isBuffer(buf)) throw new Error('备份缺少文件内容：' + p)
    if (buf.length !== sz) throw new Error('备份文件长度不符：' + p)
    if (verifyHashes && sha256Hex(buf) !== e.sha256) throw new Error('备份文件 sha256 不符（损坏/被篡改）：' + p)
  }
  if (total !== Number(manifest.totalBytes)) throw new Error('manifest 总字节不一致')
  for (const p of seen) {
    const segs = p.split('/'); let cur = ''
    for (let i = 0; i < segs.length - 1; i++) { cur = cur ? cur + '/' + segs[i] : segs[i]; if (seen.has(cur)) throw new Error('manifest 文件路径互为前缀：' + p) }
  }
  for (const d of dirSet) {
    const segs = d.split('/'); let cur = ''
    for (let i = 0; i < segs.length - 1; i++) { cur = cur ? cur + '/' + segs[i] : segs[i]; if (seen.has(cur)) throw new Error('manifest 文件与目录冲突：' + cur) }
  }
  return true
}

/* ---------------- CLI helpers ---------------- */
export function parseCommonArgs(argv, { restore = false } = {}) {
  const out = { root: '', out: '', backup: '', passphraseEnv: DEFAULT_PASSPHRASE_ENV, include: [], exclude: [], dryRun: false, json: false, help: false, verifyOnly: false, force: false, confirmOverwrite: false }
  const take = (i, name) => { const v = argv[i + 1]; if (v == null || String(v).startsWith('--')) throw new Error(`${name} 缺少参数值`); return String(v) }
  for (let i = 0; i < argv.length; i++) {
    const a = String(argv[i])
    if (a === '--help' || a === '-h') out.help = true
    else if (a === '--root') { out.root = take(i, '--root'); i++ }
    else if (a.startsWith('--root=')) out.root = a.slice(7)
    else if (a === '--out') { out.out = take(i, '--out'); i++ }
    else if (a.startsWith('--out=')) out.out = a.slice(6)
    else if (a === '--backup') { if (!restore) throw new Error('--backup 只用于 restore-full'); out.backup = take(i, '--backup'); i++ }
    else if (a.startsWith('--backup=')) { if (!restore) throw new Error('--backup 只用于 restore-full'); out.backup = a.slice(9) }
    else if (a === '--passphrase-env') { out.passphraseEnv = take(i, '--passphrase-env'); i++ }
    else if (a.startsWith('--passphrase-env=')) out.passphraseEnv = a.slice('--passphrase-env='.length)
    else if (a === '--passphrase' || a === '--password' || a === '-p' || a.startsWith('--passphrase=') || a.startsWith('--password=')) {
      throw new Error('不接受命令行明文口令；请设置环境变量（默认 C2_BACKUP_PASSPHRASE）并用 --passphrase-env 指定变量名')
    } else if (a === '--include') { out.include.push(take(i, '--include')); i++ }
    else if (a.startsWith('--include=')) out.include.push(a.slice(10))
    else if (a === '--exclude') { out.exclude.push(take(i, '--exclude')); i++ }
    else if (a.startsWith('--exclude=')) out.exclude.push(a.slice(10))
    else if (a === '--dry-run') out.dryRun = true
    else if (a === '--json') out.json = true
    else if (restore && a === '--verify-only') out.verifyOnly = true
    else if (restore && a === '--force') out.force = true
    else if (restore && a === '--confirm-overwrite') out.confirmOverwrite = true
    else throw new Error('未知参数：' + a.slice(0, 80))
  }
  return out
}

export function backupOutDir(outAbs) {
  const d = resolve(outAbs)
  if (existsSync(d) && !statSync(d).isDirectory()) throw new Error('--out 已存在且不是目录：' + d)
  mkdirSync(d, { recursive: true })
  return d
}

/** 备份 CLI 主逻辑（导出便于测试/复用；main 也会调用）。 */
export function runBackup(argv = process.argv.slice(2), env = process.env) {
  const args = parseCommonArgs(argv, { restore: false })
  if (args.help) return { ok: true, help: true, text: '用法：node scripts/backup-full.mjs --root <root> --out <dir> [--passphrase-env NAME] [--include pat]... [--exclude pat]... [--dry-run] [--json]' }
  if (!args.root) throw new Error('--root 必填（识海数据根；不会默认写 live）')
  if (!args.out) throw new Error('--out 必填（备份输出目录；不能在 root/live 内）')
  const rootAbs = resolve(args.root)
  const outAbs = resolve(args.out)
  assertRootLooks(rootAbs)
  for (const lr of liveRoots(env)) {
    if (isInside(lr, outAbs)) throw new Error('拒绝把备份输出写进 live/旧根：' + outAbs)
  }
  if (isInside(rootAbs, outAbs)) throw new Error('拒绝把备份输出写进 --root 内：' + outAbs)
  const now = new Date()
  const { manifest, files } = buildManifest(rootAbs, { include: args.include, exclude: args.exclude, now })
  const summaryBase = {
    ok: true, tool: 'backup-full', format: FORMAT, root: rootAbs, files: manifest.fileCount, totalBytes: manifest.totalBytes,
    dirs: manifest.dirCount, excluded: manifest.excluded.length, createdAt: manifest.createdAt,
  }
  if (args.dryRun) return { ...summaryBase, dryRun: true, encrypted: false, mode: 'dry-run' }
  const passphrase = resolvePassphrase(args.passphraseEnv, env, { required: true })
  const payload = encodePayload(manifest, files)
  let sealed
  try { sealed = encryptBackup(payload, passphrase, { createdAt: manifest.createdAt }) } finally { payload.fill(0) }
  const stamp = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14)
  const rand = randomBytes(3).toString('hex')
  backupOutDir(outAbs)
  let file = join(outAbs, `shihai-backup-${stamp}-${rand}${BACKUP_EXT}`)
  for (let i = 0; i < 5 && existsSync(file); i++) file = join(outAbs, `shihai-backup-${stamp}-${randomBytes(3).toString('hex')}${BACKUP_EXT}`)
  const tmp = join(outAbs, `.tmp-${randomBytes(6).toString('hex')}`)
  try {
    writeFileSync(tmp, sealed, { mode: 0o600, flag: 'wx' })
    renameSync(tmp, file)
  } catch (e) {
    try { if (existsSync(tmp)) unlinkSync(tmp) } catch {}
    throw new Error('写备份文件失败：' + String((e && e.message) || e).slice(0, 160))
  }
  return {
    ...summaryBase, dryRun: false, encrypted: true, cipher: 'aes-256-gcm', kdf: 'scrypt',
    backupFile: file, backupBytes: sealed.length, backupSha256: sha256Hex(sealed),
  }
}

export function helpText() {
  return '用法：\n  node scripts/backup-full.mjs --root <root> --out <dir> [--passphrase-env NAME] [--include pat]... [--exclude pat]... [--dry-run] [--json]\n口令只走环境变量（默认 C2_BACKUP_PASSPHRASE），不接受命令行明文。'
}

function main() {
  const argv = process.argv.slice(2)
  const wantJson = argv.includes('--json')
  const wantHelp = argv.includes('--help') || argv.includes('-h')
  try {
    if (wantHelp) { console.log(helpText()); return }
    const r = runBackup(argv, process.env)
    if (wantJson) console.log(JSON.stringify(r, null, 1))
    else {
      console.log(`[backup-full] ${r.dryRun ? 'DRY-RUN（未写文件）' : 'OK'}  root=${r.root}  files=${r.files}  bytes=${r.totalBytes}  excluded=${r.excluded}  dirs=${r.dirs}`)
      if (r.backupFile) console.log(`[backup-full] 密文：${r.backupFile}  (${r.backupBytes} B)  sha256=${r.backupSha256}`)
    }
  } catch (e) {
    const msg = String((e && e.message) || e).slice(0, 300)
    if (wantJson) console.log(JSON.stringify({ ok: false, tool: 'backup-full', error: msg }, null, 1))
    else console.error('[backup-full] 失败：' + msg)
    process.exitCode = 2
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main()
