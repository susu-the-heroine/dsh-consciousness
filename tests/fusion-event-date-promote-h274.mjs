/** H274（R-P1-06）：高置信 eventDateHint 转正 eventDate——dry-run 只读；apply 备份+锁+原子写+回读；低置信/scheduled/已有跳过；幂等。 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const SCRIPT = join(REPO, 'scripts', 'event-date-promote.mjs')
const NOW = Date.now()
test('H274：dry-run 不动；apply 只转正高置信非 scheduled 卡；保留 born；幂等；有备份', () => {
  const home = mkdtempSync(join(tmpdir(), 'edp-h274-'))
  const root = join(home, '.dsh', 'consciousness'); const sea = join(root, 'seas', 'main'); mkdirSync(sea, { recursive: true })
  const mk = (id, hint, extra = {}) => ({ id, title: '卡' + id, text: '正文' + id, kind: 'fact', born: NOW - id * 86400000, lastSeen: NOW, ...(hint ? { eventDateHint: hint } : {}), ...extra })
  const data = { points: [
    mk(1, { date: '2026-12-01', kind: 'relative', confidence: 0.85, raw: '前天' }),
    mk(2, { date: '2026-12-02', kind: 'scheduled', confidence: 0.9, scheduled: true }),
    mk(3, { date: '2026-12-03', kind: 'relative', confidence: 0.7 }),
    mk(4, null, { eventDate: '2026-11-11' }),
    mk(5, { date: '2026-12-05', kind: 'relative', confidence: 0.85, suspicious: true }),
  ], edges: [] }
  const dp = join(sea, 'data.json'); writeFileSync(dp, JSON.stringify(data), 'utf8')
  const before = readFileSync(dp, 'utf8')
  const env = { ...process.env, HOME: home, USERPROFILE: home, CONSCIOUSNESS_HOME: root }
  for (const k of Object.keys(env)) if (/^(?:C2_|DSH_|CONSERVATION_|CONSCIOUSNESS_)/.test(k) && k !== 'CONSCIOUSNESS_HOME') delete env[k]
  const run = (args) => spawnSync(process.execPath, [SCRIPT, '--home', home, ...args], { cwd: REPO, encoding: 'utf8', env, timeout: 30000 })
  // dry-run
  let r = run(['--json'])
  assert.equal(r.status, 0, r.stdout + r.stderr)
  let j = JSON.parse(r.stdout)
  assert.equal(j.dryRun, true); assert.equal(j.eligible, 1); assert.equal(j.already, 1); assert.equal(j.lowConf, 1); assert.equal(j.blocked, 2)
  assert.equal(readFileSync(dp, 'utf8'), before, 'dry-run 改了 data.json')
  // apply
  r = run(['--apply', '--json'])
  assert.equal(r.status, 0, r.stdout + r.stderr)
  j = JSON.parse(r.stdout)
  assert.equal(j.applied, 1); assert.equal(j.after, 2)
  const d2 = JSON.parse(readFileSync(dp, 'utf8'))
  const by = Object.fromEntries(d2.points.map((p) => [p.id, p]))
  assert.equal(by[1].eventDate, '2026-12-01'); assert.equal(by[1].born, NOW - 86400000, 'born 被改了')
  assert.equal(by[2].eventDate, undefined, 'scheduled 被转正'); assert.equal(by[3].eventDate, undefined, '低置信被转正')
  assert.equal(by[4].eventDate, '2026-11-11'); assert.equal(by[5].eventDate, undefined, 'suspicious 被转正')
  const bks = readdirSync(join(root, 'backups', 'main')).filter((f) => f.startsWith('event-date-promote-'))
  assert.equal(bks.length, 1, '没留备份：' + bks.join(','))
  // 幂等
  r = run(['--apply', '--json'])
  assert.equal(r.status, 0, r.stdout + r.stderr)
  assert.equal(JSON.parse(r.stdout).applied, 0)
})
