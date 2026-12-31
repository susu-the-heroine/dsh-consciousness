/**
 * 直接拉 DSH 窗口：读 ~/.dsh/sessions 下最近会话（只读），带当前 session id。
 * 不读会话内容；只列 sid / 工作区 / 最后活跃时间 / 大小。
 */
import { readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { HOME } from './paths.js'

// 2026-12-28 G12 P1-4：显式 root 隔离时读 root/.dsh/sessions（不读真实 HOME）。
const SESSIONS = join(HOME, '.dsh', 'sessions')

/** 把 DSH 工作区目录名里的 ~XXXX（UTF-16 十六进制）还原成人话。 */
export function decodeWorkspaceName(name) {
  const raw = String(name || '').replace(/^--|--$/g, '')
  const out = raw.replace(/~([0-9A-Fa-f]{4})/g, (_, h) => { try { return String.fromCharCode(parseInt(h, 16)) } catch { return _ } })
  return out.replace(/-/g, '\\').replace(/\\\\/g, '\\')
}

export function listDshWindows({ limit = 12, current = process.env.DSH_SESSION_ID || '' } = {}) {
  const out = []
  try {
    for (const ws of readdirSync(SESSIONS)) {
      const wp = join(SESSIONS, ws)
      let sids = []
      try { sids = readdirSync(wp) } catch { continue }
      for (const sid of sids) {
        const dir = join(wp, sid)
        let st = null; try { st = statSync(dir) } catch { continue }
        if (!st.isDirectory()) continue
        let mtime = 0; let size = 0; let has = false
        try { const f = statSync(join(dir, 'session.v4.jsonl.zstd')); mtime = f.mtimeMs; size = f.size; has = true } catch {}
        if (!has) { mtime = st.mtimeMs }
        out.push({ sid, workspace: decodeWorkspaceName(ws), at: mtime, size, current: current && String(current) === String(sid) })
      }
    }
  } catch {}
  out.sort((a, b) => b.at - a.at)
  const windows = out.slice(0, Math.max(1, Math.min(50, Number(limit) || 12)))
  if (current && !windows.some((w) => w.sid === current)) {
    const hit = out.find((w) => w.sid === current)
    if (hit) windows.unshift({ ...hit, current: true })
  }
  return { ok: true, current: current || '', total: out.length, windows }
}
