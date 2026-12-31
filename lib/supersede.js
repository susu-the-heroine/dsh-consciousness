/**
 * 显式改口：memory_add 带 supersedes:[旧 id...] 时，给旧卡挂 supersededBy 链（不删旧卡）。
 * R-P2-09：整卡 supersededBy/validUntil 只在「全卡实质断言 stale」时写；否则只 partialStaleBy +
 * needsReview（多句旧卡不再被一句改口整卡盖掉）。只做数据变换，不读写盘；由 lib/tools.js 在写入成功后调用。
 */
import { cardSupersedeGate, markAssertionsStale } from './provenance.js'

export function markSupersededInData(data, newId, ids = [], now = Date.now(), opts = {}) {
  const out = { changed: [], skipped: [], denied: [], partial: [], newId: Number(newId) || null, mutated: false }
  if (!data || !Array.isArray(data.points)) return out
  const nid = Number(newId)
  if (!Number.isFinite(nid) || nid <= 0) return out
  const wanted = new Set((Array.isArray(ids) ? ids : []).map((x) => Number(x && typeof x === 'object' ? x.id : x)).filter((x) => Number.isFinite(x) && x > 0))
  wanted.delete(nid)
  // 新卡的事在时间；旧卡 validUntil 对齐到它（拿不到/未来时间退回 now）。
  const np = data.points.find((x) => x && Number(x.id) === nid)
  const _nf = Number(np && (np.validFrom != null ? np.validFrom : np.born)) || 0
  const _until = _nf > 0 && _nf <= now ? _nf : now
  for (const p of data.points) {
    if (!p || !wanted.has(Number(p.id))) continue
    if (p.dead || p.archived) { out.skipped.push({ id: p.id, why: 'dead-or-archived' }); continue }
    if (Number(p.supersededBy) === nid) { out.skipped.push({ id: p.id, why: 'already-linked' }); continue }
    const gate = cardSupersedeGate(p, np || { id: nid, title: '', text: '' }, {
      mode: 'manual', explicit: true, now,
      targetAid: opts.targetAid, matchedText: opts.matchedText, forceAllStale: opts.forceAllStale === true,
    })
    if (!gate.allow) {
      out.denied.push({ id: Number(p.id), why: gate.reason, substantiveCount: gate.substantiveCount })
      if (gate.partial) {
        p.partialStaleBy = nid
        if (!p.needsReview) {
          p.needsReview = { at: now, fromId: nid, reason: 'partial-stale', via: 'supersede', why: String(gate.why || gate.reason).slice(0, 120) }
        }
        let marked = []
        if (gate.staleAids && gate.staleAids.length) {
          marked = markAssertionsStale(p, gate.staleAids, {
            at: now, newId: nid, why: 'partial-supersede: ' + gate.reason,
          })
        }
        out.partial.push(Number(p.id))
        if (marked.length) out.mutated = true
        out.mutated = true
      } else {
        out.skipped.push({ id: p.id, why: gate.reason })
      }
      continue
    }
    p.prevSupersededBy = p.supersededBy ?? null
    p.supersededBy = nid
    p.supersededAt = now
    // 旧卡只关不删：validUntil 记「从哪一刻起不再为真」；已经关过的保留最早那次。
    if (!(Number(p.validUntil) > 0)) p.validUntil = _until
    p.needsReview = p.needsReview ?? null
    markAssertionsStale(p, gate.staleAids, { at: now, newId: nid, validUntil: p.validUntil, why: 'explicit supersedes' })
    out.changed.push(Number(p.id))
    out.mutated = true
  }
  // 新卡把「盖过谁」也记下来：状态卡判定/图遍历/审计都要用；不覆盖已有。
  if (np && out.changed.length) {
    const prev = Array.isArray(np.supersedes) ? np.supersedes.map(Number) : []
    np.supersedes = [...new Set([...prev, ...out.changed])]
    if (!(Number(np.validFrom) > 0)) np.validFrom = Number(np.born) || _until
    out.mutated = true
  }
  return out
}
