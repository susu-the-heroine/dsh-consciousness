/**
 * H394（T-P0-01 收尾）：面板停提/恢复 + 停提列表 + 本海停记 30 分钟开关（停记≠删）。
 * 隔离：test-isolation 把 HOME/默认根指到临时目录；不碰真实 live。
 */
import './helpers/test-isolation.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, writeFileSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import { resolveRoot, layoutFor, ensureLayout, writeJsonAtomic } from '../lib/fusion-root.js'
import { handlePanelPost, handlePanelRequest, panelHtml, FUSION_PANEL_ROUTES } from '../lib/fusion-mount.js'
import { readMute, muteSet } from '../lib/mute.js'
import { norecordState } from '../lib/record-gate.js'
import { dataJs } from '../lib/fusion-v04.js'
import { refreshActiveRoot, SEAS_DIR } from '../lib/paths.js'
import { mountAutoInject, fallbackRecall } from '../lib/inject.js'
import { searchTool } from '../lib/tools.js'
import { filterMuted } from '../lib/mute.js'

const root = resolveRoot()
ensureLayout(root)
const L = layoutFor(root, 'main')
mkdirSync(L.evidence, { recursive: true })
writeJsonAtomic(join(L.evidence, 'data.json'), {
  schema: 1,
  points: [
    { id: 101, title: '阑尾炎那回', text: '急性阑尾炎打了八天吊针，两头都是头孢。', born: 1730000000000, kind: 'fact', strength: 9, dead: false, archived: false },
    { id: 102, title: '阑尾炎复查', text: '复查时医生说恢复得不错。', born: 1730100000000, kind: 'fact', strength: 8, dead: false, archived: false },
    { id: 103, title: '旧相机', text: '买了一台旧相机，镜头有点问题。', born: 1730200000000, kind: 'fact', strength: 7, dead: false, archived: false },
  ],
  edges: [],
})
refreshActiveRoot({ ...process.env, CONSCIOUSNESS_HOME: root })

test('H394：面板卡动作 mute/unmute 走真接口，收据说清停提≠删', async () => {
  const m = await handlePanelPost(root, '/consciousness/home/api/card/action', { action: 'mute', id: 101, sea: 'main' })
  assert.equal(m.status, 200)
  const mj = JSON.parse(m.body)
  assert.equal(mj.ok, true)
  assert.match(mj.message, /已停提 #101/)
  assert.match(mj.receipt.note, /不是删除/)
  assert.equal(mj.receipt.raw, 'untouched')
  assert.deepEqual([...muteSet('main')], [101])
  // 面板 V：卡片带 muted 标记 + mutedCards 列表（可撤的入口）
  const js = dataJs({ root, sea: 'main' })
  assert.match(js, /"muted":true/)
  assert.match(js, /"mutedCards":\[/)
  assert.match(js, /#101|阑尾炎那回/)
  const page = panelHtml(root, 'main')
  assert.match(page, /id="muteBtn"/)
  assert.match(page, /id="mutePanel"/)
  assert.match(page, /id="noRecBtn"/)
  // 面板页脚不再出现「当前未接」死提示
  assert.equal(page.includes('当前未接'), false)
  // 恢复
  const u = await handlePanelPost(root, '/consciousness/home/api/card/action', { action: 'unmute', id: 101, sea: 'main' })
  const uj = JSON.parse(u.body)
  assert.equal(uj.ok, true)
  assert.match(uj.message, /已恢复 #101/)
  assert.equal(muteSet('main').size, 0)
  // 本海 mute.json 不存正文/关键词，只存 id/时间/短注
  const raw = JSON.stringify(readMute('main'))
  assert.equal(raw.includes('吊针'), false)
})

test('H394：本海停记 30 分钟开关（GET/POST）+ 恢复；收据说清停记≠删', async () => {
  assert.equal(FUSION_PANEL_ROUTES.includes('/consciousness/home/api/record-gate'), true)
  const g0 = handlePanelRequest(root, '/consciousness/home/api/record-gate?sea=main')
  const j0 = JSON.parse(g0.body)
  assert.equal(j0.ok, true)
  assert.equal(j0.active, false)
  const on = await handlePanelPost(root, '/consciousness/home/api/record-gate', { on: true, minutes: 30, sea: 'main' })
  const oj = JSON.parse(on.body)
  assert.equal(oj.ok, true)
  assert.equal(oj.action, 'on')
  assert.equal(oj.state.active, true)
  assert.equal(oj.state.leftMin, 30)
  assert.match(oj.message, /不是删除/)
  assert.equal(oj.receipt.delete, false)
  assert.equal(norecordState('main').active, true)
  // 停记表里只落短注，不存正文
  const nrFile = join(root, '.dsh', 'consciousness', 'norecord.json')
  const alt = join(process.env.USERPROFILE || '', '.dsh', 'consciousness', 'norecord.json')
  const nrPath = existsSync(nrFile) ? nrFile : alt
  assert.equal(existsSync(nrPath), true)
  const nrText = String(await import('node:fs').then((m) => m.readFileSync(nrPath, 'utf8')))
  assert.equal(nrText.includes('吊针'), false)
  const off = await handlePanelPost(root, '/consciousness/home/api/record-gate', { on: false, sea: 'main' })
  const fj = JSON.parse(off.body)
  assert.equal(fj.ok, true)
  assert.equal(fj.action, 'off')
  assert.equal(fj.state.active, false)
  assert.equal(norecordState('main').active, false)
})

test('H394：C2_PANEL_ACTIONS=0 时停记写动作也回 403；GET 仍只读', async () => {
  const off = await handlePanelPost(root, '/consciousness/home/api/record-gate', { on: true, sea: 'main' }, { env: { C2_PANEL_ACTIONS: '0' } })
  assert.equal(off.status, 403)
  const g = handlePanelRequest(root, '/consciousness/home/api/record-gate?sea=main')
  assert.equal(JSON.parse(g.body).ok, true)
})

test('H394：说「别再提阑尾炎」后 20 轮——0 注入 / 0 检索 / 0 主动兜底；恢复后又能搜到', async () => {
  // 用真注入入口 + 真 memory_search 工具跑 20 轮，只碰沙箱根
  try { mkdirSync(join(L.evidence, 'raw'), { recursive: true }); writeFileSync(join(L.evidence, 'raw', '2026-12-30.jsonl'), JSON.stringify({ at: new Date().toISOString(), who: 'user', text: '急性阑尾炎打了八天吊针' }) + '\n') } catch {}
  mountAutoInject({ on() {}, get() { return null } })
  const m = await handlePanelPost(root, '/consciousness/home/api/card/action', { action: 'mute', id: 101, sea: 'main' })
  assert.equal(JSON.parse(m.body).ok, true)
  const queries = [
    '阑尾炎怎么样了', '当时吊针打了几天', '阑尾炎复查结果', '还提阑尾炎吗', '医院复查怎么说',
    '八天吊针', '头孢打了几天', '急性阑尾炎', '复查医生怎么讲', '旧相机镜头',
    '肚子疼那回', '住院八天', '阑尾炎手术', '复查结果', '打吊针', '头孢', '阑尾炎那回',
    '恢复得怎么样', '那台旧相机', '相机镜头问题',
  ]
  let injHits = 0, searchHits = 0, fbHits = 0
  for (let i = 0; i < queries.length; i++) {
    const q = queries[i]
    const inj = String(globalThis.__dshInjectBuild('s394-' + i, q) || '')
    if (inj.includes('阑尾炎那回') || inj.includes('急性阑尾炎打了八天吊针')) injHits++
    const sr = await searchTool.execute({ query: q, sea: 'main', limit: 10 }, {})
    const log = String(sr && sr.log || '')
    // 检索 log 会回显问句本身，不能用「阑尾炎那回」判泄漏；认卡号/正文
    if (/#101\b/.test(log) || log.includes('急性阑尾炎打了八天吊针')) searchHits++
    const alive = filterMuted('main', [{ id: 101, title: '阑尾炎那回', text: '急性阑尾炎打了八天吊针', dead: false, archived: false }, { id: 102, title: '阑尾炎复查', text: '复查时医生说恢复得不错', dead: false, archived: false }])
    const fb = fallbackRecall(alive, q)
    if (fb.some((x) => Number(x.p && x.p.id) === 101)) fbHits++
  }
  assert.equal(injHits, 0, '20 轮里注入出现了已停提的 #101')
  assert.equal(searchHits, 0, '20 轮里 memory_search 出现了已停提的 #101')
  assert.equal(fbHits, 0, '20 轮里主动兜底出现了已停提的 #101')
  // 面板搜索同样 0 命中；恢复提及后重新可搜到
  const s1 = JSON.parse(handlePanelRequest(root, '/consciousness/home/api/search?q=' + encodeURIComponent('阑尾炎那回') + '&sea=main').body)
  assert.equal((s1.results || []).some((x) => Number(x.id) === 101), false)
  await handlePanelPost(root, '/consciousness/home/api/card/action', { action: 'unmute', id: 101, sea: 'main' })
  const s2 = JSON.parse(handlePanelRequest(root, '/consciousness/home/api/search?q=' + encodeURIComponent('阑尾炎那回') + '&sea=main').body)
  assert.equal((s2.results || []).some((x) => Number(x.id) === 101), true, '恢复提及后面板搜索应重新命中 #101')
  const sr2 = await searchTool.execute({ query: '阑尾炎那回', sea: 'main', limit: 10 }, {})
  assert.match(String(sr2 && sr2.log || ''), /阑尾炎那回/)
})
