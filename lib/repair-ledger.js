/**
 * H171（C18c）· 修复账（只读派生，不写库）：把"旧→新"链分成 错记 / 改口 / 失信 / 未分类，
 * 并给出状态（open=只有链、没有验证时间戳；verified=链上某张有 verifiedAt；verifiedAt 只证明"验过"，不证明"谁关的"）；
 * conflictWith 另列"两说未决"，不硬合。
 * 叙事调研（2026-12-29）：修复是关系事件，不是知识更新；旧错保留、不作把柄；道歉不自动翻篇。
 */
const MIS_RE = /记错|记混|更正|纠正|记岔|说错|不是测试|其实不是/
const CHG_RE = /改口|新口径|改成|改为|变了|后来改|改主意|不做了|不作数|更新口径/
export function classifyChange(oldCard, newCard) {
  const o = oldCard || {}, n = newCard || {}
  if (String(o.kind || '') === 'promise' || String(n.kind || '') === 'promise') {
    // 作罢/改约（forget）不是失信；只有"还 open、已过期、被新卡接替/还欠着"才算失信。
    if (String(o.promiseStatus || 'open') === 'forget' || String(o.promiseStatus || '') === 'forgotten') {
      return { kind: 'promise-changed', why: '约定改约/作罢（不是失信）' }
    }
    if (String(o.promiseStatus || '') === 'done') return { kind: 'promise-done', why: '约定已兑现后被接替（不是失信）' }
    return { kind: 'broken-promise', why: '承诺卡被接替时仍 open（按失信/未兑现记）' }
  }
  const ck = String(n.changeKind || o.changeKind || '').toLowerCase()
  const nt = String(n.title || '') + ' ' + String(n.text || '')
  if (ck === 'correct' || MIS_RE.test(nt)) return { kind: 'misremember', why: '新卡标了更正/认错' }
  if (ck === 'change' || CHG_RE.test(nt)) return { kind: 'changed-mind', why: '新卡标了改口/新口径' }
  return { kind: 'unspecified', why: '只有旧→新链，没标错记还是改口' }
}
export function deriveRepairLedger(points = []) {
  const ps = (points || []).filter((p) => p && !p.dead)
  const byId = new Map(ps.map((p) => [Number(p.id), p]))
  const entries = []
  for (const o of ps) {
    const sb = Number(o.supersededBy || 0)
    if (!sb) continue
    const n = byId.get(sb) || null
    const c = classifyChange(o, n)
    const vt = Number((n && n.verifiedAt) || 0) || Number(o.verifiedAt || 0)
    // H211（T-P0-04）：写入侧 repair 状态优先——open=还没人确认；verified=确认过；disputed=又被怀疑
    const rp = (n && n.repair && typeof n.repair === 'object') ? n.repair : ((o && o.repair && typeof o.repair === 'object') ? o.repair : null)
    const rps = rp ? String(rp.status || '') : ''
    entries.push({
      oldId: Number(o.id), newId: sb, kind: c.kind, why: c.why,
      state: rps === 'verified' ? 'verified' : rps === 'disputed' ? 'disputed' : (vt ? 'verified' : 'open'),
      verifiedAt: vt || null,
      repairStatus: rps || '',
      closedBy: rp && rp.closedBy ? String(rp.closedBy) : (vt ? 'verifiedAt' : ''),
      basis: rp && rp.basis ? String(rp.basis).slice(0, 120) : '',
      changeKind: String((n && n.changeKind) || (o && o.changeKind) || ''),
      oldTitle: String(o.title || '').slice(0, 36), newTitle: n ? String(n.title || '').slice(0, 36) : '',
      missingNew: !n,
    })
  }
  const conflicts = []
  const seen = new Set()
  for (const p of ps) {
    if (!Array.isArray(p.conflictWith)) continue
    for (const c of p.conflictWith) {
      const other = Number(c && typeof c === 'object' ? c.id : c)
      if (!Number.isFinite(other) || other <= 0) continue
      const a = Math.min(Number(p.id), other), b = Math.max(Number(p.id), other)
      const key = a + '-' + b
      if (seen.has(key)) continue
      seen.add(key)
      conflicts.push({ a, b, why: String((c && c.why) || '').slice(0, 100), state: 'unresolved', bothAlive: byId.has(a) && byId.has(b) })
    }
  }
  const by = { misremember: 0, 'changed-mind': 0, 'broken-promise': 0, 'promise-changed': 0, 'promise-done': 0, unspecified: 0 }
  for (const e of entries) by[e.kind] = (by[e.kind] || 0) + 1
  return { n: entries.length, by, open: entries.filter((e) => e.state === 'open').length, verified: entries.filter((e) => e.state === 'verified').length, disputed: entries.filter((e) => e.state === 'disputed').length, entries, conflicts }
}
