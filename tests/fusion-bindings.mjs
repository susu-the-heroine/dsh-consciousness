import './helpers/test-isolation.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync, existsSync, mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ensureLayout, layout, layoutFor, writeJsonAtomic, loadIdentity, listSeas } from '../lib/fusion-root.js'
import { bindWindow, unbindWindow, seaForWindow, ensureWindowSea, windowsOfSea, listBindings, createSea, seasWithWindows } from '../lib/fusion-bindings.js'
import { buildData } from '../lib/fusion-v04.js'
import { createProposal, approveProposal, listProposals } from '../lib/fusion-proposals.js'

function seed(root) {
  const l = ensureLayout(root)
  writeJsonAtomic(join(l.identity, 'identity.json'), { version: 1, name: '大肥鱼', relationship: '并肩', tone: { address: '苏苏侠' }, boundaries: [], goals: [], updatedAt: '2026-12-27T00:00:00Z' })
  writeJsonAtomic(join(l.identity, 'persona.json'), { text: '主人格' })
  writeFileSync(join(l.identity, 'self.jsonl'), JSON.stringify({ id: 's1', text: '我是大肥鱼', selfAt: '2026-12-27T00:00:00Z' }) + '\n')
  writeFileSync(join(l.identity, 'narrative.jsonl'), '')
  writeJsonAtomic(join(l.evidence, 'data.json'), { points: [{ id: 1, title: '主海卡', text: '主海', born: 1798000000000, strength: 5 }], edges: [] })
}

test('多海独立：每海自己的海+胎；建海克隆独立胎；窗口绑定/解绑/默认 main', () => {
  const root = mkdtempSync(join(tmpdir(), 'fusion-bind-'))
  try {
    seed(root)
    const c = createSea(root, 'xiaohong')
    assert.equal(c.ok, true)
    const hl = layoutFor(root, 'xiaohong')
    assert.ok(hl.identity.includes('seas'))
    assert.ok(existsSync(join(hl.identity, 'identity.json')))
    // 改小红的胎，不影响 main
    writeJsonAtomic(join(hl.identity, 'identity.json'), { version: 2, name: '小红', relationship: '朋友', tone: { address: '小红' }, boundaries: [], goals: [] })
    writeJsonAtomic(join(hl.evidence, 'data.json'), { points: [{ id: 11, title: '小红卡1', text: '小红的事' }, { id: 12, title: '小红卡2', text: '小红的事2' }], edges: [] })
    assert.equal(loadIdentity(root, 'main').identity.name, '大肥鱼')
    assert.equal(loadIdentity(root, 'xiaohong').identity.name, '小红')
    // 每海提案箱：xiaohong 的提案只写 xiaohong 的胎，main 不受影响
    const cp = createProposal(root, { sea: 'xiaohong', target: 'identity', diff: { relationship: '搭档' }, basis: [{ cardId: 11 }] })
    assert.equal(cp.ok, true)
    const ap = approveProposal(root, cp.proposal.id, { approvedBy: 'user', sea: 'xiaohong' })
    assert.equal(ap.ok, true); assert.equal(ap.version, 3)
    assert.equal(loadIdentity(root, 'xiaohong').identity.relationship, '搭档')
    assert.equal(loadIdentity(root, 'main').identity.relationship, '并肩')
    assert.equal(listProposals(root, { sea: 'xiaohong' }).length, 1)
    assert.equal(listProposals(root, { sea: 'main' }).length, 0)
    assert.equal(bindWindow(root, 'xiaohong', 'win-xh').ok, true)
    assert.equal(seaForWindow(root, 'win-xh'), 'xiaohong')
    assert.equal(ensureWindowSea(root, 'win-new'), 'main', '新窗口默认 main')
    assert.equal(seaForWindow(root, 'win-new'), 'main')
    assert.equal(windowsOfSea(root, 'xiaohong').length, 1)
    assert.equal(listBindings(root).length, 2)
    // 主页面数据：切海后整页数据跟着换
    const mainV = buildData({ root, sea: 'main', main: join(root, 'seas/main'), idRoot: join(root, 'identity'), proposalRoot: root })
    const xhV = buildData({ proposalRoot: root, turnRoot: root, root, sea: 'xiaohong' })
    assert.equal(mainV.sea, 'main'); assert.equal(mainV.header.name, '大肥鱼'); assert.equal(mainV.cards.total, 1)
    assert.equal(xhV.sea, 'xiaohong'); assert.equal(xhV.header.name, '小红'); assert.equal(xhV.cards.total, 2); assert.equal(xhV.IDENT.role, '搭档'); assert.equal(xhV.identityAddress || xhV.SHITAI.identity.address, '小红')
    assert.ok(xhV.seas.some((s) => s.sea === 'xiaohong' && s.windows === 1))
    assert.ok(listSeas(root).some((s) => s.sea === 'xiaohong' && s.cards === 2))
    assert.equal(seasWithWindows(root).find((s) => s.sea === 'xiaohong').windows, 1)
    // 非法海名拒绝
    assert.equal(bindWindow(root, '../evil', 'w').ok, false)
    assert.equal(createSea(root, 'Bad Name').ok, false)
    // 解绑
    assert.equal(unbindWindow(root, 'win-xh').removed, true)
    assert.equal(windowsOfSea(root, 'xiaohong').length, 0)
  } finally { rmSync(root, { recursive: true, force: true }) }
})

test('中文旧海：listSeas/seasWithWindows/bindWindow/seaForWindow 正常；穿越/非法名仍拒绝', () => {
  const root = mkdtempSync(join(tmpdir(), 'fusion-bind-cn-'))
  try {
    seed(root)
    const l = layoutFor(root, '演示沙箱')
    mkdirSync(l.evidence, { recursive: true }); mkdirSync(l.identity, { recursive: true })
    writeJsonAtomic(join(l.evidence, 'data.json'), { points: [{ id: 1 }, { id: 2 }], edges: [] })
    writeJsonAtomic(join(l.evidence, 'meta.json'), { name: '演示沙箱', createdAt: 1796000000000, colorIndex: 1 })
    writeJsonAtomic(join(l.identity, 'identity.json'), { version: 1, name: '大肥鱼', relationship: '并肩', tone: { address: '苏苏侠' } })

    const b = bindWindow(root, '演示沙箱', 'win-cn')
    assert.equal(b.ok, true); assert.equal(b.sea, '演示沙箱')
    assert.equal(seaForWindow(root, 'win-cn'), '演示沙箱')
    assert.equal(windowsOfSea(root, '演示沙箱').length, 1)
    assert.ok(listBindings(root).some((x) => x.sid === 'win-cn' && x.sea === '演示沙箱'))
    const sw = seasWithWindows(root).find((x) => x.sea === '演示沙箱')
    assert.ok(sw, '中文海要出现在 seasWithWindows')
    assert.equal(sw.windows, 1)
    assert.equal(sw.cards, 2)
    assert.equal(sw.metaName, '演示沙箱')
    assert.equal(sw.identityName, '大肥鱼')
    assert.equal(listSeas(root).find((x) => x.sea === '演示沙箱').metaName, '演示沙箱')

    // 非法名：绑定/建海仍拒绝（绑定允许中文/大写，但不允许穿越、空白、设备名等）
    // '' 沿用旧 API 默认绑 main，不在非法列表；其它非法名必须拒绝
    for (const bad of ['../evil', 'a/b', 'a\\b', '..', 'bad..name', 'Bad Name', 'x'.repeat(65), 'CON']) assert.equal(bindWindow(root, bad, 'w').ok, false, bad)
    assert.equal(bindWindow(root, '演示沙箱', '../sid').ok, false)
    assert.equal(createSea(root, 'Bad Name').ok, false, '新建海仍走严格小写短名')
    assert.equal(createSea(root, '演示沙箱').ok, false, '新建海不放宽成中文（旧海读/绑才放宽）')
  } finally { rmSync(root, { recursive: true, force: true }) }
})
