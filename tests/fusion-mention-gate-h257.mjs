/** H257（T-P1-10）：主动提起分寸——敏感/停提/7 天内不主动；注入每轮最多 1 条；敏感旧念头不冒。 */
import './helpers/test-isolation.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { SEAS_DIR } from '../lib/paths.js'
import { readHeart, writeHeart } from '../lib/mood.js'
import { canActivelyMention, isActiveSensitive, markActivelyMentioned, MENTION_COOLDOWN_MS } from '../lib/mention-gate.js'
import { mountAutoInject } from '../lib/inject.js'

const NOW = Date.now()
test('H257：敏感/停提/冷却过不了主动提闸；注入每轮只冒 1 条且敏感旧念头不冒', () => {
  const health = { id: 2, title: '他住院做手术', text: '他去年住院做了手术。', kind: 'fact' }
  const money = { id: 3, title: '他工资', text: '他月薪 3 万，存款 50 万。', kind: 'fact' }
  const normal = { id: 1, title: '他爱打游戏', text: '他爱打游戏，周末能打一整天。', kind: 'fact' }
  assert.equal(isActiveSensitive(health), true, '健康卡没判敏感')
  assert.equal(isActiveSensitive(money), true, '钱卡没判敏感')
  assert.equal(isActiveSensitive(normal), false, '普通卡被误判敏感')
  assert.equal(canActivelyMention(health), false)
  assert.equal(canActivelyMention(money), false)
  assert.equal(canActivelyMention(normal), true)
  assert.equal(canActivelyMention({ ...normal, id: 9 }, { muted: new Set([9]) }), false, '停提卡还能主动提')
  const cooled = { ...normal, id: 10, activeMentionAt: NOW - 1000 }
  assert.equal(canActivelyMention(cooled, { now: NOW }), false, '刚提过的又冒')
  assert.equal(canActivelyMention({ ...normal, id: 11, activeMentionAt: NOW - MENTION_COOLDOWN_MS - 1000 }, { now: NOW }), true, '7 天前的应可再提')
  assert.equal(canActivelyMention({ ...normal, id: 12, activeMentionAt: NOW - MENTION_COOLDOWN_MS + 1000 }, { now: NOW }), false, '7 天内不该再提')
  markActivelyMentioned(cooled, NOW)
  assert.equal(cooled.activeMentionAt, NOW)

  const sd = join(SEAS_DIR, 'main'); mkdirSync(join(sd, 'raw'), { recursive: true })
  writeFileSync(join(sd, 'data.json'), JSON.stringify({ points: [
    { id: 1, title: '他爱打游戏', text: '他爱打游戏，周末能打一整天。', kind: 'fact', born: NOW - 86400000, lastSeen: NOW, layer: 'experience', confidence: 0.85 },
    { id: 2, title: '他住院做手术', text: '他去年住院做了手术。', kind: 'fact', born: NOW - 86400000, lastSeen: NOW, layer: 'experience', confidence: 0.85 },
    { id: 3, title: '他喜欢吃火锅', text: '他喜欢吃火锅。', kind: 'fact', born: NOW - 86400000, lastSeen: NOW, layer: 'experience', confidence: 0.85 },
  ], edges: [], stats: {} }), 'utf8')
  const h = readHeart('main') || {}
  h.thoughts = [
    { id: 2, title: '他住院做手术', days: 1, at: NOW - 60000, tier: 'warm', e: 80 },
    { id: 1, title: '他爱打游戏', days: 1, at: NOW - 60000, tier: 'warm', e: 80 },
    { id: 3, title: '他喜欢吃火锅', days: 1, at: NOW - 60000, tier: 'warm', e: 80 },
  ]
  h.lastThought = { id: 2, title: '他住院做手术', at: NOW - 60000 }
  writeHeart(h, { sea: 'main' })
  mountAutoInject({ on() {}, get() { return null } })
  const inj = String(globalThis.__dshInjectBuild('s257', '今天好累啊') || '')
  assert.ok(!inj.includes('他住院做手术'), '敏感健康卡被主动冒出来：' + inj.slice(0, 300))
  assert.ok(!inj.includes('他喜欢吃火锅'), '每轮应只冒 1 条（第二张普通卡也冒了）')
  const n = (inj.match(/他爱打游戏/g) || []).length
  assert.ok(n >= 1, '安全卡没冒出来')
  assert.ok(!inj.includes('【她最近想起过】'), '已有"刚才忽然想起"时不该再带最近清单')
})
