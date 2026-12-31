#!/usr/bin/env node
/**
 * 用法标签进注入的端到端：临时 HOME 起一个假主海，
 * 真跑 mountAutoInject → __dshInjectBuild，确认标签和说明真的出现在上下文里。
 */
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const self = fileURLToPath(import.meta.url)

async function child() {
  const { mkdirSync, writeFileSync } = await import('node:fs')
  const { homedir } = await import('node:os')
  const { mountAutoInject } = await import('../lib/inject.js')
  const seaDir = join(homedir(), '.dsh', 'consciousness-seas', 'main')
  mkdirSync(join(seaDir, 'raw'), { recursive: true })
  const now = Date.now()
  const p = (id, title, text, extra = {}) => ({
    id, title, titleFull: title, text, kind: 'fact', tag: '〔实〕', era: 'dsh', imp: 0.6,
    src: 'node' + id, x: 0, y: 0, z: 0, born: now - 86400000, lastSeen: now - 3600000,
    recallCount: 0, strength: 30, arousal: 3, polarity: 0, category: ['事件'], evidenceRef: null, ...extra,
  })
  const points = [
    p(1, '规矩', '不许提某件事', { kind: 'taboo', rule: true, imp: 0.9, strength: 60, category: ['承诺'] }),
    p(2, '约定', '答应给大肥鱼配机器', { kind: 'promise', open: true, promiseStatus: 'open', promiseWhat: '配机器', promiseWho: 'he', imp: 0.85, strength: 60 }),
    p(3, '不吃辣', '我不吃辣，一点辣都受不了。', { evidenceRef: { file: '2026-12-26.jsonl', line: 1, quote: '我不吃辣' }, confidence: 0.95, category: ['事实'] }),
    p(4, '去北京', '昨天去了北京。', { confidence: 0.85 }),
    p(5, '难受', '那天挺难受的。', { kind: 'feeling', polarity: -1, category: ['情绪'], confidence: 0.9 }),
    p(6, '没说清', '那件事还没说清。', { open: true, confidence: 0.8 }),
    p(7, '旧证据的摘要', '这是当时回写的记忆摘要，不是原话。', { evidenceRef: { file: '2026-12-26.jsonl', line: 2, quote: '回写摘要' }, category: ['事实'] }),
    p(8, '读不到原话', '指针在但 raw 里没有这行。', { evidenceRef: { file: '2026-12-26.jsonl', line: 99, quote: '缺' }, category: ['事实'] }),
    p(9, '摘要卡', '只有记忆正文，没有绑原话。', { category: ['事实'] }),
  ]
  // 旧证据指向 who=memory（记忆回写），不是用户原话；只有第 1 行是真人原话
  writeFileSync(join(seaDir, 'raw', '2026-12-26.jsonl'), [
    JSON.stringify({ at: now - 7200000, who: 'user', text: '我不吃辣，一点辣都受不了。' }),
    JSON.stringify({ at: now - 3600000, who: 'memory', text: '这是当时回写的记忆摘要，不是原话。' }),
  ].join('\n') + '\n', 'utf8')
  writeFileSync(join(seaDir, 'data.json'), JSON.stringify({ points, edges: [], stats: { points: points.length, edges: 0, kinds: {} } }), 'utf8')
  mountAutoInject({ on() {}, get() { return null } })
  assert.equal(typeof globalThis.__dshInjectBuild, 'function', '注入钩子没挂上')
  const out = globalThis.__dshInjectBuild('test', '不吃辣 旧证据 读不到 原话')
  assert.match(out, /〔事实·有原话〕/)
  assert.match(out, /〔摘要·旧证据·非原话〕/, '旧证据被打成了有原话')
  assert.match(out, /〔摘要·旧证据·没读到〕/, '断指针没有单独标')
  assert.match(out, /卡上的〔…〕是用法：/)
  const out2 = globalThis.__dshInjectBuild('test', '规矩 约定 没说清 摘要卡')
  assert.match(out2, /【还没兑现的约定】/)
  assert.match(out2, /〔约定·还没兑现〕/)
    assert.match(out2, /〔还没说清·只作线索〕/)
  assert.match(out2, /〔摘要·未绑原话〕/)
  console.log(JSON.stringify({ ok: true, len: out.length }))
}

function parent() {
  const home = mkdtempSync(join(tmpdir(), 'shihai-usage-inject-'))
  try {
    const r = spawnSync(process.execPath, [self], {
      env: { ...process.env, SHIHAI_USAGE_CHILD: '1', USERPROFILE: home, HOME: home, C2_NO_REFUSAL_LOG: '1' },
      encoding: 'utf8', timeout: 120000,
    })
    if (r.status !== 0) throw new Error('子进程失败：' + (r.stderr || r.stdout || '').slice(0, 1500))
    const last = (r.stdout || '').trim().split(/\r?\n/).filter(Boolean).pop()
    assert.equal(JSON.parse(last).ok, true)
    console.log('PASS 用法标签进注入：规矩/约定/原话/摘要/未说完都出现在上下文里')
  } finally {
    rmSync(home, { recursive: true, force: true })
  }
}

try {
  if (process.env.SHIHAI_USAGE_CHILD === '1') await child()
  else parent()
} catch (e) {
  console.error('FAIL ' + (e && e.stack ? e.stack : e))
  process.exitCode = 1
}
