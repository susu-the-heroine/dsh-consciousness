#!/usr/bin/env node
/**
 * 收尾 E4 · 沙箱 main 不读真实 HOME 旧根（2026-12-28）
 * ==================================================
 * 覆盖：
 *   1. 显式 root 沙箱（空 main）：只回退「该 root 对应的旧根」（同级 consciousness-seas/.shitai），
 *      绝不读模块级 HOME 的 ~/.dsh/consciousness-seas/main、~/.shitai、~/.dsh/*.log/pins。
 *   2. 没有同级旧根的沙箱：main 保持空（不回退任何旧根）。
 *   3. 默认线上新根（<HOME>/.dsh/consciousness 空）：旧行为不变——回退 HOME 的旧根/旧胎。
 *   4. panelSeas：沙箱只列自己/同级旧海，不列 HOME 真实旧海。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, rmSync, writeFileSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const SELF = fileURLToPath(import.meta.url)
const CHILD = 'C2_E4_CASE'
function childEnv(home, root) {
  const env = {}
  for (const [k, v] of Object.entries(process.env)) if (!/^(DSH_|C2_|FUSE_|CONSCIOUSNESS_|SHITAI_)/.test(k)) env[k] = v
  return { ...env, USERPROFILE: home, HOME: home, TMP: join(home, 'tmp'), TEMP: join(home, 'tmp'), CONSCIOUSNESS_HOME: root, C2_NO_MONITOR: '1', C2_NO_WARM: '1', C2_NO_EMBED: '1', C2_NO_VECTOR_BACKFILL: '1', C2_KERNEL: 'off' }
}
function runChild() {
  const base = mkdtempSync(join(tmpdir(), 'c2-e4-'))
  const home = join(base, 'home'); const root = join(base, 'root')
  mkdirSync(join(home, 'tmp'), { recursive: true })
  try {
    const r = spawnSync(process.execPath, [SELF], { env: { ...childEnv(home, root), [CHILD]: '1' }, encoding: 'utf8', timeout: 120000, windowsHide: true })
    const line = String(r.stdout || '').split(/\r?\n/).filter((x) => x.startsWith('__RESULT__')).pop()
    let res = null; try { res = JSON.parse(String(line || '').slice('__RESULT__'.length)) } catch {}
    if (r.status !== 0 || !res || res.ok !== true) throw new Error(`e4 失败(status=${r.status})：${String(r.stderr || r.stdout || '').slice(-2800)}`)
    return res
  } finally { try { rmSync(base, { recursive: true, force: true }) } catch {} }
}

if (process.env[CHILD]) {
  const run = async () => {
    const home = process.env.USERPROFILE, root = process.env.CONSCIOUSNESS_HOME
    const base = dirname(home) // 与沙箱同级
    assert.ok(home.toLowerCase().includes('c2-e4-'), 'HOME 必须是临时目录')
    const fr = await import('../lib/fusion-root.js')
    const { buildData, panelSeas } = await import('../lib/fusion-v04.js')
    const { writeJsonAtomic, ensureSea, layoutFor } = fr
    // —— 真实 HOME 旧根（不能被沙箱读到）——
    writeJsonAtomic(join(home, '.dsh', 'consciousness-seas', 'main', 'data.json'), { points: [{ id: 1, title: 'HOME旧根卡', text: 'home旧' }], edges: [] })
    writeJsonAtomic(join(home, '.dsh', 'consciousness-seas', 'oldsea', 'data.json'), { points: [{ id: 1, title: 'HOME旧海卡', text: 'x' }], edges: [] })
    writeJsonAtomic(join(home, '.dsh', 'consciousness-seas', 'main', 'pins.json'), { pins: [{ id: 1, why: 'HOME旧pin' }] })
    writeJsonAtomic(join(home, '.dsh', 'consciousness-pins.json'), { pins: [{ id: 2, why: 'HOME全局pin' }] })
    writeJsonAtomic(join(home, '.shitai', 'identity.json'), { version: 7, name: 'HOME旧胎', relationship: '旧' })
    writeFileSync(join(home, '.dsh', 'consciousness-audit.log'), JSON.stringify({ t: Date.now(), k: 'write', sea: 'main', title: 'HOME旧审计', kind: 'fact' }) + '\n')
    // —— 沙箱对应的同级旧根（可推导）——
    writeJsonAtomic(join(base, 'consciousness-seas', 'main', 'data.json'), { points: [{ id: 1, title: '派生旧根卡', text: 'derived旧' }], edges: [] })
    writeJsonAtomic(join(base, 'consciousness-seas', 'main', 'pins.json'), { pins: [{ id: 3, why: '派生pin' }] })
    writeJsonAtomic(join(base, 'consciousness-seas', 'dsea', 'data.json'), { points: [{ id: 1, title: '派生旧海卡', text: 'x' }], edges: [] })
    writeJsonAtomic(join(base, '.shitai', 'identity.json'), { version: 5, name: '派生旧胎', relationship: '同' })
    writeJsonAtomic(join(base, '.dsh', 'consciousness-audit.log'), JSON.stringify({ t: Date.now(), k: 'write', sea: 'main', title: '派生旧审计', kind: 'fact' }) + '\n')
    // —— 默认线上新根（空）——
    const defaultRoot = join(home, '.dsh', 'consciousness')
    // 1) 有同级旧根的沙箱：只读派生旧根，不读 HOME 旧根
    const sandbox = join(base, 'sandbox')
    ensureSea(sandbox, 'main', { name: '沙箱' })
    const A = buildData({ root: sandbox })
    const aTitles = (A.CARDS || []).map((c) => c.title).join('|')
    assert.ok(aTitles.includes('派生旧根卡'), '沙箱应回退同级旧根：' + aTitles)
    assert.ok(!aTitles.includes('HOME旧根卡'), '沙箱绝不能读 HOME 旧根：' + aTitles)
    assert.equal(A.IDENT.name, '派生旧胎', '沙箱 main 胎只取同级 .shitai：' + A.IDENT.name)
    assert.equal(A.CARDS.length, 1, '只读派生旧根 1 条')
    assert.equal(A.cards.pins, 1, 'pins 只读派生旧根（HOME pin 不读）')
    assert.ok(!JSON.stringify(A.TURN_REAL)?.includes('HOME旧审计'), '沙箱不读 HOME 旧审计')
    const seasA = panelSeas(sandbox, 'main').map((s) => s.sea)
    assert.ok(seasA.includes('dsea'), '沙箱海单应列同级旧海：' + seasA.join(','))
    assert.ok(!seasA.includes('oldsea'), '沙箱海单不能列 HOME 旧海：' + seasA.join(','))
    // 2) 没有同级旧根的沙箱：保持空，不回退任何旧根
    // 放到独立父目录下：这个 root 的「同级旧根」不存在（base 下那份旧根不是它的）
    const sandbox2 = join(base, 'isolated', 'sandbox')
    ensureSea(sandbox2, 'main', { name: '空沙箱' })
    const B = buildData({ root: sandbox2 })
    assert.equal((B.CARDS || []).length, 0, '空沙箱 main 应保持空：' + (B.CARDS || []).map((c) => c.title).join('|'))
    assert.ok(!JSON.stringify(B).includes('HOME旧'), '空沙箱绝不能读 HOME 旧根/旧胎')
    assert.ok(!String(B.IDENT.name || '').includes('旧胎'), '空沙箱 main 胎不应读任何旧胎：' + B.IDENT.name)
    assert.equal(B.cards.pins, 0, '空沙箱不读 HOME pins')
    // 3) 默认线上新根（空）：旧行为不变——回退 HOME 旧根/旧胎
    const C = buildData({ root: defaultRoot })
    const cTitles = (C.CARDS || []).map((c) => c.title).join('|')
    assert.ok(cTitles.includes('HOME旧根卡'), '默认线上新根应回退 HOME 旧根（旧行为）：' + cTitles)
    assert.equal(C.IDENT.name, 'HOME旧胎', '默认线上新根应回退 HOME 旧胎（旧行为）：' + C.IDENT.name)
    assert.equal(C.cards.pins, 2, '默认线上新根旧全局 pin+旧 main pin 合并（旧行为）')
    // 4) 显式 legacyRoot 覆盖：可指定沙箱对应的旧根（不读 HOME）
    const sandbox3 = join(base, 'sandbox3')
    ensureSea(sandbox3, 'main', { name: '显式旧根沙箱' })
    const D = buildData({ root: sandbox3, legacyRoot: join(base, 'consciousness-seas') })
    assert.ok((D.CARDS || []).map((c) => c.title).join('|').includes('派生旧根卡'), '显式 legacyRoot 可指定 root 对应的旧根')
    // 5) apply：沙箱/默认根读到的 audit 不混
    console.log('__RESULT__' + JSON.stringify({ ok: true, aTitles, seasA, bTitle: (B.CARDS || []).map((c) => c.title).join('|'), cTitles }))
  }
  run().catch((e) => { console.error(e && e.stack || e); process.exit(1) })
} else {
  test('E4：显式沙箱 main 只回退 root 对应旧根（不读真实 HOME）；空沙箱保持空；默认线上新根旧行为不变', () => {
    const r = runChild()
    assert.equal(r.ok, true)
  })
}
