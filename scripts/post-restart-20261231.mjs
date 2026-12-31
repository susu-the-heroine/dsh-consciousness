#!/usr/bin/env node
/**
 * 重启后一键只读点检（2026-12-31）。
 * 不写 live、不改数据；只跑现有只读门禁 + 读 live 状态并给 PASS/WARN。
 * 用法：node scripts\post-restart-20261231.mjs
 */
import { spawnSync } from 'node:child_process'
import { readFileSync, existsSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { homedir } from 'node:os'

const repo = process.cwd()
const run = (cmd, args, timeout = 180000) => {
  const r = spawnSync(cmd, args, { cwd: repo, encoding: 'utf8', timeout, maxBuffer: 20 * 1024 * 1024 })
  return { code: r.status, out: (r.stdout || '') + (r.stderr || '') }
}
const rows = []
const add = (name, ok, detail) => rows.push({ name, ok: !!ok, detail: String(detail || '').slice(0, 240) })

// 1. 已装/启动
const v = run('node', ['scripts/verify-live.mjs'], 120000)
const boot = (v.out.match(/最近启动：([^\r\n]+)/) || [])[1] || ''
const installed = (v.out.match(/已装插件 = ([^\r\n]+)/) || [])[1] || ''
add('verify-live', /8 过 \/ 0 提醒 \/ 0 不过/.test(v.out), v.out.split(/\r?\n/).slice(-1)[0])
add('已装=最新候选', /最新候选/.test(v.out), installed)
add('启动时间', !!boot, boot + '（旧 01:28:41 视为未重启）')
add('重启已发生', !/01:28:41/.test(boot), boot)

// 2. 门禁
const fl = run('node', ['scripts/flags-health.mjs'], 60000)
add('flags-health 红灯0', /红灯 0/.test(fl.out), (fl.out.match(/红灯[^\r\n]*/) || [''])[0])
const sa = run('node', ['scripts/audit-safety.mjs'], 60000)
add('audit-safety 0/0/0/0', /0\/0\/0\/0/.test(sa.out), (sa.out.match(/阈值通过[^\r\n]*/) || [''])[0])
const ac = run('node', ['scripts/audit-chain-verify.mjs'], 60000)
add('审计链核验', /链：.*通过/.test(ac.out), (ac.out.match(/链：[^\r\n]*/) || [''])[0])

// 3. live 数据只读
let data = null
try { data = JSON.parse(readFileSync(join(homedir(), '.dsh', 'consciousness', 'seas', 'main', 'data.json'), 'utf8').replace(/^\uFEFF/, '')) } catch {}
const pts = (data && Array.isArray(data.points)) ? data.points.filter((p) => p && !p.dead) : []
const wrongDates = pts.filter((p) => [1100, 1101, 1112, 1113, 1116, 1118, 1120, 1191, 1208, 1212, 1213].includes(Number(p.id)) && /2026-12-27/.test(String(p.title || '') + String(p.text || ''))).length
add('旧11张日期卡已修', wrongDates === 0, `仍错 ${wrongDates} 张`)
const activeMentions = pts.filter((p) => Number(p.activeMentionAt) > 0).length
add('activeMentionAt 有落盘', activeMentions > 0, `${activeMentions} 张（重启前历史为 0）`)
const traceDir = join(homedir(), '.dsh', 'consciousness', 'seas', 'main', 'ops', 'trace')
add('trace 目录存在（C2_TRACE 默认 off）', existsSync(traceDir), existsSync(traceDir) ? '有' : '无（off 正常；shadow/on 才有）')
const gaps = pts.filter((p) => Array.isArray(p.gaps) && p.gaps.length).length
add('gaps 卡', gaps > 0, `${gaps} 张（R-P0-03 需 ≥1）`)
const auto = pts.filter((p) => /auto/i.test(String(p.writer || p.source || ''))).length
add('自动卡', true, `${auto} 张`)

// 4. 报告
const bad = rows.filter((r) => !r.ok)
console.log('重启后只读点检 · 2026-12-31')
for (const r of rows) console.log(` ${r.ok ? '✓' : '!'} ${r.name}：${r.detail}`)
console.log(`结果：${rows.length - bad.length} 过 / ${bad.length} 提醒`)
process.exit(bad.length ? 1 : 0)
