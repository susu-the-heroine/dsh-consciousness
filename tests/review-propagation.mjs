#!/usr/bin/env node
/**
 * 纠错传播：怀疑/确认/改口后，沿冲突、关联边、共同实体给相关旧记忆挂「待复核」。
 * 只挂牌，不改正文、不改置信度、不删。
 */
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { markNeedsReview, clearNeedsReview } from '../lib/review.js'
import { usageTag } from '../lib/usage.js'

const self = fileURLToPath(import.meta.url)
// 2026-12-27 QA P1-5：单测不读 live 的 pins 文件，避免本机 pin #4 把测试结果带偏。
process.env.DSH_PINS_FILE = join(tmpdir(), 'shihai-review-no-pins-' + process.pid + '.json')

function unit() {
  const mk = (id, extra = {}) => ({ id, title: '点' + id, text: '正文' + id, entities: [], ...extra })
  const fresh = () => ({
    points: [
      mk(1, { entities: ['X'], conflictWith: [{ id: 4 }] }),
      mk(2, { entities: ['Y'] }),
      mk(3, { entities: ['X'] }),
      mk(4, { entities: ['Z'] }),
      mk(5, { entities: ['W'] }),
      mk(6, { entities: ['X'], dead: true }),
      mk(7, { entities: ['X'], archived: true }),
    ],
    edges: [{ a: 1, b: 2, w: 0.5 }, { a: 1, b: 6, w: 0.5 }, { a: 1, b: 7, w: 0.5 }],
  })

  let d = fresh()
  const beforeText = JSON.stringify(d.points.map((p) => ({ id: p.id, title: p.title, text: p.text, confidence: p.confidence })))
  const r = markNeedsReview(d, 1, { reason: 'doubt', why: '记错了', max: 8 })
  assert.deepEqual(r.marked.map((x) => x.id), [4, 2, 3], '传播范围不对')
  assert.ok(d.points[3].needsReview && d.points[0].needsReview === undefined, '冲突/关联/实体应标，源头不标')
  assert.ok(!d.points[4].needsReview, '无关条被误标')
  assert.ok(!d.points[5].needsReview, '沉底条被误标')
  assert.ok(!d.points[6].needsReview, '归档条被误标')
  assert.equal(JSON.stringify(d.points.map((p) => ({ id: p.id, title: p.title, text: p.text, confidence: p.confidence }))), beforeText, '传播改了正文/置信度')
  assert.ok(usageTag(d.points[3]).includes('待复核'), '待复核没有进用法标签')

  d = fresh()
  const rc = markNeedsReview(d, 1, { reason: 'confirm', includeEdges: false, includeEntities: false, includeConflicts: true, max: 5 })
  assert.deepEqual(rc.marked.map((x) => x.id), [4], '确认只该标冲突邻居')
  assert.equal(clearNeedsReview(d.points[3]), true)
  assert.equal(clearNeedsReview(d.points[3]), false)

  d = fresh()
  const r1 = markNeedsReview(d, 1, { reason: 'doubt', max: 1 })
  assert.equal(r1.count, 1, 'max 没生效')
  // 默认 3、上限 5、rule/pinned 跳过；漏掉保护会重新连坐。
  d = fresh()
  d.points[1].rule = true
  d.points[3].pinned = true
  const r3 = markNeedsReview(d, 1, { reason: 'doubt' })
  assert.equal(r3.count, 1, '规则/钉住卡不应被连坐，剩下普通卡 #3')
  assert.deepEqual(r3.skippedProtected.sort((a, b) => a - b), [2, 4], '被跳过的保护卡没记账')
  assert.deepEqual(r3.marked.map((x) => x.id), [3], '保护卡之外的普通卡仍该标')
  d = fresh()
  const rDef = markNeedsReview(d, 1, { reason: 'doubt' })
  assert.equal(rDef.count, 3, '默认上限应为 3')
  console.log('PASS 纠错传播单测：冲突/边/实体/上限/只挂牌')
}

async function child() {
  const { mkdirSync, writeFileSync } = await import('node:fs')
  const { homedir } = await import('node:os')
  const { readSea } = await import('../lib/store.js')
  const { doubtTool, confirmTool } = await import('../lib/tools-uncertain.js')
  const { traceTool } = await import('../lib/tools.js')
  const sea = 'review'
  const dir = join(homedir(), '.dsh', 'consciousness-seas', sea)
  mkdirSync(dir, { recursive: true })
  const mk = (id, title, text, extra = {}) => ({
    id, title, titleFull: title, text, kind: 'fact', tag: '〔实〕', era: 'dsh', imp: 0.7,
    born: Date.now() - 86400000, lastSeen: Date.now() - 3600000, recallCount: 0,
    strength: 30, arousal: 3, polarity: 0, category: ['事件'], confidence: 0.85,
    evidenceRef: null, entities: [], conflictWith: [], ...extra,
  })
  const points = [
    mk(1, '被怀疑', '我不吃辣。', { entities: ['吃辣'], conflictWith: [{ id: 4 }] }),
    mk(2, '边邻居', '昨晚吃了爆辣火锅。', { entities: ['火锅'] }),
    mk(3, '实体邻居', '他做菜爱放辣椒。', { entities: ['吃辣'] }),
    mk(4, '冲突邻居', '我天天吃辣。', { entities: ['辣椒'] }),
    mk(5, '无关', '今天天气不错。', { entities: ['天气'] }),
  ]
  writeFileSync(join(dir, 'data.json'), JSON.stringify({
    points, edges: [{ a: 1, b: 2, w: 0.5 }], stats: { points: points.length, edges: 1, kinds: {} },
  }), 'utf8')

  const dr = await doubtTool.execute({ id: 1, why: '这条记错了', sea })
  assert.ok(dr && dr.ok, 'memory_doubt 失败：' + JSON.stringify(dr))
  assert.match(dr.log, /待复核/)
  let d = readSea(sea)
  for (const id of [2, 3, 4]) assert.ok(d.points.find((p) => p.id === id).needsReview, '邻居 #' + id + ' 没挂待复核')
  assert.ok(!d.points.find((p) => p.id === 5).needsReview, '无关条被标')

  const tr = await traceTool.execute({ id: 2, sea })
  assert.match(tr.log, /待复核：因 #1 被怀疑/)
  const tr1 = await traceTool.execute({ id: 1, sea })
  assert.match(tr1.log, /怀疑理由：这条记错了/)

  const cr = await confirmTool.execute({ id: 2, sea })
  assert.ok(cr && cr.ok, 'memory_confirm 失败：' + JSON.stringify(cr))
  d = readSea(sea)
  assert.ok(!d.points.find((p) => p.id === 2).needsReview, '确认后自己的待复核没清')
  console.log(JSON.stringify({ ok: true }))
}

function parent() {
  unit()
  const home = mkdtempSync(join(tmpdir(), 'shihai-review-'))
  try {
    const r = spawnSync(process.execPath, [self], {
      env: { ...process.env, SHIHAI_REVIEW_CHILD: '1', USERPROFILE: home, HOME: home, C2_NO_REFUSAL_LOG: '1' },
      encoding: 'utf8', timeout: 120000,
    })
    if (r.status !== 0) throw new Error('子进程失败：' + (r.stderr || r.stdout || '').slice(0, 1600))
    const last = (r.stdout || '').trim().split(/\r?\n/).filter(Boolean).pop()
    assert.equal(JSON.parse(last).ok, true)
    console.log('PASS 纠错传播端到端：怀疑扩散、trace 显示、确认清牌')
  } finally {
    rmSync(home, { recursive: true, force: true })
  }
}

try {
  if (process.env.SHIHAI_REVIEW_CHILD === '1') await child()
  else parent()
} catch (e) {
  console.error('FAIL ' + (e && e.stack ? e.stack : e))
  process.exitCode = 1
}
