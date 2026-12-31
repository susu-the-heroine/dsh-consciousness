/** H232（T-P1-15）：隐私全入口——邮箱/QQ 也遮蔽；PII 类别标 sensitive；凭据位置标 credential-adjacent；导出脱敏且写清 mask≠匿名。 */
import './helpers/test-isolation.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { mask, hasSecret, piiKinds, credentialAdjacent, MASK_NOTE } from '../lib/privacy.js'
import { buildPoint } from '../lib/writer-js.js'
import { addTool } from '../lib/tools.js'
import { exportMirror } from '../lib/mirror-export.js'
import { writeCandidates } from '../lib/autoextract.js'
import { readSea } from '../lib/store.js'
import { SEAS_DIR } from '../lib/paths.js'

const EMAIL = 'susu@example.com'
const QQ = '88481234'
const PHONE = '13800138000'

test('H232：手机/证件/卡/邮箱/QQ/密钥/签名 URL 都遮蔽；邮箱不进拒收但换 token', () => {
  const s = mask(`邮箱 ${EMAIL}，QQ：${QQ}，手机 ${PHONE}，key sk-abcdefghijklmnopqrstuvwx，地址 https://x.com/a?AccessKeyId=AK&Signature=SECRET`)
  assert.ok(!s.includes(EMAIL), '邮箱明文还在：' + s)
  assert.ok(!s.includes(QQ), 'QQ 明文还在：' + s)
  assert.ok(!s.includes(PHONE), '手机明文还在：' + s)
  assert.ok(!s.includes('sk-abcdefghijklmnop'), 'key 明文还在')
  assert.ok(!s.includes('Signature=SECRET'), '签名参数还在')
  assert.match(s, /<email:[0-9a-f]{12}>/)
  assert.match(s, /<qq:[0-9a-f]{12}>/)
  assert.match(s, /<phone:[0-9a-f]{12}>/)
  assert.equal(mask('邮箱 ' + EMAIL), mask('邮箱 ' + EMAIL), '同一串 token 应稳定')
  assert.equal(hasSecret('key sk-abcdefghijklmnopqrstuvwx'), true, '密钥仍应拒收')
  assert.equal(hasSecret('邮箱 ' + EMAIL), false, '邮箱走最小化，不该整条拒收')
})

test('H232：piiKinds 认邮箱/QQ/手机/地址/健康/第三人/凭据位置', () => {
  assert.ok(piiKinds('他邮箱 ' + EMAIL).includes('email'))
  assert.ok(piiKinds('加我 QQ：' + QQ).includes('qq'))
  assert.ok(piiKinds('他手机 ' + PHONE).includes('phone'))
  assert.ok(piiKinds('他家在济南市历下区经十路12345号').includes('address'))
  assert.ok(piiKinds('他做过阑尾炎手术，哮喘老毛病').includes('health'))
  assert.ok(piiKinds('我妈说别熬夜').includes('third-party'))
  assert.equal(credentialAdjacent('token 放在 C:\\Users\\Administrator\\.dsh\\token.json 里'), true)
  assert.equal(credentialAdjacent('今天天气不错'), false)
  assert.ok(piiKinds('凭据文件在 ~/.dsh/credentials.json').includes('credential-adjacent'))
})

test('H232：新卡带 PII 自动标 sensitive/sensitiveTags；普通卡不打', () => {
  const p1 = buildPoint({ title: '他的联系方式', text: '邮箱 ' + EMAIL + '，QQ：' + QQ, kind: 'fact' }, [])
  assert.equal(p1.sensitive, true, 'PII 卡没标 sensitive')
  assert.ok(p1.sensitiveTags.includes('email') && p1.sensitiveTags.includes('qq'), 'sensitiveTags 不全：' + JSON.stringify(p1.sensitiveTags))
  const p2 = buildPoint({ title: '普通一条', text: '今天吃了火锅。', kind: 'fact' }, [])
  assert.ok(!p2.sensitive, '普通卡被误标 sensitive')
})

test('H232：导出脱敏——md 与 _data.full.json 都没有明文邮箱/手机/QQ；带 mask≠匿名 注脚', async () => {
  mkdirSync(join(SEAS_DIR, 'main'), { recursive: true })
  // 手机号会被凭据闸整条拒收（hasSecret）；邮箱/QQ 走"最小化+脱敏"，能进卡、导出时换 token
  const a = await addTool.execute({ title: '联系方式卡', text: '邮箱 ' + EMAIL + '，QQ：' + QQ, kind: 'fact' }, {})
  assert.equal(a.ok, true, 'addTool 失败：' + a.log)
  const r = exportMirror('main')
  assert.equal(r.ok, true, JSON.stringify(r))
  assert.equal(r.masked, true)
  assert.ok(r.n >= 1, '导出 0 条：' + JSON.stringify(r))
  assert.match(String(r.maskNote), /mask|脱敏/)
  const files = readdirSync(r.dir).filter((f) => f.endsWith('.md') || f === '_data.full.json')
  assert.ok(files.length >= 2, '导出文件不全：' + JSON.stringify(files))
  for (const f of files) {
    const t = readFileSync(join(r.dir, f), 'utf8')
    assert.ok(!t.includes(EMAIL), f + ' 里还有明文邮箱')
    assert.ok(!t.includes(QQ), f + ' 里还有明文 QQ')
  }
  assert.match(MASK_NOTE, /≠匿名/)
})

test('H232：自动抽取入口也最小化——卡里是 token 不是明文，且标 sensitive', async () => {
  const out = await writeCandidates([{ title: '自动抽的联系方式卡（唯一）', text: '自动抽：邮箱 ' + EMAIL + '，加我 QQ：' + QQ, kind: 'fact', imp: 0.6 }], { sea: 'main' })
  assert.equal(out[0].ok, true, '自动写失败：' + out[0].log)
  const pts = readSea('main').points || []
  const c = pts.find((p) => String(p.title || '').includes('自动抽的联系方式卡'))
  assert.ok(c, '自动卡没进库')
  assert.ok(!String(c.text).includes(EMAIL) && !String(c.text).includes(QQ), '自动卡里还有明文 PII：' + c.text)
  assert.match(String(c.text), /<email:[0-9a-f]{12}>/)
  assert.equal(c.sensitive, true, '自动卡没标 sensitive')
  assert.ok(Array.isArray(c.sensitiveTags) && c.sensitiveTags.includes('email'), '自动卡 sensitiveTags 不全：' + JSON.stringify(c.sensitiveTags))
})
