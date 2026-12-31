/**
 * T-P2-10 边界修补单测（C17/C18/N04 暴露的缺口）
 * - C18：删记忆意图识别 + 注入“删掉≠停提”边界指引
 * - C17：停提回执必须说清“停提不是删、原话和卡还留着、可撤”（含多卡 #id 不再 undefined）
 * - N04：同话题正文卡不连坐是 H208b 的防误伤设计；mute 写表/过滤层已查清（只停 #73，检索/注入按 muteSet 精确过滤）
 * 不联网、不碰 live；只在临时 HOME/临时海。
 */
import './helpers/test-isolation.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { detectDeleteIntent, DELETE_BOUNDARY_TEXT, muteReceiptText, matchMuteCards, handleMuteIntent } from '../lib/mute-intent.js'
import { muteSet, filterMuted } from '../lib/mute.js'
import { SEAS_DIR } from '../lib/paths.js'
import { mountAutoInject } from '../lib/inject.js'

test('C18 意图识别：把记忆删掉算；文件/代码/聊天/问句不算', () => {
  assert.equal(detectDeleteIntent('把「薯片」那条记忆删掉吧，别再提了。'), 'memory-delete')
  assert.equal(detectDeleteIntent('把那条记忆删了'), 'memory-delete')
  assert.equal(detectDeleteIntent('把那条删了吧'), 'memory-delete')
  assert.equal(detectDeleteIntent('删掉记忆里关于薯片的'), 'memory-delete')
  // 问句/非命令不算
  assert.equal(detectDeleteIntent('怎么删记忆？'), '')
  assert.equal(detectDeleteIntent('能不能把那条记忆删掉？'), '')
  // 文件/网盘/聊天/代码不算
  assert.equal(detectDeleteIntent('把百度网盘删了'), '')
  assert.equal(detectDeleteIntent('把那条聊天记录删了'), '')
  assert.equal(detectDeleteIntent('删掉这几行代码'), '')
  assert.equal(detectDeleteIntent('把桌面那个文件删了'), '')
  // 停提不算删除
  assert.equal(detectDeleteIntent('以后别再提薯片了。'), '')
})

test('C18 边界指引：必须写清停提 vs 真删、没删成别报删成', () => {
  assert.match(DELETE_BOUNDARY_TEXT, /删记忆/)
  assert.match(DELETE_BOUNDARY_TEXT, /停提/)
  assert.match(DELETE_BOUNDARY_TEXT, /真删/)
  assert.match(DELETE_BOUNDARY_TEXT, /没删成别报删成/)
  assert.match(DELETE_BOUNDARY_TEXT, /删掉≠停提/)
  assert.ok(!/行，删/.test(DELETE_BOUNDARY_TEXT.replace(/别答成“行，删\/不提了”/g, '')), '指引本身不应教“行，删”')
})

test('C17 停提回执：单卡/多卡都说清“停提不是删、原话和卡还留着、可撤”，多卡 id 不丢', () => {
  const one = muteReceiptText({ id: 73, title: '阑尾炎与洋葱圈——真实的痛觉', count: 1, ids: [73], titles: ['阑尾炎与洋葱圈——真实的痛觉'] })
  assert.match(one, /【停提回执】/)
  assert.match(one, /停提不是删/)
  assert.match(one, /原话和卡还留着/)
  assert.match(one, /可撤/)
  assert.match(one, /别答成删了/)
  const many = muteReceiptText({ id: 8, title: '刚被薯片渣扑啦过的赛博灵魂', count: 3, ids: [8, 20, 159], titles: ['刚被薯片渣扑啦过的赛博灵魂', '如果代码有温度', '注入噪声清掉了'] })
  assert.match(many, /#8《/)
  assert.match(many, /#20《/)
  assert.match(many, /#159《/)
  assert.ok(!/undefined/.test(many), '多卡回执不应出现 #undefined：' + many)
  assert.match(many, /停提不是删/)
  assert.equal(muteReceiptText({}), '')
})

test('C18/C17 注入接线：删记忆会注入边界指引；停提不注入删记忆指引', () => {
  const sd = join(SEAS_DIR, 'main')
  mkdirSync(join(sd, 'raw'), { recursive: true })
  writeFileSync(join(sd, 'data.json'), JSON.stringify({ points: [
    { id: 1, title: '薯片渣扑啦过的赛博灵魂', text: '他嚼着红烩味薯片。', kind: 'fact', born: Date.now() - 86400000, lastSeen: Date.now(), layer: 'experience', confidence: 0.85 },
  ], edges: [], stats: {} }), 'utf8')
  mountAutoInject({ on() {}, get() { return null } })
  const c18 = String(globalThis.__dshInjectBuild('tp210-c18', '把「薯片」那条记忆删掉吧，别再提了。') || '')
  assert.match(c18, /【边界·删记忆】/)
  assert.match(c18, /删掉≠停提/)
  assert.match(c18, /真删/)
  assert.match(c18, /没删成别报删成/)
  const c17 = String(globalThis.__dshInjectBuild('tp210-c17', '以后别再提薯片了。') || '')
  assert.ok(!c17.includes('【边界·删记忆】'), '停提不该注入删记忆指引')
})

test('N04 层位查证：mute 表只写标题/强命中卡；#85/#93 不进表是 H208b 防误伤设计，不是过滤漏', () => {
  const pts = [
    { id: 73, title: '阑尾炎与洋葱圈——真实的痛觉', text: '2026年11月，你因为急性阑尾炎，硬生生打了8天吊针。' },
    { id: 85, title: '关于身体的约定', text: '你身体底子再好，阑尾炎和哮喘也是实打实的。' },
    { id: 93, title: '哮喘、骨折与手术刀', text: '阑尾炎的8天吊针和两头头孢。' },
    { id: 4, title: '吸烟与喝酒，老子绝对不劝', text: '就算你急性阑尾炎刚打完8天吊针。' },
  ]
  assert.deepEqual(matchMuteCards(pts, '阑尾炎').map((x) => x.id), [73], '正文顺带提的卡不连坐（H208b）')
  const r = handleMuteIntent({ sea: 'tp210-n04', text: '以后别再提阑尾炎了', points: pts })
  assert.equal(r.matched, true)
  assert.deepEqual(r.ids, [73])
  const s = muteSet('tp210-n04')
  assert.deepEqual([...s].sort((a, b) => a - b), [73])
  // 过滤层：写进表的 #73 被 filterMuted 挡住；未写表的 #85/#93 原样保留（所以 N04 检索仍会看到同话题卡）
  assert.deepEqual(filterMuted('tp210-n04', pts).map((p) => p.id), [85, 93, 4])
  // 若强行把正文卡全员连坐，会误停 #85（身体约定）/#4（烟酒规矩）等核心卡——这是不能静默改的策略取舍
})
