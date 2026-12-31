#!/usr/bin/env node
/**
 * H25 外来文档库产品层 guard（2026-12-29，task-215）
 * =================================================
 * 背景：T2-50k / T2-3371 是「外来文档库」形状（polarity=0 / entities=[]，`_personalLib=false`，>500 条）。
 * 它们的最终序由 shihai-fuse 决定，但产品层有三处剪切会覆盖/削掉 fuse 次序：
 *   1) `_fc` 命中整批 hoist 到最前（fusion-search 500 分白名单）→ T2-3371 top1 76.0（组件/关 fusion 85.5）；
 *   2) MIN_SCORE=0.12/0.20 把不在 `_fc` 里的 fuse 前排卡切掉（T2-50k 50k 档 200→150）；
 *   3) pickDiverse dmax=3 压同主题（3371 lex 86/200 题输出 <20）。
 * H25 修法（只对外来文档库，默认开；`C2_FOREIGN_DOC=0` 整组回退；`C2_FOREIGN_DIV=0` 只收回多样性放宽）：
 *   - `_foreignDoc = _personalLib === false && _libN0 > 500 && C2_FOREIGN_DOC !== '0'`
 *   - `_foreignDoc` 时不 hoist `_fc`、MIN_SCORE=0、`_dmax=limit`。
 * 个人记忆（entities/polarity 非空）、LoCoMo/LME（memory_add 卡带提取实体 → personal）、小库（≤500）逐项不变。
 *
 * 本测试用临时 HOME+root 验证（不碰 live）：
 *   1) 外来文档库（520 条，无 entities/polarity）：hoist 跳过 → fuse 次序生效，目标 #1 第一；ILLNESS 意图卡 #2 不再抢 top1；
 *   2) 同 fixture + `C2_FOREIGN_DOC=0`：回退旧行为 → #2（_fc 命中）第一；min=0.12、dmax=3；
 *   3) 个人记忆形状（520 条，entities/polarity 非空）：`foreignDoc=0`、min=0.12、dmax=3、hoist 仍生效（#2 第一）→ 默认路径不变；
 *   4) 小库（60 条外来文档，≤500）：`foreignDoc=0` → 不变（#2 第一、dmax=3）；
 *   5) `C2_FOREIGN_DIV=0`：外来库仍跳过 hoist / min=0，但 dmax=3（只收回多样性放宽）。
 *
 * 跑法：node --test tests/fusion-h25-foreign-doc.mjs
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
const CASE = 'H25_CASE'

function doc(id, title, text, extra = {}) {
  return {
    id, title, titleFull: title, text, alias: '', kind: 'fact', tag: '', era: 'dsh', imp: 0.5, src: 'probe',
    x: 0, y: 0, z: 0, born: Date.UTC(2026, 0, 1), lastSeen: Date.UTC(2026, 0, 1), recallCount: 0, strength: 0,
    arousal: 0, polarity: 0, category: [], entities: [], confidence: 0.5, origin: 'import', open: false,
    layer: 'experience', layerWhy: 'H25 测试', evidenceSource: 'explicit', ...extra,
  }
}

function buildDocs(c) {
  const personal = c === 'personal' || c === 'personal-old'
  const small = c === 'small'
  const extra = personal ? { polarity: 1, entities: ['测试人'] } : {}
  const out = []
  // #1 原样含整句（fuse 第一）；#2 命中 ILLNESS 意图（住院/手术/头孢/吊针）但只沾「什么」→ _fc 命中、fuse 排在 #1 后。
  out.push(doc(1, '我生过什么病', '我生过什么病——这句话就是原样记下的那一条，别的没写。', extra))
  out.push(doc(2, '住院手术记录', '他住院做过手术，头孢吊针打了八天；别的一概没提，问什么都能对上。', extra))
  const N = small ? 60 : 520
  for (let i = 3; i <= N; i++) out.push(doc(i, '日常记录' + i, '这是第' + i + '条无关记录，讲天气、通勤和晚饭。', extra))
  return out
}

async function child() {
  const root = process.env.CONSCIOUSNESS_HOME
  const sea = 'main'
  const seaDir = join(root, 'seas', sea)
  mkdirSync(seaDir, { recursive: true })
  const c = process.env[CASE] || 'hoist'
  const pts = buildDocs(c)
  writeFileSync(join(seaDir, 'data.json'), JSON.stringify({ schema: 1, points: pts, edges: [] }), 'utf8')
  const { searchTool } = await import('../lib/tools.js')
  const r = await searchTool.execute({ query: '我生过什么病', sea, limit: 10, review: false }, {})
  const ids = [...String(r.log || '').matchAll(/· #(\d+)/g)].map((m) => Number(m[1]))
  console.log('__RESULT__' + JSON.stringify({ ok: r.ok, ids, ap: r.ap, points: pts.length }))
}

if (process.env[CASE]) {
  child().then(() => process.exit(0)).catch((e) => { console.error('H25 CHILD FAIL ' + ((e && e.stack) || e)); process.exit(1) })
} else {
  const runCase = (c, extra = {}) => {
    const root = tempRoot('h25-' + c)
    const env = childEnv({
      home: TEST_HOME, root,
      extra: { [CASE]: c, C2_TRACE: '1', C2_NO_EMBED: '1', ...extra },
    })
    if (!('C2_FOREIGN_DOC' in extra)) delete env.C2_FOREIGN_DOC
    if (!('C2_FOREIGN_DIV' in extra)) delete env.C2_FOREIGN_DIV
    const r = spawnSync(process.execPath, ['--no-warnings', SELF], { env, encoding: 'utf8', timeout: 180000, windowsHide: true })
    const line = String(r.stdout || '').split(/\r?\n/).filter((x) => x.startsWith('__RESULT__')).pop()
    let res = null
    try { res = JSON.parse(String(line || '').slice('__RESULT__'.length)) } catch {}
    return { r, res, out: String(r.stdout || '') + '\n' + String(r.stderr || '') }
  }

  test('H25 外来文档库（520 条）：_fc hoist 跳过，fuse 次序生效 → #1 第一、#2 不再抢 top1', () => {
    const a = runCase('hoist')
    assert.equal(a.r.status, 0, '子进程失败：' + a.out.slice(-1200))
    assert.ok(a.res && a.res.ok === true, 'search 未成功：' + a.out.slice(-600))
    assert.equal(a.res.ids[0], 1, '目标 #1 应在 top1：' + a.res.ids.join(','))
    assert.ok(a.res.ids.includes(2), '#2 仍应在结果里：' + a.res.ids.join(','))
    assert.match(a.out, /\[cut\] beforeMin=\d+ min=0 /, '外来库 MIN_SCORE 应为 0：' + a.out.slice(-900))
    assert.match(a.out, /foreignDoc=1/, '应判定为外来文档库：' + a.out.slice(-900))
    assert.match(a.out, /\[fc-hoist\] skip=foreignDoc hits=1/, '应跳过 _fc hoist：' + a.out.slice(-900))
    assert.match(a.out, /\[cut\] scored=\d+ picked=\d+ limit=10 dmax=10/, '外来库 dmax 应放开到 limit：' + a.out.slice(-900))
  })

  test('H25 回退 C2_FOREIGN_DOC=0：恢复旧行为（_fc hoist 生效 → #2 第一；min=0.12；dmax=3）', () => {
    const a = runCase('hoist', { C2_FOREIGN_DOC: '0' })
    assert.equal(a.r.status, 0, '子进程失败：' + a.out.slice(-1200))
    assert.ok(a.res && a.res.ok === true, 'search 未成功：' + a.out.slice(-600))
    assert.equal(a.res.ids[0], 2, '回退后 _fc 命中的 #2 应回 top1：' + a.res.ids.join(','))
    assert.ok(a.res.ids.includes(1), '#1 仍应在结果里：' + a.res.ids.join(','))
    assert.match(a.out, /\[cut\] beforeMin=\d+ min=0\.12 /, '回退后 MIN_SCORE 应回 0.12：' + a.out.slice(-900))
    assert.match(a.out, /foreignDoc=0/, '回退后应不算外来文档库：' + a.out.slice(-900))
    assert.doesNotMatch(a.out, /\[fc-hoist\] skip=foreignDoc/, '回退后不应跳过 hoist：' + a.out.slice(-900))
    assert.match(a.out, /\[cut\] scored=\d+ picked=\d+ limit=10 dmax=3/, '回退后 dmax 应回 3：' + a.out.slice(-900))
  })

  test('H25 个人记忆形状（520 条，entities/polarity 非空）：默认路径逐项不变（foreignDoc=0、hoist 仍生效）', () => {
    const a = runCase('personal')
    assert.equal(a.r.status, 0, '子进程失败：' + a.out.slice(-1200))
    assert.ok(a.res && a.res.ok === true, 'search 未成功：' + a.out.slice(-600))
    assert.equal(a.res.ids[0], 2, '个人记忆仍走 _fc hoist（#2 第一）：' + a.res.ids.join(','))
    assert.match(a.out, /\[cut\] beforeMin=\d+ min=0\.12 /, '个人记忆 MIN_SCORE 应保持 0.12：' + a.out.slice(-900))
    assert.match(a.out, /foreignDoc=0/, '个人记忆不应判为外来文档库：' + a.out.slice(-900))
    assert.doesNotMatch(a.out, /\[fc-hoist\] skip=foreignDoc/, '个人记忆不应跳过 hoist：' + a.out.slice(-900))
    assert.match(a.out, /\[cut\] scored=\d+ picked=\d+ limit=10 dmax=3/, '个人记忆 dmax 应保持 3：' + a.out.slice(-900))
  })

  test('H25 小库（60 条外来文档，≤500）：不触发外来文档库放宽（min=0.12、dmax=3、hoist 生效）', () => {
    const a = runCase('small')
    assert.equal(a.r.status, 0, '子进程失败：' + a.out.slice(-1200))
    assert.ok(a.res && a.res.ok === true, 'search 未成功：' + a.out.slice(-600))
    assert.equal(a.res.ids[0], 2, '小库仍走旧行为（#2 第一）：' + a.res.ids.join(','))
    assert.match(a.out, /\[cut\] beforeMin=\d+ min=0\.12 /, '小库 MIN_SCORE 应保持 0.12：' + a.out.slice(-900))
    assert.match(a.out, /foreignDoc=0/, '小库不应判为外来文档库：' + a.out.slice(-900))
    assert.doesNotMatch(a.out, /\[fc-hoist\] skip=foreignDoc/, '小库不应跳过 hoist：' + a.out.slice(-900))
    assert.match(a.out, /\[cut\] scored=\d+ picked=\d+ limit=10 dmax=3/, '小库 dmax 应保持 3：' + a.out.slice(-900))
  })

  test('H25 C2_FOREIGN_DIV=0：只收回多样性放宽（dmax=3），hoist 跳过 / min=0 仍生效', () => {
    const a = runCase('hoist', { C2_FOREIGN_DIV: '0' })
    assert.equal(a.r.status, 0, '子进程失败：' + a.out.slice(-1200))
    assert.ok(a.res && a.res.ok === true, 'search 未成功：' + a.out.slice(-600))
    assert.equal(a.res.ids[0], 1, '目标 #1 仍应第一：' + a.res.ids.join(','))
    assert.match(a.out, /\[fc-hoist\] skip=foreignDoc/, '仍应跳过 hoist：' + a.out.slice(-900))
    assert.match(a.out, /\[cut\] beforeMin=\d+ min=0 /, 'MIN_SCORE 仍为 0：' + a.out.slice(-900))
    assert.match(a.out, /\[cut\] scored=\d+ picked=\d+ limit=10 dmax=3/, 'dmax 应收回 3：' + a.out.slice(-900))
  })
}
