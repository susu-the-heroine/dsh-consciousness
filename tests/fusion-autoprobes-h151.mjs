// H151（C15a 本地自动 probes shadow）：锚点/缺口/触发；off 零改动、shadow 只审计模拟、on 才用。
import test from 'node:test'
import assert from 'node:assert/strict'
const { generateAutoProbes, gapInfo, isFactQuestion, isAutoSkip } = await import('../lib/auto-probes.js')
const { buildAnswerPrefix } = await import('../lib/answer-path.js')
const T = Date.UTC(2026, 11, 1)
const mk = (id, title, text, entities = []) => ({ id, title, text, born: T, entities })
const cards = [
  mk(1, '工作台', '平时剪视频用剪映，也写文案，桌面收拾得很干净。', ['剪映']),
  mk(2, '睡眠', '他那段时间总熬夜，第二天补觉到中午。'),
  mk(201, 'GMod 测试版', '2016年 GMod 发布了测试版，后来进了创意工坊，玩的人越来越多。', ['GMod']),
]
const topCards = [cards[0], cards[1]]

test('H151 触发：事实问句 + 锚点不在 top10 + 非 top 卡有命中 → gap=true 才触发', () => {
  assert.equal(isFactQuestion('GMod 是什么时候发布的？'), true)
  assert.equal(isAutoSkip('嗯'), true)
  assert.equal(isFactQuestion('今天天气不错'), false)
  const gi = gapInfo({ query: 'GMod 是什么时候发布的？', cards, topCards })
  assert.equal(gi.gap, true)
  assert.ok(gi.anchorsMissingTop.includes('GMod'))
  assert.ok(gi.nonTopHitIds.includes(201))
  const g = generateAutoProbes({ query: 'GMod 是什么时候发布的？', cards, topCards })
  assert.equal(g.trigger, true)
  assert.ok(g.probes.some((p) => p.text === 'GMod'))
  const idle = generateAutoProbes({ query: '剪映好用吗？', cards, topCards })
  assert.equal(idle.gap, false, '锚点在 top10 里就不算缺口')
  assert.equal(idle.trigger, false)
  const small = generateAutoProbes({ query: '嗯', cards, topCards })
  assert.equal(small.trigger, false)
})

test('H151 接线：C2_AUTO_PROBES off 零改动；shadow 只审计模拟；on 真用本地 probes', () => {
  const q = 'GMod 是什么时候发布的？'
  delete process.env.C2_AUTO_PROBES
  const off = buildAnswerPrefix({ query: q, probes: [], cards, topCards, today: '2026-12-02' })
  assert.equal(off.audit.autoProbes, null, 'off 不产生 autoProbes 审计')
  process.env.C2_AUTO_PROBES = 'shadow'
  const sh = buildAnswerPrefix({ query: q, probes: [], cards, topCards, today: '2026-12-02' })
  assert.equal(sh.audit.autoProbes.mode, 'shadow')
  assert.equal(sh.audit.autoProbes.trigger, true)
  assert.equal(sh.audit.autoProbes.used, false, 'shadow 不改实际计划')
  assert.equal(sh.audit.autoProbes.probes[0].t, 'GMod')
  assert.equal(sh.audit.autoProbes.gap, true)
  assert.ok(sh.audit.autoProbes.would && sh.audit.autoProbes.would.blocks >= 1, 'shadow 给模拟结果')
  process.env.C2_AUTO_PROBES = 'on'
  const on = buildAnswerPrefix({ query: q, probes: [], cards, topCards, today: '2026-12-02' })
  assert.equal(on.audit.autoProbes.mode, 'on')
  assert.equal(on.audit.autoProbes.used, true)
  assert.ok(on.text.includes('创意工坊') || on.audit.picked.some((p) => p.s === 201), 'on 应把非 top 卡 201 选进来')
  // 有 host probes 时自动不抢（自动路径只补空）
  const host = buildAnswerPrefix({ query: q, probes: ['创意工坊'], cards, topCards, today: '2026-12-02' })
  assert.equal(host.audit.autoProbes, null, '有 host probes 时 C15 不接管')
  delete process.env.C2_AUTO_PROBES
})
