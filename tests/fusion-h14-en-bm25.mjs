#!/usr/bin/env node
/**
 * H14 回归：英文 BM25 接入 + H12 P1-4（write-gate 审计 t 字段）
 *   1) 英文 BM25 与 fusion 取并集再排：默认开（C2_EN_BM25!=0）时英文金标进 top1；C2_EN_BM25=0 完全回退；
 *      大库上限 C2_EN_BM25_MAXPTS 生效时跳过 BM25。
 *   2) 纯中文查询零变化；中英混查询 fusion 为主（BM25 低权并集，不抢中文/实体）；C2_EN_BM25_MIXED=0 可关。
 *   3) searchTool 端到端：结构化标题的 12 卡英文小海，BM25 生效时展示 ≥5 条且金标 top5（不被同主题 3 条上限压掉）。
 *   4) write-gate / human-score 审计：t 必须是数字时间戳（不是 title 字符串），title 落在 title 字段，sea 正确。
 *
 * 隔离：临时 HOME + 临时 CONSCIOUSNESS_HOME；不碰 live。用法：node --test tests/fusion-h14-en-bm25.mjs
 */
import './helpers/test-isolation.mjs'
import test, { after } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, readFileSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const base = mkdtempSync(join(tmpdir(), 'fusion-h14-'))
const home = join(base, 'home')
mkdirSync(join(home, '.dsh'), { recursive: true })
const root = join(home, 'root')
mkdirSync(root, { recursive: true })
const prev = {}
const env = {
  USERPROFILE: home, HOME: home, TMP: join(home, 'tmp'), TEMP: join(home, 'tmp'), CONSCIOUSNESS_HOME: root,
  C2_NO_MONITOR: '1', C2_NO_WARM: '1', C2_NO_VECTOR_BACKFILL: '1', C2_NO_EMBED: '1', C2_NO_REFUSAL_LOG: '1',
  C2_KERNEL: 'off', C2_FUSION_PANEL: '0', DSH_AUTO_WRITE: '0', DSH_AUTO_EXTRACT: '0',
  DSH_SQLITE_MIRROR: '0', DSH_WRITER: 'js', C2_BACKUP_PRUNE: '1', C2_BACKUP_KEEP_RECENT: '2',
}
for (const k of Object.keys(env)) { prev[k] = process.env[k]; process.env[k] = env[k] }
const savedFlags = {}
const setFlag = (k, v) => { if (!(k in savedFlags)) savedFlags[k] = process.env[k]; if (v == null) delete process.env[k]; else process.env[k] = v }
after(() => {
  for (const k of Object.keys(env)) { if (prev[k] === undefined) delete process.env[k]; else process.env[k] = prev[k] }
  for (const k of Object.keys(savedFlags)) { if (savedFlags[k] === undefined) delete process.env[k]; else process.env[k] = savedFlags[k] }
  try { rmSync(base, { recursive: true, force: true }) } catch {}
})

const { searchCards } = await import('../lib/fusion-search.js')
const rootPaths = await import('../lib/fusion-root.js')
const T = await import('../lib/tools.js')
const { AUDIT_FILE } = await import('../lib/paths.js')
const EXEC = { agent: { session: { header: { id: 'w-h14' } } } }
rootPaths.ensureLayout(root)
rootPaths.ensureSea(root, 'main', { name: '主', relationship: '' })
rootPaths.ensureSea(root, 'en', { name: 'EN', relationship: '' })
rootPaths.ensureSea(root, 'zh', { name: '中文', relationship: '' })

const NOW = Date.parse('2026-12-28T00:00:00Z')
const P = (id, title, text, extra = {}) => ({ id, title, text, alias: '', entities: [], born: NOW - id * 60000, lastSeen: NOW - id * 60000, strength: 30, layer: 'core', category: ['事实'], evidenceRef: null, confidence: 0.9, ...extra })

test('H14 BM25：英文金标默认进 top1；C2_EN_BM25=0 完全回退；MAXPTS 上限生效', () => {
  const pts = []
  for (let i = 1; i <= 12; i++) {
    pts.push(P(i, `[lme q1 s filler${i}] 2023-05-0${(i % 9) + 1} 12:00`, 'How long did I wait for the decision on my application? The decision on my application took long; how long did I wait for the decision in the process? I did wait and the decision on my application is in the file.'))
  }
  pts.push(P(99, '[lme q1 s answer_x] 2023-05-05 12:00', 'I waited for the decision on my asylum application for fourteen months. The asylum application process was slow and the decision took long.'))
  setFlag('C2_EN_BM25', '1'); setFlag('C2_EN_BM25_MAXPTS', '800')
  const on = searchCards(pts, 'How long did I wait for the decision on my asylum application?', { limit: 10 })
  assert.equal(on.bm25 && on.bm25.mode, 'en-bm25-union', '应走 en-bm25-union：' + JSON.stringify(on.bm25))
  assert.equal(on.results[0].id, 99, 'BM25 应把金标 99 顶到 top1；实际 ' + on.results.slice(0, 3).map((x) => x.id))
  assert.ok((on.results[0].why || []).some((w) => /英文BM25/.test(String(w))), 'why 应标英文BM25')

  setFlag('C2_EN_BM25', '0')
  const off = searchCards(pts, 'How long did I wait for the decision on my asylum application?', { limit: 10 })
  assert.equal(off.bm25, undefined, 'C2_EN_BM25=0 不应有 bm25 信息')
  assert.notEqual(off.results[0].id, 99, '回退后应回到旧 fusion 结果（金标不 top1）')
  assert.ok(!(off.results[0].why || []).some((w) => /英文BM25/.test(String(w))), '回退后不应出现英文BM25 why')
  assert.deepEqual(off.results.map((x) => x.id), searchCards(pts, 'How long did I wait for the decision on my asylum application?', { limit: 10 }).results.map((x) => x.id), '回退应稳定')

  setFlag('C2_EN_BM25', '1'); setFlag('C2_EN_BM25_MAXPTS', '5')
  const capped = searchCards(pts, 'How long did I wait for the decision on my asylum application?', { limit: 10 })
  assert.equal(capped.bm25, undefined, '池 > MAXPTS 应跳过 BM25（防大库扫爆）')
  setFlag('C2_EN_BM25_MAXPTS', '800')
})

test('H14 BM25：纯中文查询零变化；中英混 fusion 为主、BM25 低权并集可关', () => {
  const zh = [
    P(1, '他真名叫陈默', '他说他叫陈默。'),
    P(2, '他在青柚做产品经理', '他在青柚记账 App 做产品经理，主要盯青柚记账。'),
    P(3, '他养了一只橘猫叫年糕', '他养了一只橘猫，叫年糕，今年三岁。'),
  ]
  setFlag('C2_EN_BM25', '1'); setFlag('C2_EN_BM25_MAXPTS', '800')
  const q1 = '他养的猫叫什么'
  const a = searchCards(zh, q1, { limit: 10 })
  setFlag('C2_EN_BM25', '0')
  const b = searchCards(zh, q1, { limit: 10 })
  assert.equal(a.bm25, undefined, '纯中文不应触发 BM25')
  assert.deepEqual(a.results.map((x) => x.id), b.results.map((x) => x.id), '纯中文结果在开/关 BM25 下必须完全一致')
  assert.ok(!a.results.some((x) => (x.why || []).some((w) => /英文BM25/.test(String(w)))))

  setFlag('C2_EN_BM25', '1')
  const q2 = '他在青柚记账 App 做什么'
  const mOn = searchCards(zh, q2, { limit: 10 })
  setFlag('C2_EN_BM25_MIXED', '0')
  const mOff = searchCards(zh, q2, { limit: 10 })
  assert.equal(mOn.bm25 && mOn.bm25.mode, 'mixed-rrf', '中英混应走 mixed-rrf 并集')
  assert.equal(mOn.results[0].id, 2, '中英混仍应由 fusion 主导（#2 青柚）')
  assert.equal(mOff.bm25, undefined, 'C2_EN_BM25_MIXED=0 应关中英混 BM25')
  assert.deepEqual(mOn.results.map((x) => x.id), mOff.results.map((x) => x.id), '中英混低权并集不应改变本例排序')
  setFlag('C2_EN_BM25_MIXED', null)
})

test('H14 端到端：结构化标题 12 卡英文小海，BM25 + 挑卡放开后展示 ≥5 条且金标进 top5', async () => {
  const en = []
  for (let i = 1; i <= 11; i++) {
    en.push(P(i, `[lme q1 s filler${i}] 2023-05-0${(i % 9) + 1} 12:00`, 'How long did I wait for the decision on my application? The decision on my application took long; how long did I wait for the decision in the process? I did wait and the decision on my application is in the file.'))
  }
  en.push(P(99, '[lme q1 s answer_x] 2023-05-05 12:00', 'I waited for the decision on my asylum application for fourteen months. The asylum application process was slow and the decision took long.'))
  writeFileSync(join(root, 'seas', 'en', 'data.json'), JSON.stringify({ points: en, edges: [] }), 'utf8')
  setFlag('C2_EN_BM25', '1'); setFlag('C2_EN_BM25_MAXPTS', '800'); setFlag('C2_FUSE_MINPTS', '10')
  const r = await T.searchTool.execute({ query: 'How long did I wait for the decision on my asylum application?', sea: 'en', review: false, limit: 10 }, EXEC)
  const ids = [...String(r.log || '').matchAll(/· #(\d+)/g)].map((m) => Number(m[1]))
  assert.notEqual(r.apWhy, 'gate:ghost-detail', '英文不应被幽灵闸吞')
  assert.ok(ids.length >= 5, 'BM25 路径展示应 ≥5 条（不被同主题 3 条上限压掉）；实际 ' + ids.length)
  assert.ok(ids.slice(0, 5).includes(99), '金标 #99 应进 top5；实际 ' + ids.slice(0, 6).join(','))
  assert.ok(String(r.log || '').includes('英文BM25'), 'log 应能看到英文BM25 命中标记')
  // 回退：BM25 关掉后不应出现英文BM25 标记（仍可能被旧 fusion/挑卡影响）
  setFlag('C2_EN_BM25', '0')
  const r0 = await T.searchTool.execute({ query: 'How long did I wait for the decision on my asylum application?', sea: 'en', review: false, limit: 10 }, EXEC)
  assert.ok(!String(r0.log || '').includes('英文BM25'), 'C2_EN_BM25=0 回退后 log 不应有英文BM25')
  setFlag('C2_EN_BM25', null); setFlag('C2_EN_BM25_MAXPTS', null); setFlag('C2_FUSE_MINPTS', null)
})

test('H12 P1-4：write-gate / human-score 审计 t 是数字时间戳、title 在 title 字段、sea 正确（inWin 可算）', async () => {
  const t0 = Date.now()
  const title = '周报：本季度项目进度汇总与风险清单'
  const text = '本报告汇总了本季度各项目的进度、预算、风险与后续计划，供管理层审阅。'
  const r = await T.addTool.execute({ sea: 'main', title, text, kind: 'fact', category: ['事实'], imp: 0.5 }, EXEC)
  const t1 = Date.now()
  assert.equal(r.ok, true, '写入应成功：' + JSON.stringify(r).slice(0, 160))
  assert.ok(existsSync(AUDIT_FILE), 'audit 文件应存在：' + AUDIT_FILE)
  const rows = readFileSync(AUDIT_FILE, 'utf8').split(/\r?\n/).filter(Boolean).map((l) => { try { return JSON.parse(l) } catch { return null } }).filter(Boolean)
  const wg = rows.filter((x) => x.k === 'write-gate')
  assert.ok(wg.length >= 1, '应至少有一条 write-gate 审计（模型可用时）：' + JSON.stringify(rows.slice(-3)))
  const last = wg[wg.length - 1]
  assert.equal(typeof last.t, 'number', 'write-gate 的 t 必须是数字时间戳（不能是 title）；实际 ' + JSON.stringify(last.t))
  assert.ok(last.t >= t0 && last.t <= t1 + 5000, `t 应落在本次写入窗口内（inWin 才能算）：t=${last.t} t0=${t0} t1=${t1}`)
  assert.equal(last.title, title.slice(0, 20), 'title 标签应进 title 字段')
  assert.equal(last.sea, 'main', 'sea 应正确')
  const hs = rows.filter((x) => x.k === 'human-score')
  if (hs.length) {
    const h = hs[hs.length - 1]
    assert.equal(typeof h.t, 'number', 'human-score 的 t 同样必须是数字时间戳')
    assert.equal(h.title, title.slice(0, 20), 'human-score title 标签应在 title 字段')
  }
})
