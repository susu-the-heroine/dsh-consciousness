/**
 * 识海更新 · 注入影子账（C2_KERNEL=shadow/on 时由 lib/inject.js 调用）
 * 只记：字数、层、hash、命中 id、≤80 字预览；不存全文；不写 live 旧根；不拦回复。
 */
import { createHash } from 'node:crypto'
import { join } from 'node:path'
import { resolveRoot, layout, ensureLayout, ensureSea, isSafeSeaName, appendJsonl, readJsonl } from './fusion-root.js'
import { ensureWindowSea } from './fusion-bindings.js'
import { traceEnabled, traceOn, activeTrace, traceEnsureActive, traceInjectSpan } from './trace.js'

const sha = (s) => createHash('sha256').update(String(s || '')).digest('hex').slice(0, 16)
const layersOf = (out) => {
  const s = String(out || '')
  const outL = []
  if (s.includes('【识胎·身份】') || s.includes('【人格 · 状态】') || s.includes('【人格·状态】')) outL.push('identity_or_persona')
  if (s.includes('【识胎·规范】') || s.includes('【规范 · 指令】') || s.includes('【规范·指令】')) outL.push('norms')
  if (s.includes('【识海 · 记忆上下文】') || s.includes('【识海·记忆】')) outL.push('memory')
  return outL
}

/** main：ops/shadow-inject.jsonl（旧路径）；非 main：seas/<sea>/ops/shadow-inject.jsonl（每海独立）。 */
export function shadowPath(root, sea = 'main') {
  const s = String(sea == null || sea === '' ? 'main' : sea)
  if (s === 'main') return join(layout(root).turns, '..', 'shadow-inject.jsonl')
  return join(root, 'seas', isSafeSeaName(s) ? s : 'main', 'ops', 'shadow-inject.jsonl')
}

export function recordInjectShadow({ root, sid = '', query = '', out = '', core = [], related = [], cap = {}, mode = 'shadow', at = new Date(), sea = '' } = {}) {
  root = root || resolveRoot()
  ensureLayout(root)
  // T-P2-03：trace 开启且这轮已有 hint 上下文时，影子注入账跟着同一片海走（否则 env-only 非 main 会把
  // span 落在 main，和 turn trace 拆成两条）。off/shadow/on 都不改注入内容，只影响 trace 上下文对齐。
  let _tr = ''
  if (traceEnabled()) {
    try {
      const atr = activeTrace()
      if (atr && atr.tr && sid && String(atr.sid) === String(sid) && (!atr.root || atr.root === resolveRoot())) {
        if (atr.sea) sea = atr.sea
        _tr = atr.tr
      }
    } catch {}
  }
  // 2026-12-28 全修：影子注入账按海；有窗口绑定就跟着海，没有落 main。
  let seaName = sea && isSafeSeaName(String(sea)) ? String(sea) : ''
  if (!seaName) { try { seaName = sid ? ensureWindowSea(root, sid, 'main') : 'main' } catch { seaName = 'main' } }
  if (seaName !== 'main') { try { ensureSea(root, seaName) } catch {} }
  const s = String(out || '')
  const row = {
    at: (at instanceof Date ? at : new Date(at)).toISOString(),
    mode: String(mode || 'shadow'),
    sea: seaName,
    sid: String(sid || '').slice(0, 24),
    qChars: String(query || '').length,
    qPreview: String(query || '').slice(0, 80),
    chars: s.length,
    hash: sha(s),
    layers: layersOf(s),
    coreIds: (Array.isArray(core) ? core : []).slice(0, 12).map((x) => x && x.id).filter((x) => x != null),
    relatedIds: (Array.isArray(related) ? related : []).slice(0, 16).map((x) => x && x.id).filter((x) => x != null),
    truncated: !!cap?.truncated,
    used: cap?.used ?? null,
    dropped: cap?.dropped ?? 0,
  }
  if (traceEnabled() && !_tr) {
    try { const ctx = traceEnsureActive({ root, sea: seaName, src: 'inject' }); _tr = (ctx && ctx.tr) || '' } catch {}
  }
  // on 才把 tr 写进影账行；shadow 原行一个字段都不动，靠 span 的 (at,hash) 回指。
  if (traceOn() && _tr) row.tr = _tr
  appendJsonl(shadowPath(root, seaName), row)
  if (traceEnabled()) {
    try { traceInjectSpan({ root, sea: seaName, tr: _tr, sid, row, mode }) } catch {}
  }
  return row
}

export function readShadow(root, sea = 'main') { return readJsonl(shadowPath(root, sea)) }

export function shadowSummary(root, { baseline = { default: 1275, voiceOn: 1708 }, sea = 'main' } = {}) {
  const rows = readShadow(root, sea)
  const chars = rows.map((r) => Number(r.chars) || 0).sort((a, b) => a - b)
  const pct = (p) => (chars.length ? chars[Math.min(chars.length - 1, Math.floor(p * chars.length))] : null)
  return {
    asOf: new Date().toISOString(),
    count: rows.length,
    firstAt: rows[0]?.at || null,
    lastAt: rows[rows.length - 1]?.at || null,
    chars: { min: chars[0] ?? null, p50: pct(0.5), p95: pct(0.95), max: chars[chars.length - 1] ?? null },
    layersSeen: [...new Set(rows.flatMap((r) => r.layers || []))],
    truncated: rows.filter((r) => r.truncated).length,
    baseline,
    note: '影子账只读对照；不写 live、不改回复；chars 与既有 inject.log 对照需同夹具。',
  }
}
