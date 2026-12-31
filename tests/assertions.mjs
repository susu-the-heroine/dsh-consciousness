#!/usr/bin/env node
/**
 * 断言级最小版：多句卡里只递最相关的一句，并指回原卡。
 */
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { splitAssertions, assertionsOf, bestAssertionFor, briefOfAssertion, looksLikeCodeOrDoc, MAX_ASSERTIONS } from '../lib/assertions.js'

const self = fileURLToPath(import.meta.url)

function unit() {
  const text = '我昨天买了三斤车厘子。我不吃辣，一点辣都受不了。我下周要去北京出差。'
  const list = splitAssertions(text)
  assert.equal(list.length, 3)
  assert.equal(bestAssertionFor({ id: 1, kind: 'fact', text }, '我吃辣吗').index, 1)
  assert.equal(bestAssertionFor({ id: 1, kind: 'fact', text }, '车厘子多少钱').index, 0)
  assert.equal(bestAssertionFor({ id: 1, kind: 'fact', text }, '完全无关的东西'), null)
  assert.equal(bestAssertionFor({ id: 1, kind: 'fact', text: '只有一句。' }, '这一句'), null)
  assert.equal(bestAssertionFor({ id: 1, kind: 'promise', text }, '我吃辣吗'), null)
  assert.equal(bestAssertionFor({ id: 1, kind: 'fact', text, rule: true }, '我吃辣吗'), null)
  const stored = { id: 2, kind: 'fact', assertions: ['甲。', '乙。'], text: '甲的正文。乙的正文。' }
  assert.deepEqual(assertionsOf(stored).map((x) => x.text), ['甲。', '乙。'])
  assert.equal(bestAssertionFor(stored, '乙').text, '乙。')
  const ba = bestAssertionFor({ id: 3, kind: 'fact', text }, '吃辣')
  assert.equal(ba.total, 3)
  assert.equal(ba.others.length, 2)
  assert.equal([...briefOfAssertion('一二三四五六七八九十', 5)].length, 6)
  // 太长/太碎的文档卡不当断言卡；JSON 片段不进候选
  const huge = Array.from({ length: MAX_ASSERTIONS + 3 }, (_, i) => '这是第' + i + '句很普通的话').join('。') + '。'
  assert.equal(bestAssertionFor({ id: 9, kind: 'fact', text: huge }, '第1句'), null, '碎文档被当成断言卡')
  assert.equal(looksLikeCodeOrDoc('", "kind": "feeling", "polarity": -1'), true)
  assert.equal(looksLikeCodeOrDoc('我不吃辣，一点辣都受不了。'), false)
  const mixed = '我喜欢吃苹果。\n{ "kind": "feeling", "x": 1 }\n我喜欢吃香蕉。'
  assert.equal(bestAssertionFor({ id: 10, kind: 'fact', text: mixed }, 'kind'), null, 'JSON 片段被选中')
  console.log('PASS 断言级单测：拆句/只选命中句/规则不拆/回退/指针')
}

async function child() {
  const { mkdirSync, writeFileSync } = await import('node:fs')
  const { homedir } = await import('node:os')
  const { mountAutoInject } = await import('../lib/inject.js')
  const seaDir = join(homedir(), '.dsh', 'consciousness-seas', 'main')
  mkdirSync(join(seaDir, 'raw'), { recursive: true })
  const now = Date.now()
  const base = { kind: 'fact', tag: '〔实〕', era: 'dsh', imp: 0.7, src: 'node', x: 0, y: 0, z: 0, born: now - 86400000, lastSeen: now - 3600000, recallCount: 0, strength: 30, arousal: 3, polarity: 0, category: ['事件'], evidenceRef: null, entities: [], conflictWith: [] }
  const points = [
    { ...base, id: 1, title: '日常记录', text: '我昨天买了三斤车厘子。我不吃辣，一点辣都受不了。我下周要去北京出差。' },
    { ...base, id: 2, title: '天气', text: '今天天气不错。' },
    { ...base, id: 3, title: '约定', text: '他答应给大肥鱼配机器。', kind: 'promise', open: true, promiseStatus: 'open' },
  ]
  writeFileSync(join(seaDir, 'data.json'), JSON.stringify({ points, edges: [], stats: { points: 3, edges: 0, kinds: {} } }), 'utf8')
  mountAutoInject({ on() {}, get() { return null } })
  const out = globalThis.__dshInjectBuild('test', '我吃辣吗')
  assert.match(out, /我吃辣吗|吃辣/, 'query 没进注入')
  assert.match(out, /我不吃辣/, '没有递命中的断言')
  assert.match(out, /原卡 #1，共 3 条断言/, '没有原卡指针')
  assert.doesNotMatch(out, /三斤车厘子/, '不相关的那句也递进来了')
  assert.doesNotMatch(out, /下周要去北京/, '不相关的那句也递进来了')
  console.log(JSON.stringify({ ok: true }))
}

function parent() {
  unit()
  const home = mkdtempSync(join(tmpdir(), 'shihai-assertions-'))
  try {
    const r = spawnSync(process.execPath, [self], {
      env: { ...process.env, SHIHAI_ASSERT_CHILD: '1', USERPROFILE: home, HOME: home, C2_NO_REFUSAL_LOG: '1' },
      encoding: 'utf8', timeout: 120000,
    })
    if (r.status !== 0) throw new Error('子进程失败：' + (r.stderr || r.stdout || '').slice(0, 1800))
    const last = (r.stdout || '').trim().split(/\r?\n/).filter(Boolean).pop()
    assert.equal(JSON.parse(last).ok, true)
    console.log('PASS 断言级端到端：多句卡只递命中句 + 原卡指针，别句不混进来')
  } finally {
    rmSync(home, { recursive: true, force: true })
  }
}

try {
  if (process.env.SHIHAI_ASSERT_CHILD === '1') await child()
  else parent()
} catch (e) {
  console.error('FAIL ' + (e && e.stack ? e.stack : e))
  process.exitCode = 1
}
