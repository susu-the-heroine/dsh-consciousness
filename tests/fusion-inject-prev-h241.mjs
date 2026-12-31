/** H241（T-P0-03 尾）：注入自动路径也带上一句——「当时」有对话上下文才落到具体日期，没上下文不硬猜。 */
import './helpers/test-isolation.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { HOME, SEAS_DIR } from '../lib/paths.js'
import { recordTurn } from '../lib/dialog-state.js'
import { mountAutoInject } from '../lib/inject.js'

const T = Date.UTC(2026, 11, 20, 12, 0, 0)
test('H241：注入「当时」接上一句对话；无 prev 仍旧不猜', () => {
  const sd = join(SEAS_DIR, 'main'); mkdirSync(join(sd, 'raw'), { recursive: true })
  writeFileSync(join(sd, 'data.json'), JSON.stringify({
    points: [{ id: 1, title: '他住哪', text: '他住济南经十路。', kind: 'fact', born: T, lastSeen: Date.now(), layer: 'core', confidence: 0.85, entities: ['济南'] }],
    edges: [], stats: {},
  }), 'utf8')
  mountAutoInject({ on() {}, get() { return null } })
  // 无对话状态：不猜
  const noPrev = String(globalThis.__dshInjectBuild('s1', '当时他住哪') || '')
  assert.match(noPrev, /没有上下文不替他猜具体日期/)
  // 上一句是「12月20日他住哪」→ 注入自动路径接上，落到具体日期
  recordTurn({ home: HOME, sid: 's1', query: '12月20日他住哪', at: Date.now() })
  const withPrev = String(globalThis.__dshInjectBuild('s1', '当时他住哪') || '')
  assert.match(withPrev, /按上下文：2026-12-20/)
  assert.match(withPrev, /按那天的有效区间看/)
})
