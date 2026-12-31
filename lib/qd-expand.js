/**
 * H45 · QD 查询扩展（gated；默认关）
 * =====================================
 * 给英文多跳/开放域检索做「别名 + 子问」扩展：
 *   - 只把 **question** 出网（system prompt 固定；不带任何记忆内容/卡片/金标）；
 *   - 只用 DSH 现有 **deepseek-flash**（禁 pro；固定模型常量，不读别处）；
 *   - 端点/认证与 H24/H26 reader 同一路：DSH account grant（~/.dsh/.credentials.yaml
 *     的 deepseek-account-platform/default.token，x-dsh-auth-token）；token 绝不进日志/报错；
 *   - 默认超时 1800ms；失败/超时/解析失败 → 返回 null（调用方回退原检索路径，绝不抛错）；
 *   - 进程内 LRU 缓存（按 query 的 sha256；默认 256 条 / 24h；失败不缓存或只短缓存）；
 *   - 开关：`C2_EN_QD=1` 产品开；评测旁路 `H45_EN_QD=1`（bench-public 会清 C2_*）。
 *     `=0`/未设 = 关（默认关）。门控（英文纯非中文/非时态/≤800 卡）由调用方再加一层。
 */
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

export const QD_MODEL = 'deepseek-flash'
export const QD_ENDPOINT = 'https://api.deepseek.com/anthropic/v1/messages'
export const QD_CLIENT_PLATFORM = 'desktop-win'
export const QD_CLIENT_VERSION = '0.3.0-rc.1'
export const QD_DEFAULT_TIMEOUT_MS = 1800
export const QD_DEFAULT_CACHE_MAX = 256
export const QD_DEFAULT_CACHE_TTL_MS = 24 * 3600 * 1000

export const QD_SYSTEM = `You help a memory retrieval system find the right past conversation session(s) for a user question about two friends' shared history.
Given one question, output ONLY a JSON object (no markdown fence, no prose) with:
{"subqueries":["..."],"entities":["..."],"aliases":["..."]}
- subqueries: 1-4 short English search queries that split the question into independent evidence needs (e.g., separate people/topics/asks). Keep names and key nouns. If the question asks for an inference (would/might/likely/traits/opinion), add a subquery naming the kind of evidence needed (preferences, habits, opinions, experiences).
- entities: up to 8 key people/places/organizations/objects/topics from the question (exact spelling from question when possible).
- aliases: up to 8 synonyms or related words likely to appear in the evidence instead of the question's wording.
Keep each string <= 12 words. Do not answer the question. Do not explain.`

const _CACHE = new Map() // key -> { at, value }
let _hits = 0
let _calls = 0
let _fails = 0

function envFlag(name) {
  const v = process.env[name]
  return v != null && String(v) === '1'
}
/** 产品开关：C2_EN_QD；评测旁路：H45_EN_QD（bench-public 会清 C2_*）。默认关。 */
export function qdEnabled() {
  if (process.env.C2_EN_QD != null) return String(process.env.C2_EN_QD) === '1'
  if (process.env.H45_EN_QD != null) return String(process.env.H45_EN_QD) === '1'
  return false
}
/** 英文纯非中文 + 非时态（与离线门控一致）；调用方还可叠加 ≤800 卡等条件。 */
export function isTemporalEn(q) {
  const s = String(q || '')
  if (/^\s*(?:when|what year|what month|what day|what date|how long ago)\b/i.test(s)) return true
  return /\b(?:when|what year|what month|what day|how long ago|how many (?:days|weeks|months|years|hours)|ago)\b/i.test(s)
}
export function qdEligibleQuery(q) {
  const s = String(q || '')
  if (!/[A-Za-z]/.test(s)) return false
  if (/[\u3400-\u9fff]/.test(s)) return false
  if (isTemporalEn(s)) return false
  return s.trim().length >= 2
}

export function qdCacheKey(q) {
  return createHash('sha256').update(String(q || '')).digest('hex').slice(0, 24)
}
export function clearQdCache() { _CACHE.clear(); _hits = 0; _calls = 0; _fails = 0 }
export function qdStats() { return { hits: _hits, calls: _calls, fails: _fails, size: _CACHE.size } }

/** 宽松解析模型输出：只取三类字符串数组；失败返回 null。 */
export function parseQd(text) {
  let t = String(text || '').trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '')
  let obj = null
  try { obj = JSON.parse(t) } catch {
    const m = t.match(/\{[\s\S]*\}/)
    if (m) { try { obj = JSON.parse(m[0]) } catch {} }
  }
  if (!obj || typeof obj !== 'object') return null
  const clean = (a, cap) => Array.isArray(a)
    ? [...new Set(a.map((x) => String(x == null ? '' : x).trim()).filter((x) => x && x.length <= 120))].slice(0, cap)
    : []
  const aliases = clean(obj.aliases, 8)
  const subqueries = clean(obj.subqueries, 4)
  const entities = clean(obj.entities, 8)
  if (!aliases.length && !subqueries.length) return null
  return { aliases, subqueries, entities }
}

/** 请求体：只含 question（不传任何记忆内容）。 */
export function buildQdRequestBody(query, maxTokens = 256) {
  return {
    model: QD_MODEL,
    max_tokens: maxTokens,
    temperature: 0,
    thinking: { type: 'disabled' },
    system: QD_SYSTEM,
    messages: [{ role: 'user', content: 'Question: ' + String(query || '') }],
  }
}

function loadCredentials() {
  try {
    const dshHome = process.env.DSH_HOME || join(homedir(), '.dsh')
    // 默认读 ~/.dsh/.credentials.yaml；评测沙箱（临时 HOME）可用 H45_QD_CRED_FILE 显式指真实文件（仅路径，不复制/不打印 token）。
    const credFile = process.env.C2_EN_QD_CRED_FILE || process.env.H45_QD_CRED_FILE || join(dshHome, '.credentials.yaml')
    const text = readFileSync(credFile, 'utf8')
    const credDir = credFile.replace(/[\\/][^\\/]+$/, '')
    const blockStart = text.search(/^\s*deepseek-account-platform\/default:\s*$/m)
    if (blockStart < 0) return null
    const rest = text.slice(blockStart)
    const next = rest.slice(1).search(/^\s{2}[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+:\s*$/m)
    const block = next >= 0 ? rest.slice(0, next + 1) : rest
    const m = block.match(/^\s*token:\s*['"]?([^'"\r\n]+)/m)
    if (!m || !m[1] || m[1].length < 16) return null
    let anon = ''
    try { anon = readFileSync(join(credDir, '.anonymous-user-id'), 'utf8').trim() } catch {
      try { anon = readFileSync(join(dshHome, '.anonymous-user-id'), 'utf8').trim() } catch {}
    }
    return { token: m[1], anon }
  } catch { return null }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

/**
 * 单次 QD 扩展（无缓存版；带超时/失败回退）。
 * opts.fetchImpl 可注入（单测）；opts.credentials 可注入；opts.timeoutMs；opts.now。
 * 任何失败都返回 null，不抛。
 */
export async function expandQuery(query, opts = {}) {
  const q = String(query || '').trim()
  if (!q) return null
  const fetchImpl = opts.fetchImpl || globalThis.fetch
  if (typeof fetchImpl !== 'function') return null
  const creds = opts.credentials !== undefined ? opts.credentials : loadCredentials()
  if (!creds || !creds.token) return null
  const timeoutMs = Math.max(200, Number(opts.timeoutMs != null ? opts.timeoutMs : (process.env.C2_EN_QD_TIMEOUT_MS || QD_DEFAULT_TIMEOUT_MS)))
  const headers = {
    'content-type': 'application/json',
    'user-agent': `deepseek-harness/${QD_CLIENT_VERSION}`,
    'x-dsh-auth-token': creds.token,
    'x-client-platform': QD_CLIENT_PLATFORM,
    'x-client-version': QD_CLIENT_VERSION,
    'anthropic-version': '2023-06-01',
  }
  if (creds.anon) headers['x-deepseek-harness-user-id'] = creds.anon
  _calls++
  try {
    const res = await fetchImpl(QD_ENDPOINT, {
      method: 'POST', headers, body: JSON.stringify(buildQdRequestBody(q)), redirect: 'error',
      signal: AbortSignal.timeout(timeoutMs),
    })
    const txt = await res.text()
    if (!res.ok) { _fails++; return null }
    let data = null
    try { data = JSON.parse(txt) } catch { _fails++; return null }
    const content = Array.isArray(data && data.content) ? data.content : []
    const text = content.filter((b) => b && b.type === 'text' && typeof b.text === 'string').map((b) => b.text).join('')
    const parsed = parseQd(text)
    if (!parsed) { _fails++; return null }
    return { ...parsed, model: (data && data.model) || QD_MODEL, usage: (data && data.usage) || null }
  } catch { _fails++; return null }
}

/** 带 LRU/TTL 缓存的入口（产品用）；失败返回 null，不抛。 */
export async function qdForQuery(query, opts = {}) {
  const q = String(query || '').trim()
  if (!q || !qdEligibleQuery(q)) return null
  const key = qdCacheKey(q)
  const ttl = Number(opts.ttlMs != null ? opts.ttlMs : (process.env.C2_EN_QD_CACHE_TTL_MS || QD_DEFAULT_CACHE_TTL_MS))
  const now = opts.now != null ? Number(opts.now) : Date.now()
  const hit = _CACHE.get(key)
  if (hit && now - hit.at < ttl) {
    _hits++
    _CACHE.delete(key); _CACHE.set(key, hit) // LRU touch
    return hit.value
  }
  const value = await expandQuery(q, opts)
  if (value) {
    _CACHE.set(key, { at: now, value })
    const cap = Math.max(8, Number(process.env.C2_EN_QD_CACHE_MAX || QD_DEFAULT_CACHE_MAX))
    while (_CACHE.size > cap) { const k0 = _CACHE.keys().next().value; _CACHE.delete(k0) }
  }
  return value
}

/** 供产品/评测记录：把扩展压成纯词串（仅 aliases+subqueries；entities 不参与打分）。 */
export function qdTextsOf(qd) {
  if (!qd || typeof qd !== 'object') return []
  const out = []
  for (const a of Array.isArray(qd.aliases) ? qd.aliases : []) if (typeof a === 'string' && a.trim()) out.push(a.trim())
  for (const s of Array.isArray(qd.subqueries) ? qd.subqueries : []) if (typeof s === 'string' && s.trim()) out.push(s.trim())
  return out
}

export default { qdEnabled, qdEligibleQuery, qdForQuery, qdStats, clearQdCache, parseQd, buildQdRequestBody, QD_MODEL }
