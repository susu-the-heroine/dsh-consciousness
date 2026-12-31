/**
 * 本地 API 边界（T-P2-13）：回环判断 + token 文件权限/轮换辅助。
 *
 * 现状（2026-12-31）：
 *   · server/main.mjs、server/proxy.mjs、bin/sea-api.mjs 都只监听 127.0.0.1；非回环来源一律 403。
 *   · token 文件 0600（POSIX）；Windows 上 Node 的 mode/chmod 对 NTFS 不起作用——
 *     实际保护靠「独立 OS 账号 + 用户目录 ACL」，不是靠 0600。别把 0600 说成 Windows 上的权限保证。
 *   · token 默认只在启动时读一次；这里加 mtime/size 热加载：scripts/rotate-token.mjs 换完 token，
 *     下次请求就生效，不用重启（旧 token 立即失效）。
 *
 * 不打印 token；日志/审计里只用 sha256 前 12 位指纹。
 */
import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, statSync, unlinkSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'

export const TOKEN_MODE = 0o600
export const IS_POSIX = process.platform !== 'win32'

/** 回环来源：127.0.0.0/8、::1、IPv4-mapped ::ffff:127.x。其它（含空）一律不算。 */
export function isLoopbackAddress(addr) {
  let a = String(addr || '').trim().toLowerCase()
  if (!a) return false
  if (a.startsWith('::ffff:')) a = a.slice(7)
  if (a === '::1' || a === '0:0:0:0:0:0:0:1') return true
  if (/^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(a)) return true
  return false
}

export function remoteAddressOf(req) {
  return String((req && req.socket && req.socket.remoteAddress) || (req && req.connection && req.connection.remoteAddress) || '')
}

export function isLoopbackRequest(req) {
  return isLoopbackAddress(remoteAddressOf(req))
}

export function tokenFingerprint(token) {
  return createHash('sha256').update(String(token || '')).digest('hex').slice(0, 12)
}

/** 常量时间比较（比较 sha256 摘要，免得按长度/前缀泄时序）。 */
export function tokenEquals(a, b) {
  const x = createHash('sha256').update(String(a || '')).digest()
  const y = createHash('sha256').update(String(b || '')).digest()
  try { return timingSafeEqual(x, y) } catch { return false }
}

/** 从请求头取 token：Authorization: Bearer xxx；可选兼容 x-sea-token / x-shihai-token。 */
export function bearerOf(req, { allowCustomHeader = true } = {}) {
  const h = String((req && req.headers && req.headers.authorization) || '')
  if (h.startsWith('Bearer ')) return h.slice(7).trim()
  if (allowCustomHeader) {
    const t = (req && req.headers && (req.headers['x-sea-token'] || req.headers['x-shihai-token'])) || ''
    if (t) return String(t).trim()
  }
  return ''
}

export function authOk(req, expectedToken, opts = {}) {
  const got = bearerOf(req, opts)
  if (!got || !expectedToken) return false
  return tokenEquals(got, expectedToken)
}

/**
 * 确保 token 文件存在且（POSIX 上）0600。
 * 返回 { token, created, path, fingerprint, posix, mode }。读不到/写不进时 token 为空串（调用方应拒绝启动或拒绝鉴权）。
 */
export function ensureTokenFile(file, { env = process.env, create = true } = {}) {
  const f = String(file || '')
  let token = ''
  try {
    if (existsSync(f)) {
      token = readFileSync(f, 'utf8').trim()
      // 旧代码可能用默认权限创建；这里收一次，POSIX 上保证非组/他用户可读
      try { chmodSync(f, TOKEN_MODE) } catch {}
    }
  } catch {}
  if (!token && create) {
    token = randomBytes(24).toString('hex')
    try {
      mkdirSync(dirname(f), { recursive: true })
      writeFileSync(f, token + '\n', { encoding: 'utf8', mode: TOKEN_MODE })
      try { chmodSync(f, TOKEN_MODE) } catch {}
      return { token, created: true, path: f, fingerprint: tokenFingerprint(token), posix: IS_POSIX, mode: effectiveMode(f) }
    } catch {
      return { token: '', created: false, path: f, fingerprint: '', posix: IS_POSIX, mode: null, error: 'token-write-failed' }
    }
  }
  return { token, created: false, path: f, fingerprint: token ? tokenFingerprint(token) : '', posix: IS_POSIX, mode: effectiveMode(f) }
}

function effectiveMode(file) {
  try { return (statSync(file).mode & 0o777).toString(8).padStart(3, '0') } catch { return null }
}

/** 生成新 token 并原子替换文件（旧 token 立即失效；不保留 .prev）。 */
export function rotateTokenFile(file, { env = process.env } = {}) {
  const f = String(file || '')
  try {
    mkdirSync(dirname(f), { recursive: true })
    const token = randomBytes(24).toString('hex')
    const tmp = f + '.tmp-' + process.pid
    writeFileSync(tmp, token + '\n', { encoding: 'utf8', mode: TOKEN_MODE })
    try { chmodSync(tmp, TOKEN_MODE) } catch {}
    renameSync(tmp, f)
    try { chmodSync(f, TOKEN_MODE) } catch {}
    return { ok: true, path: f, fingerprint: tokenFingerprint(token), posix: IS_POSIX, mode: effectiveMode(f) }
  } catch (e) {
    return { ok: false, path: f, error: String((e && e.message) || e).slice(0, 120) }
  }
}

export function removeTokenFile(file) {
  try { unlinkSync(file); return true } catch { return false }
}

/**
 * 热加载 token：看文件 mtime+size；变了就重读。rotate 后下一次请求即用新 token，旧 token 失效。
 * 返回 { current(), fingerprint(), path, reloaded }。
 */
export function createTokenWatcher(file, { initial = '' } = {}) {
  let token = String(initial || '')
  let sig = ''
  const statSig = () => {
    try { const st = statSync(file); return st.mtimeMs + ':' + st.ctimeMs + ':' + st.size } catch { return '' }
  }
  sig = statSig()
  return {
    path: file,
    current() {
      const now = statSig()
      if (now && now !== sig) {
        try {
          const t = readFileSync(file, 'utf8').trim()
          if (t) { token = t; sig = now }
        } catch {}
      }
      return token
    },
    fingerprint() { return tokenFingerprint(this.current()) },
    reloaded() { return statSig() !== sig },
  }
}

/** 记一次边界拒绝（401/403）到访问审计；不落 token/正文。 */
export function tokenPathsFor({ home, kind = 'sea-api' } = {}) {
  const h = String(home || '')
  if (kind === 'shihai') return join(h, '.shihai', 'token')
  if (kind === 'desktop') return join(h, '.dsh', 'consciousness-api-token')
  return join(h, '.dsh', 'consciousness-api-token')
}

export default {
  TOKEN_MODE, IS_POSIX, isLoopbackAddress, remoteAddressOf, isLoopbackRequest, tokenFingerprint,
  tokenEquals, bearerOf, authOk, ensureTokenFile, rotateTokenFile, removeTokenFile, createTokenWatcher,
  tokenPathsFor,
}
