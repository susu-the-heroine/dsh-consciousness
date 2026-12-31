/** H366（T-P1-16）：建议题挑偏好按相关度，不只看最近想起；被接替/过时的偏好不递。 */
import './helpers/test-isolation.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { SEAS_DIR } from '../lib/paths.js'
import { mountAutoInject } from '../lib/inject.js'

const NOW = Date.now()
test('H366：相关偏好排在最近的无关偏好前；superseded/partialStale 不递', () => {
  const sd = join(SEAS_DIR, 'main'); mkdirSync(join(sd, 'raw'), { recursive: true })
  const base = { kind: 'fact', layer: 'experience', confidence: 0.85, born: NOW - 86400000, lastSeen: NOW, recallCount: 0 }
  const p = (id, title, text, extra = {}) => ({ ...base, id, title, titleFull: title, text, ...extra })
  writeFileSync(join(sd, 'data.json'), JSON.stringify({ points: [
    p(1, '他喜欢喝美式咖啡', '他喜欢喝美式咖啡，不加糖。', { category: ['偏好'] }),
    p(2, '改代码前先 grep 一遍，别凭印象开口', '改代码前先 grep 一遍，别凭印象开口。', { category: ['工作', '偏好'], kind: 'setting', lastSeen: NOW - 100000 }),
    p(3, '他以前爱吃辣', '他以前爱吃辣，现在不吃了。', { category: ['偏好'], supersededBy: 99, lastSeen: NOW - 1000 }),
    p(4, '他以前喝奶茶', '他以前喝奶茶，后来戒了。', { category: ['偏好'], partialStaleBy: [99], lastSeen: NOW - 2000 }),
  ], edges: [], stats: {} }), 'utf8')
  mountAutoInject({ on() {}, get() { return null } })
  const inj = String(globalThis.__dshInjectBuild('s366', '改代码前推荐先做什么') || '')
  assert.match(inj, /【他的偏好·只作参考】/, '建议题没带偏好块')
  assert.match(inj, /改代码前先 grep 一遍，别凭印象开口（#2）/, '相关偏好没被挑中：' + inj.slice(-400))
  assert.ok(!inj.includes('他以前爱吃辣'), '被接替偏好被递了')
  assert.ok(!inj.includes('他以前喝奶茶'), 'partialStale 偏好被递了')
  const inj2 = String(globalThis.__dshInjectBuild('s366', '晚上喝点什么好') || '')
  assert.match(inj2, /他喜欢喝美式咖啡（#1）/, '全无重叠时应回退到最近偏好：' + inj2.slice(-400))
  const inj3 = String(globalThis.__dshInjectBuild('s366', '今天天气怎么样') || '')
  assert.ok(!inj3.includes('【他的偏好·只作参考】'), '非建议题硬塞偏好')
})
