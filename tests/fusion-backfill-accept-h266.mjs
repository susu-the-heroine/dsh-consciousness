/** H266（R-P1-18）：回填验收脚本——数 67/分组/标签/外事卡/抽问检索在临时副本跑；live 数据逐字不动。 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const SCRIPT = join(REPO, 'scripts', 'backfill-accept.mjs')
const NOW = Date.now()
test('H266：回填验收给出数量/分组/标签/命中；不写 live', () => {
  const home = mkdtempSync(join(tmpdir(), 'bf-acc-h266-'))
  const root = join(home, '.dsh', 'consciousness'); const sea = join(root, 'seas', 'main')
  mkdirSync(join(sea, 'raw'), { recursive: true })
  const mk = (id, title, runId, extra = {}) => ({ id, title, text: title + ' 的正文。', kind: 'fact', born: NOW - (100 - id) * 86400000, lastSeen: NOW, confidence: 0.85, sourceClass: 'external_event', provenance: { mode: 'user' }, evidenceRef: { file: 'raw/2026-12-20.jsonl', line: id }, backfill: { runId, generator: 'backfill-v1', manifestId: 'C' + id, sourceNote: '选句 ' + id }, ...extra })
  const pts = [mk(1, '融资条款口径 100 万 15%', 'bf-test-a'), mk(2, '路演邀约 12月29日 8分钟', 'bf-test-b'), mk(3, '3B 天花板 评测口径', 'bf-test-b'), { id: 9, title: '普通卡', text: '普通。', kind: 'fact', born: NOW, lastSeen: NOW }]
  writeFileSync(join(sea, 'data.json'), JSON.stringify({ points: pts, edges: [] }), 'utf8')
  const before = createHash('sha256').update(readFileSync(join(sea, 'data.json'))).digest('hex')
  const r = spawnSync(process.execPath, [SCRIPT, '--home', home, '--queries', '3', '--json'], { cwd: REPO, encoding: 'utf8', timeout: 60000 })
  assert.equal(r.status, 0, '应 0：' + r.stdout.slice(0, 300) + r.stderr.slice(0, 200))
  const j = JSON.parse(r.stdout)
  assert.equal(j.backfill.count, 3)
  assert.deepEqual(j.backfill.runs, { 'bf-test-a': 1, 'bf-test-b': 2 })
  assert.equal(j.queries.length, 3)
  assert.equal(j.summary.fail, 0)
  // 只读：live 副本数据没被改
  const after = createHash('sha256').update(readFileSync(join(sea, 'data.json'))).digest('hex')
  assert.equal(after, before, '回填验收写了 live 数据')
})
