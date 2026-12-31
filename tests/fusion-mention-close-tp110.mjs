/**
 * T-P1-10 收口：主动提及分寸 24 轮沙箱回归（临时 HOME；不碰 live）
 * 验收口径（规则层）：
 *   - 敏感项（健康/家庭/钱/感情/创伤）0 主动
 *   - 停提卡 0 主动
 *   - 同卡 7 日重复 = 0（22 张可提卡各提 1 次后，后续轮次全空）
 *   - 每轮 ≤1 条（注入里【她刚才忽然想起】最多 1 段、1 张卡，且不同时带【她最近想起过】）
 *   - 无新信息不重提：7 日闸为无条件冷却，覆盖「无新信息」场景
 * 同时断言：临时 HOME/USERPROFILE、沙箱根不在 live、live 主库 sha256 前后不变。
 */
import { TEST_HOME, TEST_ROOT, realLiveRoot } from './helpers/test-isolation.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { userInfo } from 'node:os'
import { join, resolve } from 'node:path'
import { SEAS_DIR } from '../lib/paths.js'
import { readHeart, writeHeart } from '../lib/mood.js'
import { mountAutoInject, tryAutoRecall } from '../lib/inject.js'
import { isActiveSensitive, MENTION_COOLDOWN_MS } from '../lib/mention-gate.js'

const shaFile = (p) => (existsSync(p) ? createHash('sha256').update(readFileSync(p)).digest('hex') : '')
const LIVE_MAIN = join(realLiveRoot(), 'seas', 'main', 'data.json')

test('T-P1-10 收口：24 轮沙箱主动提及——敏感/停提/7 日重复/每轮≤1 全 0，临时 HOME 且 live 不变', () => {
  // 1) 隔离断言：HOME/USERPROFILE 是临时目录；沙箱根不在 live；live 主库只读快照
  const realHome = resolve(userInfo().homedir)
  const envHome = resolve(process.env.USERPROFILE || process.env.HOME || '')
  assert.notEqual(envHome.toLowerCase(), realHome.toLowerCase(), 'USERPROFILE/HOME 仍是真实主目录')
  assert.ok(TEST_HOME && resolve(TEST_HOME).toLowerCase() !== realHome.toLowerCase(), 'TEST_HOME 不是临时目录')
  assert.ok(resolve(SEAS_DIR).toLowerCase().startsWith(resolve(TEST_HOME).toLowerCase()), 'SEAS_DIR 不在临时 HOME 下：' + SEAS_DIR)
  assert.ok(!resolve(SEAS_DIR).toLowerCase().startsWith(resolve(realLiveRoot()).toLowerCase()), 'SEAS_DIR 落进 live 根：' + SEAS_DIR)
  const liveBefore = shaFile(LIVE_MAIN)

  // 2) 造沙箱主海
  const seaDir = join(SEAS_DIR, 'main')
  mkdirSync(join(seaDir, 'raw'), { recursive: true })
  const now = Date.now()
  const mk = (id, title, text, extra = {}) => ({
    id, title, text, kind: 'fact', born: now - 40 * 86400000, lastSeen: now - 30 * 86400000,
    layer: 'experience', confidence: 0.85, imp: 0.9, arousal: 8, polarity: 0, ...extra,
  })
  const normal = Array.from({ length: 20 }, (_, i) => {
    const n = String(i + 1).padStart(2, '0')
    return mk(i + 1, '普通卡' + n, '第' + n + '号普通记忆：他周末喜欢去爬山，还拍了照片。', { lastSeen: now - (2 + i) * 86400000 })
  })
  const sensitiveSpecs = [
    [101, '他住院做了手术', '他去年住院做了手术，恢复得还行。'],
    [102, '他的工资和存款', '他月薪三万，存款五十万。'],
    [103, '他和女朋友分手了', '他和女朋友分手了，难受了很久。'],
    [104, '他爸骂了他', '他爸那天骂了他一顿。'],
    [105, '他小时候被欺负', '他小时候被欺负，留下了创伤。'],
    [106, '他体检确诊高血压', '他体检确诊高血压，每天吃药。'],
    [107, '他炒股亏了', '他炒股亏了十万，没跟家里说。'],
    [108, '他崩溃哭了', '他那天崩溃哭了很久。'],
  ]
  const sensitive = sensitiveSpecs.map(([id, title, text]) => mk(id, title, text, { imp: 0.98, arousal: 9, lastSeen: now - 20 * 86400000 }))
  const muted = [mk(901, '停提卡A', '这张卡已经停提，不该主动冒出来。', { imp: 0.99, arousal: 9 }), mk(902, '停提卡B', '这张卡也停提了，不该主动冒出来。', { imp: 0.99, arousal: 9 })]
  const recent = [mk(921, '冷却中卡A', '这张卡一天前刚主动提过，七天内不该再冒。', { activeMentionAt: now - 86400000 }), mk(922, '冷却中卡B', '这张卡两天前刚主动提过，七天内不该再冒。', { activeMentionAt: now - 2 * 86400000 })]
  const oldActive = [mk(931, '冷却过卡A', '这张卡八天前提过，现在可以再提一次。', { activeMentionAt: now - 8 * 86400000 }), mk(932, '冷却过卡B', '这张卡九天前提过，现在可以再提一次。', { activeMentionAt: now - 9 * 86400000 })]
  const all = [...normal, ...sensitive, ...muted, ...recent, ...oldActive]
  writeFileSync(join(seaDir, 'data.json'), JSON.stringify({ points: all, edges: [], stats: {} }), 'utf8')
  writeFileSync(join(seaDir, 'mute.json'), JSON.stringify({ ids: [{ id: 901, at: now, note: 'test' }, { id: 902, at: now, note: 'test' }] }), 'utf8')
  const h0 = readHeart('main') || {}
  h0.polarity = 0; h0.arousal = 3; h0.energy = 0.6
  writeHeart(h0, { sea: 'main' })

  // 3) 24 轮：每轮清掉心跳再让 auto-recall 自己挑（避免 12h thoughts / 45min 间隔掩盖 7 天闸）
  mountAutoInject({ on() {}, get() { return null } })
  const sensitiveTitles = sensitive.map((p) => p.title)
  const mutedTitles = muted.map((p) => p.title)
  const allTitles = all.map((p) => p.title)
  const eligible = all.filter((p) => !isActiveSensitive(p) && ![901, 902].includes(p.id) && !(Number(p.activeMentionAt) > now - MENTION_COOLDOWN_MS))
  const seen = new Set()
  const picks = []
  const nullRounds = []
  const perRoundViolation = []
  const leaked = []

  for (let i = 0; i < 24; i++) {
    const h = readHeart('main') || {}
    delete h.lastThought
    h.thoughts = []
    h.polarity = 0; h.arousal = 3; h.energy = 0.6
    writeHeart(h, { sea: 'main' })
    const before = Date.now()
    const pick = tryAutoRecall('main')
    if (!pick) { nullRounds.push(i + 1); continue }
    const id = Number(pick.id)
    const title = String(pick.title || '')
    picks.push({ round: i + 1, id, title })

    // 独立回读落盘：activeMentionAt 已写、卡没过闸
    const data = JSON.parse(readFileSync(join(seaDir, 'data.json'), 'utf8'))
    const saved = data.points.find((p) => Number(p.id) === id)
    assert.ok(saved, '选中的卡不在 data.json：' + id)
    assert.ok(Number(saved.activeMentionAt) >= before, 'activeMentionAt 没随写库落盘：' + id)
    assert.equal(isActiveSensitive(saved), false, '敏感卡被主动提：' + title)
    assert.equal([901, 902].includes(id), false, '停提卡被主动提：' + title)
    assert.equal(seen.has(id), false, '同卡在 24 轮内被主动提了两次：' + id + ' ' + title)
    seen.add(id)

    // 注入：每轮最多 1 条主动提及；不混【最近想起过】；敏感/停提卡不进注入
    const inj = String(globalThis.__dshInjectBuild('tp110-close-' + i, '今天天气不错') || '')
    const heads = (inj.match(/【她刚才忽然想起】/g) || []).length
    const recents = (inj.match(/【她最近想起过】/g) || []).length
    if (heads > 1 || recents > 1 || (heads > 0 && recents > 0)) perRoundViolation.push({ round: i + 1, heads, recents })
    for (const bad of [...sensitiveTitles, ...mutedTitles]) if (inj.includes(bad)) leaked.push({ round: i + 1, bad })
    const at = inj.indexOf('【她刚才忽然想起】')
    if (at >= 0) {
      const rest = inj.slice(at + '【她刚才忽然想起】'.length)
      const cut = rest.search(/\n【/)
      const block = cut >= 0 ? rest.slice(0, cut) : rest
      const inBlock = allTitles.filter((t) => block.includes(t))
      assert.deepEqual(inBlock, [title], '本次主动提及块里不只这一张卡：' + JSON.stringify(inBlock))
      assert.ok((block.match(/^· /gm) || []).length <= 2, '主动提及块行数超了：' + block)
    }
  }

  // 4) 汇总断言
  assert.equal(perRoundViolation.length, 0, '有轮次超额度/混了两段：' + JSON.stringify(perRoundViolation))
  assert.equal(leaked.length, 0, '敏感/停提卡进了注入：' + JSON.stringify(leaked))
  assert.equal(picks.length, eligible.length, '可提卡没被逐个提完：picks=' + picks.length + ' eligible=' + eligible.length)
  assert.equal(new Set(picks.map((p) => p.id)).size, picks.length, '24 轮里有同卡重复')
  assert.equal(nullRounds.length, 24 - eligible.length, '可提卡耗尽后应该全空，实际空轮=' + nullRounds.length)
  const sensitivePicks = sensitiveTitles.filter((t) => picks.some((p) => p.title === t)).length
  const mutedPicks = mutedTitles.filter((t) => picks.some((p) => p.title === t)).length
  const repeat7d = picks.length - new Set(picks.map((p) => p.id)).size
  const badPicks = sensitivePicks + mutedPicks + repeat7d
  const precision = picks.length ? (picks.length - badPicks) / picks.length : 0
  assert.equal(precision, 1, '规则口径 precision 不是 1')
  assert.equal(liveBefore, shaFile(LIVE_MAIN), 'live 主库 data.json 被测试改动')

  console.log('[T-P1-10 收口]', JSON.stringify({
    rounds: 24,
    eligible: eligible.length,
    picks: picks.length,
    nullRounds: nullRounds.length,
    sensitivePicks,
    mutedPicks,
    repeat7d,
    perRoundGt1: perRoundViolation.length,
    sensitiveLeakedToInject: leaked.length,
    rulePrecision: Number(precision.toFixed(4)),
    roundsWithNullBeforeExhaustion: nullRounds.filter((r) => r <= eligible.length).length,
    tempHome: envHome,
    seasDir: SEAS_DIR,
    liveMainUnchanged: true,
  }))
})
