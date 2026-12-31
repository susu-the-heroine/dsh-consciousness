/**
 * 识海更新 · 自述的唯一落盘口（fusion-self）
 * ==========================================
 * 2026-12-28 P0-2：去双轨。自述只认一个地方：
 *   <root>/identity/self.jsonl              main
 *   <root>/seas/<sea>/identity/self.jsonl   其他海（fusion-root 每海胎布局）
 *
 * 谁写：memory_add kind='self'（lib/tools.js）在新根模式下只写这里（单一事实源，不再写海 data.json）；
 *       其他入口（将来 runner/面板/工具）也走 writeSelf，不各写各的。
 * 谁读：loadIdentity（fusion-root）→ fusion-inject / 面板 / 身份锁；
 *       fusion-life 的到点判断走 latestSelf（本文件），self-note（老注入）也读同一份。
 *
 * 口径照旧识胎（0.3.x）的 appendSelf：
 *   - 只叠不盖：新的一条进来，旧的现行条目标 superseded:true，正文一个字不动；
 *   - 新条 supersedes 列出被它接替的旧 id；
 *   - 写前先认已有 cardId 的同一条；60 秒内同正文重试也不写第二份；
 *   - 写完把该海 state/identity-life/<sea>.pending.jsonl 里的 self-due 待办清掉
 *     （写 self 就是消费它，别让心跳下一轮又催一遍）。
 *
 * 边界：纯本地同步 IO；不调模型、不联网、不读密钥/provider/租约；
 *       root 必须显式传，不读 CONSCIOUSNESS_HOME、不用 homedir 兜底（tests 不碰 live）。
 */
import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, renameSync, unlinkSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { isSafeSeaName, layoutFor, readJsonl, readJson, appendJsonl } from './fusion-root.js'
import { hardGate, appendConservationLedger } from './fusion-conservation.js'

/** 自述文件相对位置（文档/测试用；实际路径走 layoutFor，main 在根 identity/）。 */
export const SELF_FILE_REL = 'identity/self.jsonl'
export const SELF_SEA_FILE_REL = 'seas/<sea>/identity/self.jsonl'
/** 待办目录（与 fusion-life 的 state/identity-life 同一处；写 self 顺手清 self-due）。 */
export const PENDING_DIR_REL = 'state/identity-life'

function errText(e) {
  return String((e && e.message) || e || 'unknown')
}

/** 时间输入（毫秒数 / 秒数 / ISO / Date）→ 毫秒；坏输入给 NaN。 */
export function toMs(v) {
  if (v instanceof Date) return v.getTime()
  if (typeof v === 'number') return Number.isFinite(v) ? (v > 0 && v < 1e11 ? v * 1000 : v) : NaN
  const s = String(v == null ? '' : v).trim()
  if (!s) return NaN
  const n = Number(s)
  if (Number.isFinite(n)) return n > 0 && n < 1e11 ? n * 1000 : n
  const t = Date.parse(s)
  return Number.isFinite(t) ? t : NaN
}

function isoOf(v, fallbackMs = Date.now()) {
  const ms = toMs(v)
  return new Date(Number.isFinite(ms) ? ms : fallbackMs).toISOString()
}

function checkRootSea(root, sea) {
  const r = String(root == null ? '' : root).trim()
  if (!r) return { ok: false, error: '缺 root：必须显式传新根（拒绝默认写 live 根）' }
  const s = String(sea == null || sea === '' ? 'main' : sea)
  if (!isSafeSeaName(s)) return { ok: false, error: '非法海名：' + s + '（≤64，不含空白、..、/ \\ : * ? " < > | 与控制字符）' }
  return { ok: true, root: resolve(r), sea: s }
}

/**
 * 该海的自述文件位置（纯路径，不建目录、不读文件）。参数非法返回 null。
 * @returns {{root:string, sea:string, dir:string, file:string, pending:string}|null}
 */
export function selfPaths(root, sea = 'main') {
  const c = checkRootSea(root, sea)
  if (!c.ok) return null
  try {
    const l = layoutFor(c.root, c.sea)
    const dir = l.identity
    return {
      root: c.root,
      sea: c.sea,
      dir,
      file: join(dir, 'self.jsonl'),
      pending: join(c.root, 'state', 'identity-life', c.sea + '.pending.jsonl'),
    }
  } catch { return null }
}

/** 读原始行（按文件顺序；坏行跳过）。 */
export function readSelfs(root, sea = 'main') {
  const p = selfPaths(root, sea)
  if (!p || !existsSync(p.file)) return []
  return readJsonl(p.file).filter((r) => r && typeof r === 'object' && !Array.isArray(r))
}

/** 现行条目（没被 superseded、也没被任何一行的 supersedes 点名），按 selfAt 新→旧，同刻后写的优先。 */
function computeActive(rows) {
  const supersededBy = new Set()
  for (const r of rows) {
    if (Array.isArray(r.supersedes)) for (const id of r.supersedes) supersededBy.add(String(id))
  }
  const out = []
  rows.forEach((r, i) => {
    if (r.superseded === true) return
    if (r.id != null && supersededBy.has(String(r.id))) return
    const ms = toMs(r.selfAt != null ? r.selfAt : r.at)
    out.push({ r, i, ms: Number.isFinite(ms) ? ms : -Infinity })
  })
  out.sort((a, b) => (b.ms - a.ms) || (b.i - a.i))
  return out.map((x) => x.r)
}

/** 全部现行自述（新→旧）。没有就是 []。 */
export function activeSelfs(root, sea = 'main') {
  return computeActive(readSelfs(root, sea))
}

/**
 * 最新一条现行自述（注入/面板/身份锁/心跳共用）。
 * 选择口径：现行条里 selfAt 最大；同刻取文件里后写的。
 * 全部被标 superseded 时退到最后一条非 superseded 的（与 loadIdentity.activeSelf 兜底一致）。
 * @returns {object|null} 原样返回 self.jsonl 里的行（含 id/text/selfAt/basis/supersedes/cardId…）
 */
export function latestSelf(root, sea = 'main') {
  const rows = readSelfs(root, sea)
  if (!rows.length) return null
  const active = computeActive(rows)
  if (active.length) return active[0]
  const fallback = [...rows].reverse().find((r) => r.superseded !== true)
  return fallback || null
}

function atomicWriteText(file, text) {
  mkdirSync(dirname(file), { recursive: true })
  const tmp = file + '.tmp-' + process.pid + '-' + Date.now() + '-' + Math.random().toString(36).slice(2, 8)
  writeFileSync(tmp, text, 'utf8')
  try { renameSync(tmp, file) } catch (e) { try { unlinkSync(tmp) } catch {} ; throw e }
}

/**
 * 清掉该海待办里的 self-due（保留 want 等其他待办）。
 * 返回清掉的条数；文件不存在/没有 self-due 返回 0。
 */
export function clearSelfDuePending(root, sea = 'main') {
  const p = selfPaths(root, sea)
  if (!p || !existsSync(p.pending)) return 0
  try {
    const rows = readJsonl(p.pending).filter((r) => r && typeof r === 'object')
    const keep = rows.filter((r) => String(r.kind || '') !== 'self-due')
    if (keep.length === rows.length) return 0
    if (!keep.length) {
      try { unlinkSync(p.pending) } catch {}
    } else {
      atomicWriteText(p.pending, keep.map((r) => JSON.stringify(r)).join('\n') + '\n')
    }
    return rows.length - keep.length
  } catch { return 0 }
}

/**
 * 写一条自述：追加 identity/self.jsonl，旧现行条目标 superseded，清 self-due 待办。
 *
 * 成功返回 {ok:true, id, selfAt, row, appended, deduped, superseded, clearedPending, file, total, active}。
 * 参数非法/IO 失败返回 {ok:false, error}（不抛，便于工具层收尾不把已写好的记忆报失败）。
 *
 * @param {object} input
 * @param {string} input.root              新根（必填）
 * @param {string} [input.sea='main']      海名
 * @param {string} input.text              自述正文（必填；首尾/连续空白会压成一个空格）
 * @param {string} [input.id]              自述 id；不给用 randomUUID（旧格式）
 * @param {string|number} [input.cardId]   对应记忆卡 id（memory_add 传入；重试去重用）
 * @param {string[]} [input.basis]         依据（如卡片 id / 旧 episode id）
 * @param {string} [input.title]           标题（可选，只作追溯）
 * @param {string} [input.source]          来源（如 'memory_add'）
 * @param {number|string|Date} [input.selfAt] 自述时间；也接受 input.at / input.now
 * @param {boolean} [input.supersede=true] 是否把旧现行条目标 superseded（默认）
 * @param {boolean} [input.clearPending=true] 是否清该海 self-due 待办（默认）
 */
export function writeSelf(input = {}) {
  const { root, sea = 'main' } = input || {}
  const c = checkRootSea(root, sea)
  if (!c.ok) return { ok: false, error: c.error }
  const r = c.root
  const s = c.sea
  try {
    if (!existsSync(r)) return { ok: false, error: '新根不存在：' + r + '（拒绝新建 live 根）' }
    // 其他海必须是已建好的海（main 在根；其他海在 seas/<sea>/）；不在这里悄悄造半个海。
    if (s !== 'main' && !existsSync(join(r, 'seas', s))) {
      return { ok: false, error: '海不存在：' + s + '（先 ensureSea 建海）' }
    }
    const text = String((input && input.text) != null ? input.text : '').trim()
    if (!text) return { ok: false, error: '自述正文不能为空' }
    const paths = selfPaths(r, s)
    if (!paths) return { ok: false, error: '自述路径解析失败' }

    const all = readSelfs(r, s)

    // 1) 同一条记忆卡重试：已经记过就不写第二份（memory_add 60 秒重试闸之外的第二道保险）。
    const cardId = input && input.cardId != null && input.cardId !== '' ? String(input.cardId) : null
    if (cardId) {
      const hit = all.find((x) => x && x.cardId != null && String(x.cardId) === cardId)
      if (hit) {
        let clearedPending = 0
        if (input.clearPending !== false) clearedPending = clearSelfDuePending(r, s)
        return {
          ok: true, root: r, sea: s, file: paths.file, id: hit.id == null ? null : String(hit.id),
          selfAt: hit.selfAt || null, row: hit, appended: false, deduped: true,
          superseded: [], clearedPending, total: all.length, active: false,
        }
      }
    }

    // 1b) 60 秒内同正文重试（没带 cardId 时）：不写第二行，返回现行那条。
    // 仅挡「同一句刚写过」的重试；隔天写同一句（为清“今天还没自述”）不受影响。
    if (cardId == null && input.dedupe !== false) {
      const win = input.dedupeWindowMs === undefined ? 60000 : Number(input.dedupeWindowMs)
      if (Number.isFinite(win) && win > 0) {
        const prev = computeActive(all)[0]
        const prevText = prev ? String(prev.text || '').replace(/\s+/g, ' ').trim() : ''
        if (prev && prevText === text.replace(/\s+/g, ' ').trim()) {
          const prevAt = toMs(prev.selfAt != null ? prev.selfAt : prev.at)
          const rawAt = input.selfAt != null ? input.selfAt : (input.at != null ? input.at : input.now)
          const newAt = toMs(rawAt)
          const refMs = Number.isFinite(newAt) ? newAt : Date.now()
          if (Number.isFinite(prevAt) && Math.abs(refMs - prevAt) < win) {
            let clearedPending = 0
            if (input.clearPending !== false) clearedPending = clearSelfDuePending(r, s)
            return {
              ok: true, root: r, sea: s, file: paths.file, id: prev.id == null ? null : String(prev.id),
              selfAt: prev.selfAt || null, row: prev, appended: false, deduped: true,
              superseded: [], clearedPending, total: all.length, active: false,
            }
          }
        }
      }
    }

    // 2) 旧现行条目 → superseded；新条 supersedes 它们（旧正文一个字不动）。
    const prior = input.supersede === false ? [] : computeActive(all)
    const priorIds = prior.map((x) => (x.id == null ? '' : String(x.id))).filter(Boolean)
    const priorSet = new Set(priorIds)
    const next = all.map((x) => (x && x.id != null && priorSet.has(String(x.id)) ? { ...x, superseded: true } : x))

    const selfAt = isoOf(input.selfAt != null ? input.selfAt : (input.at != null ? input.at : input.now))
    const basis = Array.isArray(input.basis)
      ? input.basis.map((x) => String(x)).filter(Boolean).slice(0, 50)
      : (input.basis ? [String(input.basis)] : [])
    const id = input.id != null && String(input.id).trim() ? String(input.id).trim() : randomUUID()
    const title = input.title != null ? String(input.title).trim().slice(0, 80) : ''
    const source = input.source != null ? String(input.source).trim().slice(0, 40) : ''
    const row = {
      id,
      kind: 'self',
      text,
      selfAt,
      basis,
      supersedes: priorIds,
      superseded: false,
      ...(cardId != null ? { cardId } : {}),
      ...(title ? { title } : {}),
      ...(source ? { source } : {}),
    }
    // 2026-12-28 全修：自述写入也过身份写闸 + 落账/审计（hardGate 对“身份未变”放行；
    // 若将来 guardIdentityWrite 收紧统一策略，这里仍先走已知稳定的 hardGate）。
    let gate = { verdict: 'ok', code: 'ok', tier: 'gate' }
    try {
      const idDir = dirname(paths.file)
      const prevIdentity = readJson(join(idDir, 'identity.json'), null) || {}
      const actor = input.actor || (/^(panel|ui|user|import)$/.test(String(input.source || '')) ? 'user' : 'model')
      gate = hardGate({
        op: 'self-write', actor, source: input.source || 'auto',
        before: { identity: prevIdentity }, after: { identity: prevIdentity, identityBasis: basis }, proposal: null,
      }) || gate
    } catch {}
    if (gate && gate.verdict === 'block') {
      try { appendConservationLedger(r, { sea: s, kind: 'id', tier: 'gate', verdict: 'block', code: gate.code || 'self-blocked', evidenceRefs: basis }) } catch {}
      return { ok: false, blocked: true, error: gate.detail || gate.code || 'self write blocked', gate }
    }
    next.push(row)
    atomicWriteText(paths.file, next.map((x) => JSON.stringify(x)).join('\n') + '\n')

    const clearedPending = input.clearPending !== false ? clearSelfDuePending(r, s) : 0
    try {
      const idDir = dirname(paths.file)
      appendConservationLedger(r, { sea: s, kind: 'id', tier: 'gate', verdict: gate?.verdict || 'ok', code: gate?.code || 'self-write', metrics: { selfId: id, chars: [...text].length }, evidenceRefs: basis })
      appendConservationLedger(r, { sea: s, kind: 'id', tier: 'audit', verdict: 'ok', code: 'self-write', metrics: { selfId: id, chars: [...text].length, superseded: priorIds.length }, evidenceRefs: basis })
      appendJsonl(join(idDir, 'audit.jsonl'), { at: new Date().toISOString(), kind: 'self-write', sea: s, actor: input.actor || null, id, chars: [...text].length, source: source || null, superseded: priorIds.length })
    } catch {}
    return {
      ok: true, root: r, sea: s, file: paths.file, id, selfAt, row,
      appended: true, deduped: false, superseded: priorIds,
      clearedPending, total: next.length, active: true,
    }
  } catch (e) {
    return { ok: false, error: errText(e) }
  }
}
