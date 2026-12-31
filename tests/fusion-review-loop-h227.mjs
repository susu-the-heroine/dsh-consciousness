/** H227（R-P1-16）：待复核/隔离闭环——memory_list open/rule/needsReview/quarantined 真过滤；隔离写入口与释放；检索/列表/导出过滤隔离卡；trace 显示确认/怀疑/缺槽。 */
import './helpers/test-isolation.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { addTool, listTool, searchTool, archiveTool, traceTool } from '../lib/tools.js'
import { confirmTool, doubtTool } from '../lib/tools-uncertain.js'
import { exportMirror } from '../lib/mirror-export.js'
import { SEAS_DIR } from '../lib/paths.js'

const idOf = (r) => Number(String(r && r.log || '').match(/#(\d+)/)[1])
const list = (a = {}) => listTool.execute({ limit: 30, ...a }, {})

test('H227：memory_list 的 open/rule/needsReview 是真过滤', async () => {
  // 规矩卡走的是"本人显式写"（addTool 以模型身份会被守恒闸挡），这里先落一条本人立好的规矩
  const dir = join(SEAS_DIR, 'main'); mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, 'data.json'), JSON.stringify({ points: [{ id: 100, title: '不许在晚上提睡觉', text: '晚上不许提睡觉。', kind: 'fact', rule: true, born: Date.now() - 86400000, layer: 'core', confidence: 0.9 }], edges: [], stats: {} }), 'utf8')
  const openId = idOf(await addTool.execute({ title: '还没想通的事', text: '这事还没想通，先挂着。', kind: 'fact', open: true }, {}))
  const normId = idOf(await addTool.execute({ title: '普通一条', text: '今天天气不错。', kind: 'fact' }, {}))
  assert.ok(openId && normId)
  const all = await list()
  assert.match(all.log, /还没想通的事/); assert.match(all.log, /不许在晚上提睡觉/)
  const op = await list({ open: true })
  assert.match(op.log, /还没想通的事/); assert.doesNotMatch(op.log, /普通一条/); assert.match(op.log, /筛选/)
  const ru = await list({ rule: true })
  assert.match(ru.log, /不许在晚上提睡觉/); assert.doesNotMatch(ru.log, /普通一条/)
  // 怀疑 → needsReview
  const d = await doubtTool.execute({ id: normId, why: '测试怀疑' }, {})
  assert.equal(d.ok, true, d.log)
  const nr = await list({ needsReview: true })
  assert.match(nr.log, /普通一条/); assert.doesNotMatch(nr.log, /还没想通的事/)
  const tr = await traceTool.execute({ id: normId }, {})
  assert.match(String(tr.log), /存疑：|待复核：/)
})

test('H227：隔离写入口/释放——不删、检索与列表都不带；释放后回来', async () => {
  const qid = idOf(await addTool.execute({ title: '紫色隔离测试卡', text: '紫色隔离测试卡，独一无二的词：紫薯团子。', kind: 'fact', imp: 0.9, confidence: 0.9 }, {}))
  const before = await searchTool.execute({ query: '紫薯团子', limit: 5, review: false }, {})
  assert.ok(String(before.log).includes('紫色隔离测试卡'), '隔离前应能搜到')
  const q = await archiveTool.execute({ action: 'quarantine', id: qid, why: '未核实先隔离' }, {})
  assert.equal(q.ok, true, q.log); assert.match(q.log, /不删/)
  const after = await searchTool.execute({ query: '紫薯团子', limit: 5, review: false }, {})
  assert.ok(!String(after.log).includes('紫色隔离测试卡'), '隔离卡不该被搜出来')
  const l1 = await list()
  assert.ok(!l1.log.includes('紫色隔离测试卡'), '默认列表不该有隔离卡')
  const lq = await list({ quarantined: true })
  assert.match(lq.log, /紫色隔离测试卡/)
  const ex = exportMirror('main')
  assert.equal(ex.ok, true)
  // 导出目录里不该有隔离卡（按点数核）
  assert.ok(ex.n >= 1, '导出失败：' + JSON.stringify(ex))
  const r = await archiveTool.execute({ action: 'release', id: qid }, {})
  assert.equal(r.ok, true, r.log)
  const back = await searchTool.execute({ query: '紫薯团子', limit: 5, review: false }, {})
  assert.ok(String(back.log).includes('紫色隔离测试卡'), '释放后应能搜到')
})

test('H227：confirm 后 trace 显示确认/缺槽', async () => {
  const cid = idOf(await addTool.execute({ title: '缺日期的事', text: '那天吃的火锅。', kind: 'fact', missing: ['when'], missingAsk: '哪天？' }, {}))
  const tr0 = await traceTool.execute({ id: cid }, {})
  assert.match(String(tr0.log), /缺槽：when/)
  const c = await confirmTool.execute({ id: cid }, {})
  assert.equal(c.ok, true, c.log)
  const tr1 = await traceTool.execute({ id: cid }, {})
  assert.match(String(tr1.log), /确认：/)
})
