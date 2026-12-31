/** H363（T-P1-15）：编辑/导入/外部导入入口也用同一套脱敏；凭据换 token、PII 打 sensitive。 */
import './helpers/test-isolation.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { sanitizePiiItem } from '../lib/routes.js'

test('H363：导入项脱敏——手机/邮箱/QQ/密钥换 token，地址/健康/第三人打 sensitive，原文不落库', () => {
  const item = {
    title: '他手机 13800138000，邮箱 a@b.com',
    text: '加我 QQ：12345678；住济南市历下区经十路12345号；做过阑尾炎手术；我妈说别熬夜；sk-abcdefghijklmnopqrstuvwxyz',
    kind: 'fact',
    category: ['事实'],
  }
  const out = sanitizePiiItem(item)
  assert.ok(!/13800138000|a@b\.com|12345678|sk-abc/.test(String(out.title) + String(out.text)), '导入项里仍有明文敏感串')
  assert.match(String(out.title), /<phone:/)
  assert.match(String(out.title), /<email:/)
  assert.match(String(out.text), /<qq:/)
  assert.match(String(out.text), /<key:/)
  assert.equal(out.sensitive, true)
  for (const tag of ['phone', 'email', 'qq', 'address', 'health', 'third-party', 'credential']) {
    assert.ok(out.sensitiveTags.includes(tag), '缺少 sensitiveTag：' + tag)
  }
  assert.equal(item.title, '他手机 13800138000，邮箱 a@b.com', '不应改调用方原对象')
})

test('H363：编辑/导入/外部导入三条路由都接了脱敏；编辑遇凭据拒写', () => {
  const src = readFileSync(join(process.cwd(), 'lib', 'routes.js'), 'utf8')
  assert.match(src, /const items = \(Array\.isArray\(body\.items\) \? body\.items : \[\]\)\.map\(sanitizePiiItem\)/)
  assert.match(src, /items\.splice\(0, items\.length, \.\.\.items\.map\(sanitizePiiItem\)\)/)
  assert.match(src, /编辑内容里有密钥\/凭据，不写入/)
  assert.match(src, /const _rawPii = piiKinds\(/)
  assert.match(src, /point\.sensitiveTags = \[\.\.\.new Set\(\[\.\.\.\(Array\.isArray\(point\.sensitiveTags\)/)
})
