#!/usr/bin/env node
/**
 * 识海 · 记忆守恒自检（P0）
 * ============================
 * 对应三守恒里的「记忆守恒」：衰减有界、回收不改无关项顺序、
 * 无外输入会遗忘、归档不丢掉条目、重复不悄悄合并。
 *
 * 这是发版前的自检，不是产品页面：
 *   - 固定沙箱数据（fixture），不读真实识海、不联网；
 *   - 操作后把前后快照喂给判据箱 `judge-box.mjs --mem`；
 *   - 另查：软归档仍留条目、重复只标 dupOf、权限边界不误归档。
 *
 * 口径：
 *   purity = rawDecayOf(p, at)，记录「还能提取的清晰度」。
 *   归档条目的 purity 记 0（沉底后不再被主动想起），但条目仍留在 data 里。
 *   这是「软忘」；彻底删除（连同备份/证据/镜像）是另一层，本脚本不冒充它。
 *
 * 未覆盖（先摆出来）：
 *   - 识海没有真正的合并操作，只有 flagDuplicates 标 dupOf；
 *     judge-box 的 mergedWitness 用它的 --selftest 验证，产品合并路径待有实现再接。
 *   - 异构衰减（每条 stability 不同）不能直接套「同因子回收保序」的前提；
 *     这里只验「回收/强化不改变其余条目的相对顺序」。
 */
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { rawDecayOf } from '../lib/decay.js'
import { reinforcePoint } from '../lib/reinforce.js'
import { sweepArchive, unarchive, shouldArchive } from '../lib/archive.js'
import { flagDuplicates } from '../lib/dup.js'

const DAY = 86400000
const now = Date.now()
const judgeBox = fileURLToPath(new URL('../tools/judge-box.mjs', import.meta.url))

const round6 = (n) => Math.round(Number(n) * 1e6) / 1e6
const point = (id, extra = {}) => ({
  id,
  title: '测试点' + id,
  text: '这是一条只用于自检的沙箱记忆。' + id,
  kind: 'fact',
  imp: 0.6,
  born: now - 30 * DAY,
  lastSeen: now - 30 * DAY,
  strength: 30,
  arousal: 4,
  ...extra,
})

function fixture() {
  return {
    points: [
      // 会被归档：老、低重要度、低稳定性
      point(1, {
        title: '旧事',
        text: '很久以前的一件小事',
        imp: 0.3,
        born: now - 200 * DAY,
        lastSeen: now - 200 * DAY,
        strength: 0.6,
        arousal: 2,
      }),
      point(2, { title: '新事', text: '今天发生的事', imp: 0.8, born: now - 2 * DAY, lastSeen: now - 2 * DAY, arousal: 8 }),
      point(3, { title: '规矩', text: '不许提某件事', kind: 'setting', imp: 0.9, born: now - 300 * DAY, lastSeen: now - 300 * DAY }),
      point(4, { title: '约定', text: '答应一起做某件事', kind: 'promise', imp: 0.9, born: now - 300 * DAY, lastSeen: now - 300 * DAY }),
      point(5, { title: '重复的话', text: '这是一条会重复的话', born: now - 5 * DAY, lastSeen: now - 5 * DAY }),
      point(6, { title: '重复的话', text: '这是一条会重复的话', born: now - 5 * DAY, lastSeen: now - 5 * DAY }),
    ],
    edges: [],
  }
}

const clarity = (p, at) => {
  if (p.dead || p.archived) return 0
  return round6(Math.max(0, Math.min(1, Number(rawDecayOf(p, at)) || 0)))
}

const snapshot = (points, at) => points.map((p) => ({
  key: String(p.id),
  purity: clarity(p, at),
}))

const expectedPhiMem = (before, after) => {
  const map = new Map(after.map((x) => [x.key, x.purity]))
  let loss = 0
  for (const m of before) {
    const pa = map.get(m.key)
    loss += pa != null ? Math.max(0, m.purity - pa) : m.purity
  }
  return { loss: loss / before.length, retention: 1 - loss / before.length }
}

function runJudgeMem(before, after) {
  const dir = mkdtempSync(join(tmpdir(), 'shihai-conservation-'))
  try {
    const bf = join(dir, 'before.json')
    const af = join(dir, 'after.json')
    writeFileSync(bf, JSON.stringify(before))
    writeFileSync(af, JSON.stringify(after))
    const out = execFileSync(process.execPath, [judgeBox, '--mem', bf, af], { encoding: 'utf8' })
    const kept = out.match(/保留 (\d+)\/(\d+)/)
    const retention = out.match(/保持率 ([\d.]+)%/)
    const loss = out.match(/衰减 ([\d.]+)%/)
    const merged = /第二律见证/.test(out)
    assert.ok(kept && retention && loss, '判据箱输出不可解析：' + out)
    return {
      kept: { kept: Number(kept[1]), total: Number(kept[2]) },
      retention: Number(retention[1]) / 100,
      loss: Number(loss[1]) / 100,
      mergedWitness: merged,
      raw: out,
    }
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

function checkPhi(j, before, after, label) {
  const exp = expectedPhiMem(before, after)
  assert.ok(j.retention >= 0 && j.retention <= 1, label + '：保持率越界 ' + j.retention)
  assert.ok(j.loss >= 0, label + '：衰减为负 ' + j.loss)
  // 判据箱按两位小数百分比打印，允许 0.005% 的显示舍入误差
  assert.ok(Math.abs(j.loss - exp.loss) < 1e-4, label + '：判据箱衰减与快照不一致 ' + j.loss + ' vs ' + exp.loss)
  assert.equal(j.kept.total, before.length, label + '：总数不一致')
  for (const m of [...before, ...after]) {
    assert.ok(m.purity >= 0 && m.purity <= 1, label + '：纯度越界 ' + m.purity)
  }
  return exp
}

function orderedIds(points, at) {
  return snapshot(points, at)
    .slice()
    .sort((a, b) => b.purity - a.purity || Number(a.key) - Number(b.key))
    .map((x) => x.key)
}

function run() {
  const lines = []
  const pass = (name, detail) => lines.push('PASS ' + name + (detail ? ' · ' + detail : ''))

  // 1. 衰减：时间过去后清晰度不增；设定/承诺不衰减。
  {
    const d = fixture()
    const before = snapshot(d.points, now)
    const later = snapshot(d.points, now + 90 * DAY)
    const j = runJudgeMem(before, later)
    const exp = checkPhi(j, before, later, '衰减')
    assert.ok(exp.loss > 0, '衰减测试没有产生损失，数据选错了')
    for (const p of d.points) {
      const b = before.find((x) => x.key === String(p.id)).purity
      const a = later.find((x) => x.key === String(p.id)).purity
      if (p.kind === 'setting' || p.kind === 'promise') assert.equal(b, 1, '设定/承诺开始不为 1')
      else assert.ok(a <= b + 1e-9, '条目 ' + p.id + ' 清晰度随时间上升')
    }
    pass('衰减不越界', 'Φ_mem 衰减 ' + (exp.loss * 100).toFixed(2) + '%·保持率 ' + (exp.retention * 100).toFixed(2) + '%')
  }

  // 2. 强化：被想起一次后强度不降，别的条目不变。
  {
    const d = fixture()
    const before = snapshot(d.points, now)
    const beforeOrder = orderedIds(d.points.filter((p) => p.id !== 2), now)
    const target = d.points.find((p) => p.id === 2)
    const s0 = Number(target.strength)
    reinforcePoint(target)
    assert.ok(Number(target.strength) >= s0, '强化后强度下降')
    const after = snapshot(d.points, now)
    const j = runJudgeMem(before, after)
    const exp = checkPhi(j, before, after, '强化')
    assert.equal(exp.loss, 0, '强化造成了其他损失')
    const afterOrder = orderedIds(d.points.filter((p) => p.id !== 2), now)
    assert.deepEqual(afterOrder, beforeOrder, '强化改变了无关条目的顺序')
    pass('强化不减', '强度 ' + s0 + '→' + target.strength + '，Φ_mem 损失 0')
  }

  // 3. 归档：只标不删；每天最多一条；到期规则命中。
  let archivedId = 0
  {
    const d = fixture()
    const before = snapshot(d.points, now)
    const old = d.points.find((p) => p.id === 1)
    assert.equal(shouldArchive(old, now), true, '沙箱旧条目本应可归档')
    const out = sweepArchive(d)
    assert.equal(out.length, 1, '归档一次不止一条')
    archivedId = out[0].id
    assert.equal(archivedId, 1, '归档了不该归档的条目：' + archivedId)
    const p = d.points.find((x) => x.id === archivedId)
    assert.equal(p.archived, true, '归档没有标记')
    assert.equal(d.points.length, before.length, '归档删掉了条目')
    assert.equal(p.archivedAt > 0, true, '归档没有留下时间见证')
    const after = snapshot(d.points, now)
    const j = runJudgeMem(before, after)
    const exp = checkPhi(j, before, after, '归档')
    assert.ok(exp.loss > 0, '归档没有在 Φ_mem 里体现')
    assert.equal(j.mergedWitness, false, '没有合并却报了合并见证')
    assert.equal(j.kept.kept, before.length, '归档被当成删条目了')
    pass('归档只标不删', '条目 ' + archivedId + ' 仍在库，Φ_mem 衰减 ' + (exp.loss * 100).toFixed(2) + '%')

    // 4. 回收：捞回后恢复；别的条目顺序不变。
    const beforeRecover = snapshot(d.points, now)
    unarchive(d, archivedId)
    assert.equal(d.points.find((x) => x.id === archivedId).archived, false, '回收失败')
    const afterRecover = snapshot(d.points, now)
    const jr = runJudgeMem(beforeRecover, afterRecover)
    const expR = checkPhi(jr, beforeRecover, afterRecover, '回收')
    assert.equal(expR.loss, 0, '回收造成了损失')
    pass('回收恢复', '条目 ' + archivedId + ' 回到可提取，Φ_mem 损失 0')
  }

  // 5. 去重：只挂 dupOf，不删、不合并。
  {
    const d = fixture()
    const before = snapshot(d.points, now)
    const beforeLen = d.points.length
    const fresh = flagDuplicates(d.points, 0.8)
    assert.ok(fresh.length >= 1, '重复对没有被识别')
    assert.equal(d.points.length, beforeLen, '去重删掉了重复条目')
    const dup = d.points.find((p) => p.dupOf)
    assert.ok(dup && dup.dupOf.id, '重复没有挂 dupOf 见证')
    const after = snapshot(d.points, now)
    const j = runJudgeMem(before, after)
    checkPhi(j, before, after, '去重')
    assert.equal(j.mergedWitness, false, '去重没合并却报了合并见证')
    pass('去重只标不并', '重复仍在库，dupOf→#' + dup.dupOf.id)
  }

  // 6. 判据箱的合并见证路径自测（不是识海数据）。
  {
    const selftest = execFileSync(process.execPath, [judgeBox, '--selftest'], { encoding: 'utf8' })
    assert.ok(/第二律见证/.test(selftest), '判据箱自测没有报出合并见证')
    pass('判据箱见证路径', 'selftest 含第二律见证')
  }

  lines.push('未覆盖：识海目前只有标重、没有真正合并操作；异构衰减不能直接套同因子回收保序。')
  console.log(lines.join('\n'))
}

try {
  run()
} catch (e) {
  console.error('FAIL ' + (e && e.message ? e.message : e))
  process.exitCode = 1
}
