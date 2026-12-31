#!/usr/bin/env node
/**
 * 识海脱敏诊断包（P0 #11）
 * 只读：版本/平台/海数量/点数/规则/承诺/证据覆盖/审计事件计数/自动写心跳；
 * 不输出 raw 原话、不输出密钥、不输出用户名路径（HOME 统一替换成 <HOME>）。
 *
 * 用法：node scripts/diagnose.mjs [--out 文件]
 */
import { readFileSync, existsSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { HOME, SEAS_DIR, AUDIT_FILE } from '../lib/paths.js'

const outArg = process.argv.indexOf('--out')
const outFile = outArg >= 0 ? process.argv[outArg + 1] : ''
const redact = (s) => String(s || '').split(HOME).join('<HOME>')
const readJson = (p) => { try { return JSON.parse(readFileSync(p, 'utf8').replace(/^\uFEFF/, '')) } catch { return null } }

const diag = {
  at: new Date().toISOString(),
  platform: process.platform + '-' + process.arch,
  node: process.version,
  version: (readJson(join(process.cwd(), 'package.json')) || {}).version || '',
  home: '<HOME>',
  seas: [],
  audit: {},
  heartbeat: null,
}

try {
  const names = existsSync(SEAS_DIR) ? readdirSync(SEAS_DIR, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name) : []
  for (const sea of names) {
    const d = readJson(join(SEAS_DIR, sea, 'data.json'))
    if (!d) { diag.seas.push({ sea, broken: true }); continue }
    const pts = Array.isArray(d.points) ? d.points : []
    const alive = pts.filter((p) => p && !p.dead && !p.archived)
    const rule = alive.filter((p) => p.rule === true).length
    const promise = alive.filter((p) => p.kind === 'promise' || p.promiseWhat).length
    const ev = alive.filter((p) => p.evidenceRef && p.evidenceRef.file).length
    const auto = alive.filter((p) => p.auto === true).length
    const ne = alive.filter((p) => p.needsReview).length
    diag.seas.push({ sea, points: pts.length, alive: alive.length, rule, promise, evidence: ev, auto, needsReview: ne, superseded: alive.filter((p) => p.supersededBy).length })
  }
} catch (e) { diag.seasError = redact(e && e.message) }

try {
  const ap = AUDIT_FILE
  if (existsSync(ap)) {
    const tail = readFileSync(ap, 'utf8').trim().split(/\r?\n/).slice(-400)
    const types = {}
    for (const ln of tail) {
      try { const j = JSON.parse(ln); const t = String(j.k || j.kind || j.type || 'unknown'); types[t] = (types[t] || 0) + 1 } catch {}
    }
    diag.audit = { lines: tail.length, types }
  }
} catch (e) { diag.auditError = redact(e && e.message) }

try {
  const hb = readJson(join(HOME, '.dsh', 'autoextract-heartbeat.json'))
  if (hb) diag.heartbeat = { at: hb.at, err: redact(hb.err || '') }
} catch {}

const text = JSON.stringify(diag, null, 2)
if (outFile) writeFileSync(outFile, text, 'utf8')
console.log(text)
