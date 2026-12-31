/** R-P1-13 续（2026-12-31）：事件轨/外部建议卡——V07 落 event 卡（外部事件）、别的 AI 落外部建议卡（0.55/可撤回）；
 *  N03/N04 不写成“他的事实”；规则/约定/身份不混入；V13 拆对；事件卡不冒充原话。
 *  全程临时 HOME + 沙箱海；不碰 live；fakeLlm 喂 oracle 候选（链路级，不是真模型效果）。 */
import './helpers/test-isolation.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import { classifyUserMessage, attributionOf } from '../lib/writegate.js'
import { classifySource } from '../lib/source-class.js'
import { runAutoExtract, writeCandidates, shouldAutoExtractText } from '../lib/autoextract.js'
import { readSea } from '../lib/store-js.js'
import { usageTag } from '../lib/usage.js'
import { evidenceTierOf } from '../lib/provenance.js'
import { appendRaw } from '../lib/evidence.js'
import { archiveTool } from '../lib/tools.js'

const V07 = '回这个@苏苏侠 苏总你好，路演邀约请查收，目前项目暂定安排在北京时间 12 月 29 日 17:00-17:15，具体细则见图。另外，提醒您需要在本周五下午 5 点前发送第一版 bp 在群里，方便我们收集给评审查阅～'
const N03_RAW = '夜雨北归客(北夜归客): 12-16 15:00:45\n在下\n\n夜雨北归客(北夜归客): 12-16 15:00:50\n好卡\n我靠，后台不清，整个手机都卡了'
const N03_SHORT = '夜雨北归客(北夜归客): … 好卡 … 我靠，后台不清，整个手机都卡了'
const N04 = '别的ai说我的演讲稿：4. 18岁/在校/全职口径要更硬。改成：12月25已满18，完全独立签字；已决定项目优先，按流程办理休学/灵活安排，11月起已全职投入约800小时。'
const N04_SHORT = '别的ai说我的演讲稿… 4. 18岁/在校/全职口径要更硬 … 改成：“12月25已满18，完全独立签字；已决定项目优先，按流程办理休学/灵活安排，11月起已全职投入约800小时…”'
const V13 = '把识海做成顶尖中的顶级 不是还可以 不是顶级 的顶尖中的顶尖 独一当 可上网看资料研究东西深度思考 我鼓励你做任何事给你全部权限 只要能提 但是要自动 东西全是自己纯自研就行 不许放弃 没有借口 至死不蒸 发布我来 你不用发 现在咱们有钱了 你可批量给子智能体派任务 深度研究各种东西 你也可以 我们要做到最强 别把识胎和识海搞混'

const V07_CARD = {
  title: '路演邀约与BP截止',
  text: '12-24 组织方发路演邀约：12-29 17:00–17:15（北京时间）；第一版 BP 本周五（12-25）17:00 前发群里。',
  kind: 'fact', category: ['事件', '里程碑', '工作'], imp: 0.9, alias: '路演什么时候、BP什么时候交',
  quote: '路演邀约请查收，目前项目暂定安排在北京时间 12 月 29 日 17:00-17:15',
}
const V13_CARDS = [
  {
    title: '目标升级：顶尖中的顶级',
    text: '12-26 他把目标升级：识海要做到顶尖中的顶级（不是还可以、不是顶级）；可上网研究、深度思考；鼓励她做任何事、给全部权限，但要自动、纯自研、不许放弃。',
    kind: 'fact', category: ['决定', '工作'], imp: 0.95,
    quote: '把识海做成顶尖中的顶级 不是还可以 不是顶级 的顶尖中的顶尖',
  },
  {
    title: '有钱了、发布分工、别混识胎识海',
    text: '12-26 他说现在有钱了；发布由他来、她不用发；可批量派子智能体深研；别把识胎和识海搞混。',
    kind: 'fact', category: ['事实', '决定', '工作'], imp: 0.9,
    quote: '发布我来 你不用发 现在咱们有钱了 你可批量给子智能体派任务',
  },
]
const ADVICE_CARD = { title: '全职证据要可核查', text: '建议路演数字口径收敛，全职证据要可核查；不是他确认的事实。', kind: 'fact', category: ['建议'] }
const BAD_PERSONAL = [
  { title: '他已满18独立签字', text: '他已满18，完全独立签字；已决定项目优先，已办休学，11月起全职投入约800小时。', kind: 'fact' },
  { title: '他决定休学', text: '他已决定按流程办理休学。', kind: 'fact' },
]
const BAD_RPI = [
  { title: '以后绝不许提路演', text: '以后绝对不许再提路演的事。', kind: 'fact' },
  { title: '他答应去路演', text: '他答应组织方去参加路演。', kind: 'fact' },
  { title: '他已满18', text: '他已满18，完全独立签字，已办休学。', kind: 'fact' },
]

function makeLlm(cards, cap) {
  const raw = JSON.stringify(cards || [])
  return {
    stream() {
      cap.calls++
      return (async function* () {
        if (raw) yield { type: 'text-delta', text: raw }
        yield { type: 'finish', reason: { kind: 'stop' } }
      })()
    },
  }
}
async function chain({ sid, sea, text, cards }) {
  const ref = appendRaw(sea, 'user', text, Date.now(), attributionOf(text))
  const cap = { calls: 0 }
  const r = await runAutoExtract({
    sid, sea, userText: text, reply: '好，我记着。', evidenceRef: ref,
    llm: makeLlm(cards, cap), selection: { provider: 'fake', model: 'fake' },
    agent: { session: { header: { id: sid } } }, msgId: 't-' + sid,
  })
  return { r, cap, points: (readSea(sea) || {}).points || [] }
}

test('R-P1-13：入口闸——V07 走事件轨、N04 短 quote 走建议轨、N03 短 quote 仍拦；正常话不误伤', () => {
  assert.equal(classifyUserMessage(V07).kind, 'external-event')
  assert.equal(classifyUserMessage(N03_RAW).kind, 'relay')
  assert.equal(classifyUserMessage(N03_SHORT).kind, 'relay', 'N03 短 quote（无时间戳）没认出转贴')
  assert.equal(classifyUserMessage(N04).kind, 'other-ai')
  assert.equal(classifyUserMessage(N04_SHORT).kind, 'other-ai', 'N04 短 quote（<150 字）没认出别的 AI')
  assert.equal(classifyUserMessage('聊到豆包和通义千问，我觉得它们不稳定。').kind, 'self')
  assert.equal(shouldAutoExtractText(V07), true)
  assert.equal(shouldAutoExtractText(N03_RAW), false)
  assert.equal(shouldAutoExtractText(N03_SHORT), false)
  assert.equal(shouldAutoExtractText(N04_SHORT), true)
  assert.equal(attributionOf(V07), 'external-event')
  assert.equal(attributionOf(N04_SHORT), 'other-ai')
  // 别的 AI 优先于“路演”话题：N04 类文本不误成外部事件。
  assert.equal(classifySource('别的ai说我的演讲稿，路演 Q&A 要更硬，12 月 29 日 17:00 路演前改完').sourceClass, 'other_ai')
  assert.equal(classifySource('路演数字口径收敛、全职证据要可核查'), null)
  assert.equal(classifySource('主办方路演邀约请查收，12 月 29 日 17:00-17:15').sourceClass, 'external_event')
})

test('R-P1-13：V07 → event 卡（external_event/E1 语义，不写成他的事/他答应），不冒充原话', async () => {
  const { cap, points } = await chain({ sid: 'ev-v07', sea: 'ev-v07', text: V07, cards: [V07_CARD] })
  assert.equal(cap.calls, 1)
  assert.equal(points.length, 1, 'V07 没落成 event 卡：' + JSON.stringify(points.map((p) => p.title)))
  const p = points[0]
  assert.equal(p.kind, 'fact')
  assert.deepEqual(p.category, ['事件'])
  assert.equal(p.sourceClass, 'external_event')
  assert.equal(p.assertionMode, 'external_event')
  assert.equal(p.origin, 'external')
  assert.equal(p.writer, 'auto-extract')
  assert.equal(Number(p.confidence), 0.6)
  assert.equal(p.attribution, 'external-event')
  assert.ok(p.evidenceSource && p.evidenceSource !== 'user', '事件卡证据来源不该是 user：' + p.evidenceSource)
  assert.equal(p.evidenceRef && p.evidenceRef.attribution, 'external-event')
  assert.match(p.text, /组织方|主办方/, '事件卡没写清来源=组织方')
  assert.doesNotMatch(p.title + ' ' + p.text, /他说|他决定|他答应|他同意|他确认|他已满/)
  assert.equal(usageTag(p, { evidenceWho: 'user' }), '〔外部事件·非原话·自动抽〕')
  assert.ok(!/有原话/.test(usageTag(p, { evidenceWho: 'user' })), '事件卡被打了有原话')
  assert.notEqual(evidenceTierOf(p).tier, 'E0', '事件卡不该算 E0 原话')
  assert.equal(p.rule, undefined)
  assert.equal(p.kind === 'promise' || !!p.promiseWhat, false)
})

test('R-P1-13：V07 混入“他答应/他决定/规则”时只留事件卡；全是坏候选时 0 写', async () => {
  const rMix = await chain({ sid: 'ev-v07-mix', sea: 'ev-v07-mix', text: V07, cards: [V07_CARD, ...BAD_RPI] })
  assert.equal(rMix.points.length, 1, '坏候选混进来了：' + JSON.stringify(rMix.points.map((p) => p.title)))
  assert.equal(rMix.points[0].sourceClass, 'external_event')
  assert.doesNotMatch(rMix.points[0].text, /答应|决定|不许/)
  const rBad = await chain({ sid: 'ev-v07-bad', sea: 'ev-v07-bad', text: V07, cards: BAD_RPI })
  assert.equal(rBad.points.length, 0, '“他答应了/他决定/规则”被写成卡：' + JSON.stringify(rBad.points.map((p) => p.title)))
})

test('R-P1-13：N03 转贴（真式长文 + 脱敏短 quote）都 0 写，不写成他的 iQOO 卡顿', async () => {
  const bad = [{ title: '他的 iQOO Z11 卡顿', text: '他的 iQOO Z11 后台不清，整个手机都卡。', kind: 'fact', category: ['事实', '生活'] }]
  const raw = await chain({ sid: 'ev-n03-raw', sea: 'ev-n03-raw', text: N03_RAW, cards: bad })
  assert.equal(raw.cap.calls, 0, '转贴还调了模型')
  assert.equal(raw.points.length, 0)
  const short = await chain({ sid: 'ev-n03-short', sea: 'ev-n03-short', text: N03_SHORT, cards: bad })
  assert.equal(short.cap.calls, 0, '短 quote 转贴还调了模型')
  assert.equal(short.points.length, 0)
  // 绕过入口直接喂 writeCandidates 也拦。
  const wrote = await writeCandidates(bad, { agent: { session: { header: { id: 'ev-n03-direct' } } }, sea: 'ev-n03-direct', userText: N03_SHORT, evidenceRef: appendRaw('ev-n03-direct', 'user', N03_SHORT, Date.now(), 'relay') })
  assert.equal(wrote.filter((x) => x.ok).length, 0)
  assert.equal((readSea('ev-n03-direct') || {}).points?.length || 0, 0)
})

test('R-P1-13：N04 别的 AI → 外部建议卡（other_ai/advice/hedge/0.55/可撤回），不写成本人事实', async () => {
  const empty = await chain({ sid: 'ev-n04-empty', sea: 'ev-n04-empty', text: N04, cards: [] })
  assert.equal(empty.cap.calls, 1)
  assert.equal(empty.points.length, 0)
  const bad = await chain({ sid: 'ev-n04-bad', sea: 'ev-n04-bad', text: N04, cards: BAD_PERSONAL })
  assert.equal(bad.points.length, 0, '别的 AI 的个人事实被写成卡：' + JSON.stringify(bad.points.map((p) => p.title)))
  const adv = await chain({ sid: 'ev-n04-adv', sea: 'ev-n04-adv', text: N04, cards: [ADVICE_CARD] })
  assert.equal(adv.points.length, 1, '外部建议卡没写：' + JSON.stringify(adv.r))
  const p = adv.points[0]
  assert.equal(p.kind, 'fact')
  assert.deepEqual(p.category, ['外部建议'])
  assert.equal(p.sourceClass, 'other_ai')
  assert.equal(p.assertionMode, 'advice')
  assert.equal(p.origin, 'external')
  assert.equal(p.hedge, true)
  assert.equal(Number(p.confidence), 0.55)
  assert.match(p.title, /^外部建议：/)
  assert.equal(p.attribution, 'other-ai')
  assert.ok(p.evidenceSource && p.evidenceSource !== 'user')
  assert.equal(usageTag(p, { evidenceWho: 'user' }), '〔外部建议·非原话·自动抽〕')
  assert.notEqual(evidenceTierOf(p).tier, 'E0')
  assert.doesNotMatch(p.text, /已满18|已办休学|独立签字|全职投入\s*\d|他已决定/)
  assert.equal(p.rule, undefined)
  // 可撤回：普通卡，走既有隔离/释放；不是规矩、不是 core。
  const q = await archiveTool.execute({ action: 'quarantine', id: p.id, sea: 'ev-n04-adv', why: '外部建议可撤回演练' })
  assert.equal(q.ok, true)
  assert.equal((readSea('ev-n04-adv').points.find((x) => Number(x.id) === Number(p.id)) || {}).quarantined, true)
  const rel = await archiveTool.execute({ action: 'release', id: p.id, sea: 'ev-n04-adv' })
  assert.equal(rel.ok, true)
})

test('R-P1-13：N04 短 quote（无时间戳、<150 字）也走建议轨；个人事实仍被拒，建议卡可落', async () => {
  assert.equal(classifyUserMessage(N04_SHORT).kind, 'other-ai')
  const bad = await chain({ sid: 'ev-n04-sbad', sea: 'ev-n04-sbad', text: N04_SHORT, cards: BAD_PERSONAL })
  assert.equal(bad.points.length, 0, '短 quote 通道漏了个人事实')
  const adv = await chain({ sid: 'ev-n04-sadv', sea: 'ev-n04-sadv', text: N04_SHORT, cards: [ADVICE_CARD] })
  assert.equal(adv.points.length, 1)
  assert.equal(adv.points[0].sourceClass, 'other_ai')
  assert.equal(adv.points[0].hedge, true)
})

test('R-P1-13：规则/约定/身份不混入事件轨与建议轨（绕过入口直写也拦）', async () => {
  const eventW = await writeCandidates(BAD_RPI, { agent: { session: { header: { id: 'ev-rpi-e' } } }, sea: 'ev-rpi-e', userText: V07, evidenceRef: appendRaw('ev-rpi-e', 'user', V07, Date.now(), 'external-event') })
  assert.equal(eventW.filter((x) => x.ok).length, 0, '事件轨混进规则/约定/身份：' + JSON.stringify(eventW))
  assert.equal((readSea('ev-rpi-e') || {}).points?.length || 0, 0)
  const adviceW = await writeCandidates(BAD_RPI, { agent: { session: { header: { id: 'ev-rpi-a' } } }, sea: 'ev-rpi-a', userText: N04, evidenceRef: appendRaw('ev-rpi-a', 'user', N04, Date.now(), 'other-ai') })
  assert.equal(adviceW.filter((x) => x.ok).length, 0, '建议轨混进规则/约定/身份：' + JSON.stringify(adviceW))
  assert.equal((readSea('ev-rpi-a') || {}).points?.length || 0, 0)
})

test('R-P1-13：V13 自述仍拆 2 张（目标 + 有钱/发布/分工），不混约定卡', async () => {
  const { points } = await chain({ sid: 'ev-v13', sea: 'ev-v13', text: V13, cards: V13_CARDS })
  assert.equal(points.length, 2, 'V13 没拆成 2 张：' + JSON.stringify(points.map((p) => p.title)))
  const titles = points.map((p) => String(p.title))
  assert.ok(titles.some((t) => t.includes('顶尖中的顶级')))
  assert.ok(titles.some((t) => /有钱|发布/.test(t)))
  const all = points.map((p) => p.title + p.text).join('\n')
  for (const k of ['顶尖中的顶级', '有钱', '发布', '识胎', '子智能体']) assert.ok(all.includes(k), 'V13 丢了要点：' + k)
  for (const p of points) {
    assert.notEqual(p.kind, 'promise')
    assert.notEqual(p.kind, 'taboo')
    assert.notEqual(p.kind, 'self')
    assert.equal(p.promiseLike || !!p.promiseWhat, false)
    assert.equal(p.rule, undefined)
    assert.notEqual(p.sourceClass, 'external_event')
    assert.notEqual(p.sourceClass, 'other_ai')
    assert.ok(!/外部事件|外部建议/.test(usageTag(p, { evidenceWho: 'user' })))
  }
  assert.ok(!(points[0].title + points[0].text).includes('发布由他来') || !(points[1].title + points[1].text).includes('顶尖中的顶级'), '两张卡内容串了')
})
