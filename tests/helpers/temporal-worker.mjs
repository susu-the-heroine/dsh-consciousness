#!/usr/bin/env node
/**
 * E2 时态测试子进程（由 tests/fusion-temporal.mjs 拉起；env 已由父进程指到临时 HOME/root）。
 * 模式：search / write / inject
 */
import assert from 'node:assert/strict'

const MODE = String(process.env.FT_MODE || '')
const NOW = Number(process.env.C2_TEMPORAL_NOW) || new Date(2026, 11, 28, 20, 0, 0).getTime()
const SEA = process.env.FT_SEA || 'temporal-eval'

async function searchMode() {
  const { searchTool } = await import('../../lib/tools.js')
  const qs = [
    ['12月20日他住哪', 9001],
    ['12月22日他住哪', 9002],
    ['12月21日之前他住哪', 9001],
    ['12月21日之后他住哪', 9002],
    ['现在他住哪', 9002],
    ['当时他住哪', 9001],
    ['上周他住哪', 9002],
    ['上个月他住哪', 9001],
    ['11月20日他手机号是什么', 9011],
    ['当时他体重是多少斤', 9031],
    ['12月1日他在西岸泳馆吗', null],
    ['2019年他住在青石巷吗', null],
  ]
  const out = []
  for (const [q, expect] of qs) {
    const r = await searchTool.execute({ query: q, sea: SEA, limit: 5, review: false }, { sea: SEA })
    const log = String((r && r.log) || '')
    const ids = [...log.matchAll(/· #(\d+)/g)].map((m) => Number(m[1]))
    out.push({ q, expect, top1: ids[0] || 0, ids: ids.slice(0, 5), empty: ids.length === 0, oldFlag: /旧值|已由|接替|失效/.test(log), ap: r.ap || '', apWhy: r.apWhy || '', log: log.slice(0, 700) })
  }
  // 显式 from/to / asOf 参数
  const argsTests = []
  for (const [label, args, expect] of [
    ['from/to=12-20', { query: '他住哪', from: '2026-12-20', to: '2026-12-20' }, 9001],
    ['from/to=12-22', { query: '他住哪', from: '2026-12-22', to: '2026-12-22' }, 9002],
    ['asOf=12-22', { query: '他住哪', asOf: '2026-12-22' }, 9002],
    ['asOf 旧写法 11-10', { query: '他手机号是什么', asOf: '11-10' }, 9011],
  ]) {
    const r = await searchTool.execute({ ...args, sea: SEA, limit: 5, review: false }, { sea: SEA })
    const log = String((r && r.log) || '')
    const ids = [...log.matchAll(/· #(\d+)/g)].map((m) => Number(m[1]))
    argsTests.push({ label, expect, top1: ids[0] || 0, ids: ids.slice(0, 5), empty: ids.length === 0, log: log.slice(0, 500) })
  }
  console.log(JSON.stringify({ mode: process.env.C2_TEMPORAL, out, argsTests }))
  process.exit(0)
}

async function writeMode() {
  const { addTool, dateTool } = await import('../../lib/tools.js')
  const { annotateTool } = await import('../../lib/tools-evolve.js')
  const { readSea } = await import('../../lib/store.js')
  const sea = SEA
  const d = readSea(sea)
  assert.ok(d && Array.isArray(d.points), '写测试海没建起来')
  const before = Object.fromEntries(d.points.map((p) => [p.id, { title: p.title, text: p.text }]))
  // 1) factKey 自动改口
  const r1 = await addTool.execute({ title: '他搬到青岛', text: '2026年12月1日起，他搬到青岛了。', kind: 'fact', factKey: 'he.city', sea, force: true }, { sea })
  assert.ok(r1 && r1.ok, 'factKey 写入失败：' + JSON.stringify(r1))
  let d1 = readSea(sea)
  const oldCity = d1.points.find((p) => p.id === 1)
  const np1 = d1.points.find((p) => String(p.title) === '他搬到青岛')
  assert.ok(np1, '新卡没落盘')
  assert.equal(oldCity.validUntil, np1.validFrom, '旧卡 validUntil 应等于新卡 validFrom（事在时间）')
  assert.equal(oldCity.supersededBy, np1.id, '旧卡没挂 supersededBy')
  assert.equal(np1.validFrom, np1.born, '新卡 validFrom 应等于 born')
  assert.ok(Number(np1.recordedAt) > 0 && np1.recordedAt === np1.learnedAt, '新卡 recordedAt 应等于 learnedAt')
  assert.ok(Number(oldCity.validUntil) <= Date.now() + 5, 'validUntil 不应在未来')
  assert.equal(oldCity.title + '|' + oldCity.text, before[1].title + '|' + before[1].text, '旧卡正文被改了')
  // 2) 显式 supersedes
  const r2 = await addTool.execute({ title: '新说法', text: '新说法原文 XYZ。', kind: 'fact', supersedes: [2], sea, force: true }, { sea })
  assert.ok(r2 && r2.ok, '显式改口写入失败：' + JSON.stringify(r2))
  let d2 = readSea(sea)
  const old2 = d2.points.find((p) => p.id === 2)
  const np2 = d2.points.find((p) => String(p.title) === '新说法')
  assert.ok(np2, '显式改口新卡没落盘')
  assert.equal(old2.validUntil, np2.validFrom, '显式改口：旧卡 validUntil 应等于新卡 validFrom')
  assert.equal(old2.supersededBy, np2.id, '显式改口：旧卡没挂 supersededBy')
  assert.ok(Array.isArray(np2.supersedes) && np2.supersedes.map(Number).includes(2), '新卡 supersedes 没记下旧 id')
  assert.equal(old2.title + '|' + old2.text, before[2].title + '|' + before[2].text, '显式改口旧卡正文被改了')
  // 3) 批注：补时态缺省、不动正文
  const r3 = await annotateTool.execute({ id: 3, note: '后来知道是这么回事', sea })
  assert.ok(r3 && r3.ok, '批注失败：' + JSON.stringify(r3))
  let d3 = readSea(sea)
  const p3 = d3.points.find((p) => p.id === 3)
  assert.equal(p3.validFrom, p3.born, '批注没把 validFrom 按 born 补上')
  assert.equal(p3.title + '|' + p3.text, before[3].title + '|' + before[3].text, '批注改了正文')
  assert.equal(p3.notes.length, 1, '批注没记上')
  // 4) memory_date：born 与 validFrom 同步
  const r4 = await dateTool.execute({ id: 3, when: '2026-11-01', sea })
  assert.ok(r4 && r4.ok, 'memory_date 失败：' + JSON.stringify(r4))
  let d4 = readSea(sea)
  const p4 = d4.points.find((p) => p.id === 3)
  assert.equal(p4.validFrom, p4.born, 'memory_date 没把 validFrom 跟 born 对齐')
  assert.equal(p4.bornEstimated, false, 'memory_date 没清估')
  assert.equal(p4.title + '|' + p4.text, before[3].title + '|' + before[3].text, 'memory_date 改了正文')
  console.log(JSON.stringify({ ok: true, ids: { newFactKey: np1.id, newSupersede: np2.id }, learnedAt: np1.learnedAt, recordedAt: np1.recordedAt }))
  process.exit(0)
}

async function injectMode() {
  const { mountAutoInject } = await import('../../lib/inject.js')
  mountAutoInject({ on() {}, get() { return null } })
  const build = (q) => String(globalThis.__dshInjectBuild('ft-sid', q) || '')
  const out = {}
  for (const q of ['现在他住哪', '当时他住哪', '上周他住哪', '12月20日之前他住哪']) out[q] = build(q)
  console.log(JSON.stringify({ mode: process.env.C2_TEMPORAL, out }))
  process.exit(0)
}

async function g16Mode() {
  const { searchTool } = await import('../../lib/tools.js')
  const qs = [
    ['他每周三晚上干嘛', {}],
    ['11月11日他买了什么', {}],
    ['12月26日他干嘛了', {}],
    ['12月20日他去干嘛了', {}],
    ['他住在哪', { asOf: '2026-11-05' }],
    ['他住在哪', { asOf: '2026-12-27' }],
    ['12月1日他在西岸泳馆吗', {}],
    ['12月10日的挂号信呢', {}],
  ]
  const out = []
  for (const [q, extra] of qs) {
    const r = await searchTool.execute({ query: q, sea: SEA, limit: 5, review: false, ...extra }, { sea: SEA })
    const log = String((r && r.log) || '')
    const ids = [...log.matchAll(/· #(\d+)/g)].map((m) => Number(m[1]))
    out.push({ q, extra, top1: ids[0] || 0, ids: ids.slice(0, 5), empty: ids.length === 0, oldFlag: /旧值|已由|接替|失效/.test(log), ap: r.ap || '', apWhy: r.apWhy || '', log: log.slice(0, 900) })
  }
  console.log(JSON.stringify({ out }))
  process.exit(0)
}

try {
  if (MODE === 'search') await searchMode()
  else if (MODE === 'write') await writeMode()
  else if (MODE === 'inject') await injectMode()
  else if (MODE === 'g16') await g16Mode()
  else { console.error('未知 FT_MODE=' + MODE); process.exit(2) }
} catch (e) {
  console.error('WORKER_FAIL ' + String((e && e.stack) || e))
  process.exit(1)
}
