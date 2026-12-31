#!/usr/bin/env node
/** 五态答法接进 memory_search：直答/软说/两说+pair lock/反问冷却/旧说法/留空/硬闸原文案/日志字段。 */
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { qHash } from '../lib/log-min.js'

const self = fileURLToPath(import.meta.url)
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

async function child() {
  const { mkdirSync, writeFileSync, readFileSync, existsSync } = await import('node:fs')
  const { homedir } = await import('node:os')
  const home = homedir()
  const dsh = join(home, '.dsh')
  const seaDir = join(dsh, 'consciousness-seas', 'main')
  mkdirSync(join(seaDir, 'raw'), { recursive: true })
  const now = Date.now()
  const base = {
    kind: 'fact', tag: '〔实〕', era: 'dsh', imp: 0.7, src: 'node', x: 0, y: 0, z: 0,
    born: now - 86400000, lastSeen: now - 3600000, recallCount: 0, strength: 30,
    arousal: 3, polarity: 0, category: ['事件'], evidenceRef: null, entities: [],
  }
  const p = (id, title, text, extra = {}) => ({ ...base, id, title, titleFull: title, text, ...extra })
  const points = [
    p(1, '苹果的颜色是红色', '苹果的颜色是红色，每天早上吃一个。', { imp: 0.8, confidence: 0.95 }),
    p(10, '半信卡的颜色是蓝色', '半信卡的颜色是蓝色。', { confidence: 0.5 }),
    p(11, '待复核卡的颜色是绿色', '待复核卡的颜色是绿色。', { confidence: 0.9, needsReview: { fromId: 9, reason: 'doubt', at: now } }),
    p(12, '时间估的卡去爬山', '时间估的卡去爬山了。', { confidence: 0.9, bornEstimated: true }),
    p(13, '存疑卡的颜色是紫色', '存疑卡的颜色是紫色。', { confidence: 0.25 }),
    p(14, '他说过那句原话', '他说过那句原话，别当没说过。', { confidence: 0.9 }),
    p(20, '旧说法住哪搬家', '旧说法住哪搬家：以前住济南。', { confidence: 0.9, supersededBy: 21 }),
    p(21, '新说法住哪搬家', '新说法住哪搬家：现在住青岛。', { confidence: 0.9, supersedes: 20 }),
    p(30, '去海边玩', '去海边玩得很开心。', { confidence: 0.9, gaps: [{ slot: 'when', hint: '大概是哪天去的？' }] }),
    p(40, '两种说法搬家周一', '关于那次搬家，两种说法说是周一。', { confidence: 0.85, conflictWith: [{ id: 41, why: '同一件事两个日期' }] }),
    p(41, '两种说法搬家周二', '关于那次搬家，两种说法说是周二。', { confidence: 0.85, conflictWith: [{ id: 40, why: '同一件事两个日期' }] }),
    p(50, '小明的手机被偷了那台苹果手机', '小明的手机被偷了，后来找回来了。', { confidence: 0.9 }),
    p(51, '小明的手机被偷了那台华为手机', '小明的手机被偷了，后来报警了。', { confidence: 0.9 }),
    p(60, '原话证据卡甲', '原话证据卡甲：他亲口说的原话。', { confidence: 0.9, evidenceRef: { file: '2026-12-26.jsonl', line: 1 } }),
    p(61, '原话证据卡乙', '原话证据卡乙：他亲口说的原话。', { confidence: 0.9, evidenceRef: { file: '2026-12-26.jsonl', line: 2 } }),
    p(70, '小红的猫丢了那台白猫', '小红的猫丢了，那台白猫后来没找到。', { confidence: 0.9, born: now - 5 * 86400000 }),
    p(71, '小红的猫丢了那台黑猫', '小红的猫丢了，那台黑猫后来找到了。', { confidence: 0.5, born: now - 1 * 86400000 }),
  ]
  writeFileSync(join(seaDir, 'data.json'), JSON.stringify({ points, edges: [], stats: { points: points.length, edges: 0, kinds: {} } }), 'utf8')
  // 原文证据：line 1 是用户原话，line 2 是 memory 回写。opts.evidenceWho 靠它区分。
  writeFileSync(join(seaDir, 'raw', '2026-12-26.jsonl'), [
    JSON.stringify({ at: now - 5000, who: 'user', text: '原话证据卡甲：他亲口说的原话。', prev: '', hash: 'x' }),
    JSON.stringify({ at: now - 4000, who: 'memory', text: '原话证据卡乙：他亲口说的原话。', prev: 'x', hash: 'y' }),
  ].join('\n') + '\n', 'utf8')
  // weakHit/weakCov 先关掉，避免低覆盖噪音干扰各态断言；最后单独把 weak 打开测 opts.weak。
  writeFileSync(join(dsh, 'consciousness-tuning.json'), JSON.stringify({ divMax: 1, weakHit: 0, weakCov: 0 }), 'utf8')

  const { searchTool } = await import('../lib/tools.js')
  const q = (query, limit = 3) => searchTool.executeInline({ query, sea: 'main', limit, review: false })
  const readRows = (file) => {
    try {
      if (!existsSync(file)) return []
      return readFileSync(file, 'utf8').trim().split('\n').filter(Boolean).map((ln) => JSON.parse(ln))
    } catch { return [] }
  }
  const searchLog = () => readRows(join(dsh, 'consciousness-search-log.jsonl'))
  const pickLog = () => readRows(join(dsh, 'consciousness-pick-log.jsonl'))
  // H219：新日志不存明文 q，按归一化哈希 qh 对上；老行/raw 模式仍认 q
  const hitQ = (r, query) => r && (r.q === query || r.qh === qHash(query))
  const lastFor = (rows, query) => rows.filter((r) => hitQ(r, query)).slice(-1)[0]
  const searchFor = (query) => searchLog().filter((r) => r && r.k === 's' && hitQ(r, query))
  const pickFor = (query) => pickLog().filter((r) => hitQ(r, query))

  // ── 1. direct：普通直答不出现【答法】，日志带 ap/apWhy/pair ──
  const qDirect = '苹果的颜色是红色'
  const rDirect = await q(qDirect)
  assert.equal(rDirect.ok, true)
  assert.equal(rDirect.ap, 'direct')
  assert.equal(rDirect.apWhy, 'direct')
  assert.doesNotMatch(rDirect.log, /【答法/, 'direct 不应多【答法】行')
  assert.match(rDirect.log, /#1 苹果的颜色是红色/, 'direct 卡没进结果')
  assert.ok(rDirect.logId, 'direct 缺 logId')
  const slDirect = lastFor(searchLog(), qDirect)
  assert.equal(slDirect.ap, 'direct', 'searchlog 缺 ap=direct')
  assert.equal(slDirect.apWhy, 'direct', 'searchlog 缺 apWhy=direct')
  assert.deepEqual(slDirect.pair, [], 'searchlog pair 应为空数组')
  assert.ok(Array.isArray(slDirect.top) && slDirect.top[0] && slDirect.top[0].id === 1, 'searchlog 的 top 结构变了')
  const plDirect = lastFor(pickLog(), qDirect)
  assert.equal(plDirect.ap, 'direct', 'pick-log 缺 ap')
  assert.equal(plDirect.apWhy, 'direct', 'pick-log 缺 apWhy')
  assert.deepEqual(plDirect.pair, [], 'pick-log 缺 pair')
  assert.deepEqual(plDirect.rel, [1], 'pick-log 的 rel 应记为实际展示的 id')
  assert.equal(plDirect.src, 'tool', 'pick-log 应能区分来源')

  // ── 2. hedge：半信 / 待复核 / 问时间且估日期 ──
  const rMid = await q('半信卡的颜色是蓝色')
  assert.equal(rMid.ap, 'hedge'); assert.equal(rMid.apWhy, 'mid-conf')
  assert.match(rMid.log, /【答法·软说】[^\n]*半信/, '半信卡没有软说')
  assert.match(rMid.log, /#10 半信卡的颜色是蓝色/, '半信卡被筛掉了（不许因低置信筛卡）')
  assert.equal(lastFor(searchLog(), '半信卡的颜色是蓝色').apWhy, 'mid-conf', 'searchlog 半信 apWhy 不对')

  const rRev = await q('待复核卡的颜色是绿色')
  assert.equal(rRev.ap, 'hedge'); assert.equal(rRev.apWhy, 'needs-review')
  assert.match(rRev.log, /【答法·软说】[^\n]*待复核/, '待复核没有软说')
  assert.match(rRev.log, /#11 待复核卡的颜色是绿色/, '待复核卡没进结果')

  const rTime = await q('时间估的卡去爬山是哪天')
  assert.equal(rTime.ap, 'hedge'); assert.equal(rTime.apWhy, 'time-estimated')
  assert.match(rTime.log, /【答法·软说】[^\n]*哪天没记准/, '问时间估日期没有软说')
  assert.match(rTime.log, /#12 时间估的卡去爬山/, '时间估卡没进结果')

  // ── 3. opts.evidenceWho：绑到用户原话才不软说；memory 回写仍算没绑 ──
  const rReview = await q('他说过哪一句原话')
  assert.equal(rReview.ap, 'hedge'); assert.equal(rReview.apWhy, 'no-quote')
  assert.match(rReview.log, /【答法·软说】[^\n]*我记的是摘要，不一定是原话/, '没绑原话却没软说')
  const rEvUser = await q('原话证据卡甲 原话')
  assert.equal(rEvUser.ap, 'direct', 'evidenceWho=user 时应直答')
  assert.doesNotMatch(rEvUser.log, /【答法/, 'evidenceWho=user 不该软说')
  const rEvOther = await q('原话证据卡乙 原话')
  assert.equal(rEvOther.ap, 'hedge'); assert.equal(rEvOther.apWhy, 'no-quote', 'memory 回写被当成用户原话')
  assert.match(rEvOther.log, /【答法·软说】[^\n]*我记的是摘要/, 'memory 回写应软说')

  // ── 4. two：冲突两条都进结果（divMax=1 时 pickDiverse 会压掉第二条，靠 lockPair 补回） ──
  const qTwo = '两种说法搬家'
  const rTwo = await q(qTwo, 2)
  assert.equal(rTwo.ap, 'two'); assert.equal(rTwo.apWhy, 'two-conflict')
  assert.match(rTwo.log, /【答法·两种说法】/, '冲突对没有两说行')
  assert.match(rTwo.log, /#40 两种说法搬家周一/, 'pair 锚点没进结果')
  assert.match(rTwo.log, /#41 两种说法搬家周二/, 'pair 第二条没被 lockPair 补回')
  const slTwo = lastFor(searchLog(), qTwo)
  assert.equal(slTwo.ap, 'two', 'searchlog 缺 ap=two')
  assert.equal(slTwo.apWhy, 'two-conflict')
  assert.deepEqual(slTwo.pair, [40, 41], 'searchlog pair 应记两条 id')
  const plTwo = lastFor(pickLog(), qTwo)
  assert.deepEqual(plTwo.pair, [40, 41], 'pick-log pair 应记两条 id')
  assert.deepEqual(plTwo.rel, [40, 41], 'pick-log rel 应含 lockPair 补回的两条')

  // ── 5. hold：低置信不筛卡，只多【答法·留空】 ──
  const rHold = await q('存疑卡的颜色是紫色')
  assert.equal(rHold.ap, 'hold'); assert.equal(rHold.apWhy, 'low-conf')
  assert.match(rHold.log, /【答法·留空】[^\n]*存疑/, '低置信没有留空提示')
  assert.match(rHold.log, /#13 存疑卡的颜色是紫色/, '低置信卡被筛掉了')
  assert.equal(lastFor(searchLog(), '存疑卡的颜色是紫色').apWhy, 'low-conf')

  // ── 6. ask：缺槽命中只问一句；同卡同槽冷却后不再问 ──
  const qAsk = '去海边玩是哪天'
  const rAsk1 = await q(qAsk)
  assert.equal(rAsk1.ap, 'ask'); assert.equal(rAsk1.apWhy, 'gap-ask')
  assert.match(rAsk1.log, /【答法·先问一句】大概是哪天去的？/, '缺槽没问 hint')
  assert.ok(rAsk1.logId, 'gap-ask 缺 logId')
  const slAsk1 = lastFor(searchLog(), qAsk)
  assert.equal(slAsk1.ap, 'ask'); assert.equal(slAsk1.apWhy, 'gap-ask')
  const plAsk1 = lastFor(pickLog(), qAsk)
  assert.ok(Array.isArray(plAsk1.askOffer) && plAsk1.askOffer.length === 1, 'pick-log 没记 offer')
  assert.equal(plAsk1.askOffer[0].id, 30)
  assert.equal(plAsk1.askOffer[0].slot, 'when')
  const rAsk2 = await q(qAsk)
  assert.equal(rAsk2.ap, 'hedge'); assert.equal(rAsk2.apWhy, 'gap-cooldown', '冷却期还在问')
  assert.match(rAsk2.log, /【答法·软说】[^\n]*缺「哪天」/, '冷却后没软说缺槽')
  assert.doesNotMatch(rAsk2.log, /【答法·先问一句】/, '冷却后不该再问')
  const allOffers = pickFor(qAsk).flatMap((r) => Array.isArray(r.askOffer) ? r.askOffer : [])
  assert.equal(allOffers.length, 1, 'offer 应只记一次，冷却后不重复记')
  assert.equal(lastFor(searchLog(), qAsk).apWhy, 'gap-cooldown')

  // ── 7. 旧说法：direct + 旧说法说明（intent 明确时） ──
  const qOld = '现在住哪 搬家 说法'
  const rOld = await q(qOld)
  assert.equal(rOld.ap, 'direct'); assert.equal(rOld.apWhy, 'direct-superseded')
  assert.match(rOld.log, /【答法·旧说法】[^\n]*旧说法是 #20/, '旧说法说明没带旧卡 id')
  assert.match(rOld.log, /#21 新说法住哪搬家/, '新卡没进结果')
  const slOld = lastFor(searchLog(), qOld)
  assert.equal(slOld.ap, 'direct'); assert.equal(slOld.apWhy, 'direct-superseded')

  // ── 8. ambig ask：问哪件也要有 logId，不丢日志 ──
  const qAmbig = '小明的手机被偷了的东西'
  const rAmbig = await q(qAmbig)
  assert.equal(rAmbig.ap, 'ask'); assert.equal(rAmbig.apWhy, 'ambig-ask')
  assert.ok(rAmbig.logId, 'ambig-ask 的 logId 仍是 null（丢日志）')
  assert.match(rAmbig.log, /^【答法·先问一句】/, 'ambig-ask 没带答法标记')
  assert.match(rAmbig.log, /问哪件？/, 'ambiguityAsk 的原因问句被改掉了')
  const slAmbig = searchLog().find((r) => r && r.id === rAmbig.logId)
  assert.ok(slAmbig, 'ambig-ask 的 logId 在 searchlog 里找不到')
  assert.equal(slAmbig.ap, 'ask'); assert.equal(slAmbig.apWhy, 'ambig-ask')
  assert.equal(lastFor(pickLog(), qAmbig).apWhy, 'ambig-ask')

  // ── 9. ambig guess：先答 A 另报 B 的说明与【答法·软说】合并，不重复两遍 ──
  const qGuess = '小红的猫丢了的东西'
  const rGuess = await q(qGuess)
  assert.equal(rGuess.ap, 'hedge'); assert.equal(rGuess.apWhy, 'mid-conf')
  assert.match(rGuess.log, /【答法·软说】[^\n]*我按「黑猫」答的/, 'ambig guess 说明没并进答法')
  assert.equal((rGuess.log.match(/我按「黑猫」答的/g) || []).length, 1, 'ambig guess 说明重复出现两次')

  // ── 10. 硬闸：保留原文案，不追加【答法】；日志记 gate:* ──
  const qGate = '苹果 那台打字机'
  const rGate = await q(qGate)
  assert.equal(rGate.ok, true)
  assert.equal(rGate.ap, 'ask', 'confirm 硬闸应记 ask')
  assert.equal(rGate.apWhy, 'gate:gap-confirm', 'confirm 硬闸 apWhy 应记 gate:gap-confirm')
  assert.doesNotMatch(rGate.log, /【答法/, '硬闸原文案被答法行改写了')
  assert.match(rGate.log, /^你说的是不是《[^》]+》？\n（是它我就细说/, '硬闸原文案没保留')
  const slGate = lastFor(searchLog(), qGate)
  assert.equal(slGate.ap, 'ask', 'searchlog 硬闸 ap 应为 ask')
  assert.equal(slGate.apWhy, 'gate:gap-confirm', 'searchlog 硬闸 apWhy 没记 gate:gap-confirm')
  assert.ok(rGate.logId, '硬闸缺 logId')

  // 空结果硬闸：原话仍是一字不改的 notRecorded，日志记 hold/no-candidates
  const qRef = '皮划艇放在哪儿了'
  const rRef = await q(qRef)
  assert.ok(rRef.log.startsWith('你说的「皮划艇放在哪儿了」，我这儿没记过。'), '空结果拒答原文案变了')
  assert.doesNotMatch(rRef.log, /【答法/, '空结果硬闸被加了【答法】')
  assert.equal(rRef.ap, 'hold'); assert.equal(rRef.apWhy, 'no-candidates')
  const slRef = lastFor(searchLog(), qRef)
  assert.equal(slRef.note, 'empty', '空结果日志的 note=empty 丢了')
  assert.equal(slRef.ap, 'hold'); assert.equal(slRef.apWhy, 'no-candidates')
  assert.ok(rRef.logId, '空结果缺 logId')

  // ── 11. 纠错轮：压掉缺槽反问（opts.correcting 接线） ──
  const rCorr = await q('你记错了 去海边玩是哪天')
  assert.equal(rCorr.ap, 'direct')
  assert.doesNotMatch(rCorr.log, /【答法·先问一句】/, '纠错轮还在问缺槽')

  // ── 12. opts.weak：现有的 _weakNote 触发会进【答法·软说】，且不叠两遍旧行 ──
  writeFileSync(join(dsh, 'consciousness-tuning.json'), JSON.stringify({ divMax: 1, weakHit: 99999, weakCov: 0.99 }), 'utf8')
  await sleep(40)
  const rWeak = await q(qDirect)
  assert.equal(rWeak.ap, 'hedge', 'weak 信号没传进 answerPolicy')
  assert.equal(rWeak.apWhy, 'weak')
  assert.match(rWeak.log, /【答法·软说】这条我对得不准，你自己再核一眼/, 'weak 没沿用原文案')
  assert.equal((rWeak.log.match(/对得不准/g) || []).length, 1, '旧的 _weakNote 和【答法·软说】叠了两遍')
  assert.equal(lastFor(searchLog(), qDirect).apWhy, 'weak')

  console.log(JSON.stringify({ ok: true }))
}

function parent() {
  const home = mkdtempSync(join(tmpdir(), 'shihai-answer-search-'))
  try {
    const r = spawnSync(process.execPath, [self], {
      env: {
        ...process.env,
        SHIHAI_ANSWER_SEARCH_CHILD: '1',
        USERPROFILE: home,
        HOME: home,
        // 这支老测试测的是旧字面/两说链（12-27 口径）；fusion-search 是 12-28 后接的，
        // 它会把 #20/#21 旧/新说法卡顶到 conflict 卡前面。这里关 fusion 隔离变量；fusion 下的两说由 H304 覆盖。
        C2_FUSE_MINPTS: '999999',
        C2_NO_EMBED: '1',
        C2_REFUSE_COS: '0',
        C2_NO_REFUSAL_LOG: '1',
        C2_GHOST_REFUSE: '1',
        C2_GHOST2: '0',
        C2_ZERO_GATE: '0',
        C2_FAKE_GATE: '0',
        C2_RERANK_MODEL: '0',
        C2_DIVERSITY: '1',
      },
      encoding: 'utf8', timeout: 120000,
    })
    if (r.status !== 0) throw new Error('子进程失败：' + (r.stderr || r.stdout || '').slice(0, 2400))
    const last = (r.stdout || '').trim().split(/\r?\n/).filter(Boolean).pop()
    assert.equal(JSON.parse(last).ok, true)
    console.log('PASS 答法进检索：直答/软说/两说+pair lock/留空/缺槽反问+冷却/旧说法/歧义/日志字段/硬闸原文案')
  } finally {
    rmSync(home, { recursive: true, force: true })
  }
}

try {
  if (process.env.SHIHAI_ANSWER_SEARCH_CHILD === '1') await child()
  else parent()
} catch (e) {
  console.error('FAIL ' + (e && e.stack ? e.stack : e))
  process.exitCode = 1
}
