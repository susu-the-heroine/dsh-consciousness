#!/usr/bin/env node
/** 影子端到端：注入开轮 → memory_add 写回执挂轮 → 关轮 → 人批提案改身份 v+1。只在临时 HOME。 */
import './helpers/test-isolation.mjs'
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
  const { addTool } = await import('../lib/tools.js')
  const { clearAutoWriteState, noteUserTurn } = await import('../lib/autowrite.js')
  const { ensureLayout, layout, writeJsonAtomic } = await import('../lib/fusion-root.js')
  const { readTurns } = await import('../lib/fusion-turn.js')
  const { recordTurnClose } = await import('../lib/fusion-runtime.js')
  const { panelCreateProposal, panelApproveProposal } = await import('../lib/fusion-panel.js')
  const { readConservationLedger } = await import('../lib/fusion-conservation.js')
  const home = homedir()
  const seaDir = join(home, '.dsh', 'consciousness-seas', 'main')
  mkdirSync(join(seaDir, 'raw'), { recursive: true })
  const now = Date.now()
  const points = [{ id: 1, title: '旧事', text: '旧事。', kind: 'fact', born: now - 86400000, lastSeen: now, category: ['事件'], evidenceRef: null, entities: [], conflictWith: [] }]
  writeFileSync(join(seaDir, 'data.json'), JSON.stringify({ points, edges: [], stats: { points: 1, edges: 0, kinds: {} } }), 'utf8')
  const root = join(home, '.dsh', 'consciousness')
  const l = ensureLayout(root)
  writeJsonAtomic(join(l.identity, 'identity.json'), { version: 1, name: '测试鱼', relationship: '', boundaries: [], goals: [], projects: [], updatedAt: '2026-12-27T00:00:00Z' })
  writeJsonAtomic(join(l.identity, 'persona.json'), { text: '人格' })
  writeFileSync(join(l.identity, 'self.jsonl'), '')
  writeFileSync(join(l.identity, 'narrative.jsonl'), '')
  writeJsonAtomic(join(l.evidence, 'data.json'), { points: [{ id: 1, title: '旧事', text: '旧事。' }], edges: [] })
  mountAutoInject({ on() { return null }, get() { return null } })
  const sid = 'sid-e2e'
  clearAutoWriteState(sid)
  noteUserTurn(sid, '我决定以后每天跑步，早上六点起。')
  const out = globalThis.__dshInjectBuild(sid, '跑步')
  assert.match(out, /识海/)
  let turns = readTurns(root)
  assert.ok(turns.length >= 1 && turns[turns.length - 1].state === 'open', '注入没开轮')
  const r = await addTool.execute({ title: '每天跑步', text: '他决定以后每天跑步。', kind: 'fact', sea: 'main', category: ['事件'] }, { agent: { session: { header: { id: sid } } } })
  assert.ok(r && r.ok, '写入失败：' + JSON.stringify(r))
  turns = readTurns(root)
  const open = turns.find((t) => t.state === 'open')
  assert.ok(open && Array.isArray(open.writes) && open.writes.some((w) => w.kind === 'episode' && w.ok), '写入回执没挂到轮上：' + JSON.stringify(open && open.writes))
  const cid = recordTurnClose({ root, sid, reply: '记住了。', replyRef: { file: '2026-12-27.jsonl', line: 9 } })
  assert.ok(cid, '关轮失败')
  const closed = readTurns(root).find((t) => t.turnId === cid)
  assert.equal(closed.state, 'closed')
  assert.equal(closed.reply.rawRef.line, 9)
  assert.ok(readConservationLedger(root).some((x) => x.code === 'memory-add'), 'ledger 缺写回执')
  const c = panelCreateProposal(root, { target: 'identity', diff: { boundaries: ['不劝烟酒'] }, basis: [{ cardId: 1 }] })
  assert.equal(c.ok, true)
  const a = panelApproveProposal(root, c.proposal.id, { approvedBy: 'user', note: '本人补边界' })
  assert.equal(a.ok, true)
  assert.equal(a.version, 2)
  assert.ok(readConservationLedger(root).some((x) => x.code === 'identity-proposal-approved'), 'ledger 缺提案批准')
  console.log(JSON.stringify({ ok: true }))
}

function parent() {
  const home = mkdtempSync(join(tmpdir(), 'shihai-e2e-'))
  try {
    const r = spawnSync(process.execPath, [self], {
      env: { ...process.env, SHIHAI_E2E_CHILD: '1', USERPROFILE: home, HOME: home, C2_NO_REFUSAL_LOG: '1', C2_KERNEL: 'shadow', CONSERVATION_MODE: 'shadow' },
      encoding: 'utf8', timeout: 120000,
    })
    if (r.status !== 0) throw new Error('子进程失败：' + (r.stderr || r.stdout || '').slice(0, 2000))
    const last = (r.stdout || '').trim().split(/\r?\n/).filter(Boolean).pop()
    assert.equal(JSON.parse(last).ok, true)
    console.log('PASS 影子端到端：开轮→写回执→关轮→提案批准，串成一条账')
  } finally { rmSync(home, { recursive: true, force: true }) }
}

try {
  if (process.env.SHIHAI_E2E_CHILD === '1') await child()
  else parent()
} catch (e) { console.error('FAIL ' + (e && e.stack ? e.stack : e)); process.exitCode = 1 }
