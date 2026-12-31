import './helpers/test-isolation.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { SEA_PALETTE, accentForIndex } from '../lib/fusion-palette.js'
import { ensureLayout, writeJsonAtomic } from '../lib/fusion-root.js'
import { createSea } from '../lib/fusion-bindings.js'
import { listSeas } from '../lib/fusion-root.js'

test('海色盘：20 色、第 1 金/第 2 月白/第 3 胭脂、20 后循环', () => {
  assert.equal(SEA_PALETTE.length, 20)
  assert.equal(accentForIndex(0).name, '鎏金'); assert.equal(accentForIndex(0).hex, '#e6c78a')
  assert.equal(accentForIndex(1).name, '月白'); assert.equal(accentForIndex(1).hex, '#dfe6ee')
  assert.equal(accentForIndex(2).name, '胭脂'); assert.equal(accentForIndex(2).hex, '#e07a8a')
  const hexes = Array.from({ length: 20 }, (_, i) => accentForIndex(i).hex)
  assert.equal(new Set(hexes).size, 20, '20 色互不相同')
  assert.equal(accentForIndex(20).name, '鎏金·2')
  assert.notEqual(accentForIndex(20).hex, accentForIndex(0).hex, '第二轮微调明度')
})

test('色位按创建顺序发、落盘固定：改名/排序不换色；支持 20 个海', () => {
  const root = mkdtempSync(join(tmpdir(), 'fusion-palette-'))
  try {
    ensureLayout(root)
    const names = Array.from({ length: 20 }, (_, i) => 'sea' + String(i + 1).padStart(2, '0'))
    for (const n of names) assert.equal(createSea(root, n, { name: n }).ok, true)
    const seas = listSeas(root)
    assert.equal(seas.length, 21)
    assert.equal(seas.find((s) => s.sea === 'main').accent.name, '鎏金')
    // 前两个创建的（sea01/sea02）拿月白/胭脂，即使字母序里别的海排前面
    assert.equal(seas.find((s) => s.sea === 'sea01').accent.name, '月白')
    assert.equal(seas.find((s) => s.sea === 'sea02').accent.name, '胭脂')
    assert.equal(seas.find((s) => s.sea === 'sea20').accent.name, '鎏金·2', '第 20 个新海进入第二轮')
    assert.equal(new Set(seas.map((s) => s.accent.name)).size, 21, '21 个海都有各自色名')
    // 改名不换色
    writeJsonAtomic(join(root, 'seas', 'sea01', 'identity', 'identity.json'), { version: 1, name: '改成别的名字', tone: { address: '别的' } })
    assert.equal(listSeas(root).find((s) => s.sea === 'sea01').accent.name, '月白')
  } finally { rmSync(root, { recursive: true, force: true }) }
})
