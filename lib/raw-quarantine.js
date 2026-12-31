/**
 * raw 自动消息隔离索引（不动 raw，不改 hash 链）。
 * 生成 sidecar：raw/.auto-quarantine.json；读路径仍可当场判定，索引给审计/清理/页面用。
 */
export const QUARANTINE_FILE = '.auto-quarantine.json'

export function planQuarantine(files = []) {
  const out = { version: 1, generatedAt: Date.now(), files: {}, totals: { rows: 0, userRows: 0, autoUserRows: 0, cleanUserRows: 0 } }
  for (const { file, rows = [] } of files) {
    const autoUser = []
    let userRows = 0
    let autoUserRows = 0
    let cleanUserRows = 0
    for (const r of rows) {
      if (!r) continue
      out.totals.rows++
      if (r.who !== 'user') continue
      userRows++; out.totals.userRows++
      if (r.auto) { autoUser.push(Number(r.line)); autoUserRows++; out.totals.autoUserRows++ }
      else if (r.clean) { cleanUserRows++; out.totals.cleanUserRows++ }
    }
    out.files[file] = { userRows, autoUserRows, cleanUserRows, autoUser }
  }
  return out
}

export function isQuarantined(index, file, line) {
  const f = index && index.files && index.files[file]
  return !!(f && Array.isArray(f.autoUser) && f.autoUser.includes(Number(line)))
}
