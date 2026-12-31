// H173（C16b 事件日接线）：写入影子挂 eventDateHint（不覆盖 born）；台账 C2_EVENT_DATE=on 才用事件日。
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
const home = mkdtempSync(join(tmpdir(), 'h173-eventdate-'))
process.env.CONSCIOUSNESS_HOME = home
const dataPath = join(home, 'seas', 'main', 'data.json')
const { addTool } = await import('../lib/tools.js')
const { buildAnswerPrefix } = await import('../lib/answer-path.js')

test('H173 写入：C2_EVENT_DATE=shadow 时新卡挂 eventDateHint；off 不挂', async () => {
  process.env.C2_EVENT_DATE = 'shadow'
  const r = await addTool.execute({ title: '签约工作室', text: '2026-12-10 签了工作室合同，金额 100 万。', kind: 'fact', sea: 'main' }, {})
  assert.equal(r.ok, true, JSON.stringify(r).slice(0, 150))
  let d = JSON.parse(readFileSync(dataPath, 'utf8'))
  const p1 = d.points.find((x) => x.title === '签约工作室')
  assert.equal(p1.eventDateHint.date, '2026-12-10')
  assert.equal(p1.eventDateHint.kind, 'explicit')
  assert.equal(p1.eventDate, undefined, '只挂 hint，不写 eventDate 定论')
  assert.ok(Number(p1.born) > 0, 'born 记录日仍在')
  delete process.env.C2_EVENT_DATE
  const r2 = await addTool.execute({ title: '买咖啡', text: '2026-12-11 买了杯咖啡。', kind: 'fact', sea: 'main' }, {})
  assert.equal(r2.ok, true)
  d = JSON.parse(readFileSync(dataPath, 'utf8'))
  const p2 = d.points.find((x) => x.title === '买咖啡')
  assert.equal(p2.eventDateHint, undefined, 'off 不挂')
})

test('H173 台账：off 用记录日；on 且置信≥0.8 用事件日；出生日不丢', () => {
  const born = Date.UTC(2026, 11, 28, 4, 0, 0)
  const cards = [
    { id: 1, title: '签约工作室', text: '签约当天签了合同。', kind: 'fact', born, eventDateHint: { date: '2026-12-10', kind: 'explicit', confidence: 0.85 } },
    { id: 2, title: '低置信卡', text: '大概 12 月某天。', kind: 'fact', born: Date.UTC(2026, 10, 1, 4, 0, 0), eventDateHint: { date: '2026-12-01', kind: 'relative', confidence: 0.6 } },
  ]
  delete process.env.C2_EVENT_DATE
  const off = buildAnswerPrefix({ query: '签约工作室是哪天签的？', probes: [], cards, topCards: cards, today: '2026-12-30' })
  assert.ok(off.text.includes('2026-12-28'), 'off 用 born 记录日')
  assert.equal(off.text.includes('2026-12-10'), false)
  process.env.C2_EVENT_DATE = 'on'
  const on = buildAnswerPrefix({ query: '签约工作室是哪天签的？', probes: [], cards, topCards: cards, today: '2026-12-30' })
  assert.ok(on.text.includes('2026-12-10'), 'on 用事件日')
  assert.equal(/\[s1\|2026-12-28\|/.test(on.text), false, '台账方括号日期不再用记录日')
  assert.equal(/\[s1\|2026-12-10\|/.test(on.text), true, '台账方括号日期用事件日')
  assert.ok(on.text.includes('（记于 2026-12-28）'), '三时钟：行尾保留记于（记录日 12-28）')
  assert.equal(on.text.includes('说明：方括号里是事件日'), true)
  assert.equal(on.text.includes('2026-12-01'), false, '低置信 hint 不采用')
  delete process.env.C2_EVENT_DATE
})
