/**
 * backup-name.js —— 备份文件名长什么样，只在这一个地方说
 * ====================================================
 *
 * 2026-12-04：`backupSea` 早就会给同一秒里的第二、第三份备份加 `-2`、`-3` 后缀（撞名不盖），
 * 可恢复接口那边的校验是 `/^[0-9]{8}-[0-9]{6}\.json$/`——**只认不带后缀的**。
 * 结果是：备份文件明明在盘上，用户点恢复却说「备份名不合法」。
 *
 * 名字规则收到这里一份：`YYYYMMDD-HHMMSS.json` 或 `YYYYMMDD-HHMMSS-N.json`（N 是 2..99）。
 * 谁要校验备份名，都调 `isBackupName`，别再各写一条正则。
 */

const RE = /^([0-9]{8})-([0-9]{6})(?:-(\d{1,2}))?\.json$/

/** 这个名字是不是一个合法的备份文件 */
export function isBackupName(name) {
  const s = String(name || '').trim()
  const m = RE.exec(s)
  if (!m) return false
  if (m[3] !== undefined) {
    const n = Number(m[3])
    if (!(n >= 2 && n <= 99)) return false
  }
  return true
}

/** 从名字里拆出「秒级时间戳」和序号；不合法回 null */
export function parseBackupName(name) {
  const m = RE.exec(String(name || '').trim())
  if (!m) return null
  return { stamp: m[1] + '-' + m[2], seq: m[3] ? Number(m[3]) : 1 }
}

/** 给一个「秒级时间戳 + 序号」拼回文件名（序号 1 不带后缀，和 backupSea 一致） */
export function backupFileName(stamp, seq = 1) {
  const s = String(stamp || '').trim()
  if (!/^[0-9]{8}-[0-9]{6}$/.test(s)) return ''
  const n = Number(seq) || 1
  return n > 1 ? s + '-' + n + '.json' : s + '.json'
}
