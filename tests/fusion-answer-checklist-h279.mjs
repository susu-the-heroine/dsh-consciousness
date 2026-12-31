/** H279（T-P1-08）：列表/计数题必答清单——逐项列齐、别只报单一总数、缺项标缺；非列表题不塞。 */
import './helpers/test-isolation.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { SEAS_DIR } from '../lib/paths.js'
import { buildChecklist, extractItems, countAnchor } from '../lib/answer-checklist.js'
import { mountAutoInject } from '../lib/inject.js'

const NOW = Date.now()
test('H279：列表逐项齐/计数锚点/缺项标缺；注入带必答清单；非列表题不塞', () => {
  const cards = [
    { id: 1, title: '吃的', text: '他喜欢吃火锅、烧烤、日料。', born: NOW, lastSeen: NOW },
    { id: 2, title: '城市', text: '他去了 3 个城市：济南、青岛、烟台。', born: NOW, lastSeen: NOW },
    { id: 3, title: '旧偏好', text: '他以前喜欢吃川菜。', supersededBy: 1 },
  ]
  const a = buildChecklist({ query: '他喜欢吃什么', cards })
  assert.ok(a, '没出清单'); assert.equal(a.need, 'list'); assert.equal(a.missing, false)
  for (const x of ['火锅', '烧烤', '日料']) assert.ok(a.items.includes(x), '漏项 ' + x + '：' + JSON.stringify(a.items))
  assert.ok(!a.items.includes('川菜'), '旧改口卡被列进来了：' + JSON.stringify(a.items))
  assert.match(a.line, /逐项列齐|逐项：/)
  assert.match(a.line, /别只报一个总数/.source ? /别只报一个总数|别只报单一总数/ : /别只报/)

  const c = buildChecklist({ query: '他去了几个城市', cards })
  assert.ok(c); assert.equal(c.need, 'count'); assert.equal(c.count, 3); assert.equal(c.anchor, 3)
  for (const x of ['济南', '青岛', '烟台']) assert.ok(c.items.includes(x), '漏项 ' + x + '：' + JSON.stringify(c.items))
  assert.match(c.line, /总数 3/); assert.match(c.line, /逐项：/)
  // H284（独立复核 #1）：别张卡的项不串进来；否定句不抽；待复核卡不抽
  assert.ok(!a.items.some((x) => ['济南', '青岛', '烟台'].includes(x)), '食物题串进城市项：' + JSON.stringify(a.items))
  assert.ok(!c.items.some((x) => ['火锅', '烧烤', '日料'].includes(x)), '城市题串进食物项：' + JSON.stringify(c.items))
  const neg = buildChecklist({ query: '他喜欢吃什么', cards: [{ id: 7, title: '忌口', text: '他不喜欢吃火锅、烧烤、日料。', born: NOW, lastSeen: NOW }] })
  assert.equal(neg.items.length, 0, '否定句被抽成喜欢：' + JSON.stringify(neg.items))
  const nr = buildChecklist({ query: '他喜欢吃什么', cards: [{ id: 8, title: '待复核', text: '他喜欢吃火锅、烧烤、日料。', born: NOW, lastSeen: NOW, needsReview: true }] })
  assert.equal(nr.items.length, 0, '待复核卡被抽：' + JSON.stringify(nr.items))
  // H286：只沾一个“吃”字的无关卡不能算同题（live 回放教训）
  const off = buildChecklist({ query: '他喜欢吃什么', cards: [{ id: 9, title: '训练', text: '他每天训练，吃很多水煮菜、鸡胸肉。', born: NOW, lastSeen: NOW }] })
  assert.equal(off.items.length, 0, '单字沾边卡被当同题：' + JSON.stringify(off.items))

  const m = buildChecklist({ query: '他喜欢喝什么', cards: [] })
  assert.ok(m); assert.equal(m.missing, true); assert.match(m.line, /缺项|没记到/)
  assert.equal(buildChecklist({ query: '今天怎么样', cards }), null)

  // 注入接线
  const sd = join(SEAS_DIR, 'main'); mkdirSync(join(sd, 'raw'), { recursive: true })
  writeFileSync(join(sd, 'data.json'), JSON.stringify({ points: cards.map((p) => ({ ...p, kind: 'fact', layer: 'experience', confidence: 0.85 })), edges: [], stats: {} }), 'utf8')
  mountAutoInject({ on() {}, get() { return null } })
  const inj = String(globalThis.__dshInjectBuild('s279', '他喜欢吃什么') || '')
  assert.match(inj, /【必答清单】/, '注入没带必答清单')
  assert.match(inj, /火锅 \/ 烧烤 \/ 日料/, '清单没列全：' + inj.slice(-600))
  const inj2 = String(globalThis.__dshInjectBuild('s279', '今天天气怎么样') || '')
  assert.ok(!inj2.includes('【必答清单】'), '非列表题塞了清单')
})
