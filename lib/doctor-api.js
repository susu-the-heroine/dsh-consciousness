/**
 * H278（T-P1-17）· 一键体检（面板/路由用）
 * =====================================
 * 同步跑 scripts/doctor.mjs --json --home <home>，返回脱敏后的 summary + checks + report；
 * 只读、不写 live、不把 HOME 绝对路径带出去（doctor 自己已把 HOME 换 <HOME>）。
 */
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'

export function runDoctor({ home, timeoutMs = 20000 } = {}) {
  try {
    const script = fileURLToPath(new URL('../scripts/doctor.mjs', import.meta.url))
    const args = [script, '--json']
    if (home) args.push('--home', String(home))
    const r = spawnSync(process.execPath, args, { encoding: 'utf8', timeout: timeoutMs, maxBuffer: 16 * 1024 * 1024 })
    let j = null
    try { j = JSON.parse(String(r.stdout || '')) } catch {}
    if (!j || !j.summary) return { ok: false, error: '体检没跑出结果：' + String(r.stderr || r.stdout || '').replace(/\s+/g, ' ').slice(0, 140) }
    const checks = (Array.isArray(j.checks) ? j.checks : []).map((c) => ({ id: String(c.id || ''), level: String(c.level || 'warn'), label: String(c.label || ''), detail: String(c.detail || '').slice(0, 300) }))
    return { ok: true, at: String(j.at || new Date().toISOString()), summary: j.summary, checks, report: j }
  } catch (e) { return { ok: false, error: String((e && e.message) || e).slice(0, 160) } }
}
