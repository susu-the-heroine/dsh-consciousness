/** H265（T-P1-16）：问建议时把他的偏好当参考递上去——不写“你就是”、敏感/待复核不递、非建议题不凑。 */
import './helpers/test-isolation.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { SEAS_DIR } from '../lib/paths.js'
import { mountAutoInject } from '../lib/inject.js'

const NOW = Date.now()
test('H265：建议题注入「他的偏好·只作参考」；敏感/待复核不递；普通题不硬塞；不说“你就是”', () => {
  const sd = join(SEAS_DIR, 'main'); mkdirSync(join(sd, 'raw'), { recursive: true })
  writeFileSync(join(sd, 'data.json'), JSON.stringify({ points: [
    { id: 1, title: '他喜欢喝美式咖啡', text: '他喜欢喝美式咖啡，不加糖。', kind: 'fact', category: ['偏好'], born: NOW - 3600000, lastSeen: NOW, layer: 'experience', confidence: 0.85 },
    { id: 2, title: '他喜欢喝奶茶', text: '他喜欢喝奶茶。', kind: 'fact', category: ['偏好'], born: NOW - 1000, lastSeen: NOW, layer: 'experience', confidence: 0.85, needsReview: true },
    { id: 3, title: '他胃不好爱喝粥', text: '他胃不好，爱喝粥。', kind: 'fact', category: ['偏好', '健康'], born: NOW - 2000, lastSeen: NOW, layer: 'experience', confidence: 0.85 },
  ], edges: [], stats: {} }), 'utf8')
  mountAutoInject({ on() {}, get() { return null } })
  const inj = String(globalThis.__dshInjectBuild('s265', '晚上喝点什么好') || '')
  assert.match(inj, /【他的偏好·只作参考】/, '建议题没带偏好块')
  assert.match(inj, /他喜欢喝美式咖啡（#1）/, '偏好没递上：' + inj.slice(-500))
  assert.ok(!inj.includes('他喜欢喝奶茶'), '待复核偏好被递了')
  assert.ok(!inj.includes('他胃不好'), '健康偏好被主动递了')
  assert.match(inj, /不是命令|别写成“你就是/) 
  assert.match(inj, /敏感项不问不提/)
  const inj2 = String(globalThis.__dshInjectBuild('s265', '今天天气怎么样') || '')
  assert.ok(!inj2.includes('【他的偏好·只作参考】'), '非建议题硬塞偏好')
})
