/**
 * 更正关系：只认人工审过、显式写进 corrects:[N] 的字段。
 * 不再从正文里自动解析“更正 #N”：2026-12-26 审计发现唯一的 #142→#141 实际上是两说
 * （raw 01:30:48“那确实是测试”和 01:28 真火并存），自动认“更正”会把两说带偏。
 * “更正 #N”只能当候选，由审计/人工确认后再写 corrects。
 */
export function correctsOf(p) {
  const out = new Set()
  const self = Number(p && p.id)
  if (p && Array.isArray(p.corrects)) {
    for (const x of p.corrects) {
      const n = Number(x)
      if (Number.isFinite(n) && n > 0 && n !== self) out.add(n)
    }
  }
  return [...out].slice(0, 3)
}

/** H276（R-P1-08）：显式限定关系（qualifies:[N]）——只认写出来的 id，不自动推断。 */
export function qualifiesOf(p) {
  const out = new Set()
  const self = Number(p && p.id)
  if (p && Array.isArray(p.qualifies)) {
    for (const x of p.qualifies) {
      const n = Number(x)
      if (Number.isFinite(n) && n > 0 && n !== self) out.add(n)
    }
  }
  return [...out].slice(0, 3)
}
