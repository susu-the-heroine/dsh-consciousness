/**
 * 2026-12-28 live 验收补丁回归（第一次重开后 live 抓到的问题）：
 *   1) DSH 一步一次注入，同一用户轮的多次 recordTurnOpen 必须复用同一个 turn（按 rawRef 行/同 query）；
 *   2) 8 个 shitai_* 工具必须带 DSH 0.8.0 要求的 output { schema, render }，否则启动被拒；
 *   3) 侧栏只保留一个「识海」入口，不再多挂「识胎」图标（/shitai 路由仍兼容）。
 */
import './helpers/test-isolation.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, rmSync, writeFileSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ensureLayout, writeJsonAtomic } from '../lib/fusion-root.js'
import { recordTurnOpen, recordTurnClose } from '../lib/fusion-runtime.js'
import { readTurnsForSea } from '../lib/fusion-turn.js'
import { listFusionTools, FUSION_TOOL_NAMES } from '../lib/fusion-tools.js'
import { listLifeSeas } from '../lib/fusion-life.js'

function seed(root) {
  const l = ensureLayout(root)
  writeJsonAtomic(join(l.identity, 'identity.json'), { version: 1, name: '甲', relationship: '并肩', tone: { style: '短', address: '你' }, boundaries: [], goals: [], projects: [] })
  writeJsonAtomic(join(l.identity, 'persona.json'), { text: '人格' })
  for (const f of ['identity.jsonl', 'self.jsonl', 'narrative.jsonl', 'episodes.jsonl']) writeFileSync(join(l.identity, f), '')
  writeJsonAtomic(join(l.evidence, 'data.json'), { points: [{ id: 1, title: '卡', text: '内容', strength: 10 }], edges: [] })
  writeFileSync(join(l.raw, '2026-12-28.jsonl'), JSON.stringify({ at: 1, who: 'user', text: '原话' }) + '\n')
  return l
}

test('同一轮多次注入复用同一个 turn（rawRef 同文件同行）；不同行才开新轮', () => {
  const root = mkdtempSync(join(tmpdir(), 'fusion-live-fix-turn-'))
  try {
    seed(root)
    const rawRef = { file: '2026-12-28.jsonl', line: 1, quote: '原话' }
    const t1 = recordTurnOpen({ root, sid: 's1', query: '原话', out: '注入A', mode: 'on', rawRef })
    const t2 = recordTurnOpen({ root, sid: 's1', query: '原话', out: '注入B', mode: 'on', rawRef })
    assert.ok(t1, '第一轮要开')
    assert.equal(t2, t1, '同 rawRef 的第二次注入必须复用')
    let rows = readTurnsForSea(root, 'main')
    assert.equal(rows.filter((x) => x.state === 'open').length, 1, '只能有一条 open')
    const closed = recordTurnClose({ root, sid: 's1', reply: '回话', replyRef: rawRef })
    assert.equal(closed, t1)
    rows = readTurnsForSea(root, 'main')
    assert.equal(rows.length, 1, '一轮只留一条 turn')
    assert.equal(rows[0].state, 'closed')
    const t3 = recordTurnOpen({ root, sid: 's1', query: '下一句', out: '注入C', mode: 'on', rawRef: { file: '2026-12-28.jsonl', line: 2 } })
    assert.notEqual(t3, t1, '换了一行原话要开新轮')
    const row3 = readTurnsForSea(root, 'main').find((x) => x.turnId === t3)
    assert.equal(row3.prevTurnId, t1, 'prevTurnId 指上一轮')
  } finally { try { rmSync(root, { recursive: true, force: true }) } catch {} }
})

test('8 个 shitai_* 都带 output { schema, render }（DSH 0.8.0 启动契约）', () => {
  const tools = listFusionTools()
  assert.equal(tools.length, 8)
  for (const name of FUSION_TOOL_NAMES) {
    const t = tools.find((x) => x.name === name)
    assert.ok(t, '缺工具 ' + name)
    assert.ok(t.output && t.output.schema && t.output.schema.type === 'object', name + ' 缺 output.schema')
    assert.equal(typeof t.output.render, 'function', name + ' 缺 output.render')
    const rendered = t.output.render({}, { ok: true, log: '说明' })
    assert.ok(Array.isArray(rendered) && rendered[0] && rendered[0].type === 'text', name + ' render 要回文本块')
  }
})

test('侧栏只注册一个识海入口，不再多挂识胎图标；/shitai 路由仍保留', () => {
  const c = readFileSync(new URL('../client.js', import.meta.url), 'utf8')
  assert.equal(c.includes('dsh-consciousness2-shitai'), false, 'client.js 不应再注册第二个识胎入口')
  assert.equal(c.includes('sidebar.panellist.shitai'), false, 'client.js 不应再挂第二个 sidebar 图标')
  assert.equal(c.includes("label: '识海'"), true, '识海入口要保留')
})

test('listLifeSeas 不把 identity-life 里的 .json 状态文件（如 main.distill.json）当成海', () => {
  const root = mkdtempSync(join(tmpdir(), 'fusion-live-fix-life-'))
  try {
    const l = ensureLayout(root)
    const life = join(l.state, 'identity-life')
    mkdirSync(life, { recursive: true })
    writeFileSync(join(life, 'main.distill.json'), '{"lastCount":1}')
    writeFileSync(join(life, 'main.jsonl'), '{"sea":"main"}\n')
    writeFileSync(join(life, 'beta.pending.jsonl'), '{"kind":"self-due"}\n')
    const seas = listLifeSeas(root)
    assert.deepEqual(seas, ['main', 'beta'], '只认 *.jsonl / *.pending.jsonl，不认 .json 状态文件')
  } finally { try { rmSync(root, { recursive: true, force: true }) } catch {} }
})
