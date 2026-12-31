/** H249（T-P1-15 尾）：md 导出/导入不丢 sensitive/敏感类别、claimGuard/claimStrength、逐字 quotes。 */
import './helpers/test-isolation.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, writeFileSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { SEAS_DIR } from '../lib/paths.js'
import { exportMirror } from '../lib/mirror-export.js'
import { importMirror } from '../lib/mirror-import.js'

const NOW = Date.now()
const SRC = 'mh249src', DST = 'mh249dst'
test('H249：导出再导入，sensitiveTags/claimGuard/claimStrength/quotes 都还在', () => {
  mkdirSync(join(SEAS_DIR, SRC), { recursive: true })
  writeFileSync(join(SEAS_DIR, SRC, 'data.json'), JSON.stringify({ points: [
    { id: 1, title: '融资进展', text: '融资要到钱了，下周就能动。', kind: 'fact', born: NOW, confidence: 0.55, layer: 'experience', imp: 0.7, strength: 30,
      sensitive: true, sensitiveTags: ['email', 'qq'], claimGuard: 'money', claimStrength: 'unconfirmed', hedge: true,
      quotes: [{ text: '融资要到钱了', role: 'user', rawFile: '2026-12-01.jsonl', rawLine: 1, start: 0, length: 7 }], quotesAt: NOW },
    { id: 2, title: '普通卡', text: '普通一条。', kind: 'fact', born: NOW, confidence: 0.85, layer: 'core', imp: 0.6, strength: 30 },
  ], edges: [], stats: {} }), 'utf8')
  const ex = exportMirror(SRC)
  assert.equal(ex.ok, true, JSON.stringify(ex))
  const md = readFileSync(join(ex.dir, '0001-融资进展.md'), 'utf8')
  assert.match(md, /sensitive: true/); assert.match(md, /sensitiveTags: \["email","qq"\]/); assert.match(md, /claimGuard: "money"/)
  const im = importMirror(SRC, DST)
  assert.equal(im.ok, true, JSON.stringify(im))
  const pts = JSON.parse(readFileSync(join(SEAS_DIR, DST, 'data.json'), 'utf8')).points
  const a = pts.find((p) => String(p.title).includes('融资进展'))
  assert.ok(a, '卡没装回来')
  assert.equal(a.sensitive, true, 'sensitive 丢了')
  assert.deepEqual(a.sensitiveTags, ['email', 'qq'], 'sensitiveTags 丢了：' + JSON.stringify(a.sensitiveTags))
  assert.equal(a.claimGuard, 'money', 'claimGuard 丢了：' + a.claimGuard)
  assert.equal(a.claimStrength, 'unconfirmed', 'claimStrength 丢了')
  assert.equal(a.hedge, true, 'hedge 丢了')
  assert.ok(Array.isArray(a.quotes) && a.quotes.length === 1 && a.quotes[0].text === '融资要到钱了', 'quotes 丢了：' + JSON.stringify(a.quotes))
  const b = pts.find((p) => String(p.title).includes('普通卡'))
  assert.ok(!b.sensitive && !b.claimGuard, '普通卡被贴了标记')
})
