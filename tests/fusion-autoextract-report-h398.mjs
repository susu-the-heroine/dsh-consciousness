/** H398（R-P0-05）：autoextract-report 读新根、输出真实 total/newCards/autoIds、24h 缺口告警；只读不改 audit/data。 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve, dirname } from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const SCRIPT = join(REPO, 'scripts', 'autoextract-report.mjs')

function scenario({ withCard }) {
  const base = mkdtempSync(join(tmpdir(), 'h398-'))
  const home = join(base, 'home')
  const root = join(home, '.dsh', 'consciousness', 'seas', 'main')
  mkdirSync(join(root, 'raw'), { recursive: true })
  const now = Date.now()
  const userLine = JSON.stringify({ who: 'user', at: now - 60_000, text: '他今天决定以后每天六点起床跑步，记得记一下。' })
  writeFileSync(join(root, 'raw', '2026-12-30.jsonl'), userLine + '\n', 'utf8')
  const pts = withCard ? [{ id: 42, title: '晨跑', text: '他决定以后每天六点起床跑步。', learnedAt: now - 1000, born: now - 1000, kind: 'fact' }] : []
  writeFileSync(join(root, 'data.json'), JSON.stringify({ points: pts, nextId: withCard ? 43 : 1 }), 'utf8')
  const auditPath = join(home, '.dsh', 'consciousness-audit.log')
  writeFileSync(auditPath, withCard ? JSON.stringify({ t: now - 1000, k: 'auto-extract-write', ok: 1, logs: [{ log: '#42 自动写 晨跑' }] }) + '\n' : '', 'utf8')
  const beforeAudit = readFileSync(auditPath, 'utf8')
  const beforeData = readFileSync(join(root, 'data.json'), 'utf8')
  const r = spawnSync(process.execPath, [SCRIPT, '--json'], {
    cwd: base,
    env: { ...process.env, USERPROFILE: home, HOME: home, C2_TEST_ISOLATED: '1' },
    encoding: 'utf8', timeout: 30000,
  })
  assert.equal(r.status, 0, 'script exit ' + r.status + ': ' + String(r.stderr || '').slice(0, 300))
  const j = JSON.parse(r.stdout)
  assert.equal(readFileSync(auditPath, 'utf8'), beforeAudit, 'audit 被改了')
  assert.equal(readFileSync(join(root, 'data.json'), 'utf8'), beforeData, 'data 被改了')
  return { j, base }
}

test('H398：24h 有 worth 真人、0 新卡 → 告警；读新根不读旧根；不改 audit/data', () => {
  const { j, base } = scenario({ withCard: false })
  try {
    assert.ok(j.dataPath.includes(join('.dsh', 'consciousness', 'seas', 'main')), '没读新根：' + j.dataPath)
    assert.equal(j.daily.worth, 1, 'worth 没数到：' + JSON.stringify(j.daily))
    assert.equal(j.daily.newCards, 0)
    assert.equal(j.daily.alert, true)
    assert.equal(j.daily.level, 'warn')
    assert.match(j.daily.reason, /0 张新卡/)
  } finally { rmSync(base, { recursive: true, force: true }) }
})
test('H398：24h 有 worth 真人且有自动卡 → 不告警，autoIds/newCards 对得上', () => {
  const { j, base } = scenario({ withCard: true })
  try {
    assert.equal(j.main.total, 1)
    assert.equal(j.main.newCards, 1)
    assert.equal(j.main.autoCards, 1)
    assert.deepEqual(j.main.autoIds, [42])
    assert.equal(j.daily.worth, 1)
    assert.equal(j.daily.newCards, 1)
    assert.equal(j.daily.autoCards, 1)
    assert.equal(j.daily.alert, false)
    assert.equal(j.daily.level, 'ok')
  } finally { rmSync(base, { recursive: true, force: true }) }
})
