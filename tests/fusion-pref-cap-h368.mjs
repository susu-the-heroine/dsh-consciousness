/** H368（T-P1-16）：上下文被 cap 时，偏好块不能被截掉（放记忆上下文之前）。 */
import './helpers/test-isolation.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { SEAS_DIR } from '../lib/paths.js'
import { mountAutoInject } from '../lib/inject.js'

const NOW = Date.now()
test('H368：长记忆上下文触发 cap，建议题的偏好块仍在', () => {
  const sd = join(SEAS_DIR, 'main'); mkdirSync(join(sd, 'raw'), { recursive: true })
  const pts = []
  for (let i = 1; i <= 45; i++) {
    pts.push({ id: i, title: '长记忆填充 #' + i + ' 改代码前的事情', titleFull: '长记忆填充 #' + i + ' 改代码前的事情', text: ('改代码前先 grep 一遍，别凭印象开口；这段是填充，用来把注入撑到超过 cap。').repeat(3), kind: 'fact', category: ['工作'], layer: 'experience', confidence: 0.85, born: NOW - 1000 * i, lastSeen: NOW - i, recallCount: 0 })
  }
  pts.push({ id: 900, title: '改代码前先 grep 一遍，别凭印象开口', titleFull: '改代码前先 grep 一遍，别凭印象开口', text: '改代码前先 grep 一遍，别凭印象开口。', kind: 'setting', category: ['工作', '偏好'], layer: 'experience', confidence: 0.85, born: NOW - 86400000, lastSeen: NOW, recallCount: 0 })
  writeFileSync(join(sd, 'data.json'), JSON.stringify({ points: pts, edges: [], stats: {} }), 'utf8')
  mountAutoInject({ on() {}, get() { return null } })
  const inj = String(globalThis.__dshInjectBuild('s368', '改代码前推荐先做什么') || '')
  assert.match(inj, /【他的偏好·只作参考】/, '偏好块被 cap 截掉了：' + inj.slice(-300))
  assert.match(inj, /改代码前先 grep 一遍，别凭印象开口（#900）/, '偏好块里没挑到相关偏好')
  assert.ok(inj.indexOf('【他的偏好·只作参考】') < inj.indexOf('【识海 · 记忆上下文】'), '偏好块不在记忆上下文之前')
})
