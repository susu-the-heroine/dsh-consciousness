/** H439（R-P2-12）：判分校准报表——40 searchlog + 20 判分；按答法分桶 n/命中率/Wilson/coverage；n<30 明说；报表只读。 */
import './helpers/test-isolation.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { logSearch, judgeSearch, calibrationReport } from '../lib/searchlog.js'

test('H439：40 搜索 + 20 判分 → 分桶 n/命中率/Wilson/coverage；小样本明说', () => {
  mkdirSync(join(homedir(), '.dsh'), { recursive: true })
  const aps = ['direct', 'hedge', 'two', 'hold']
  const ids = []
  for (let i = 0; i < 40; i++) {
    const id = logSearch({
      sea: 'main', query: '校准问题 ' + i, limit: 10,
      results: [{ id: 100 + i, title: 't', score: 0.9 - i * 0.01, rel: 0 }],
      ap: aps[i % aps.length], apWhy: 'test', pair: [],
    })
    assert.ok(id, 'logSearch 没返回 id')
    ids.push(id)
  }
  for (let i = 0; i < 20; i++) {
    const ok = judgeSearch({ logId: ids[i], verdict: i < 12 ? 'hit' : (i < 16 ? 'miss' : 'wrong'), expectId: 100 + i, note: 'test' })
    assert.equal(ok, true, 'judgeSearch 失败 ' + i)
  }
  const r = calibrationReport()
  assert.equal(r.searches, 40, 'searchlog 数不对：' + r.searches)
  assert.equal(r.judges, 20, 'judge 数不对：' + r.judges)
  assert.ok(Array.isArray(r.buckets) && r.buckets.length === 4, '没按 4 个答法分桶：' + JSON.stringify(r.buckets))
  const sum = r.buckets.reduce((s, b) => s + b.n, 0)
  assert.equal(sum, 20, '桶 n 合计不对：' + sum)
  for (const b of r.buckets) {
    assert.ok(b.n === 5, '每桶应 5 条判分：' + JSON.stringify(b))
    assert.ok(Array.isArray(b.wilson95) && b.wilson95.length === 2, 'Wilson 区间缺：' + JSON.stringify(b))
    assert.equal(b.coverage, 0.5, '覆盖率应为 5/10：' + b.coverage)
    assert.equal(b.small, true, 'n<30 应标 small')
  }
  assert.equal(r.smallBuckets, 4)
  assert.ok(/n<30/.test(r.bucketNote), '小样本没明说：' + r.bucketNote)
  assert.equal(r.ready, true)
  assert.equal(r.overlap, false, '这组造数应分得开')
  assert.ok(r.suggest >= 0.12, '分得开时应给门槛建议：' + r.suggest)
})
