#!/usr/bin/env node
/**
 * H22 关系邻居兜底 guard（2026-12-29，task-212）
 * =============================================
 * 背景：lib/tools.js 关系邻居兜底原来在缩库后 data.edges 为空时每问 readSea(sea) 无缓存重读整库
 * （50k 实测 ~180–200ms/问，是 50k 热 p50 276ms / p95 337ms 的最大头）。
 * 修法：两个缩库分支标 data._narrowed=true；缩过库时跳过整库边（子集内边已过滤、byId 只有子集，
 * 读整库边也接不进新节点）；未缩库时改 readSeaCached（搜索入口已缓存整库，0 解析）。
 * 回退：C2_REL_FULL_EDGES=0 → 旧 readSea(sea) 行为。
 *
 * 本测试用临时 HOME+root 验证（不碰 live）：
 *   1) 缩库且子集内有边：邻居仍能顺着边补进来；默认与回退 flag 结果一致；
 *   2) 缩库且子集无边：默认走 skip=narrowed（不读整库），回退 flag 走 full-read；两者都不丢目标卡；
 *   3) 缩库把邻居切在候选外：整库边仍在，但 byId 只有子集 → 默认与回退都不补邻居（语义等价）；
 *   4) 未缩库（小库）且有边：邻居仍补进来；默认与回退一致；无边时默认走 full-cache。
 *
 * 跑法：node --test tests/fusion-rel-edges.mjs
 */
import './helpers/test-isolation.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { TEST_HOME, tempRoot, childEnv } from './helpers/test-isolation.mjs'

const SELF = fileURLToPath(import.meta.url)
const CASE = 'REL_EDGES_CASE'

function base(id, title, text, extra = {}) {
  const now = Date.now()
  return {
    id, title, titleFull: title, text, kind: 'fact', tag: '〔实〕', era: 'dsh', imp: 0.7, src: 'node',
    x: 0, y: 0, z: 0, born: now - 86400000, lastSeen: now - 3600000, recallCount: 0, strength: 30,
    arousal: 3, polarity: 1, category: ['生活'], entities: [], confidence: 0.9, origin: 'user', open: false,
    layer: 'experience', layerWhy: '测试', evidenceSource: 'explicit', ...extra,
  }
}

async function child() {
  const root = process.env.CONSCIOUSNESS_HOME
  const sea = 'main'
  const seaDir = join(root, 'seas', sea)
  mkdirSync(seaDir, { recursive: true })
  const mode = process.env[CASE] || 'narrow-edges'
  const points = []
  points.push(base(1, '林舟喜欢喝乌龙茶', '林舟喜欢喝乌龙茶，不太喝咖啡。', {
    alias: '林舟爱喝什么、乌龙茶', entities: ['林舟', '乌龙茶'], category: ['偏好'],
  }))
  points.push(base(2, '边缘人物小周的路人记录', '小周住在城郊，平时不爱说话，只记一些无关的天气和路况。', {
    alias: '小周的日常', entities: ['小周'], category: ['生活'],
  }))
  const N = mode.startsWith('narrow') ? 600 : 60
  for (let i = 3; i <= N; i++) {
    const n = '测试人物' + i
    points.push(base(i, n + '的日常记录' + i, n + '今天做了第' + i + '件事，和散步、看文档、煮茶有关。', {
      alias: n + '今天做了什么', entities: [n], polarity: i % 3 === 0 ? -1 : 1, category: ['生活'],
    }))
  }
  const edges = mode.endsWith('noedge') ? [] : [{ from: 1, to: 2, kind: 'related' }]
  writeFileSync(join(seaDir, 'data.json'), JSON.stringify({ schema: 1, points, edges }), 'utf8')

  const { readFileSync } = await import('node:fs')
  const data = JSON.parse(readFileSync(join(seaDir, 'data.json'), 'utf8'))
  const { syncVectors } = await import('../lib/vectors.js')
  let done = 0
  while (done < points.length) {
    const n = await syncVectors(sea, data, 1000)
    if (!n) break
    done += n
  }
  const { searchTool } = await import('../lib/tools.js')
  const r = await searchTool.executeInline({ query: '林舟喜欢喝乌龙茶', sea, limit: 10, review: false })
  const ids = [...String(r.log || '').matchAll(/· #(\d+)/g)].map((m) => Number(m[1]))
  console.log('__RESULT__' + JSON.stringify({ ok: r.ok, ids, points: points.length, vectors: done, edges: edges.length }))
}

if (process.env[CASE]) {
  child().then(() => process.exit(0)).catch((e) => { console.error('REL EDGES CHILD FAIL ' + ((e && e.stack) || e)); process.exit(1) })
} else {
  const def = (mode, extra = {}) => tempRoot('rel-edges-' + mode)
  const runCase = (mode, extra = {}) => {
    const root = def(mode, extra)
    const r = spawnSync(process.execPath, ['--no-warnings', SELF], {
      env: childEnv({
        home: TEST_HOME, root,
        extra: { [CASE]: mode, C2_TRACE: '1', C2_CAND_MIN_PTS: mode.startsWith('narrow') ? '0' : '2000', ...extra },
      }),
      encoding: 'utf8', timeout: 180000, windowsHide: true,
    })
    const line = String(r.stdout || '').split(/\r?\n/).filter((x) => x.startsWith('__RESULT__')).pop()
    let res = null
    try { res = JSON.parse(String(line || '').slice('__RESULT__'.length)) } catch {}
    return { r, res, out: String(r.stdout || '') + '\n' + String(r.stderr || '') }
  }

  test('H22 缩库+子集内有边：邻居仍能补进来；默认与 C2_REL_FULL_EDGES=0 结果一致', () => {
    const a = runCase('narrow-edges', { C2_CAND_N: '600' })
    assert.equal(a.r.status, 0, '子进程失败：' + a.out.slice(-1200))
    assert.ok(a.res && a.res.ok === true, 'search 未成功：' + a.out.slice(-600))
    assert.match(a.out, /\[trace\] narrow total=600 .*via=data sub=600/, '应缩库到 600 候选：' + a.out.slice(-800))
    assert.ok(a.res.ids.includes(1), '目标卡 #1 应在前 10：' + a.res.ids.join(','))
    assert.ok(a.res.ids.includes(2), '子集边 1→2 的邻居 #2 应补进来：' + a.res.ids.join(','))
    const b = runCase('narrow-edges', { C2_CAND_N: '600', C2_REL_FULL_EDGES: '0' })
    assert.equal(b.r.status, 0, '回退臂子进程失败：' + b.out.slice(-1200))
    assert.deepEqual(b.res && b.res.ids, a.res.ids, '默认与回退 flag 的结果应逐位一致')
  })

  test('H22 缩库+子集无边：默认 skip=narrowed（不读整库），回退 flag 走 full-read；目标卡不丢', () => {
    const a = runCase('narrow-noedge', { C2_CAND_N: '600' })
    assert.equal(a.r.status, 0, '子进程失败：' + a.out.slice(-1200))
    assert.ok(a.res && a.res.ok === true, 'search 未成功：' + a.out.slice(-600))
    assert.ok(a.res.ids.includes(1), '目标卡 #1 应在前 10：' + a.res.ids.join(','))
    assert.match(a.out, /\[trace\] rel-edges skip=narrowed/, '缩库默认应跳过整库边：' + a.out.slice(-1200))
    assert.doesNotMatch(a.out, /\[trace\] rel-edges full-read/, '缩库默认不应走旧 readSea：' + a.out.slice(-1200))
    const b = runCase('narrow-noedge', { C2_CAND_N: '600', C2_REL_FULL_EDGES: '0' })
    assert.equal(b.r.status, 0, '回退臂子进程失败：' + b.out.slice(-1200))
    assert.match(b.out, /\[trace\] rel-edges full-read rels=0/, '回退 flag 应走旧 readSea 路径：' + b.out.slice(-1200))
    assert.deepEqual(b.res && b.res.ids, a.res.ids, '无边时默认与回退结果应逐位一致')
  })

  test('H22 缩库把邻居切在候选外：整库边读不到新节点，默认与回退都不补 #2（语义等价）', () => {
    // 候选缩库要求 _sub>=20（_sub<20 不缩库），所以取 20：目标 #1 进候选、邻居 #2 被切在外面。
    const a = runCase('narrow-edges', { C2_CAND_N: '20' })
    assert.equal(a.r.status, 0, '子进程失败：' + a.out.slice(-1200))
    assert.ok(a.res && a.res.ok === true, 'search 未成功：' + a.out.slice(-600))
    assert.match(a.out, /\[trace\] narrow total=600 .*via=data sub=20/, '应缩库到 20 候选：' + a.out.slice(-800))
    assert.ok(a.res.ids.includes(1), '目标卡 #1 应在前 10：' + a.res.ids.join(','))
    assert.ok(!a.res.ids.includes(2), '候选外的邻居 #2 不应被补进来：' + a.res.ids.join(','))
    const b = runCase('narrow-edges', { C2_CAND_N: '20', C2_REL_FULL_EDGES: '0' })
    assert.equal(b.r.status, 0, '回退臂子进程失败：' + b.out.slice(-1200))
    assert.deepEqual(b.res && b.res.ids, a.res.ids, '候选外邻居：默认与回退结果应逐位一致')
  })

  test('H22 未缩库（小库）+有边：邻居仍补进来；默认与回退一致', () => {
    const a = runCase('full-edges')
    assert.equal(a.r.status, 0, '子进程失败：' + a.out.slice(-1200))
    assert.ok(a.res && a.res.ok === true, 'search 未成功：' + a.out.slice(-600))
    assert.ok(a.res.ids.includes(1), '目标卡 #1 应在前 10：' + a.res.ids.join(','))
    assert.ok(a.res.ids.includes(2), '小库边 1→2 的邻居 #2 应补进来：' + a.res.ids.join(','))
    assert.doesNotMatch(a.out, /\[trace\] narrow /, '小库不应缩库：' + a.out.slice(-800))
    const b = runCase('full-edges', { C2_REL_FULL_EDGES: '0' })
    assert.equal(b.r.status, 0, '回退臂子进程失败：' + b.out.slice(-1200))
    assert.deepEqual(b.res && b.res.ids, a.res.ids, '小库默认与回退结果应逐位一致')
  })

  test('H22 未缩库+无边：默认走 full-cache（不重读），回退走 full-read；两边结果一致', () => {
    const a = runCase('full-noedge')
    assert.equal(a.r.status, 0, '子进程失败：' + a.out.slice(-1200))
    assert.ok(a.res && a.res.ok === true, 'search 未成功：' + a.out.slice(-600))
    assert.ok(a.res.ids.includes(1), '目标卡 #1 应在前 10：' + a.res.ids.join(','))
    assert.match(a.out, /\[trace\] rel-edges full-cache rels=0/, '未缩库默认应读缓存：' + a.out.slice(-1200))
    const b = runCase('full-noedge', { C2_REL_FULL_EDGES: '0' })
    assert.equal(b.r.status, 0, '回退臂子进程失败：' + b.out.slice(-1200))
    assert.match(b.out, /\[trace\] rel-edges full-read rels=0/, '回退 flag 应走旧 readSea：' + b.out.slice(-1200))
    assert.deepEqual(b.res && b.res.ids, a.res.ids, '无边时默认与回退结果应逐位一致')
  })
}
