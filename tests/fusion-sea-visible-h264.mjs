/** H264（T-P1-12）：当前海明示——绑在非主海时注入告诉模型这窗是哪个海、只按这个海答；主海不加噪。 */
import './helpers/test-isolation.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { SEAS_DIR } from '../lib/paths.js'
import { bindSession } from '../lib/session.js'
import { mountAutoInject } from '../lib/inject.js'

const NOW = Date.now()
test('H264：非主海窗口注入明示「当前海」；只出本海卡；主海窗口不加这句', () => {
  const a = join(SEAS_DIR, 'alpha2'); mkdirSync(join(a, 'raw'), { recursive: true })
  writeFileSync(join(a, 'data.json'), JSON.stringify({ points: [
    { id: 1, title: '研究海的卡', text: '这条只在研究海。', kind: 'fact', born: NOW - 3600000, lastSeen: NOW, layer: 'core', confidence: 0.85 },
  ], edges: [], stats: {} }), 'utf8')
  const m = join(SEAS_DIR, 'main'); mkdirSync(join(m, 'raw'), { recursive: true })
  writeFileSync(join(m, 'data.json'), JSON.stringify({ points: [
    { id: 2, title: '主海的卡', text: '这条只在主海。', kind: 'fact', born: NOW - 3600000, lastSeen: NOW, layer: 'core', confidence: 0.85 },
  ], edges: [], stats: {} }), 'utf8')
  bindSession('alpha2', 's264')
  mountAutoInject({ on() {}, get() { return null } })
  const inj = String(globalThis.__dshInjectBuild('s264', '之前聊的那个研究') || '')
  assert.match(inj, /【当前海】这一窗绑在「alpha2」海/, '没明示当前海：' + inj.slice(0, 160))
  assert.match(inj, /研究海的卡|这条只在研究海/, '没读到本海卡')
  assert.ok(!inj.includes('主海的卡'), '串到主海卡了')
  const inj2 = String(globalThis.__dshInjectBuild('s264-main', '随便聊聊') || '')
  assert.ok(!inj2.includes('【当前海】'), '主海窗口不该加当前海提示')
})
