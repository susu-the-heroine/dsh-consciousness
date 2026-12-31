/**
 * 压缩感知 + 规矩在场断言（2026-11-16，清单第 12 件）
 * ------------------------------------------------------------
 * 宿主有四个现成钩子（agent/pre-step、request-error、compaction/*、
 * summary-error），咱们一个都没接过。这里不碰 pre-step——
 * 那是 waterflow 型事件，监听器返回 undefined 会打断宿主下一步
 * （2026-11-14 已踩过，撤掉了）。只接后三个，全 fire-and-forget，
 * 只写审计、不动流程。
 *
 * 断言：每轮注入出来的文本必须含【规矩·不许忘】，且条数不少于上次；
 * 少了就大声记审计，由调用方把规矩整块重拼回去。
 */
import { audit } from './log.js'

// 2026-12-04 审计：这条「上次几条」原来是**全进程一个数**，不分海——
// 主海有 5 条规矩、另一个海一条没有，那个海每轮都会被判「规矩没了」，还会把底线刷成 0。
// 改成按海存。
const state = { bySea: new Map() }
function slot(sea) {
  const k = String(sea || 'main')
  if (!state.bySea.has(k)) state.bySea.set(k, { lastRuleCount: 0, ruleCountV: 2 })
  return state.bySea.get(k)
}

/**
 * 数【规矩·不许忘】下面的条目数（每行一条「· 」开头）。
 *
 * 2026-12-27 圆桌 P0 #3：旧实现从标题向后扫 1,600 字，把后面的
 * 【钉住的】/【她的底子】/记忆卡的「· 」也数进来——10 条规矩被数成 19。
 * 现在只数紧跟在标题后的连续「· 」行；遇到下一块或非条目行就停。
 */
export function countRules (text) {
  const s = String(text || '')
  const lines = s.split(/\r?\n/)
  // 2026-12-27 QA P1-2/P2-1：必须是**独立一行**的规矩头（取最后一个），
  // 正文里转述一句“【规矩·不许忘】”不再能骗过计数。
  let h = -1
  for (let i = 0; i < lines.length; i++) {
    if (lines[i].trim() === '【规矩·不许忘】') h = i
  }
  if (h < 0) return 0
  let n = 0
  for (let i = h + 1; i < lines.length; i++) {
    const line = lines[i]
    if (!line.trim()) continue
    if (/^\s*·\s/.test(line)) { n++; continue }
    break
  }
  return n
}

/** 这轮有规矩栏就记下条数，作为下次的底线。 */
export function noteRules (text, sea) {
  const n = countRules(text)
  if (n > 0) slot(sea).lastRuleCount = n
  return n
}

/**
 * 断言规矩在场：没了 / 比上次少，都返回 { ok:false } 并记审计。
 * 规矩栏本来没有（新库、用户没立规矩）不算坏——count 是 0 且上次也是 0。
 */
export function assertRules (text, where, sea) {
  const st = slot(sea)
  const now = countRules(text)
  // 旧口径（把别的块一起数）留下的基线不可信：升级后首轮只重新立基线，不误报缩水。
  if (st.ruleCountV !== 2) {
    st.ruleCountV = 2
    st.lastRuleCount = now
    return { ok: true, now, rebased: true }
  }
  const last = st.lastRuleCount
  const tag = where || 'inject'
  if (now === 0 && last > 0) {
    try { audit('rules-assert-missing', { where: tag, was: last }) } catch {}
    return { ok: false, why: 'missing', was: last, now }
  }
  if (last > 0 && now < last) {
    try { audit('rules-assert-shrunk', { where: tag, was: last, now }) } catch {}
    return { ok: false, why: 'shrunk', was: last, now }
  }
  st.lastRuleCount = now
  return { ok: true, now }
}

/** 压缩发生了：清掉调用方缓存的入口记一笔。真正的清缓存由 inject 自己干。 */
export function noteCompaction (sid) {
  try { audit('compaction-seen', { sid: String(sid || '').slice(0, 24), at: Date.now() }) } catch {}
}

/** summary-error / request-error：只记不拦。 */
export function noteHostError (kind, err) {
  try { audit('host-' + String(kind || 'error'), { err: String((err && err.message) || err || '').slice(0, 120) }) } catch {}
}
