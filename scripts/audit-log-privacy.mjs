#!/usr/bin/env node
/** C23c R3 · 日志外泄面只读审计：live 的 audit/search/inject/pick 日志里存了什么字段、
 * 有没有把卡片正文/原话整段写进去（抽样 40 张卡的 10 字片段反查）。只读，不写库、不改日志。 */
import { existsSync, readFileSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
const home = process.env.USERPROFILE || process.env.HOME || homedir()
const root = join(home, '.dsh')
const candidates = [
  join(root, 'consciousness-audit.log'), join(root, 'consciousness-search-log.jsonl'),
  join(root, 'consciousness-inject.log'), join(root, 'consciousness-pick-log.jsonl'),
  join(root, 'consciousness', 'seas', 'main', 'inject.log'), join(root, 'consciousness', 'seas', 'main', 'audit.log'),
]
const data = JSON.parse(readFileSync(join(root, 'consciousness', 'seas', 'main', 'data.json'), 'utf8'))
const alive = (data.points || []).filter((p) => p && !p.dead)
// 抽样 40 张：正文 ≥24 字；取中间 10 字作探针（去掉换行/空白）
const cards = alive.filter((p) => String(p.text || '').replace(/\s+/g, '').length >= 24)
const step = Math.max(1, Math.floor(cards.length / 40))
const probes = []
for (let i = 0; i < cards.length && probes.length < 40; i += step) {
  const t = String(cards[i].text || '').replace(/\s+/g, '')
  const st = Math.floor((t.length - 10) / 2)
  probes.push({ id: Number(cards[i].id), snippet: t.slice(st, st + 10) })
}
const out = { generatedAt: new Date().toISOString(), logs: [], cardProbes: probes.length, textLeak: { inAudit: 0, inSearch: 0, inInject: 0, inPick: 0, any: 0 }, leaks: [] }
const texts = {}
for (const p of candidates) {
  if (!existsSync(p)) continue
  let t = ''; try { t = readFileSync(p, 'utf8') } catch { continue }
  const lines = t.split(/\r?\n/).filter(Boolean)
  const keys = new Map()
  let parsed = 0
  for (const l of lines.slice(-500)) {
    try { const o = JSON.parse(l); parsed++; for (const k of Object.keys(o)) keys.set(k, (keys.get(k) || 0) + 1) } catch {}
  }
  const name = p.replace(root, '~/.dsh').replace(/\\/g, '/')
  out.logs.push({ path: name, bytes: statSync(p).size, lines: lines.length, parsedSample: parsed, topKeys: [...keys.entries()].sort((a, b) => b[1] - a[1]).slice(0, 8).map(([k, n]) => k + ':' + n) })
  texts[name] = t
}
for (const pr of probes) {
  const hit = {}
  for (const [name, t] of Object.entries(texts)) {
    if (t.includes(pr.snippet)) {
      const key = /audit/.test(name) ? 'inAudit' : /search/.test(name) ? 'inSearch' : /inject/.test(name) ? 'inInject' : 'inPick'
      hit[key] = true
    }
  }
  if (Object.keys(hit).length) { out.textLeak.any++; for (const k of Object.keys(hit)) out.textLeak[k]++; if (out.leaks.length < 8) out.leaks.push({ id: pr.id, where: Object.keys(hit) }) }
}
console.log(JSON.stringify(out, null, 1))
