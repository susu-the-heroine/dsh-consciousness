/** H240（T-P0-07）：真装环境默认开 quote sidecar（store）——新卡自动挂逐字原话；沙箱无 live 配置仍 off。 */
import './helpers/test-isolation.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, writeFileSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import { HOME, SEAS_DIR } from '../lib/paths.js'
import { addTool } from '../lib/tools.js'

const Q = '我上周三把旧相机送去修了'
test('H240：有 live 配置时默认 store，新卡挂逐字 quotes；C2_QUOTE_SIDECAR=off 可关', async () => {
  const rawDir = join(SEAS_DIR, 'main', 'raw'); mkdirSync(rawDir, { recursive: true })
  writeFileSync(join(rawDir, '2026-12-01.jsonl'), JSON.stringify({ at: Date.UTC(2026, 11, 1), who: 'user', text: Q + '，师傅说快门坏了。' }) + '\n', 'utf8')
  assert.equal(existsSync(join(HOME, '.dsh', 'consciousness-live.json')), false, '沙箱本不该有 live 配置')
  // 先验沙箱默认：不挂
  const r0 = await addTool.execute({ title: '沙箱默认', text: '旧相机送去修了。', kind: 'fact', sea: 'main', evidence: { file: '2026-12-01.jsonl', line: 1, quote: Q } }, {})
  assert.equal(r0.ok, true, r0.log)
  let d = JSON.parse((await import('node:fs')).readFileSync(join(SEAS_DIR, 'main', 'data.json'), 'utf8'))
  assert.equal(d.points.find((x) => x.title === '沙箱默认').quotes, undefined, '沙箱不该默认挂')
  // 造 live 配置（模拟真装环境）
  mkdirSync(join(HOME, '.dsh'), { recursive: true })
  writeFileSync(join(HOME, '.dsh', 'consciousness-live.json'), JSON.stringify({ capMax: 3200 }), 'utf8')
  const r1 = await addTool.execute({ title: '真装默认', text: '旧相机送去修了，快门换了。', kind: 'fact', sea: 'main', evidence: { file: '2026-12-01.jsonl', line: 1, quote: Q } }, {})
  assert.equal(r1.ok, true, r1.log)
  d = JSON.parse((await import('node:fs')).readFileSync(join(SEAS_DIR, 'main', 'data.json'), 'utf8'))
  const p = d.points.find((x) => x.title === '真装默认')
  assert.ok(p, '卡没进库')
  assert.ok(Array.isArray(p.quotes) && p.quotes.length === 1, '真装默认没挂 quotes：' + JSON.stringify(p.quotes))
  assert.equal(p.quotes[0].text, Q)
  assert.equal(p.quotes[0].role, 'user')
  // 显式 off 仍可关
  process.env.C2_QUOTE_SIDECAR = 'off'
  const r2 = await addTool.execute({ title: '手动关', text: '旧相机又送修了。', kind: 'fact', sea: 'main', evidence: { file: '2026-12-01.jsonl', line: 1, quote: Q } }, {})
  delete process.env.C2_QUOTE_SIDECAR
  assert.equal(r2.ok, true, r2.log)
  d = JSON.parse((await import('node:fs')).readFileSync(join(SEAS_DIR, 'main', 'data.json'), 'utf8'))
  assert.equal(d.points.find((x) => x.title === '手动关').quotes, undefined, 'off 没关住')
})
