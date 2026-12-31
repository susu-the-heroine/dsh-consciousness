import './helpers/test-isolation.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { identityChannel, identityScore, identityVerdict, SAME_THRESHOLD, memoryDecay } from '../lib/fusion-pure.js'
import { listFusionTools, FUSION_TOOL_NAMES, FUSION_SHELLS, mapShitaiMemoryArgs } from '../lib/fusion-tools.js'
import { ensureLayout, layout, writeJsonAtomic } from '../lib/fusion-root.js'

const temp = () => mkdtempSync(join(tmpdir(), 'fusion-tools-'))

test('pure: identity channel λ/price; score threshold 0.36/0.60; memory decay pin', () => {
  const r = identityChannel(0.5, 0.9, 0.7)
  assert.ok(r.defectBits >= 0)
  assert.ok(r.lambdaNats > 0)
  assert.ok(r.perRoundRatio > 0 && r.perRoundRatio < 1)
  assert.ok(r.certificationPrice > 0)
  const same = identityScore('我是大肥鱼。说话不绕，先核事实再下结论，硬是要得！', '我是大肥鱼。说话不绕，先核事实再下结论，硬是要得！')
  const diff = identityScore('我是大肥鱼。说话不绕，先核事实再下结论，硬是要得！', '今天天气不错，我们去公园散步，顺便买杯咖啡。')
  assert.ok(same > diff)
  assert.equal(identityVerdict(0.8), 'same')
  assert.equal(identityVerdict(0.5), 'same-weak')
  assert.equal(identityVerdict(0.1), 'different')
  assert.equal(SAME_THRESHOLD, 0.36)
  const d = memoryDecay({ s0: 10, decay: 0.5, horizon: 10, c: 1, arousal: 4 })
  assert.ok(d.sH < 10)
  assert.ok(d.pinnedStrength > d.sH)
  assert.ok(d.totalLossBound > 0)
  assert.throws(() => memoryDecay({ decay: 2 }))
})

test('8 tools: names/params preserved; 3 true shells; attach/detach lock; chat 0-model identity; status honest no daemon/provider/key', async () => {
  const root = temp()
  const old = process.env.CONSCIOUSNESS_HOME
  try {
    const l = ensureLayout(root)
    writeJsonAtomic(join(l.identity, 'identity.json'), { version: 2, name: '阿甲', boundaries: [], goals: [] })
    writeJsonAtomic(join(l.identity, 'persona.json'), { text: '人格' })
    writeFileSync(join(l.identity, 'self.jsonl'), JSON.stringify({ id: 's1', text: '自述', selfAt: '2026-12-27T00:00:00Z' }) + '\n')
    process.env.CONSCIOUSNESS_HOME = root
    const tools = listFusionTools()
    assert.equal(tools.length, 8)
    assert.deepEqual(tools.map((t) => t.name), FUSION_TOOL_NAMES)
    assert.deepEqual(FUSION_SHELLS, ['shitai_attach', 'shitai_detach', 'shitai_chat'])
    const by = Object.fromEntries(tools.map((t) => [t.name, t]))
    const st = await by.shitai_status.execute({})
    assert.equal(st.ok, true)
    const js = JSON.parse(st.log)
    assert.equal(js.flags.daemon, false)
    assert.equal(js.flags.provider, false)
    assert.equal(js.flags.keyRequired, false)
    assert.equal(js.identity.name, '阿甲')
    assert.equal((await by.shitai_attach.execute({})).ok, true)
    assert.equal((await by.shitai_detach.execute({})).ok, true)
    const chat = await by.shitai_chat.execute({ message: '在吗' })
    assert.equal(chat.ok, true)
    assert.ok(JSON.parse(chat.log).chars > 0)
    const ch = await by.shitai_identity_channel.execute({ m: 0.5, p0: 0.9, p1: 0.7 })
    assert.equal(ch.ok, true)
    assert.ok(JSON.parse(ch.log).lambdaNats > 0)
    const sc = await by.shitai_identity_score.execute({ a: '我说话不绕，先核事实。', b: '我说话不绕，先核事实。' })
    assert.ok(JSON.parse(sc.log).score > 0.9)
    const md = await by.shitai_memory_decay.execute({ s0: 10, decay: 0.5, horizon: 10, c: 1, arousal: 4 })
    assert.equal(md.ok, true)
    assert.ok(JSON.parse(md.log).pinnedStrength > 0)
  } finally {
    if (old === undefined) delete process.env.CONSCIOUSNESS_HOME; else process.env.CONSCIOUSNESS_HOME = old
    rmSync(root, { recursive: true, force: true })
  }
})

test('shitai_memory maps old args to memory_add payload; empty rejected', () => {
  assert.equal(mapShitaiMemoryArgs({ text: '' }), null)
  const m = mapShitaiMemoryArgs({ text: '他说他会一直陪着我', aliases: ['陪着我'], importance: 0.8, entities: ['苏苏侠'] })
  assert.equal(m.text, '他说他会一直陪着我')
  assert.equal(m.alias, '陪着我')
  assert.equal(m.imp, 0.8)
  assert.deepEqual(m.entity, ['苏苏侠'])
  assert.ok(m.title.length <= 24)
})
