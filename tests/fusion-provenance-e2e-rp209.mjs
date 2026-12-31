/**
 * R-P2-09 端到端（临时 HOME / 沙箱；不碰 live）
 * - addTool：新卡带 evidenceTier + assertions[].evidence；显式 supersedes 多句旧卡只 partial；单句旧卡照旧；
 * - factKey 自动更新：多句旧卡不整卡盖；
 * - 默认 shadow：改口候选 0 写入；DSH_CONFLICT_AUTO=1 兼容路径：单句旧卡可写，多句旧卡只 partial；
 * - backfill-provenance：126 张自证（含沉底）E5 干跑/apply；
 * - belief-audit：126/126 E5、shadow writes=0、data/raw 未动；
 * - belief-rollback-drill：L5/L6 回滚演练 23/23。
 */
import './helpers/test-isolation.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { addTool, traceTool } from '../lib/tools.js'
import { readSea } from '../lib/store.js'
import { SEAS_DIR } from '../lib/paths.js'
import { childEnv, TEST_HOME } from './helpers/test-isolation.mjs'

const ROOT = join(TEST_HOME, '.dsh', 'consciousness')
const NODE = process.execPath
const CWD = join(fileURLToPath(new URL('.', import.meta.url)), '..')

const cardByTitle = (sea, title) => (readSea(sea).points || []).find((p) => String(p.title || '') === title)
const add = async (sea, title, text, extra = {}) => {
  const r = await addTool.execute({ title, text, kind: 'fact', sea, ...extra }, {})
  assert.equal(r.ok, true, 'addTool 失败：' + title + '：' + JSON.stringify(r).slice(0, 240))
  const p = cardByTitle(sea, title)
  assert.ok(p, '没找到刚写的卡：' + title)
  return p
}

test('addTool：新卡写 evidenceTier + 断言级 evidence；多句旧卡显式 supersedes 只 partial；单句整卡过闸', async () => {
  const sea = 'rp209_write'
  const oldMulti = await add(sea, '旧价格多句', '价格 100 元。附赠教程。')
  assert.equal(oldMulti.evidenceTier, 'E5', 'addTool 无原话指针 → E5')
  assert.equal(oldMulti.evidenceTierKind, 'E5-summary')
  assert.ok(Array.isArray(oldMulti.assertions) && oldMulti.assertions.length === 2)
  for (const a of oldMulti.assertions) {
    assert.ok(Array.isArray(a.evidence) && a.evidence.length === 1, '新卡断言缺 evidence[]')
    assert.equal(a.evidence[0].tier, 'E5')
    assert.equal(a.evidence[0].independentSupport, 0)
  }
  const nwMulti = await add(sea, '新价格多句', '价格改成 120 元。', { supersedes: [oldMulti.id], changeKind: 'change' })
  let om = (readSea(sea).points || []).find((p) => Number(p.id) === Number(oldMulti.id))
  assert.equal(om.supersededBy, undefined, '多句旧卡不得整卡写 supersededBy')
  assert.equal(om.validUntil, null, '多句旧卡不得整卡写 validUntil')
  assert.equal(Number(om.partialStaleBy), Number(nwMulti.id), '应只挂 partialStaleBy')
  assert.ok(om.needsReview, '应挂 needsReview')
  assert.equal(om.assertions[0].state, 'stale', '命中句可标 stale')
  assert.equal(om.assertions[1].state, 'active', '兄弟句保持 active')
  assert.equal(nwMulti.supersedes, undefined, '未整卡盖时新卡不写 supersedes')

  // 单句旧卡：该断言全旧 → 允许整卡盖
  const oldSingle = await add(sea, '旧价格单句', '价格 50 元。')
  const nwSingle = await add(sea, '新价格单句', '价格改成 60 元。', { supersedes: [oldSingle.id], changeKind: 'change' })
  const os = (readSea(sea).points || []).find((p) => Number(p.id) === Number(oldSingle.id))
  assert.equal(Number(os.supersededBy), Number(nwSingle.id), '单句旧卡应整卡过闸')
  assert.equal(Number(os.validUntil) > 0, true)
  assert.ok(os.assertions && os.assertions[0].state === 'stale')
  const ns = (readSea(sea).points || []).find((p) => Number(p.id) === Number(nwSingle.id))
  assert.deepEqual(ns.supersedes, [oldSingle.id])

  // factKey 自动更新：多句旧卡不同键 → 不整卡盖
  const oldCity = await add(sea, '住处与习惯', '他住在济南。他每天抽两包烟。', { factKey: 'rp209.city' })
  const nwCity = await add(sea, '搬到青岛', '他搬到青岛了。', { factKey: 'rp209.city' })
  const oc = (readSea(sea).points || []).find((p) => Number(p.id) === Number(oldCity.id))
  assert.equal(oc.supersededBy, undefined, '多句 factKey 旧卡不得整卡盖')
  assert.equal(oc.validUntil ?? null, null)
  assert.equal(Number(oc.partialStaleBy), Number(nwCity.id))
  assert.ok(oc.needsReview)
})

test('默认 shadow：改口候选 0 写入（conflictWith/supersededBy/validUntil 都不动）', async () => {
  const sea = 'rp209_shadow'
  const prev = process.env.DSH_CONFLICT_AUTO
  delete process.env.DSH_CONFLICT_AUTO
  try {
    const a = await add(sea, '不吃辣旧话', '我不吃辣，一点辣都受不了。')
    const b = await add(sea, '吃辣新话', '昨晚吃了爆辣火锅，辣得直冒汗。')
    const d = readSea(sea)
    for (const p of d.points || []) {
      assert.equal((p.conflictWith || []).length, 0, 'shadow 却写了 conflictWith：#『' + p.id + '』')
      assert.equal(Number(p.supersededBy) || 0, 0, 'shadow 却写了 supersededBy')
      assert.equal(Number(p.partialStaleBy) || 0, 0, 'shadow 却写了 partialStaleBy')
      assert.equal(p.validUntil ?? null, null, 'shadow 却写了 validUntil')
    }
    assert.ok(a && b)
  } finally {
    if (prev === undefined) delete process.env.DSH_CONFLICT_AUTO
    else process.env.DSH_CONFLICT_AUTO = prev
  }
})

test('DSH_CONFLICT_AUTO=1 兼容路径：单句旧卡照旧可盖；多句旧卡只 partial（不整卡盖）', async () => {
  const sea = 'rp209_auto'
  const seaMulti = 'rp209_auto_multi'
  const prev = process.env.DSH_CONFLICT_AUTO
  process.env.DSH_CONFLICT_AUTO = '1'
  try {
    // 单句旧卡：该断言全旧 → 允许（旧行为不回归）
    const s1 = await add(sea, '单句辣旧', '我不吃辣，一点辣都受不了。')
    const s2 = await add(sea, '单句辣新', '昨晚吃了爆辣火锅，辣得直冒汗。')
    const s1b = (readSea(sea).points || []).find((p) => Number(p.id) === Number(s1.id))
    assert.equal(Number(s1b.supersededBy), Number(s2.id), '单句旧卡在 auto 兼容路径应照旧可盖')

    // 多句旧卡：只命中一句 → 不整卡盖，只 partialStaleBy
    const m1 = await add(seaMulti, '多句辣旧', '我不吃辣。我每天喝两杯酒。')
    const m2 = await add(seaMulti, '多句辣新', '昨晚吃了爆辣火锅，辣得直冒汗。')
    const m1b = (readSea(seaMulti).points || []).find((p) => Number(p.id) === Number(m1.id))
    assert.equal(m1b.supersededBy, undefined, '多句旧卡在 auto 路径不得整卡盖')
    assert.equal(m1b.validUntil ?? null, null)
    assert.equal(Number(m1b.partialStaleBy), Number(m2.id))
    assert.ok(m1b.needsReview)
    // 旧断言不能因此全被标 stale（未过全旧闸）
    assert.ok((m1b.assertions || []).every((a) => a.state === 'active'), 'auto 路径未过闸时不应批量标 stale')
  } finally {
    if (prev === undefined) delete process.env.DSH_CONFLICT_AUTO
    else process.env.DSH_CONFLICT_AUTO = prev
  }
})

test('backfill-provenance：126 张自证（含 5 张沉底）E5 干跑/apply；audit 126/126、0 写入', async () => {
  const sea = 'bf126'
  const seaDir = join(SEAS_DIR, sea)
  const rawDir = join(seaDir, 'raw')
  mkdirSync(rawDir, { recursive: true })
  const rawRows = []
  const points = []
  for (let i = 1; i <= 126; i++) {
    rawRows.push({ at: 1700000000000 + i, who: 'memory', text: '第 ' + i + ' 条旧回写。', attribution: 'memory' })
    points.push({
      id: i, kind: 'fact', title: '自证 ' + i, text: '第 ' + i + ' 条旧回写。', imp: 0.6, arousal: 3, polarity: 0,
      born: 1700000000000 + i, learnedAt: 1700000000000 + i, bornEstimated: false,
      evidenceRef: { file: '2026-12-30.jsonl', line: i, quote: '第 ' + i + ' 条旧回写', self: true, attribution: 'memory' },
      evidenceSource: 'memory', provenance: 'memory', sourceClass: 'memory', writer: 'legacy',
      attribution: 'unknown', assertionMode: 'statement',
      ...(i <= 5 ? { dead: true } : {}),
    })
  }
  rawRows.push({ at: 1700000002000, who: 'user', text: '我现在每天六点起床。', attribution: 'user' })
  rawRows.push({ at: 1700000002001, who: 'user', text: '我喜欢喝乌龙茶。', attribution: 'user' })
  for (let j = 1; j <= 2; j++) {
    points.push({
      id: 126 + j, kind: 'fact', title: '用户卡 ' + j, text: j === 1 ? '我现在每天六点起床。' : '我喜欢喝乌龙茶。', imp: 0.6, arousal: 3, polarity: 0,
      born: 1700000002000 + j, learnedAt: 1700000002000 + j, bornEstimated: false,
      evidenceRef: { file: '2026-12-30.jsonl', line: 126 + j, quote: j === 1 ? '我现在每天六点起床' : '我喜欢喝乌龙茶', attribution: 'user' },
      evidenceSource: 'user', provenance: 'quote', sourceClass: 'user', writer: 'main',
      attribution: 'user', assertionMode: 'statement',
    })
  }
  const rawPath = join(rawDir, '2026-12-30.jsonl')
  writeFileSync(rawPath, rawRows.map((r) => JSON.stringify(r)).join('\n') + '\n', 'utf8')
  const dataPath = join(seaDir, 'data.json')
  writeFileSync(dataPath, JSON.stringify({ schemaVersion: 3, points, edges: [], stats: { points: points.length, edges: 0 } }, null, 1), 'utf8')
  const rawSha = readFileSync(rawPath)
  const bytes0 = readFileSync(dataPath)

  const env = childEnv({ home: TEST_HOME })
  const dry = spawnSync(NODE, ['scripts/backfill-provenance.mjs', '--sea', sea, '--json'], { cwd: CWD, env, encoding: 'utf8', timeout: 120000 })
  assert.equal(dry.status, 0, (dry.stderr || dry.stdout || '').slice(0, 600))
  const dj = JSON.parse(dry.stdout)
  assert.equal(dj.self.total, 126)
  assert.equal(dj.self.alive, 121)
  assert.equal(dj.self.dead, 5)
  assert.equal(dj.self.planTotal, 126)
  assert.equal(dj.missing, 0)
  assert.equal(dj.dataUnchanged, true)
  assert.deepEqual(readFileSync(dataPath), bytes0, 'dry-run 不得写盘')

  const ap = spawnSync(NODE, ['scripts/backfill-provenance.mjs', '--sea', sea, '--apply', '--json'], { cwd: CWD, env, encoding: 'utf8', timeout: 120000 })
  assert.equal(ap.status, 0, (ap.stderr || ap.stdout || '').slice(0, 600))
  const aj = JSON.parse(ap.stdout)
  assert.equal(aj.ok, true)
  assert.equal(aj.writtenTier, 126)
  assert.equal(aj.selfLeft, 0)
  assert.equal(aj.left, 0)
  assert.equal(readFileSync(rawPath).equals(rawSha), true, '回填不得改 raw')
  const after = JSON.parse(readFileSync(dataPath, 'utf8'))
  assert.equal(after.points.filter((p) => p.evidenceTier === 'E5' && p.evidenceTierKind === 'E5-echo').length, 126)
  assert.equal(after.points.filter((p) => !p.evidenceTier).length, 2, '用户卡不该被乱标 E5')

  // 只读审计：126/126 E5；shadow 0 写入；data/raw 未动
  const au = spawnSync(NODE, ['scripts/belief-audit.mjs', '--sea', sea, '--json'], { cwd: CWD, env, encoding: 'utf8', timeout: 120000 })
  assert.equal(au.status, 0, (au.stderr || au.stdout || '').slice(0, 800))
  const auj = JSON.parse(au.stdout)
  assert.equal(auj.ok, true)
  assert.equal(auj.self.total, 126)
  assert.equal(auj.self.e5, 126)
  assert.equal(auj.self.materialized, 126)
  assert.equal(auj.shadow.writes, 0)
  assert.equal(auj.shadow.autoReviseEnabled, false)
  assert.equal(auj.sideEffects.writes, 0)
  assert.equal(auj.sideEffects.dataUnchanged, true)
  assert.equal(auj.sideEffects.rawUnchanged, true)

  // trace 里能看见 E5 档（126 自证不叫「有原话」）
  const tr = await traceTool.execute({ id: 6, sea }, {})
  assert.equal(tr.ok, true)
  assert.match(String(tr.log || ''), /证据档：E5/, 'trace 没显示 E5：' + String(tr.log || '').slice(0, 300))
  assert.match(String(tr.log || ''), /旧证据回写/, 'trace 应标旧回写/自证')
})

test('belief-rollback-drill：L6/L5 回滚演练全过，live 根拒写', () => {
  const r = spawnSync(NODE, ['scripts/belief-rollback-drill.mjs', '--json'], {
    cwd: CWD, env: childEnv({ home: TEST_HOME }), encoding: 'utf8', timeout: 120000,
  })
  assert.equal(r.status, 0, (r.stderr || r.stdout || '').slice(0, 900))
  const j = JSON.parse(r.stdout)
  assert.equal(j.ok, true)
  assert.equal(j.rawTouched, false)
  assert.ok(j.checks.length >= 20)
  assert.equal(j.checks.every((c) => c.ok), true, j.checks.filter((c) => !c.ok).map((c) => c.name).join('; '))
})
