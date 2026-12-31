import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

test('旧引擎按海：窗口绑定→海；称呼/自述读新根每海胎，main 读新根 identity/', async () => {
  const root = mkdtempSync(join(tmpdir(), 'engine-sea-'))
  const oldEnv = process.env.CONSCIOUSNESS_HOME
  try {
    mkdirSync(join(root, 'identity'), { recursive: true })
    mkdirSync(join(root, 'state'), { recursive: true })
    mkdirSync(join(root, 'seas', 'xiaoming', 'identity'), { recursive: true })
    mkdirSync(join(root, 'seas', 'xiaohong', 'identity'), { recursive: true })
    writeFileSync(join(root, 'identity', 'identity.json'), JSON.stringify({ version: 2, name: '大肥鱼', tone: { address: '苏苏侠' } }))
    writeFileSync(join(root, 'identity', 'self.jsonl'), JSON.stringify({ id: 'm1', text: '我是大肥鱼', selfAt: '2026-12-28T00:00:00Z' }) + '\n')
    writeFileSync(join(root, 'seas', 'xiaoming', 'identity', 'identity.json'), JSON.stringify({ version: 1, name: '小明', tone: { address: '小明' } }))
    writeFileSync(join(root, 'seas', 'xiaoming', 'identity', 'self.jsonl'), JSON.stringify({ id: 'x1', text: '我是小明', selfAt: '2026-12-28T00:00:00Z' }) + '\n')
    writeFileSync(join(root, 'seas', 'xiaohong', 'identity', 'identity.json'), JSON.stringify({ version: 1, name: '小红', tone: { address: '小红' } }))
    writeFileSync(join(root, 'seas', 'xiaohong', 'identity', 'self.jsonl'), JSON.stringify({ id: 'h1', text: '我是小红', selfAt: '2026-12-28T00:00:00Z' }) + '\n')
    writeFileSync(join(root, 'state', 'bindings.json'), JSON.stringify({ v: 1, bySid: { 'w-xm': { sea: 'xiaoming', at: Date.now() }, 'w-xh': { sea: 'xiaohong', at: Date.now() } } }))
    process.env.CONSCIOUSNESS_HOME = root
    const { seaOfSession } = await import('../lib/session.js')
    const { selfForInject } = await import('../lib/self-note.js')
    const { hisNameForSea } = await import('../lib/inject.js')
    assert.equal(seaOfSession('w-xm'), 'xiaoming')
    assert.equal(seaOfSession('w-xh'), 'xiaohong')
    assert.equal(seaOfSession('w-new'), 'main')
    assert.equal(hisNameForSea('xiaoming'), '小明')
    assert.equal(hisNameForSea('xiaohong'), '小红')
    assert.equal(hisNameForSea('main'), '苏苏侠')
    assert.equal(selfForInject('xiaoming').text, '我是小明')
    assert.equal(selfForInject('xiaohong').text, '我是小红')
    assert.equal(selfForInject('main').text, '我是大肥鱼')
  } finally {
    if (oldEnv === undefined) delete process.env.CONSCIOUSNESS_HOME; else process.env.CONSCIOUSNESS_HOME = oldEnv
    rmSync(root, { recursive: true, force: true })
  }
})
