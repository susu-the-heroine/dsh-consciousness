/**
 * H7 自述完整性闸（2026-12-28）
 * ============================
 * 事故：selfwriter 把模型断流残句「撞过真实 $」「因为那次把」写成 v219/v220。
 * 覆盖：
 *  - validateSelfText：残句/断流 finish/无第一人称/悬挂尾/过长过短 全拒；正常句放行；
 *  - selfwriter 用 mock port：残句不落盘；finish=length 不落盘；正常句落盘并接替旧现行；
 * 隔离：临时 HOME（test-isolation helper）；只用临时根，不碰 live。
 */
import './helpers/test-isolation.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, writeFileSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { validateSelfText, selfwriter } from '../lib/fusion-identity-actions.js'

const ROOT = join(homedir(), '.dsh', 'consciousness')

function setup() {
  mkdirSync(join(ROOT, 'identity'), { recursive: true })
  writeFileSync(join(ROOT, 'identity', 'identity.json'), JSON.stringify({ version: 2, name: '大肥鱼', aliases: [], relationship: '并肩', tone: { address: '苏苏侠' } }))
  const old = { id: 'old-good', kind: 'self', text: '这次是我主动收的：不再补跑、不再回话，让接手的人独立终验。', selfAt: '2026-12-28T11:29:26.807Z', basis: [], supersedes: [], superseded: false, source: 'selfwriter' }
  writeFileSync(join(ROOT, 'identity', 'self.jsonl'), JSON.stringify(old) + '\n')
  const eps = ['e1', 'e2', 'e3'].map((id, i) => JSON.stringify({ id, epId: id, ts: new Date(Date.now() - (3 - i) * 60000).toISOString(), role: i % 2 ? 'assistant' : 'user', text: '第 ' + (i + 1) + ' 条对话。' }))
  writeFileSync(join(ROOT, 'identity', 'episodes.jsonl'), eps.join('\n') + '\n')
  return old
}
const rows = () => readFileSync(join(ROOT, 'identity', 'self.jsonl'), 'utf8').trim().split(/\r?\n/).map((l) => JSON.parse(l))
const port = (text, finish = 'stop') => ({ available: true, complete: async () => ({ ok: true, text, finish }) })

test('validateSelfText：残句/断流/无第一人称/悬挂尾全拒，正常句放行', () => {
  assert.equal(validateSelfText('撞过真实 $', 'stop').ok, false)
  assert.equal(validateSelfText('因为那次把', 'stop').ok, false)
  assert.equal(validateSelfText('SKIP', 'stop').why, 'skip')
  assert.equal(validateSelfText('我因为那次越界改了星图，认下没让动的就不碰。', 'length').why, 'truncated_finish')
  assert.equal(validateSelfText('因为那次越界改了星图，认下没让动的就不碰。', 'stop').why, 'no_first_person')
  assert.equal(validateSelfText('我因为那次越界改了星图，认下没让动的就不碰', 'stop').why, 'no_sentence_end')
  assert.equal(validateSelfText('我因为那次越界改了星图，认下没让动的就不碰。', 'stop').ok, true)
})

test('selfwriter：残句不落盘；finish=length 不落盘；正常句落盘并接替旧现行', async () => {
  setup()
  const before = rows().length
  const r1 = await selfwriter({ root: ROOT, sea: 'main', port: port('撞过真实 $'), force: true })
  assert.equal(r1.ok, false)
  assert.equal(r1.skipped, 'too_short')
  assert.equal(rows().length, before)
  const r2 = await selfwriter({ root: ROOT, sea: 'main', port: port('因为那次把'), force: true })
  assert.equal(r2.ok, false)
  assert.equal(rows().length, before)
  const r3 = await selfwriter({ root: ROOT, sea: 'main', port: port('我因为那次越界改了星图，认下没让动的就不碰。', 'length'), force: true })
  assert.equal(r3.ok, false)
  assert.equal(r3.skipped, 'truncated_finish')
  assert.equal(rows().length, before)
  const r4 = await selfwriter({ root: ROOT, sea: 'main', port: port('我因为那次越界改了星图，认下没让动的就不碰。', 'stop'), force: true })
  assert.equal(r4.ok, true)
  const all = rows()
  assert.equal(all.length, before + 1)
  assert.equal(all[all.length - 1].text, '我因为那次越界改了星图，认下没让动的就不碰。')
  assert.ok(all[all.length - 1].supersedes.includes('old-good'))
  assert.equal(all.find((x) => x.id === 'old-good').superseded, true)
})
