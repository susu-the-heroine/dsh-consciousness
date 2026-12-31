/** H374（T-P1-15 强隐私档）：默认导出不变；显式 strong 时地址/病名/第三人关系词也换 token（有损）。 */
import './helpers/test-isolation.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { mask, maskStrong, MASK_NOTE_STRONG } from '../lib/privacy.js'
import { exportMirror } from '../lib/mirror-export.js'
import { addTool } from '../lib/tools.js'
import { sanitizeRestoreData } from '../lib/routes.js'
import { SEAS_DIR } from '../lib/paths.js'

const RAW = '他家在济南市历下区经十路12345号，做过阑尾炎手术，我妈说别熬夜'
test('H374：maskStrong 遮地址/病名/第三人；默认 mask 不动这些语义', () => {
  const strong = maskStrong(RAW)
  for (const w of ['经十路', '阑尾炎', '我妈']) assert.ok(!strong.includes(w), 'strong 里还有明文：' + w)
  assert.match(strong, /<address:/)
  assert.match(strong, /<health:/)
  assert.match(strong, /<third:/)
  const normal = mask(RAW)
  assert.ok(normal.includes('阑尾炎') && normal.includes('经十路'), '默认 mask 不该把语义抹掉')
  assert.match(MASK_NOTE_STRONG, /强隐私档/)
})

test('H374：exportMirror strong 导出 md/full 都不含地址/病名/第三人；默认导出保持不变', async () => {
  mkdirSync(join(SEAS_DIR, 'main'), { recursive: true })
  const a = await addTool.execute({ title: '身体与住址卡', text: RAW, kind: 'fact' }, {})
  assert.equal(a.ok, true, 'addTool 失败：' + a.log)
  const r1 = exportMirror('main')
  assert.equal(r1.ok, true)
  assert.equal(r1.strong, false)
  const md1 = readdirSync(r1.dir).filter((f) => f.endsWith('.md')).map((f) => readFileSync(join(r1.dir, f), 'utf8')).join('\n')
  assert.ok(md1.includes('阑尾炎'), '默认导出应保留语义（H232 口径不变）')
  const r2 = exportMirror('main', { strong: true })
  assert.equal(r2.ok, true, JSON.stringify(r2))
  assert.equal(r2.strong, true)
  assert.match(String(r2.maskNote), /强隐私档/)
  const files = readdirSync(r2.dir).filter((f) => f.endsWith('.md') || f === '_data.full.json')
  assert.ok(files.length >= 2)
  for (const f of files) {
    const t = readFileSync(join(r2.dir, f), 'utf8')
    for (const w of ['经十路', '阑尾炎', '我妈']) assert.ok(!t.includes(w), f + ' 强隐私档仍有明文：' + w)
    assert.match(t, /<address:|<health:|<third:/)
  }
})

test('H376：备份恢复到新库时也过脱敏——旧备份里的明文邮箱/断言文字换 token、打 sensitive；普通卡不动', () => {
  const backup = { points: [
    { id: 1, title: '旧备份联系卡', text: '邮箱 old@example.com，加我 QQ：12345678', kind: 'fact', assertions: [{ text: '邮箱 old@example.com', aid: 'a1' }] },
    { id: 2, title: '普通旧卡', text: '今天吃了火锅。', kind: 'fact' },
  ], edges: [] }
  const r = sanitizeRestoreData(backup)
  assert.equal(r.masked, 1)
  const p1 = r.data.points.find((p) => p.id === 1)
  assert.ok(!String(p1.text).includes('old@example.com'), '恢复后仍有明文邮箱')
  assert.ok(!String(p1.text).includes('12345678'), '恢复后仍有明文 QQ')
  assert.match(String(p1.text), /<email:/)
  assert.match(String(p1.assertions[0].text), /<email:/)
  assert.equal(p1.sensitive, true)
  assert.ok(p1.sensitiveTags.includes('email'))
  const p2 = r.data.points.find((p) => p.id === 2)
  assert.equal(p2.title, '普通旧卡')
  assert.equal(p2.sensitive, undefined)
})
