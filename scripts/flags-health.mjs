#!/usr/bin/env node
/**
 * H425（T-P2-09）：开关生效清单 + 健康页（只读）。
 * 读 env（进程/用户）、按生效层列出 on/shadow/off，标红「EVENT_DATE=on 但 ANSWER_V2=shadow」等组合，
 * 统计 24h 关键计数；不写库、不改 audit、不打印正文。
 * 用法：node scripts/flags-health.mjs [--home <dir>] [--json]
 */
import { existsSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'

const argv = process.argv.slice(2)
const flag = (n) => { const i = argv.indexOf('--' + n); return i >= 0 ? (argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[i + 1] : true) : null }
const home = resolve(String(flag('home') || process.env.HOME || homedir()))
const asJson = argv.includes('--json')
const envOf = (k) => {
  const proc = process.env[k]
  if (proc !== undefined && proc !== '') return { v: String(proc).trim(), src: 'process' }
  return { v: '', src: '' }
}
const liveCfg = existsSync(join(home, '.dsh', 'consciousness-live.json'))
const DEFS = [
  ['C2_ANSWER_V2', '答案层 v2', (v) => v === 'on' ? 'on' : v === 'shadow' ? 'shadow' : 'off'],
  ['C2_EVENT_DATE', '事件日台账', (v) => v === 'on' ? 'on' : v === 'shadow' ? 'shadow' : 'off'],
  ['C2_DIALOG', '对话承接', (v) => v === 'on' ? 'on' : v === 'shadow' ? 'shadow' : 'off'],
  ['C2_AUTO_PROBES', '自动 probes', (v) => v === 'on' ? 'on' : v === 'shadow' ? 'shadow' : 'off'],
  ['C2_PROMISE', '承诺触发', (v) => v === 'on' ? 'on' : v === 'shadow' ? 'shadow' : 'off'],
  ['C2_WE', '「我们」证据闸', (v) => v === 'on' ? 'on' : v === 'shadow' ? 'shadow' : 'off'],
  ['C2_QUOTE_SIDECAR', '原话 sidecar', (v) => v === 'on' ? 'on' : v === 'shadow' ? 'shadow' : 'off'],
  ['C2_ANSWER_UTILITY', '答案缺口对齐', (v) => v === 'on' ? 'on' : v === 'shadow' ? 'shadow' : 'off'],
  ['C2_KERNEL', '守恒内核', (v) => v === 'on' ? 'on' : v === 'shadow' ? 'shadow' : 'off'],
  ['C2_SOURCE_BAR', '来源条', (v) => v ? (v === 'on' ? 'on' : v === 'shadow' ? 'shadow' : 'off') : (liveCfg ? 'on' : 'off')],
]
const flags = DEFS.map(([k, name, eff]) => {
  const { v, src } = envOf(k)
  return { key: k, name, raw: v || (k === 'C2_SOURCE_BAR' && liveCfg ? '(default on)' : ''), layer: eff(v), source: src || (k === 'C2_SOURCE_BAR' && liveCfg ? 'default-live' : 'unset') }
})
const by = Object.fromEntries(flags.map((f) => [f.key, f]))
const red = []
const redPush = (code, msg) => red.push({ code, msg })
if (by.C2_EVENT_DATE.layer === 'on' && by.C2_ANSWER_V2.layer !== 'on') redPush('event-date-without-answer-v2', 'C2_EVENT_DATE=on 但 C2_ANSWER_V2=' + by.C2_ANSWER_V2.layer + '：台账进了、答案层没开')
if (by.C2_QUOTE_SIDECAR.layer === 'on' && by.C2_ANSWER_V2.layer !== 'on') redPush('quote-sidecar-without-answer-v2', 'C2_QUOTE_SIDECAR=on 但 C2_ANSWER_V2≠on：原话只进答案层，可能看不到')
if (by.C2_PROMISE.layer === 'on' && by.C2_KERNEL.layer !== 'on') redPush('promise-without-kernel', 'C2_PROMISE=on 但 C2_KERNEL≠on：提醒进了、写闸没开')
if (by.C2_WE.layer === 'on' && by.C2_KERNEL.layer !== 'on') redPush('we-without-kernel', 'C2_WE=on 但 C2_KERNEL≠on：证据闸没兜底')
const expectOn = ['C2_ANSWER_V2', 'C2_EVENT_DATE', 'C2_DIALOG', 'C2_AUTO_PROBES', 'C2_PROMISE', 'C2_WE', 'C2_QUOTE_SIDECAR', 'C2_ANSWER_UTILITY', 'C2_KERNEL']
if (liveCfg) for (const k of expectOn) if (by[k].layer !== 'on') redPush('live-not-on', k + '=' + by[k].layer + '（真海期望 on）')
const shadowOnly = flags.filter((f) => f.layer === 'shadow').map((f) => f.key)
const auditPath = join(home, '.dsh', 'consciousness-audit.log')
const since = Date.now() - 24 * 3600 * 1000
const counts = { lines: 0, inject: 0, autoExtract: 0, promiseTrigger: 0, autoProbes: 0, dialogs: 0, sourceBar: 0, forget: 0, errors: 0 }
try {
  if (existsSync(auditPath)) {
    for (const ln of readFileSync(auditPath, 'utf8').split(/\r?\n/)) {
      if (!ln.trim()) continue
      let j; try { j = JSON.parse(ln) } catch { continue }
      if (Number(j.t) < since) continue
      counts.lines++
      const k = String(j.k || '')
      if (k === 'inject') counts.inject++
      else if (k === 'auto-extract') counts.autoExtract++
      else if (k === 'promise-trigger') counts.promiseTrigger++
      else if (k === 'auto-probes-shadow') counts.autoProbes++
      else if (k === 'dialog-state') counts.dialogs++
      else if (k === 'source-bar') counts.sourceBar++
      else if (/forget/.test(k)) counts.forget++
      if (/err|fail|block/i.test(k) && !/auto-stop|blocked/.test(k)) counts.errors++
    }
  }
} catch {}
const out = { at: new Date().toISOString(), home, liveCfg, flags, red, shadowOnly, counts, ok: red.length === 0 }
if (asJson) console.log(JSON.stringify(out, null, 2))
else {
  console.log('开关健康 · ' + out.at + ' · liveCfg=' + liveCfg)
  for (const f of flags) console.log(' ' + (f.layer === 'on' ? '✓' : f.layer === 'shadow' ? '◐' : '·') + ' ' + f.key.padEnd(18) + ' ' + f.layer.padEnd(6) + ' (' + f.name + ')')
  console.log('24h: ' + JSON.stringify(counts))
  console.log(red.length ? '红灯：\n' + red.map((x) => '  - ' + x.code + '：' + x.msg).join('\n') : '红灯 0；以为开了其实 shadow：' + shadowOnly.length)
}
process.exitCode = out.ok ? 0 : 1
