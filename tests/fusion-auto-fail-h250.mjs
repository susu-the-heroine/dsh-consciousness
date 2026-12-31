/** H250（T-P1-13 尾）：自动写失败不静默——落失败回执，下一轮注入/面板告诉用户；看过即销。 */
import './helpers/test-isolation.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, writeFileSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { HOME, SEAS_DIR } from '../lib/paths.js'
import { extractMemories } from '../lib/autoextract.js'
import { mountAutoInject } from '../lib/inject.js'
import { reviewList } from '../lib/fusion-panel.js'

test('H250：LLM 失败 → auto-fail 回执；注入点名原因、面板可见；看过即销', async () => {
  const sd = join(SEAS_DIR, 'main'); mkdirSync(join(sd, 'raw'), { recursive: true })
  writeFileSync(join(sd, 'data.json'), JSON.stringify({ points: [{ id: 1, title: '旧卡', text: '普通一条。', kind: 'fact', born: Date.now() - 86400000, lastSeen: Date.now(), layer: 'core', confidence: 0.85 }], edges: [], stats: {} }), 'utf8')
  const llm = { stream() { throw new Error('boom-llm-down') } }
  const out = await extractMemories({ llm, selection: { provider: 'p', model: 'm' }, userText: '我今天决定以后每天六点起床跑步，认真坚持。', sea: 'main' })
  assert.equal(out.length, 0)
  const fp = join(HOME, '.dsh', 'consciousness-state', 'auto-fail-main.json')
  assert.ok(existsSync(fp), '失败回执没落盘')
  const fj = JSON.parse(readFileSync(fp, 'utf8'))
  assert.match(String(fj.why), /llm-error/, '原因码不对：' + fj.why)
  // 面板看得到
  const rl = await reviewList(join(HOME, '.dsh', 'consciousness'), { sea: 'main' })
  assert.ok(rl.autoFail && /llm-error/.test(rl.autoFail.why), '面板没显示自动写失败：' + JSON.stringify(rl.autoFail))
  // 注入点名原因
  mountAutoInject({ on() {}, get() { return null } })
  const inj = String(globalThis.__dshInjectBuild('s250', '随便问一句') || '')
  assert.match(inj, /【上轮自动记没成】/)
  assert.match(inj, /llm-error/)
  assert.ok(!existsSync(fp), '回执看过应销掉')
  const inj2 = String(globalThis.__dshInjectBuild('s250', '再问一句') || '')
  assert.ok(!inj2.includes('【上轮自动记没成】'), '第二轮不该再念失败回执')
})
