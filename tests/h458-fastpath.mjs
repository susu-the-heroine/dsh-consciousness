#!/usr/bin/env node
/**
 * H458：>20k 注入快路径差分测试。
 * 1) postings 命中判定 vs text.gramsOf（逐 gram、逐卡、正文+标题）
 * 2) _h458Score vs 原来的逐卡 gram 打分（同权重、同实体规则）
 * 3) fallbackRecall 快路径 vs 原实现
 * 4) _h458Checklist vs answer-checklist.buildChecklist（逐字段）
 * 5) 端到端缓存失效：同库连查命中缓存；改写 data.json / 写 mute.json 后立刻生效
 */
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const root = mkdtempSync(join(tmpdir(), 'h458-fast-'))
const croot = join(root, '.dsh', 'consciousness')
const seaDir = join(croot, 'seas', 'main')
mkdirSync(join(seaDir, 'raw'), { recursive: true })
process.env.USERPROFILE = root
process.env.HOME = root
process.env.CONSCIOUSNESS_HOME = croot
for (const k of Object.keys(process.env)) if (/^(DSH_|C2_|CONSERVATION_|SHITAI_)/.test(k)) delete process.env[k]

const { gramsOf } = await import('../lib/text.js')
const { buildChecklist } = await import('../lib/answer-checklist.js')
const { isAutomatedMessage } = await import('../lib/autoextract.js')
const { mountAutoInject, fallbackRecall, __h458Test } = await import('../lib/inject.js')

let passed = 0
function t(name, fn) {
  try { fn(); passed++; console.log('ok  ' + name) } catch (e) { console.error('FAIL ' + name + ': ' + (e && e.stack || e)); process.exitCode = 1 }
}

// ---------- 1/2) gram 判定 + 打分差分 ----------
let seed = 20261231
const rnd = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff
const pick = (a) => a[Math.floor(rnd() * a.length)]
const WORDS = ['项目', '记忆', '最近', '喜欢', '为什么', '复盘', '路演', '融资', '授权', '三守恒', '插件', '市场', '合成记忆',
  'GMod', 'gmod', 'DSH', 'AI', '5060Ti', 'v0.8.0', 'abc', 'abcde', 'blue_whale', 'x-y', '路虎', '不能吃', '羽毛球', '哮喘', '阑尾炎']
const PUNCT = ['，', '。', '；', '、', '：', '？', '！', '（', '）', '“', '”', ' ', '\n', '—', '/', '\t', '「', '」']
function randText(n) {
  let s = ''
  for (let i = 0; i < n; i++) {
    s += rnd() < 0.68 ? pick(WORDS) : pick(PUNCT)
    if (rnd() < 0.25) s += String(Math.floor(rnd() * 40))
  }
  return s
}
const CARDS = 240
const cards = []
for (let i = 1; i <= CARDS; i++) {
  const title = rnd() < 0.5 ? randText(2) : ('合成记忆 ' + i + '：' + randText(1))
  const text = randText(8) + (rnd() < 0.2 ? '（第' + (i % 3) + '回）' : '')
  const alias = rnd() < 0.2 ? randText(1) : ''
  const entities = rnd() < 0.35 ? [pick(WORDS), '合成' + (i % 5)] : []
  const herSide = rnd() < 0.2 ? { felt: randText(1), wanted: pick(WORDS), did: randText(1) } : undefined
  cards.push({ id: i, title, text, alias, entities, herSide, kind: i % 13 === 0 ? 'feeling' : 'fact', lastSeen: 1000 + i, born: i * 100 })
}
const alive = cards
const idx = __h458Test.index(alive)
const combined = (p) => String(p.title || '') + ' ' + String(p.text || '') + ' ' + String(p.alias || '') + ' ' +
  ((p.herSide && typeof p.herSide === 'object') ? [p.herSide.felt, p.herSide.wanted, p.herSide.did, p.herSide.regret].filter(Boolean).join(' ') : '')
const fullSets = alive.map((p) => gramsOf(combined(p)))
const titleSets = alive.map((p) => gramsOf(String(p.title || '')))
const QUERIES = ['最近在做什么项目', '他答应过什么', '上次路演是什么时候', '识海现在有多少条记忆', '他喜欢吃什么',
  '那个授权是给谁的', '三守恒发布在哪天', '他为什么改口融资条款', '插件市场过审了吗', '他最近在忙什么',
  'GMod', 'gmod', 'AI', '5060Ti', 'v0.8.0', 'abc', 'abcde', 'blue_whale', 'x-y', '路虎', '为什么', '记忆', '项目',
  '合成记忆', '不能吃', '羽毛球', '哮喘', '阑尾炎', '他', '钱', '走', '死', '', '  ', 'a', '的了吗', 'gmod 教程', 'DSH_EMO2=1']
for (let i = 0; i < 30; i++) {
  const r = randText(1 + Math.floor(rnd() * 4))
  QUERIES.push(r)
}
const SYN = ['烟', 'AI', '为什么', '葬礼', '不能吃', 'gmod', 'GMod', '项目', 'abc']
const plans = new Map()
function planOf(w) { if (!plans.has(w)) plans.set(w, __h458Test.plan(w)); return plans.get(w) }
function indicesOf(arr) { const o = []; for (let i = 0; i < arr.length; i++) if (arr[i]) o.push(i); return o }

t('postings 命中 vs gramsOf（正文 + 标题，含英文/数字/停用词/词典词）', () => {
  let checks = 0
  for (const q of QUERIES) {
    const qg = [...gramsOf(q, { single: q.length <= 1 })]
    for (const w of [...qg, ...SYN]) {
      if (!w) continue
      const plan = planOf(w)
      const expFull = indicesOf(fullSets.map((s) => s.has(w)))
      const expTitle = indicesOf(titleSets.map((s) => s.has(w)))
      if (!plan) {
        assert.deepEqual(expFull, [], 'plan=null 但正文有 ' + JSON.stringify(w))
        assert.deepEqual(expTitle, [], 'plan=null 但标题有 ' + JSON.stringify(w))
      } else {
        assert.deepEqual(__h458Test.postings(idx, plan, false), expFull, '正文命中不一致 w=' + JSON.stringify(w))
        assert.deepEqual(__h458Test.postings(idx, plan, true), expTitle, '标题命中不一致 w=' + JSON.stringify(w))
      }
      checks++
    }
  }
  assert.ok(checks > 1000, 'checks 太少 ' + checks)
})

function refScore(alive, q, syn, tune, retrQ) {
  const out = []
  const bw = Number.isFinite(Number(tune.textW)) ? Number(tune.textW) : 1
  for (let i = 0; i < alive.length; i++) {
    const p = alive[i]
    const g = fullSets[i], tset = titleSets[i]
    let hit = 0
    for (const w of q) {
      if (g.has(w)) hit += (w.length === 3 ? 2 : 1) * 1 * bw
      if (tset.has(w)) hit += tune.titleBoost
    }
    for (const w of syn) {
      if (!w) continue
      if (g.has(w)) hit += 2
      if (tset.has(w)) hit += tune.titleBoost
    }
    const ents = Array.isArray(p.entities) ? p.entities : []
    let entHit = false
    for (const e of ents) {
      const name = String(e || '').trim()
      if (name.length < 2) continue
      if (retrQ.includes(name)) { entHit = true; break }
      if (name.length >= 3) {
        for (const w of q) if (w.length >= 2 && name.includes(w)) { entHit = true; break }
        if (entHit) break
      }
    }
    if (entHit) hit += tune.entBoost
    if (hit > 0) out.push({ id: p.id, hit })
  }
  return out
}

t('_h458Score vs 原逐卡 gram 打分（含同义词、实体、不同 tuning）', () => {
  const tunes = [
    { titleBoost: 3, entBoost: 5 },
    { textW: 0.3, titleBoost: 2, entBoost: 2.4 },
    { textW: 1, titleBoost: 0, entBoost: 0.5 },
  ]
  for (const tune of tunes) {
    for (const q of QUERIES) {
      for (const retrQ of [q, q + ' 合成0', '他问 ' + q]) {
        const qg = gramsOf(retrQ, { single: retrQ.length <= 1 })
        const syn = retrQ.includes('死') || retrQ.includes('烟') ? SYN : ['烟', 'AI', '为什么', 'gmod']
        const fast = __h458Test.score(idx, qg, syn, tune, retrQ).map((x) => ({ id: x.p.id, hit: x.hit }))
        const ref = refScore(alive, qg, syn, tune, retrQ)
        assert.deepEqual(fast, ref, '打分不一致 q=' + JSON.stringify(retrQ) + ' tune=' + JSON.stringify(tune))
      }
    }
  }
})

// ---------- 3) fallbackRecall 差分 ----------
t('fallbackRecall 快路径 vs 原实现', () => {
  const dead = alive.map((p, i) => (i % 17 === 0 ? { ...p, dead: true } : i % 19 === 0 ? { ...p, archived: true } : i % 23 === 0 ? { ...p, quarantined: true } : p))
  const idx2 = __h458Test.index(dead)
  for (const q of QUERIES) {
    for (const ex of [[], [1, 2], [5, 7, 9, 11]]) {
      const a = fallbackRecall(dead, q, ex)
      const b = fallbackRecall(dead, q, ex, idx2)
      assert.deepEqual(b, a, 'fallback 不一致 q=' + JSON.stringify(q))
    }
  }
})

// ---------- 4) checklist 差分 ----------
t('_h458Checklist vs buildChecklist（逐字段）', () => {
  const pool = [
    { id: 1, title: '他喜欢吃什么：喜欢的东西', text: '他喜欢喝美式咖啡和打游戏。' },
    { id: 2, title: '他喜欢吃的东西', text: '他喜欢吃：火锅、烧烤、薯片' },
    { id: 3, title: '去过的地方', text: '去过 3 个城市：济南、青岛、烟台' },
    { id: 4, title: '忌口', text: '他不吃香菜，不喝牛奶。' },
    { id: 5, title: '偏好', text: '他平时喜欢看GMod视频、写代码和跑步' },
    { id: 6, title: '数量', text: '一共录了 4 段素材，3 轮测试' },
    { id: 7, title: '旧的', text: '喜欢旧方案。', dead: true },
    { id: 8, title: '归档', text: '喜欢归档项。', archived: true },
    { id: 9, title: '待复核', text: '喜欢待复核项。', needsReview: true },
    { id: 10, title: '隔离', text: '喜欢隔离项。', quarantined: true },
    { id: 11, title: '被接替', text: '喜欢被接替项。', supersededBy: 2 },
    { id: 12, title: '过期', text: '喜欢过期项。', validUntil: Date.now() - 1000 },
    { id: 13, title: '喜欢吃', text: '他喜欢吃苹果' },
    { id: 14, title: '喜欢吃', text: '他喜欢吃香蕉' },
    { id: 15, title: '喜欢吃', text: '他喜欢吃橘子' },
    { id: 16, title: '喜欢吃', text: '他喜欢吃葡萄' },
    { id: 17, title: '喜欢吃', text: '他喜欢吃西瓜' },
    { id: 18, title: '喜欢吃', text: '他喜欢吃芒果' },
    { id: 19, title: '喜欢吃', text: '他喜欢吃草莓' },
    { id: 20, title: '喜欢吃', text: '他喜欢吃蓝莓' },
    { id: 21, title: '喜欢吃', text: '他喜欢吃柚子' },
    { id: 22, title: '喜欢吃', text: '他喜欢吃荔枝' },
    { id: 23, title: '喜欢吃', text: '他喜欢吃龙眼' },
    { id: 24, title: '喜欢吃', text: '他喜欢吃菠萝' },
    { id: 25, title: '喜欢的运动', text: '他喜欢羽毛球和篮球' },
    { id: 26, title: '零个', text: '录了 0 条' },
    { id: 27, title: '二十条', text: '录了二十条' },
  ]
  const qs = ['他喜欢吃什么', '他喜欢吃什么？', '他喜欢哪些东西', '去过哪些城市', '他录了几段素材', '他喜欢什么运动',
    '他有什么忌口', '识海现在有多少条记忆', '他喜欢', '多少', '几个', '列表', '最近在做什么项目', '他喜欢喝什么', '零个', '二十条']
  for (const q of qs) {
    const pre = pool.filter((p) => p && !p.dead && !p.archived)
    const a = buildChecklist({ query: q, cards: pre })
    const b = __h458Test.checklist(q, pool)
    assert.deepEqual(b, a, 'checklist 不一致 q=' + JSON.stringify(q))
  }
  // 随机文本卡
  const randPool = []
  for (let i = 1; i <= 60; i++) {
    randPool.push({ id: i, title: randText(3), text: randText(14), dead: rnd() < 0.1, archived: rnd() < 0.1, needsReview: rnd() < 0.05 })
  }
  for (const q of QUERIES) {
    const pre = randPool.filter((p) => p && !p.dead && !p.archived)
    assert.deepEqual(__h458Test.checklist(q, randPool), buildChecklist({ query: q, cards: pre }), 'checklist 随机不一致 q=' + JSON.stringify(q))
  }
})

// ---------- 4b) isAutomatedMessage 廉价前置判断 ----------
t('_h458AutoMaybe vs isAutomatedMessage（正例全模式 + 随机串）', () => {
  const samples = [
    '', '   ', '<goal_round>目标</goal_round>', '  <goal_round>x', '<system-reminder>hi</system-reminder>', '前言</system-reminder>后语',
    '[SCHEDULE REMINDER] 该喝水了', '  [schedule reminder] x', 'Agent foo bar sent a message: hi', 'agent x sent a message: y',
    'Background subagent started', 'background job done', 'Current runtime context: ...', 'current runtime context...',
    'Updated instructions from: host', 'updated instructions from: x', 'The available skill catalog changed', 'the available skill catalog changed',
    '</goal_complete>', 'x <goal_blocked> y', 'You are repeating the exact same tool call', 'you are repeating the exact same tool call',
    'Time sampled while preparing turn 1', 'time sampled while preparing', 'Objective: "做某事"', 'Round: 3 / 10', 'Continue working toward the objective',
    'continue working toward the objective', '这是第 1 条合成记忆，用于量注入耗时。', '合成记忆 1：关于项目和生活', '他答应过什么',
    'Agent', 'A', 'B', 'C', 'U', 'T', 'Y', 'O', 'R', '[', '<', 'abc < system-reminder>', '做个 <div> 标签',
    'objective: "x"', 'round: 1 / 2', 'continue working', '  <agent>  ', 'a system-reminder', 'x system-reminder y',
  ]
  for (let i = 0; i < 300; i++) {
    const n = Math.floor(rnd() * 40)
    let s = ''
    for (let k = 0; k < n; k++) s += rnd() < 0.7 ? pick(WORDS) : pick(PUNCT)
    samples.push(s)
  }
  for (const s of samples) {
    assert.equal(__h458Test.autoMaybe(s), isAutomatedMessage(s), 'autoMaybe 与 isAutomatedMessage 不一致: ' + JSON.stringify(s))
  }
})

// ---------- 5) 端到端：缓存失效 ----------
async function cacheE2E() {
  const N = 20001
  const now = Date.now()
  process.env.C2_ANSWER_V2 = 'on'
  process.env.C2_QUOTE_SIDECAR = 'on'
  process.env.C2_EVENT_DATE = 'on'
  process.env.C2_DIALOG = 'on'
  process.env.C2_AUTO_PROBES = 'on'
  process.env.C2_PROMISE = 'on'
  process.env.C2_WE = 'on'
  process.env.C2_KERNEL = 'on'
  process.env.C2_SOURCE_BAR = 'off'
  const mk = (i, title, text, lastSeen) => ({
    id: i, title, titleFull: title, text, kind: 'fact', layer: 'experience',
    born: now - i * 60000, lastSeen: lastSeen || (now - i * 60000), confidence: 0.8,
    entities: ['合成' + (i % 100)], category: ['生活'],
  })
  const baseCards = [mk(1, '合成旧目标甲', '旧标记内容：这是一条关于旧标记内容的记忆。', now + 10000)]
  for (let i = 2; i <= N; i++) baseCards.push(mk(i, '合成记忆 ' + i + '：关于项目和生活', '这是第 ' + i + ' 条合成记忆，用于量注入耗时。项目进度、人物、日期、约定都在这里。'))
  writeFileSync(join(seaDir, 'data.json'), JSON.stringify({ points: baseCards, edges: [], stats: {}, nextId: N + 1 }), 'utf8')
  mountAutoInject({ on() {}, get() { return null } })
  const q1 = String(globalThis.__dshInjectBuild('s458', '旧标记内容是什么') || '')
  assert.ok(q1.includes('合成旧目标甲'), '首轮应命中旧卡（未命中说明挂载/输出有变）')
  const q1b = String(globalThis.__dshInjectBuild('s458', '旧标记内容是什么') || '')
  assert.equal(q1b, q1, '同库重复问输出应逐字一致（缓存命中）')

  // 改写 data.json：等 mtime 走一格，换掉内容与长度，确认缓存失效
  await new Promise((r) => setTimeout(r, 15))
  const newCards = [mk(1, '合成新目标乙', '新标记内容：这是一条关于蓝鲸计划的记忆。', now + 20000)]
  for (let i = 2; i <= N; i++) newCards.push(mk(i, '合成记忆 ' + i + '：关于项目和生活', '这是第 ' + i + ' 条合成记忆，用于量注入耗时。项目进度、人物、日期、约定都在这里。'))
  writeFileSync(join(seaDir, 'data.json'), JSON.stringify({ points: newCards, edges: [], stats: {}, nextId: N + 1 }), 'utf8')
  const q2 = String(globalThis.__dshInjectBuild('s458', '新标记内容是什么') || '')
  assert.ok(q2.includes('合成新目标乙'), '改写 data.json 后应命中新卡（缓存未失效）')

  // 写 mute.json：停提 #1，下一轮就不该再出现
  await new Promise((r) => setTimeout(r, 15))
  writeFileSync(join(seaDir, 'mute.json'), JSON.stringify({ ids: [{ id: 1, at: Date.now(), note: 'test' }] }), 'utf8')
  const q3 = String(globalThis.__dshInjectBuild('s458', '新标记内容是什么') || '')
  assert.ok(!q3.includes('合成新目标乙'), '停提后不应再命中 #1（mute 缓存未失效）')
  console.log('ok  H458 缓存失效端到端（改写 data.json / 停提表后立即生效）')
}

try {
  await cacheE2E()
  passed++
} catch (e) {
  console.error('FAIL H458 缓存失效端到端: ' + (e && e.stack || e))
  process.exitCode = 1
}

try { rmSync(root, { recursive: true, force: true }) } catch {}
console.log(passed + ' groups passed')
process.exit(process.exitCode || 0)
