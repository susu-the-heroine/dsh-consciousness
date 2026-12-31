/** H235（T-P1-13）：自动写回执——上一轮自动记的卡在注入里点名（含确认/撤销提示）；看过即销，不重复念。 */
import './helpers/test-isolation.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, writeFileSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import { HOME } from '../lib/paths.js'
import { SEAS_DIR } from '../lib/paths.js'
import { mountAutoInject } from '../lib/inject.js'

const NOW = Date.UTC(2026, 11, 30, 0, 0, 0)
test('H235：自动写回执进注入（点名 id/标题+确认/撤销提示）；看过即销', () => {
  const seaDir = join(SEAS_DIR, 'main')
  mkdirSync(join(seaDir, 'raw'), { recursive: true })
  writeFileSync(join(seaDir, 'data.json'), JSON.stringify({ points: [{ id: 1, title: '普通卡', text: '普通一条。', kind: 'fact', born: NOW - 86400000, lastSeen: NOW, layer: 'core', confidence: 0.85 }], edges: [], stats: {} }), 'utf8')
  const stDir = join(HOME, '.dsh', 'consciousness-state'); mkdirSync(stDir, { recursive: true })
  const rp = join(stDir, 'auto-receipt-main.json')
  writeFileSync(rp, JSON.stringify({ at: Date.now(), cards: [{ id: 7, title: '自动抽的卡' }] }), 'utf8')
  mountAutoInject({ on() {}, get() { return null } })
  const out = String(globalThis.__dshInjectBuild('test', '随便问一句') || '')
  assert.match(out, /【上轮自动记了】/)
  assert.match(out, /#7 自动抽的卡/)
  assert.match(out, /自动抽的，还没经你确认/)
  assert.match(out, /确认\/撤销/)
  assert.ok(!existsSync(rp), '回执看过应销掉，别每轮念')
  const out2 = String(globalThis.__dshInjectBuild('test', '再问一句') || '')
  assert.ok(!out2.includes('【上轮自动记了】'), '第二轮不该再念回执')
})
