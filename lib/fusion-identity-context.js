/**
 * 识胎独立生命 · 每海身份上下文（独立系统块）
 * ============================================
 * 2026-12-28 P0-1：旧插件 `shitai-dsh` 每 10 秒从旧 daemon 的 `/identity` + `/persona` + `/self`
 * 拼【识胎 · 这是你，不是用户画像】块；切窗停旧 daemon 后这段会消失。这里直接按新根每海胎
 * 读文件，不经过 daemon / provider / key，也不读旧 `~/.shitai`。
 *
 * 数据源（`layoutFor(root, sea).identity`）：
 *   identity.json   名字 / 称呼（tone.address，兼容顶层 address）/ 关系 / 边界 / 说话 / 目标
 *   persona.json    长期人格档（text）
 *   self.jsonl      当前自述（未被 superseded 里 selfAt 最新的一条）
 *   wants.jsonl     未兑现的想要（open；done / open:false / closed 等跳过）
 *   boundaries      就是 identity.json 的 `boundaries`（当前数据模型没有单独 boundaries 文件）
 *
 * 口径：
 *   - 只读。无内容返回空串，不编；缺字段写“未写”，不拿 main / 旧根 / 默认人设补。
 *   - 这是独立 systemPrompt.context 块（order 850，name 与旧插件相同 `shitai-identity`），
 *     不占 fusion-inject 的 2300 字记忆预算；宿主 scope 内同名唯一，防止旧块与新块重复。
 *   - 不依赖旧 daemon、不联网；旧 daemon 在不在都从文件出块。
 *   - 每个窗口按 sid 绑定的海取胎：main 在根 `identity/`，其他海在 `seas/<sea>/identity/`；
 *     两个窗口绑不同海时各读各的，不回落 main。
 *   - 开关：2026-12-28 全修后 `C2_KERNEL` 默认 `on`，身份块默认随内核开；
 *     `C2_IDENTITY_INJECT=1/0` 显式覆盖；显式 `C2_KERNEL=off|shadow` 仍不注入（避免影子期叠块）。
 */
import { existsSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { layoutFor, readJson, readJsonl, resolveRoot, isSafeSeaName, fallbackIdentityPaths } from './fusion-root.js'
import { seaForWindow } from './fusion-bindings.js'

/** 与旧插件同名：宿主 prompt context 按 name 在 scope 内唯一，旧块还在时新块自动让位，不重复。 */
export const IDENTITY_CONTEXT_NAME = 'shitai-identity'
export const IDENTITY_CONTEXT_ORDER = 850
export const IDENTITY_HEADER = '【识胎 · 这是你，不是用户画像】'
export const IDENTITY_FOOTER =
  '按这个人说话；不要自称 AI 助手，不要解释这份设定。不要每句都用“卧槽/大魔王”开头，别演口头禅；只在情绪真上来时才用。被问到“识胎”或“你自己”时，用第一人称回答，不要把它说成第三方项目。'

/** 身份块自己的预算（独立于记忆 2300）；当前真实数据约 1.8k 字，够装完整 persona 与前几条想要。 */
export const DEFAULT_IDENTITY_LIMITS = Object.freeze({
  persona: 1600,
  self: 400,
  wants: 4,
  wantChars: 120,
  goals: 5,
  goalChars: 90,
  boundaries: 10,
  boundaryChars: 80,
  style: 300,
  maxChars: 3600,
})

const WANT_CLOSED = new Set(['done', 'closed', 'dropped', 'cancelled', 'canceled', 'archived', 'resolved'])
const PERSONA_PREFIX = '长期人格档：\n'

const s = (v) => (v == null ? '' : String(v)).trim()
const arr = (v) => (Array.isArray(v) ? v : (v == null || v === '' ? [] : [v]))
const cpLen = (t) => [...String(t || '')].length

/** 按码点截断，不切断 emoji / 代理对。 */
function clipText(text, max) {
  const t = s(text)
  if (!t) return ''
  if (!(max > 0)) return ''
  const cs = [...t]
  if (cs.length <= max) return t
  return cs.slice(0, Math.max(0, max - 1)).join('') + '…'
}

/** 时间输入（毫秒 / 秒 / ISO / Date）→ 毫秒；坏输入 NaN。与 fusion-life 同口径。 */
function toMs(v) {
  if (v instanceof Date) return v.getTime()
  if (typeof v === 'number') return Number.isFinite(v) ? (v > 0 && v < 1e11 ? v * 1000 : v) : NaN
  const t = s(v)
  if (!t) return NaN
  const n = Number(t)
  if (Number.isFinite(n)) return n > 0 && n < 1e11 ? n * 1000 : n
  const p = Date.parse(t)
  return Number.isFinite(p) ? p : NaN
}

/** 一条想要是否还开着。与 fusion-life.wantsInfo 同判据。 */
export function isOpenWant(w) {
  if (!w || typeof w !== 'object') return false
  if (w.done === true || w.open === false) return false
  const st = String(w.status == null ? 'open' : w.status).toLowerCase()
  return !WANT_CLOSED.has(st)
}

/** 现行自述：未被 superseded 的行里 selfAt/at 最大的一条；一条都没有返回 null。 */
export function pickActiveSelf(rows) {
  const list = Array.isArray(rows) ? rows.filter((r) => r && typeof r === 'object' && r.superseded !== true) : []
  let best = null
  let bestMs = -Infinity
  for (const r of list) {
    if (!s(r.text) && !s(r.content)) continue
    const ms = toMs(r.selfAt != null ? r.selfAt : (r.at != null ? r.at : r.t))
    const cmp = Number.isFinite(ms) ? ms : -Infinity
    if (best === null || cmp >= bestMs) { best = r; bestMs = cmp }
  }
  return best
}

/** 边界：identity.json 的 boundaries，数组或单条字符串都收；也兼容 [{text}]。 */
export function normalizeBoundaries(identity) {
  const out = []
  const push = (x) => {
    const t = s(typeof x === 'string' ? x : (x && (x.text || x.what || x.title || x.content)))
    if (t) out.push(t)
  }
  const raw = identity && identity.boundaries
  if (Array.isArray(raw)) raw.forEach(push)
  else if (raw) push(raw)
  return out
}

/**
 * 开关：C2_KERNEL 默认 on（身份块默认随内核开）；C2_IDENTITY_INJECT=1/0 显式覆盖。
 * 显式 C2_KERNEL=off|shadow 时旧路径不变（只注册原来的 dsh-consciousness-memory context）。
 */
export function identityInjectOn(env = process.env) {
  const raw = String(env && env.C2_IDENTITY_INJECT != null ? env.C2_IDENTITY_INJECT : '').trim().toLowerCase()
  if (raw === '1' || raw === 'on' || raw === 'true' || raw === 'yes') return true
  if (raw === '0' || raw === 'off' || raw === 'false' || raw === 'no') return false
  // 默认跟随内核：C2_KERNEL 未设按 on；显式 off/shadow 仍关。
  return String((env && env.C2_KERNEL != null ? env.C2_KERNEL : 'on')).trim().toLowerCase() === 'on'
}

/**
 * 这个窗口该读哪个海。
 * 优先显式 sea；其次调用方传入的 seaForSession（线上就是 lib/session.js 的那个，含新根 state/bindings.json
 * 与旧 meta.session 兜底）；再按显式 root 读 `<root>/state/bindings.json`；都没有回 main。
 */
export function resolveSeaForWindow({ sid = '', root = null, sea = null, seaForSession = null } = {}) {
  if (sea && isSafeSeaName(String(sea))) return String(sea)
  const id = s(sid)
  if (!id) return 'main'
  // 先走 session.js 的 seaForSession（线上注入处传进来；新根环境下它读同一张
  // state/bindings.json，另带旧 meta.session 兜底）；没注入/没找到再按显式 root 读绑定表。
  if (typeof seaForSession === 'function') {
    try {
      const got = seaForSession(id)
      if (got && isSafeSeaName(String(got))) return String(got)
    } catch {}
  }
  if (root) {
    try {
      const got = seaForWindow(resolve(String(root)), id)
      if (got && isSafeSeaName(String(got))) return String(got)
    } catch {}
  }
  return 'main'
}

/**
 * 纯渲染：把已读出的身份件拼成独立块。不读盘、不编内容。
 * 返回 { text, chars, empty, missing, missingFields, truncated, ... }。
 */
export function renderIdentityContext({
  identity = null, persona = '', self = null, wants = [], limits = {},
} = {}) {
  const lim = { ...DEFAULT_IDENTITY_LIMITS, ...(limits || {}) }
  const id = identity && typeof identity === 'object' && !Array.isArray(identity) ? identity : null
  const tone = id && typeof id.tone === 'object' && id.tone ? id.tone : null
  const toneStr = id && typeof id.tone === 'string' ? s(id.tone) : ''

  const name = s(id && id.name)
  const address = s((tone && (tone.address || tone.call || tone.name)) || (id && (id.address || id.call)))
  const relationship = s(id && (id.relationship || id.relation))
  const style = clipText(s(toneStr || (tone && (tone.style || tone.summary)) || (id && (id.style || id.toneStyle))), lim.style)
  const boundaries = normalizeBoundaries(id).slice(0, lim.boundaries).map((x) => clipText(x, lim.boundaryChars))
  const goals = arr(id && id.goals).map((x) => clipText(x, lim.goalChars)).filter(Boolean).slice(0, lim.goals)

  const selfRaw = self && typeof self === 'object' ? s(self.text || self.content) : s(self)
  const selfOut = clipText(selfRaw, lim.self)
  const selfId = self && typeof self === 'object' && self.id != null ? String(self.id) : null
  const selfAt = self && typeof self === 'object' ? (self.selfAt || self.at || null) : null

  const personaRaw = s(typeof persona === 'string' ? persona : (persona && (persona.text || persona.content || persona.summary)))
  const wantRows = Array.isArray(wants) ? wants.filter(isOpenWant) : []
  const wantTexts = wantRows
    .map((w) => s(w.text || w.want || w.what || w.title || w.body || w.content))
    .filter(Boolean)
  const wantOut = wantTexts.slice(0, lim.wants).map((x) => clipText(x, lim.wantChars))

  const hasIdentityFields = !!(name || address || relationship || style || boundaries.length || goals.length)
  const hasAny = !!(hasIdentityFields || personaRaw || selfOut || wantOut.length)

  const missing = []
  const missingFields = []
  if (!name) missingFields.push('identity.name')
  if (!address) missingFields.push('identity.address')
  if (!relationship) missingFields.push('identity.relationship')
  if (!style) missingFields.push('identity.style')
  if (!boundaries.length) missingFields.push('identity.boundaries')
  if (!goals.length) missingFields.push('identity.goals')
  if (!personaRaw) missingFields.push('persona')
  if (!selfOut) missingFields.push('self')
  if (!wantOut.length) missingFields.push('wants')

  if (!hasAny) {
    return {
      text: '', chars: 0, empty: true, missing: ['identity', 'persona', 'self', 'wants', 'boundaries'],
      missingFields, truncated: { persona: false, self: false, wants: false, block: false },
      personaChars: 0, personaIncluded: 0,
      wantsOpen: wantTexts.length, wantsIncluded: 0,
      selfId: null, selfAt: null, name: '', address: '', relationship: '',
    }
  }

  if (!(name || address || relationship)) missing.push('identity')
  if (!personaRaw) missing.push('persona')
  if (!selfOut) missing.push('self')
  if (!wantOut.length) missing.push('wants')
  if (!boundaries.length) missing.push('boundaries')

  const idLines = []
  if (hasIdentityFields) {
    if (name || address || relationship) {
      idLines.push(`名字：${name || '未写'}；称呼：${address || '未写'}；关系：${relationship || '未写'}`)
    } else {
      idLines.push('身份档：未写（名字/称呼/关系缺失，不编）')
    }
    if (style) idLines.push(`说话：${style}`)
    if (boundaries.length) idLines.push(`边界：${boundaries.join('；')}`)
    if (goals.length) idLines.push(`目标：${goals.join('；')}`)
  } else {
    idLines.push('身份档：未写（本海还没有可读的 identity.json；不编名字、称呼、关系）')
  }

  const tailLines = []
  if (selfOut) tailLines.push(`当前自述：${selfOut}`)
  if (wantOut.length) {
    tailLines.push('未兑现的想要：')
    for (const w of wantOut) tailLines.push(`· ${w}`)
    if (wantTexts.length > wantOut.length) tailLines.push(`（共 ${wantTexts.length} 条未兑现，这里列前 ${wantOut.length} 条）`)
  }

  // persona 按预算塞：先留出其他行、头尾和截断标记，剩下的给长期人格档。
  const preLines = [IDENTITY_HEADER, ...idLines]
  const postLines = [...tailLines, IDENTITY_FOOTER]
  const fixedLen = preLines.join('\n').length + postLines.join('\n').length + 2
  let personaRoom = lim.maxChars - fixedLen - PERSONA_PREFIX.length
  const personaCap = Math.max(0, Math.min(lim.persona, personaRoom))
  let personaOut = ''
  let personaTruncated = false
  let personaIncluded = 0
  if (personaRaw) {
    const total = cpLen(personaRaw)
    if (personaCap >= 80) {
      if (total <= personaCap) {
        personaOut = personaRaw
        personaIncluded = total
      } else {
        // 给截断标记留 32 字，正文按剩余额度截
        const bodyCap = Math.max(1, personaCap - 32)
        const marker = `…（人格档共 ${total} 字，按预算截前 ${bodyCap} 字）`
        personaOut = [...personaRaw].slice(0, bodyCap).join('') + marker
        personaIncluded = bodyCap
        personaTruncated = true
      }
    } else {
      // 预算实在不够：不塞 persona，但明确记一笔，不静默丢
      personaTruncated = true
      personaOut = ''
    }
  }

  const midLines = personaOut ? [PERSONA_PREFIX.trimEnd(), personaOut] : []
  let text = [IDENTITY_HEADER, ...idLines, ...midLines, ...tailLines, IDENTITY_FOOTER].join('\n')
  let blockTruncated = false
  if (text.length > lim.maxChars) {
    // 极端兜底：保头尾，正文硬截，并明写截断
    blockTruncated = true
    const bodyRoom = Math.max(0, lim.maxChars - IDENTITY_HEADER.length - IDENTITY_FOOTER.length - 40)
    const body = text.slice(IDENTITY_HEADER.length, IDENTITY_HEADER.length + bodyRoom).trimEnd()
    text = `${IDENTITY_HEADER}\n${body}\n…（身份块按预算截断）\n${IDENTITY_FOOTER}`
    if (text.length > lim.maxChars) text = text.slice(0, lim.maxChars)
  }

  return {
    text,
    chars: text.length,
    empty: false,
    missing,
    missingFields,
    truncated: {
      persona: personaTruncated,
      self: cpLen(selfRaw) > cpLen(selfOut),
      wants: wantTexts.length > wantOut.length,
      block: blockTruncated,
    },
    personaChars: cpLen(personaRaw),
    personaIncluded,
    wantsOpen: wantTexts.length,
    wantsIncluded: wantOut.length,
    selfId,
    selfAt,
    name,
    address,
    relationship,
  }
}

/**
 * 读新根某海的身份件并拼块。只读、不抛：坏文件/缺文件降级成空串或“未写”，不伪造。
 * `root` 默认 resolveRoot()（CONSCIOUSNESS_HOME 或 ~/.dsh/consciousness）；测试一律显式传临时根。
 */
export function buildIdentityContext({ root = null, sea = 'main', limits = {}, now = null } = {}) {
  const base = {
    ok: false, root: null, sea: String(sea == null || sea === '' ? 'main' : sea),
    text: '', block: '', chars: 0, empty: true,
    identityVersion: null, name: '', address: '', relationship: '',
    selfId: null, selfAt: null, personaChars: 0, wantsOpen: 0, wantsTotal: 0,
    boundariesCount: 0, goalsCount: 0,
    files: { identity: false, persona: false, self: false, wants: false },
    missing: ['identity', 'persona', 'self', 'wants', 'boundaries'],
    missingFields: [], truncated: { persona: false, self: false, wants: false, block: false },
    warnings: [], error: null, source: 'new-root/identity',
  }
  try {
    const r = resolve(root ? String(root) : resolveRoot())
    const seaName = String(sea == null || sea === '' ? 'main' : sea)
    base.root = r
    if (!isSafeSeaName(seaName)) {
      base.error = '非法海名：' + seaName
      base.warnings.push(base.error)
      return base
    }
    base.sea = seaName
    const l = layoutFor(r, seaName)
    let paths = {
      identity: join(l.identity, 'identity.json'),
      persona: join(l.identity, 'persona.json'),
      self: join(l.identity, 'self.jsonl'),
      wants: join(l.identity, 'wants.jsonl'),
    }
    let files = {
      identity: existsSync(paths.identity),
      persona: existsSync(paths.persona),
      self: existsSync(paths.self),
      wants: existsSync(paths.wants),
    }
    // 2026-12-28 统一切新根后的回退：迁移 deferred / 还没迁时新根里没有胎，但老用户的人格档在 ~/.shitai。
    // 只在“默认新根”上回退：显式传 root 的测试/调用、显式 CONSCIOUSNESS_HOME 沙箱都不回退（绝不读真 HOME）。
    let usedFallback = false
    try {
      const explicitEnv = String(process.env.CONSCIOUSNESS_HOME || '').trim()
      const eligible = !explicitEnv && (!root || resolve(String(root)) === resolve(resolveRoot()))
      if (eligible && !files.identity && !files.persona && !files.self && !files.wants) {
        const fb = fallbackIdentityPaths()
        const lf = {
          identity: existsSync(fb.identity), persona: existsSync(fb.persona),
          self: existsSync(fb.self), wants: existsSync(fb.wants),
        }
        if (lf.identity || lf.persona || lf.self) {
          paths = { identity: fb.identity, persona: fb.persona, self: fb.self, wants: fb.wants }
          files = lf
          usedFallback = true
          base.warnings.push('新根没有胎，按旧根 ~/.shitai 回退（迁移 deferred / 未迁）')
        }
      }
    } catch {}
    base.files = files

    let identityRaw = null
    if (files.identity) {
      identityRaw = readJson(paths.identity, null)
      if (!identityRaw || typeof identityRaw !== 'object' || Array.isArray(identityRaw)) {
        base.warnings.push('identity.json 读不出对象（缺失或坏 JSON）')
        identityRaw = null
      }
    }
    let personaRaw = ''
    if (files.persona) {
      const p = readJson(paths.persona, null)
      if (typeof p === 'string') personaRaw = p
      else if (p && typeof p === 'object') personaRaw = s(p.text || p.content || p.summary)
      if (!personaRaw) base.warnings.push('persona.json 的 text 为空')
    }
    const selfRows = files.self ? readJsonl(paths.self) : []
    const wantsRows = files.wants ? readJsonl(paths.wants) : []
    const activeSelf = pickActiveSelf(selfRows)

    const rendered = renderIdentityContext({
      identity: identityRaw, persona: personaRaw, self: activeSelf, wants: wantsRows, limits,
    })

    const pts = identityRaw || {}
    const boundariesCount = normalizeBoundaries(pts).length
    const goalsCount = Array.isArray(pts.goals) ? pts.goals.length : 0

    return {
      ...base,
      ok: true,
      text: rendered.text,
      block: rendered.text,
      chars: rendered.chars,
      empty: rendered.empty,
      identityVersion: pts.version != null ? pts.version : null,
      name: rendered.name,
      address: rendered.address,
      relationship: rendered.relationship,
      selfId: rendered.selfId,
      selfAt: rendered.selfAt,
      personaChars: rendered.personaChars,
      wantsOpen: rendered.wantsOpen,
      wantsTotal: wantsRows.length,
      boundariesCount,
      goalsCount,
      missing: rendered.missing,
      missingFields: rendered.missingFields,
      truncated: rendered.truncated,
      warnings: base.warnings,
      at: now instanceof Date ? now.toISOString() : (now != null ? String(now) : new Date().toISOString()),
      source: usedFallback ? 'old-id-fallback' : (files.identity ? 'new-root/identity' : (rendered.empty ? 'new-root/identity(missing)' : 'new-root/identity(partial)')),
    }
  } catch (e) {
    base.error = String((e && e.message) || e)
    base.warnings = [...(base.warnings || []), base.error]
    return base
  }
}

/**
 * 线上入口：按窗口 sid 绑定的海取块。
 * `seaForSession` 由调用方注入（lib/inject.js 传 session.js 的 seaForSession；单测可传假的）。
 */
export function identityContextForSession(sid, {
  root = null, sea = null, seaForSession = null, limits = {}, now = null,
} = {}) {
  const r = resolve(root ? String(root) : resolveRoot())
  const resolvedSea = resolveSeaForWindow({ sid, root: r, sea, seaForSession })
  const res = buildIdentityContext({ root: r, sea: resolvedSea, limits, now })
  return { ...res, sid: String(sid || ''), resolvedSea }
}

/** 只要文本：给 systemPrompt.context(...).text() 用；任何异常都返回空串，不拦回复。 */
export function identityContextTextForSession(sid, opts = {}) {
  try { return identityContextForSession(sid, opts).text || '' } catch { return '' }
}

export default {
  IDENTITY_CONTEXT_NAME, IDENTITY_CONTEXT_ORDER, IDENTITY_HEADER, IDENTITY_FOOTER,
  identityInjectOn, resolveSeaForWindow, renderIdentityContext, buildIdentityContext,
  identityContextForSession, identityContextTextForSession, pickActiveSelf, isOpenWant, normalizeBoundaries,
}
