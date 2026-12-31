/** H281（T-P1-06）：修复 dry-run 清单——分类（清/留/看）、旧链是否落关系；只读不写。 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const SCRIPT = join(REPO, 'scripts', 'review-repair-plan.mjs')
const NOW = Date.now()
test('H281：待复核分 清/留/看；旧链落没落关系如实报；不改数据', () => {
  const home = mkdtempSync(join(tmpdir(), 'rrp-h281-'))
  const sea = join(home, '.dsh', 'consciousness', 'seas', 'main'); mkdirSync(sea, { recursive: true })
  const pts = [
    { id: 12, title: '国家电网', kind: 'taboo', needsReview: true, born: NOW },
    { id: 34, title: '惨案现场', kind: 'fact', needsReview: true, needsReviewWhy: '来源条：这条不对', born: NOW },
    { id: 970, title: '爱发电', kind: 'fact', needsReview: true, partialStaleBy: 971, born: NOW },
    { id: 971, title: '更正', kind: 'fact', born: NOW },
    { id: 16, title: '剪辑底裤', kind: 'fact', needsReview: true, born: NOW },
    { id: 972, title: '真名', kind: 'fact', born: NOW },
    { id: 974, title: '叫苏苏侠', kind: 'fact', born: NOW },
  ]
  const dp = join(sea, 'data.json'); writeFileSync(dp, JSON.stringify({ points: pts, edges: [] }), 'utf8')
  const before = readFileSync(dp, 'utf8')
  const r = spawnSync(process.execPath, [SCRIPT, '--home', home, '--json'], { cwd: REPO, encoding: 'utf8' })
  assert.equal(r.status, 0, r.stderr)
  const j = JSON.parse(r.stdout)
  assert.equal(j.needsReview, 4)
  assert.deepEqual(j.plan, { clear: 1, keep: 2, manual: 1 })
  assert.deepEqual(j.clear.map((x) => x.id), [12])
  assert.deepEqual(j.keep.map((x) => x.id).sort(), [34, 970])
  assert.deepEqual(j.manual.map((x) => x.id), [16])
  const c = Object.fromEntries(j.chain.map((x) => [x.pair, x]))
  assert.equal(c['970→971'].linked, true)
  assert.equal(c['972→974'].linked, false)
  assert.equal(readFileSync(dp, 'utf8'), before, 'dry-run 改了数据')
})
