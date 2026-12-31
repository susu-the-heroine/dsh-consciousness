/** H254（R-P1-17）：沉淀候选「写成认识」——面板列够格候选、按钮落一条我推的认识（必填 falsifier）；缺 falsifier 拒绝。 */
import './helpers/test-isolation.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, writeFileSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { HOME } from '../lib/paths.js'
import { reviewList, panelCardAction } from '../lib/fusion-panel.js'
import { activeInsights } from '../lib/insight.js'

const ROOT = join(HOME, '.dsh', 'consciousness')
const D1 = Date.UTC(2026, 11, 1, 10), D2 = Date.UTC(2026, 11, 5, 10), D3 = Date.UTC(2026, 11, 9, 10)
test('H254：够格候选列出来；写成认识要写 falsifier；落库后 activeInsights 看得到', async () => {
  const sea = join(ROOT, 'seas', 'main'); mkdirSync(sea, { recursive: true })
  const pts = [1, 2, 3].map((n, i) => ({
    id: n, title: '熬夜写代码 ' + n, text: '他熬夜写代码到很晚，第二天照样起。', kind: 'fact',
    born: [D1, D2, D3][i], lastSeen: [D1, D2, D3][i], layer: 'experience', confidence: 0.85, imp: 0.6,
    entities: ['熬夜'], category: ['生活'], evidenceRef: { file: 'raw-2026-12-0' + (i + 1) + '.jsonl', line: i + 1, quote: '熬夜写代码' },
  }))
  writeFileSync(join(sea, 'data.json'), JSON.stringify({ points: pts, edges: [], stats: {} }), 'utf8')
  const r = await reviewList(ROOT, { sea: 'main' })
  assert.ok(r.candidates.promotable >= 1, '候选没够格：' + JSON.stringify(r.candidates))
  assert.ok(r.candidateList.length >= 1, 'candidateList 没列出来')
  const c = r.candidateList[0]
  assert.ok(c.evidenceIds.length >= 2, '候选没带证据 id：' + JSON.stringify(c))
  // 缺 falsifier：拒绝
  const bad = await panelCardAction(ROOT, { sea: 'main', action: 'propose-insight', claim: '他习惯熬夜写代码', evidenceIds: c.evidenceIds })
  assert.equal(bad.ok, false); assert.match(bad.error, /falsifier|怎么算错/)
  // 正常落库
  const ok = await panelCardAction(ROOT, { sea: 'main', action: 'propose-insight', claim: '他习惯熬夜写代码，但第二天有正事会收着', falsifier: '如果连续一周他十点前睡，这条就不成立', evidenceIds: c.evidenceIds })
  assert.equal(ok.ok, true, JSON.stringify(ok))
  assert.ok(ok.id > 0)
  const d = JSON.parse(readFileSync(join(sea, 'data.json'), 'utf8'))
  const ins = d.points.find((p) => Number(p.id) === ok.id)
  assert.ok(ins, '认识没落库')
  assert.equal(ins.kind, 'insight'); assert.equal(ins.layer, 'sediment'); assert.equal(ins.status, 'proposed')
  assert.match(ins.falsifier, /连续一周/); assert.deepEqual(ins.evidenceIds, c.evidenceIds)
  const act = activeInsights(d.points, 8)
  assert.ok(act.some((x) => Number(x.id) === ok.id), 'activeInsights 看不到新认识')
})
