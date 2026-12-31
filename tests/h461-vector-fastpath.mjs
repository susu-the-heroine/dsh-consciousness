#!/usr/bin/env node
/**
 * H461（T-P2-02）：>20k 向量分支快路径差分测试。
 * 1) 向量稀有词：vecView + rarePosting 的命中集合 vs 原 _toks/_txt/_pt/_df/_rareOk 逐卡判定
 *    （覆盖 entities/alias/herSide、重复 id、空文本、停用词、词典词、df=rareMax 边界、稀有缓存复用）
 * 2) 实体索引：_h461EntIndex（最小对象、按 alive 缓存）vs buildEntityIndex(完整 _mem)，matchEntities 逐条一致
 * 3) 公共标题词合成 base：_h458Score 在「标题模板一致」的库上 vs 原逐卡 gram 打分（含 syn/实体/不同 tuning）
 * 4) 缓存失效：alive 换数组后 vecView/entIndex/commonTitle 重建（不串库）
 */
import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const root = mkdtempSync(join(tmpdir(), 'h461-vec-'))
process.env.USERPROFILE = root
process.env.HOME = root
for (const k of Object.keys(process.env)) if (/^(DSH_|C2_|CONSERVATION_|SHITAI_)/.test(k)) delete process.env[k]

const { gramsOf } = await import('../lib/text.js')
const { buildEntityIndex, matchEntities } = await import('../lib/shihai-fuse.js')
const { __h458Test } = await import('../lib/inject.js')

let passed = 0
function t(name, fn) {
  try { fn(); passed++; console.log('ok  ' + name) } catch (e) { console.error('FAIL ' + name + ': ' + (e && e.stack || e)); process.exitCode = 1 }
}

let seed = 20261231
const rnd = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff
const pick = (a) => a[Math.floor(rnd() * a.length)]
const WORDS = ['项目', '记忆', '最近', '喜欢', '为什么', '复盘', '路演', '融资', '授权', '三守恒', '插件', '市场',
  '合成记忆', 'GMod', 'gmod', 'DSH', 'AI', '5060Ti', 'v0.8.0', 'abc', 'abcde', 'blue_whale', 'x-y',
  '路虎', '不能吃', '羽毛球', '哮喘', '阑尾炎', '他', '钱']
const PUNCT = ['，', '。', '；', '、', '：', '？', '！', '（', '）', '“', '”', ' ', '\n', '—', '/', '\t', '「', '」']
function randText(n) {
  let s = ''
  for (let i = 0; i < n; i++) {
    s += rnd() < 0.68 ? pick(WORDS) : pick(PUNCT)
    if (rnd() < 0.25) s += String(Math.floor(rnd() * 40))
  }
  return s
}

// ---------- 1) 向量稀有词 ----------
const CARDS = 150
const cards = []
for (let i = 1; i <= CARDS; i++) {
  const title = rnd() < 0.25 ? '' : randText(2)
  const text = rnd() < 0.08 ? '' : randText(8)
  const alias = rnd() < 0.2 ? randText(1) : ''
  const entities = rnd() < 0.4 ? [pick(WORDS), '合成' + (i % 7)] : []
  const herSide = rnd() < 0.25 ? { felt: randText(1), wanted: pick(WORDS), did: randText(1), regret: rnd() < 0.3 ? randText(1) : '' } : undefined
  // 精确 df 边界：rareMax = max(3, round(150*0.05)) = 8
  const extra = i <= 8 ? ' 边界词' : i <= 9 ? ' 跨界词' : ''
  cards.push({ id: i, title, text: text + extra, alias, entities, herSide, kind: 'fact', lastSeen: 1000 + i })
}
// 两个重复 id：_pt/_df、idIndex、aliveById 都按最后一张卡；差分必须一致。
cards.push({ ...cards[10], id: cards[9].id, title: '重复 id 后卡 ' + randText(2), text: '重复卡固定正文', entities: ['项目'] })
cards.push({ ...cards[20], id: cards[20].id, title: '', text: '', entities: [], alias: '' })
const alive = cards
const rareMax = Math.max(3, Math.round(alive.length * 0.05))
assert.equal(rareMax, 8, '边界数据应让 rareMax=8，实际 ' + rareMax)

const STOP = new Set(['什么', '怎么', '哪个', '哪些', '为什', '么会', '是不', '不是', '可以', '能不',
  '我们', '你们', '他们', '他的', '我的', '你的', '这个', '那个', '一个', '一次', '时候', '现在', '之前',
  '之后', '然后', '还是', '就是', '说的', '过的', '得要', '要不', '不能'])
const refToks = (s0) => { const out = new Set(); for (const g of gramsOf(s0 || '')) if (!STOP.has(g)) out.add(g); return out }
const refTxt = (p2) => [p2.title, p2.text, p2.alias,
  Array.isArray(p2.entities || p2.entity) ? (p2.entities || p2.entity).join(' ') : (p2.entities || p2.entity)].filter(Boolean).join(' ')
const refData = { df: new Map(), pt: new Map() }
const ownSets = []
for (const p2 of alive) {
  const st = refToks(refTxt(p2))
  ownSets.push(st)
  refData.pt.set(p2.id, st)
  for (const g of st) refData.df.set(g, (refData.df.get(g) || 0) + 1)
}
const QUERIES = ['最近在做什么项目', '他答应过什么', '上次路演是什么时候', '识海现在有多少条记忆', '他喜欢吃什么',
  '边界词是什么', '跨界词是什么', '边界词', '跨界词', '为什么', 'GMod', 'gmod', 'abcde', '5060Ti', 'v0.8.0',
  '重复 id 后卡', '合成记忆', '项目', '他更喜欢哪个', '路演 融资 授权', '', '  ', 'a', '的了吗', 'gmod 教程']
for (let i = 0; i < 30; i++) QUERIES.push(randText(1 + Math.floor(rnd() * 4)))
for (const extra of [' 合成0', ' 问的是 边界词', ' 上次 项目 生活 合成记忆']) QUERIES.push('最近在做什么项目' + extra)

t('向量稀有词：vecView + rarePosting 命中集合与原 _pt/_df 逐卡一致（含 df=rareMax 边界/重复 id/空文本）', () => {
  const vv = __h458Test.vecView(alive)
  // 映射建表口径：idIndex / aliveById 都是 last-wins
  for (const p of alive) {
    assert.equal(vv.aliveById.get(p.id), alive.filter((x) => x.id === p.id).slice(-1)[0], 'aliveById 应为最后一张同 id 卡')
  }
  let checks = 0, rareGrams = 0, overGrams = 0
  for (const retrQ of QUERIES) {
    const q = refToks(retrQ)
    const rareSet = new Set()
    for (const g of q) {
      const plan = __h458Test.plan(g)
      if (!plan) continue
      const rec = __h458Test.rarePosting(vv, plan, rareMax)
      // 记录本身：rare 判定 = df<=rareMax；命中下标 = 原逐卡 st.has(g) 的卡
      const expIdx = []
      for (let i = 0; i < alive.length; i++) if (ownSets[i].has(g)) expIdx.push(i)
      const df = refData.df.get(g) || 0
      assert.equal(rec.rare, df <= rareMax, 'rare 判定不一致 g=' + JSON.stringify(g) + ' df=' + df + ' rareMax=' + rareMax)
      assert.equal(rec.rare, expIdx.length <= rareMax, 'rare 与命中数不一致 g=' + JSON.stringify(g))
      if (rec.rare) { rareGrams++; assert.deepEqual(rec.idxs, expIdx, '稀有 gram 下标不一致 g=' + JSON.stringify(g)) }
      else { overGrams++; assert.equal(rec.idxs, null) }
      if (rec.rare) for (const i of rec.idxs) rareSet.add(i)
      // 同一 vv + 同 rareMax 再查应命中缓存、结果相同
      const rec2 = __h458Test.rarePosting(vv, plan, rareMax)
      assert.equal(rec2, rec, 'rarePosting 应复用缓存')
    }
    for (let i = 0; i < alive.length; i++) {
      const p2 = alive[i]
      const st3 = refData.pt.get(p2.id)
      let refHit = false
      if (st3) for (const g of q) if (st3.has(g) && (refData.df.get(g) || 0) <= rareMax) { refHit = true; break }
      const fi = vv.idIndex.get(p2.id)
      const fastHit = fi !== undefined && rareSet.has(fi)
      assert.equal(fastHit, refHit, '逐卡 rare 命中不一致 q=' + JSON.stringify(retrQ).slice(0, 40) + ' i=' + i + ' id=' + p2.id)
      checks++
    }
  }
  assert.ok(checks > 50 * alive.length, 'checks 太少 ' + checks)
  assert.ok(rareGrams > 0 && overGrams > 0, '稀有/非稀有 gram 都要覆盖 rare=' + rareGrams + ' over=' + overGrams)
})

// ---------- 2) 实体索引缓存 ----------
t('实体索引：_h461EntIndex（最小对象+缓存）vs buildEntityIndex(完整 _mem)', () => {
  const fullMem = alive.map((p) => ({
    id: p.id, title: p.title || '', text: p.text || '', entities: p.entities || [], alias: p.alias || '',
    born: p.born || 0, polarity: p.polarity || 0, recallCount: p.recallCount || 0,
  }))
  const refIdx = buildEntityIndex(fullMem)
  const fastIdx = __h458Test.entIndex(alive)
  assert.equal(__h458Test.entIndex(alive), fastIdx, '同 alive 应命中缓存')
  const entQueries = ['项目', '合成0', '合成3', 'GMod', 'abcde', '路虎', '边界词', '他问项目', '合成记忆 3', '不存在', '', 'GMod 项目']
  for (let i = 0; i < 20; i++) entQueries.push(randText(1) + ' ' + pick(WORDS))
  for (const q of entQueries) {
    assert.deepEqual(matchEntities(q, fastIdx), matchEntities(q, refIdx), 'matchEntities 不一致 q=' + JSON.stringify(q))
  }
})

// ---------- 3) 公共标题词合成 base ----------
const titleCards = []
for (let i = 1; i <= 120; i++) {
  titleCards.push({
    id: i,
    title: '合成记忆 ' + i + '：关于项目和生活',
    text: '这是第 ' + i + ' 条合成记忆，用于量注入耗时。项目进度、人物、日期、约定都在这里；' + (rnd() < 0.3 ? '他喜欢喝美式咖啡，周末打游戏。' : randText(3)),
    alias: rnd() < 0.2 ? randText(1) : '',
    entities: rnd() < 0.4 ? [pick(['项目', '合成0', '合成1', '生活', '记忆']), '合成' + (i % 5)] : [],
    herSide: rnd() < 0.2 ? { felt: randText(1), wanted: '项目', did: '合成记忆' } : undefined,
  })
}
const tAlive = titleCards
const tIdx = __h458Test.index(tAlive)
const tCombined = (p) => String(p.title || '') + ' ' + String(p.text || '') + ' ' + String(p.alias || '') + ' ' +
  ((p.herSide && typeof p.herSide === 'object') ? [p.herSide.felt, p.herSide.wanted, p.herSide.did, p.herSide.regret].filter(Boolean).join(' ') : '')
const tFull = tAlive.map((p) => gramsOf(tCombined(p)))
const tTitle = tAlive.map((p) => gramsOf(String(p.title || '')))
const TQ = ['最近在做什么项目', '合成记忆 511：关于项目和生活', '项目进度', '他喜欢吃什么', '项目和生活', '为什么改口融资条款', '合成记忆', '边界词', '记忆 42', '关于项目']
const TSYN = ['项目', '记忆', '生活', '为什么', 'abc', 'gmod', '合成记忆']
function refScore(cards, fullSets, titleSets, q, syn, tune, retrQ) {
  const out = []
  const bw = Number.isFinite(Number(tune.textW)) ? Number(tune.textW) : 1
  for (let i = 0; i < cards.length; i++) {
    const p = cards[i]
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
function assertScoreClose(a, b, msg) {
  assert.equal(a.length, b.length, msg + ' 长度不一致')
  for (let i = 0; i < a.length; i++) {
    assert.equal(a[i].id, b[i].id, msg + ' id 顺序不一致 i=' + i)
    assert.ok(Math.abs(a[i].hit - b[i].hit) < 1e-9, msg + ' hit 差 ' + (a[i].hit - b[i].hit) + ' i=' + i)
  }
}
t('公共标题词：commonTitle 全称成立 + _h458Score 与原逐卡打分一致', () => {
  const cmn = __h458Test.commonTitle(tIdx)
  for (const g of ['合成', '成记', '记忆', '关于', '于项', '项目', '目和', '和生', '生活', '合成记', '成记忆', '关于项', '于项目', '项目和', '目和生', '和生活']) {
    assert.ok(cmn.has(g), '公共标题 gram 漏了 ' + JSON.stringify(g))
  }
  for (const g of cmn) {
    for (let i = 0; i < tAlive.length; i++) {
      assert.ok(tTitle[i].has(g), '公共标题 gram 并非每张标题都有: ' + g + ' i=' + i)
    }
  }
  const tunes = [
    { titleBoost: 3, entBoost: 5 },
    { textW: 1, titleBoost: 0, entBoost: 0.5 },
    { textW: 0.3, titleBoost: 2, entBoost: 2.4 },
    { textW: 1, titleBoost: -1, entBoost: 0 },
    { textW: 1, titleBoost: -3, entBoost: 0 },
  ]
  for (const tune of tunes) {
    for (const q of TQ) {
      for (const retrQ of [q, q + ' 合成0', '他问 ' + q + ' 合成记忆 42：关于项目和生活']) {
        const qg = gramsOf(retrQ, { single: retrQ.length <= 1 })
        const syn = retrQ.includes('死') || retrQ.includes('烟') ? TSYN : ['项目', '记忆', '为什么', 'gmod']
        const fast = __h458Test.score(tIdx, qg, syn, tune, retrQ).map((x) => ({ id: x.p.id, hit: x.hit }))
        const ref = refScore(tAlive, tFull, tTitle, qg, syn, tune, retrQ)
        assertScoreClose(fast, ref, '公共标题打分不一致 q=' + JSON.stringify(retrQ) + ' tune=' + JSON.stringify(tune))
      }
    }
  }
})

// ---------- 4) 缓存失效 ----------
t('缓存失效：换 alive 数组后 vecView / entIndex / commonTitle 重建', () => {
  const alive2 = titleCards.map((p) => ({ ...p, title: '换了标题 ' + p.id }))
  const vv1 = __h458Test.vecView(tAlive)
  const vv2 = __h458Test.vecView(alive2)
  assert.notEqual(vv1, vv2, '新 alive 应重建 vecView')
  assert.notEqual(__h458Test.entIndex(tAlive), __h458Test.entIndex(alive2), '新 alive 应重建 entIndex')
  const idx2 = __h458Test.index(alive2)
  const cmn2 = __h458Test.commonTitle(idx2)
  assert.ok(!cmn2.has('项目'), '换标题后旧公共标题 gram 仍在（旧缓存未失效）')
  assert.ok(cmn2.has('换了') && cmn2.has('标题'), '换标题后应重建公共标题集合')
  // 同一 alive 的索引/视图仍复用
  assert.equal(__h458Test.vecView(alive2), vv2)
  assert.equal(__h458Test.commonTitle(idx2), cmn2)
})
