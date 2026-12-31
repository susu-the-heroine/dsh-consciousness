#!/usr/bin/env node
/**
 * 改口判定端到端：隔离临时 HOME，走真实 memory_add → data.json。
 * 验三件事：真改口要标；长无关文本不误标；不同主语不误标。
 */
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const self = fileURLToPath(import.meta.url)

async function child() {
  const { addTool } = await import('../lib/tools.js')
  const { readSea } = await import('../lib/store.js')
  const sea = 'e2e-conflict'
  const exec = (sid) => ({ agent: { session: { header: { id: sid } } } })
  const add = async (title, text, extra = {}) => {
    const r = await addTool.execute({
      title, text, kind: 'fact', sea, imp: 0.6, arousal: 3, ...extra,
    }, exec('sid-' + title))
    assert.ok(r && r.ok, 'memory_add 失败：' + JSON.stringify(r))
    const d = readSea(sea)
    const p = (d.points || []).find((x) => x.title === title)
    assert.ok(p, '没找到刚写的记忆：' + title)
    return { r, p, d }
  }
  const conflictWith = (p, id) => Array.isArray(p.conflictWith)
    && p.conflictWith.some((x) => Number(x && x.id ? x.id : x) === Number(id))

  // 1. 真改口：标冲突，旧条挂 supersededBy
  const a = await add('不吃辣旧话', '我不吃辣，一点辣都受不了。')
  const b = await add('吃辣新话', '昨晚吃了爆辣火锅，辣得直冒汗。')
  assert.ok(conflictWith(b.p, a.p.id), '真改口没有挂 conflictWith')
  const aAfter = (readSea(sea).points || []).find((x) => x.id === a.p.id)
  assert.equal(Number(aAfter.supersededBy), Number(b.p.id), '旧条没有挂 supersededBy')
  assert.match(b.r.log, /说反话|改口|冲突|有点像/, '回执里没有提冲突')

  // 2. 真库误报的形状：长文本、各带否定、话题不搭，不能标
  const c = await add('衰减参数', '今天把衰减参数和归档阈值又看了一遍，没动缓存，先把数据记下来。后面还要把导出格式补齐，免得列表和详情对不上。')
  const d = await add('定理清单', '下午重新数了三守恒的定理清单，确认没有漏项，把发布稿里的数也改了。现在只剩一段复现说明要补。')
  assert.equal(conflictWith(d.p, c.p.id), false, '长无关文本被误标冲突')
  assert.equal(Number(c.p.supersededBy) || 0, 0, '长无关旧条被误标 supersededBy')

  // 3. 不同主语：我说我，朋友说朋友
  const e = await add('不养猫', '我不养猫。')
  const f = await add('朋友养猫', '我朋友养猫。')
  assert.equal(conflictWith(f.p, e.p.id), false, '不同主语被误标冲突')
  assert.equal(Number(e.p.supersededBy) || 0, 0, '不同主语的旧条被误标 supersededBy')

  // 4. factKey 更新：同一个键、数值变了，也标
  const g = await add('旧体重', '我体重 230 斤。', { factKey: 'test.weight' })
  const h = await add('新体重', '我现在体重 160 斤。', { factKey: 'test.weight' })
  assert.ok(conflictWith(h.p, g.p.id), '同 factKey 改口没有挂 conflictWith')
  const gAfter = (readSea(sea).points || []).find((x) => x.id === g.p.id)
  assert.equal(Number(gAfter.supersededBy), Number(h.p.id), '同 factKey 旧条没有挂 supersededBy')

  console.log(JSON.stringify({ ok: true, ids: [a.p.id, b.p.id, c.p.id, d.p.id, e.p.id, f.p.id, g.p.id, h.p.id] }))
}

function parent() {
  const home = mkdtempSync(join(tmpdir(), 'shihai-conflict-e2e-'))
  try {
    const r = spawnSync(process.execPath, [self], {
      env: { ...process.env, SHIHAI_E2E_CHILD: '1', USERPROFILE: home, HOME: home, DSH_WRITER: 'js', DSH_CONFLICT_AUTO: '1', C2_NO_REFUSAL_LOG: '1' },
      encoding: 'utf8', timeout: 120000,
    })
    if (r.status !== 0) throw new Error('子进程失败：' + (r.stderr || r.stdout || '').slice(0, 1500))
    const last = (r.stdout || '').trim().split(/\r?\n/).filter(Boolean).pop()
    assert.equal(JSON.parse(last).ok, true)
    console.log('PASS 改口端到端：真改口标、长无关不标、不同主语不标、factKey 更新标')
  } finally {
    rmSync(home, { recursive: true, force: true })
  }
}

try {
  if (process.env.SHIHAI_E2E_CHILD === '1') await child()
  else parent()
} catch (e) {
  console.error('FAIL ' + (e && e.stack ? e.stack : e))
  process.exitCode = 1
}
