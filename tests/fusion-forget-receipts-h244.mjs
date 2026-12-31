/** H244（T-P1-02）：面板给最近真删回执 + 6 项未覆盖；只读摘要，不带正文/标题；没回执如实空。 */
import './helpers/test-isolation.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { HOME } from '../lib/paths.js'
import { forgetReceipts, reviewList } from '../lib/fusion-panel.js'

const CANARY = 'CANARY-H244-蓝莓司康-九号门'
const ROOT = join(HOME, '.dsh', 'consciousness')
test('H244：真删回执只读摘要（全清标记 + host 6 项）；正文/标题不外泄；没回执为空', async () => {
  mkdirSync(join(ROOT, 'seas', 'main'), { recursive: true })
  writeFileSync(join(ROOT, 'seas', 'main', 'data.json'), JSON.stringify({ points: [{ id: 1, title: '留着的卡', text: '正常。', kind: 'fact', born: Date.now(), confidence: 0.85 }], edges: [] }), 'utf8')
  const empty = await forgetReceipts(ROOT, { sea: 'main', limit: 3 })
  assert.equal(empty.ok, true); assert.equal(empty.total, 0); assert.equal(empty.items.length, 0)
  const dir = join(HOME, '.dsh', 'consciousness-forget', 'fm-h244')
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, 'receipt.json'), JSON.stringify({
    v: 1, kind: 'forget-receipt', manifestId: 'fm-h244', id: 7, sea: 'main', generatedAt: Date.now(),
    verify: { all_clear: true, hits_after: 0 }, sidecars: { included: true },
    host_uncovered: [
      { layer: 'host', path: '~/.dsh/sessions', reason: 'DSH 会话日志' },
      { layer: 'host', path: '~/.dsh/记忆', reason: '档案库' },
      { layer: 'host', path: '~/Desktop（其它文件）', reason: '桌面其它文件' },
      { layer: 'host', path: '回收站 / VSS 卷影 / 云同步', reason: '系统级副本' },
      { layer: 'host', path: 'trash / stray 非 HTML 文件', reason: '未入白名单' },
      { layer: 'sidecar', path: 'consciousness-audit.log 等', reason: '默认清命中行' },
    ],
    uncovered: [{ layer: 'sqlite_unknown' }, { layer: 'v-uncovered' }],
    title: '被删标题：' + CANARY, text: '被删正文：' + CANARY, secret: CANARY,
  }), 'utf8')
  const r = await forgetReceipts(ROOT, { sea: 'main', limit: 3 })
  assert.equal(r.total, 1)
  const x = r.items[0]
  assert.equal(x.manifestId, 'fm-h244'); assert.equal(x.id, 7); assert.equal(x.allClear, true)
  assert.equal(x.hostUncovered.length, 6, 'host 未覆盖应 6 项：' + JSON.stringify(x.hostUncovered))
  assert.equal(x.uncoveredN, 2)
  assert.equal(x.sidecarsIncluded, true)
  assert.equal(r.hostUncoveredN, 6)
  assert.ok(!JSON.stringify(r).includes(CANARY), '回执摘要里漏了正文/金丝雀')
  const rl = await reviewList(ROOT, { sea: 'main' })
  assert.equal(rl.forget.items.length, 1, 'reviewList 没带真删回执')
  assert.ok(!JSON.stringify(rl).includes(CANARY), 'reviewList 外泄了回执正文')
})
