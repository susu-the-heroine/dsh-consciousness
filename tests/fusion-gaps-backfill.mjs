/**
 * R-P0-03 收口（2026-12-31）：旧卡缺槽回填——给 bornEstimated 且正文无日期的旧事件卡补 when 坑。
 * 走 scripts/backfill-gaps.mjs（withSea：锁→备份→原子写→校验）；补完当前链能反问、答日期清坑。
 */
import './helpers/test-isolation.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, writeFileSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'
import { HOME, SEAS_DIR } from '../lib/paths.js'
import { readSea } from '../lib/store.js'
import { searchTool, dateTool } from '../lib/tools.js'

const SCRIPT = join(process.cwd(), 'scripts', 'backfill-gaps.mjs')

test('R-P0-03：旧卡补 when 坑 → 当前链反问 → 答日期清坑；非目标卡逐字不变', async () => {
  const sd = join(SEAS_DIR, 'main'); mkdirSync(join(sd, 'raw'), { recursive: true })
  const NOW = Date.now()
  const pts = [
    { id: 36, title: '即梦2.5的惊天惨案（绝不打赌！）', text: '那天，即梦2.5刚发布，我信誓旦旦地跟你打赌，结果被你一段变脸视频打脸。', kind: 'feeling', layer: 'relation', born: NOW - 30 * 86400000, bornEstimated: true, lastSeen: NOW, imp: 0.8, confidence: 0.8, entities: ['即梦'] },
    { id: 50, title: '写清日期的旧卡', text: '2026年11月3日晚上，他跟我说了这件事。', kind: 'feeling', layer: 'relation', born: NOW - 10 * 86400000, bornEstimated: true, lastSeen: NOW, imp: 0.9, confidence: 0.8 },
    { id: 60, title: '有真日期的卡', text: '没有写日期的正文内容。', kind: 'feeling', layer: 'relation', born: NOW - 5 * 86400000, bornEstimated: false, lastSeen: NOW, imp: 0.9, confidence: 0.8 },
  ]
  writeFileSync(join(sd, 'data.json'), JSON.stringify({ points: pts, edges: [], stats: {} }), 'utf8')
  const before = JSON.parse(readFileSync(join(sd, 'data.json'), 'utf8'))

  const r = spawnSync(process.execPath, [SCRIPT, '--sea', 'main', '--ids', '36,50,60', '--apply'], {
    env: { ...process.env, USERPROFILE: HOME, HOME }, encoding: 'utf8', timeout: 60000,
  })
  assert.equal(r.status, 0, '回填脚本失败：' + (r.stderr || r.stdout || '').slice(0, 500))
  const _out = String(r.stdout || '')
  const rep = JSON.parse(_out.slice(_out.indexOf('{')))
  assert.equal(rep.written, true)
  assert.deepEqual(rep.targets.map((t) => t.id), [36], '只该补 #36：' + JSON.stringify(rep))
  assert.ok(rep.backup.length >= 1, '没有备份：' + JSON.stringify(rep.backup))
  assert.deepEqual(rep.verifyErrs, [], '校验有错：' + JSON.stringify(rep.verifyErrs))

  const after = readSea('main')
  const c36 = after.points.find((p) => p.id === 36)
  assert.ok(Array.isArray(c36.gaps) && c36.gaps[0].slot === 'when', '#36 没落 when 坑：' + JSON.stringify(c36.gaps))
  assert.equal(c36.gaps[0].hint, '这条是哪天的事？')
  const c50 = after.points.find((p) => p.id === 50)
  assert.ok(!c50.gaps || !c50.gaps.length, '#50 正文有日期，不该被补坑')
  const c60 = after.points.find((p) => p.id === 60)
  assert.ok(!c60.gaps || !c60.gaps.length, '#60 有真日期，不该被补坑')
  // 非目标卡逐字不变
  for (const id of [50, 60]) {
    const b = before.points.find((p) => p.id === id)
    const a = after.points.find((p) => p.id === id)
    assert.deepEqual(a, b, '#' + id + ' 被改了')
  }

  // 当前链：问日期 → 反问一句
  const s1 = await searchTool.execute({ query: '即梦2.5打赌那次是什么时候？' }, {})
  assert.equal(s1.ap, 'ask', '缺槽时 memory_search 应反问：ap=' + s1.ap + '；' + String(s1.log || '').slice(-160))
  assert.match(String(s1.log || ''), /先问一句|这条是哪天的事/)

  // 答日期 → 清 when 坑 → 不再反问
  const d = await dateTool.execute({ id: 36, when: '2026-11-01' }, {})
  assert.equal(d.ok, true, d.log)
  assert.match(d.log, /清了缺槽 when/)
  const c36b = readSea('main').points.find((p) => p.id === 36)
  assert.ok(!c36b.gaps || !c36b.gaps.length, '答完日期还留着 when 坑')
  const s2 = await searchTool.execute({ query: '即梦2.5打赌那次是什么时候？' }, {})
  assert.notEqual(s2.ap, 'ask', '答完日期还继续问：' + s2.ap)
})
