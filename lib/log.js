/**
 * 审计日志
 * ======
 *
 * 每次写入、检索、注入都记一行。出问题的时候靠它回看。
 *
 * 滚动：超过 2MB 就换一个，最多留 5 份（主文件 + .1–.4）。
 * 2026-11-20 逐行核对：注释原来写 8MB，实际阈值在 paths.js 里是 2MB——按实现改准。
 * 写不进去不影响业务——日志挂了不能连累识海。
 *
 * T-P2-13（2026-12-31）：追加时带上防篡改链（_seq / _prev / _hash / _hmac）与 HMAC 锚点。
 * 改一行、删一行、换顺序、删尾行都能被 scripts/audit-chain-verify.mjs 抓到。
 * 链的细节和边界（不能防整链重写）见 lib/audit-chain.js 头注释。
 * 访问/导出事件（k:'access'）走 lib/access-audit.js，同样落进这条链；不记正文/查询词/令牌。
 */
import { createHash } from 'node:crypto'
import { AUDIT_FILE, AUDIT_MAX_BYTES } from './paths.js'
import { appendAuditRecord } from './audit-chain.js'
import { traceEnabled, traceOn, traceCurrentId, traceAuditSpan, traceStandaloneAuditTr } from './trace.js'

// H216（R-P0-06）：审计默认不存明文查询词/模型输出片段——q → qh（短哈希）+ qLen；rawPreview 删掉只留 rawLen。
// 要排障时设 C2_AUDIT_RAW=1 才留原文（默认关）。只动这两类字段，其它回执字段原样。
function _minimizeAudit(detail) {
  if (!detail || typeof detail !== 'object' || Array.isArray(detail)) return detail
  if (String(process.env.C2_AUDIT_RAW || '') === '1') return detail
  const out = { ...detail }
  for (const k of ['q', 'query']) {
    const v = out[k]
    if (typeof v === 'string' && v.trim()) {
      out[k === 'q' ? 'qh' : 'queryHash'] = createHash('sha256').update(v).digest('hex').slice(0, 12)
      out[k === 'q' ? 'qLen' : 'queryLen'] = [...v].length
      delete out[k]
    }
  }
  if (typeof out.rawPreview === 'string') {
    out.rawPreviewLen = [...out.rawPreview].length
    delete out.rawPreview
  }
  return out
}

export function audit(kind, detail) {
  try {
    const rec = { t: Date.now(), k: kind, ..._minimizeAudit(detail) }
    // T-P2-03：on 才把当前 trace 挂到审计行（shadow 不改原账；off 零改动）。
    if (traceOn()) {
      try {
        let tr = traceCurrentId()
        // on：没有活动 trace 的后台审计（boot/timer/面板）也领一条单 span trace，保证全量六账行可 join。
        if (!tr) tr = traceStandaloneAuditTr({ kind })
        if (tr) rec.tr = tr
      } catch {}
    }
    appendAuditRecord({ file: AUDIT_FILE, maxBytes: AUDIT_MAX_BYTES, record: rec, now: Number(rec.t) || Date.now() })
    // 审计行照旧写；trace 开启时再落一条 audit span（只记 kind + 明细哈希；不存正文）。
    // shadow：行上无 tr，span 用 (k,t) 回指；on：行上带 tr，span 同 tr。
    if (traceEnabled()) {
      try { traceAuditSpan({ kind: String(kind || ''), t: rec.t, detail: rec, tr: rec.tr || '' }) } catch {}
    }
  } catch {
    /* 日志写不进去不影响业务 */
  }
}
