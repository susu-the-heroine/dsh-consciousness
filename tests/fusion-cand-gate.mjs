#!/usr/bin/env node
/**
 * G14 / F1 回归 guard：候选缩库门槛与开关。
 * 背景：F1 给 >500 条库加候选缩库，50k 热 p50 7.38s→281ms；但 G11 真库回归发现 1k 真库
 * 缩到 88–183 条会把 #93/#73/#973/#933/#934/#994/#1027 切掉、热 p50 62→93ms。
 * 修法：<= C2_CAND_MIN_PTS（默认 2000）不缩库，回旧全库热路径；C2_CAND_MIN_PTS=0 强制缩库；
 *       C2_SHRINK=0 全局关；C2_CAND_N 可向上覆盖候选深度（不再被公式夹死）。
 * 本测试用 600 条合成库（>500，能触发候选块）验证：
 *   1) 默认：shrink=false，不出现 [trace] narrow，目标卡在前 10；
 *   2) 强制缩库：C2_CAND_MIN_PTS=0 + C2_CAND_N=600 → shrink=true、narrow total=600 sub=600、目标卡在前 10；
 *   3) C2_SHRINK=0：即使 C2_CAND_MIN_PTS=0 也不缩库。
 * 临时 HOME + 临时 root；不碰 live。跑法：node --test tests/fusion-cand-gate.mjs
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
const CASE = 'CAND_GATE_CASE'

async function child() {
  const root = process.env.CONSCIOUSNESS_HOME
  const sea = 'main'
  const seaDir = join(root, 'seas', sea)
  mkdirSync(seaDir, { recursive: true })
  const now = Date.now()
  const points = []
  const base = (id, title, text, extra = {}) => ({
    id, title, titleFull: title, text, kind: 'fact', tag: '〔实〕', era: 'dsh', imp: 0.7, src: 'node',
    x: 0, y: 0, z: 0, born: now - 86400000, lastSeen: now - 3600000, recallCount: 0, strength: 30,
    arousal: 3, polarity: 1, category: ['生活'], entities: [], confidence: 0.9, origin: 'user', open: false,
    layer: 'experience', layerWhy: '测试', evidenceSource: 'explicit', ...extra,
  })
  points.push(base(1, '林舟喜欢喝乌龙茶', '林舟喜欢喝乌龙茶，不太喝咖啡。', { alias: '林舟爱喝什么、乌龙茶', entities: ['林舟', '乌龙茶'], category: ['偏好'] }))
  for (let i = 2; i <= 600; i++) {
    const n = '测试人物' + i
    points.push(base(i, n + '的日常记录' + i, n + '今天做了第' + i + '件事，和泡茶、散步、看文档有关。', {
      alias: n + '今天做了什么', entities: [n], polarity: i % 3 === 0 ? -1 : 1, category: ['生活'],
    }))
  }
  writeFileSync(join(seaDir, 'data.json'), JSON.stringify({ schema: 1, points, edges: [] }), 'utf8')

  const { syncVectors } = await import('../lib/vectors.js')
  const data = JSON.parse((await import('node:fs')).readFileSync(join(seaDir, 'data.json'), 'utf8'))
  let done = 0
  while (done < points.length) {
    const n = await syncVectors(sea, data, 1000)
    if (!n) break
    done += n
  }
  const { searchTool } = await import('../lib/tools.js')
  const r = await searchTool.executeInline({ query: '林舟喜欢喝什么？', sea, limit: 10, review: false })
  const ids = [...String(r.log || '').matchAll(/· #(\d+)/g)].map((m) => Number(m[1]))
  console.log('__RESULT__' + JSON.stringify({ ok: r.ok, ap: r.ap, ids, vectors: done, points: points.length }))
}

if (process.env[CASE]) {
  child().then(() => process.exit(0)).catch((e) => { console.error('CAND GATE CHILD FAIL ' + ((e && e.stack) || e)); process.exit(1) })
} else {
  const runCase = (mode, extra) => {
    const root = tempRoot('cand-gate-' + mode)
    const r = spawnSync(process.execPath, ['--no-warnings', SELF], {
      env: childEnv({ home: TEST_HOME, root, extra: { [CASE]: mode, C2_TRACE: '1', ...extra } }),
      encoding: 'utf8', timeout: 120000, windowsHide: true,
    })
    const line = String(r.stdout || '').split(/\r?\n/).filter((x) => x.startsWith('__RESULT__')).pop()
    let res = null; try { res = JSON.parse(String(line || '').slice('__RESULT__'.length)) } catch {}
    return { r, res, err: String(r.stderr || '') + '\n' + String(r.stdout || '') }
  }

  test('G14 候选缩库门槛：<=2000 条默认不缩库（1k 真库回旧全库热路径）', () => {
    const { r, res, err } = runCase('default', {})
    assert.equal(r.status, 0, '子进程失败：' + err.slice(-1200))
    assert.ok(res && res.ok === true, 'search 未成功：' + err.slice(-600))
    assert.match(err, /\[trace\] cand-block total=600 .*shrink=false/, '默认应跳过缩库：' + err.slice(-800))
    assert.doesNotMatch(err, /\[trace\] narrow /, '默认不应出现 narrow：' + err.slice(-800))
    assert.ok(res.ids.includes(1), '默认全库路径目标卡 #1 应在前 10：' + res.ids.join(','))
    assert.equal(res.points, 600)
  })

  test('G14 强制缩库 + C2_CAND_N 向上覆盖：600 条库缩到 600 候选（不被公式夹死）', () => {
    const { r, res, err } = runCase('force', { C2_CAND_MIN_PTS: '0', C2_CAND_N: '600' })
    assert.equal(r.status, 0, '子进程失败：' + err.slice(-1200))
    assert.ok(res && res.ok === true, 'search 未成功：' + err.slice(-600))
    assert.match(err, /\[trace\] cand-block total=600 .*shrink=true/, '应开启缩库：' + err.slice(-800))
    assert.match(err, /\[trace\] narrow total=600 .*via=data sub=600/, '应缩库到 600 候选（C2_CAND_N=600 生效）：' + err.slice(-800))
    assert.ok(res.ids.includes(1), '强制缩库（全量候选）目标卡 #1 应在前 10：' + res.ids.join(','))
  })

  test('G14 C2_SHRINK=0：即使 C2_CAND_MIN_PTS=0 也全局关缩库', () => {
    const { r, res, err } = runCase('off', { C2_SHRINK: '0', C2_CAND_MIN_PTS: '0', C2_CAND_N: '600' })
    assert.equal(r.status, 0, '子进程失败：' + err.slice(-1200))
    assert.ok(res && res.ok === true, 'search 未成功：' + err.slice(-600))
    assert.match(err, /\[trace\] cand-block total=600 .*shrink=false/, 'C2_SHRINK=0 应关缩库：' + err.slice(-800))
    assert.doesNotMatch(err, /\[trace\] narrow /, 'C2_SHRINK=0 不应出现 narrow：' + err.slice(-800))
    assert.ok(res.ids.includes(1), 'C2_SHRINK=0 目标卡 #1 应在前 10：' + res.ids.join(','))
  })
}
