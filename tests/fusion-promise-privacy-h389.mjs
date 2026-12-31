/** H389（R-P1-15/T-P1-15）：memory_promise 写入口也脱敏——邮箱/QQ 换 token 打标，密钥拒写。 */
import './helpers/test-isolation.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import { promiseTool } from '../lib/tools.js'
import { readSea } from '../lib/store.js'

test('H389：约定写入口遮邮箱/QQ、打 sensitive；密钥拒写', async () => {
  const r = await promiseTool.execute({ action: 'add', who: 'he', what: '发邮件到 a@b.com 再打钱，QQ：12345678', alias: '邮箱约' }, {})
  assert.equal(r.ok, true, 'promise add 失败：' + String(r.log || ''))
  const pts = readSea('main').points || []
  const p = pts.find((x) => x.kind === 'promise')
  assert.ok(p, '约定卡没进库')
  assert.ok(!String(p.text).includes('a@b.com') && !String(p.text).includes('12345678'), '约定卡仍有明文：' + p.text)
  assert.match(String(p.text), /<email:/)
  assert.equal(p.sensitive, true)
  assert.ok(Array.isArray(p.sensitiveTags) && p.sensitiveTags.includes('email') && p.sensitiveTags.includes('qq'))
  assert.ok(!String(p.alias).includes('邮箱约') || String(p.alias).length > 0)
  const n0 = pts.length
  const bad = await promiseTool.execute({ action: 'add', who: 'he', what: '密钥 sk-abcdefghijklmnopqrstuvwxyz 别外传' }, {})
  assert.equal(bad.ok, false, '密钥约定不该写入')
  assert.match(String(bad.log), /密钥|凭据/)
  assert.equal((readSea('main').points || []).length, n0, '密钥拒写却多了卡')
})
