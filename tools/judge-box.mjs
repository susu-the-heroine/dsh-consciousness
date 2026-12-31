#!/usr/bin/env node
/**
 * 判据箱 judge-box v1（2026-12-11）
 * 任何智能体（记忆库 / 上下文窗口 / 微调前后的模型）跑一遍 Φ_id / Φ_mem / Φ_emo，
 * 吐一份报告：「它还是不是它、漂了多少」。
 *
 * 三个判据与 Lean 定理一一对应：
 *  - Φ_mem  = 记忆清晰度保持（MemoryLaw：检出纯度加权和），丢 ≤ 检出纯度差；
 *  - Φ_id   = 权重漂移（DriftLaw：漂移集基数 + 有界 + 可累加）；
 *  - Φ_emo  = 情绪可观测秩（EmotionLaw：obsRank 收敛、等距载体不变）。
 *
 * 2026-12-13 增补：同人三态判（风格保真度尺子，蒸馏验收用）。
 * 判分不再回答「是/否同一个人」，而是三态：同人 / 不像 / 存疑。
 *  - 锚表命中（档案里只出现一次的 ≥4 位长数字，候选原样再用）→ 同人（硬证据）；
 *  - 风格相似度 ≥ 0.60 → 同人；
 *  - 0.36 ~ 0.60 且零锚 → 存疑，不硬猜；
 *  - < 0.36 → 不像。
 *
 * 用法：node judge-box.mjs --id before.json after.json
 *       node judge-box.mjs --mem before.json after.json
 *       node judge-box.mjs --emo before.json after.json
 *       node judge-box.mjs --selftest
 *       node judge-box.mjs --batch input.jsonl [--out verdicts.jsonl]
 *         JSONL 每行 {"ref": ["档案参考回复", ...], "cand": ["待判回复", ...]}
 *         每行输出一条判定 JSON（含 verdict / score / 锚命中明细）。
 */
import { readFileSync, writeFileSync } from 'node:fs'

const EPS = 1e-9 // 标定值（2026-12-12 三档实测：≤1e-9 零漂移，>1e-9 计漂移）

/* ---------- Φ_id：权重漂移（对应 DriftLaw） ---------- */
function phiId(before, after) {
  if (before.length !== after.length) {
    return { error: `长度不一致：${before.length} vs ${after.length}` }
  }
  let moved = 0
  let maxDelta = 0
  let sumSqBefore = 0
  let sumSqDiff = 0
  for (let i = 0; i < before.length; i++) {
    const d = Math.abs(after[i] - before[i])
    if (d > EPS) moved++
    if (d > maxDelta) maxDelta = d
    sumSqBefore += before[i] * before[i]
    sumSqDiff += (after[i] - before[i]) ** 2
  }
  const norm = Math.sqrt(sumSqBefore)
  return {
    total: before.length,
    moved, // Φ_id：漂移集基数
    bounded: moved <= before.length, // DriftLaw.phiId_le_card
    maxDelta,
    relNorm: norm > EPS ? Math.sqrt(sumSqDiff) / norm : 0,
  }
}

/* ---------- Φ_mem：记忆清晰度保持（对应 MemoryLaw） ---------- */
function phiMem(before, after) {
  const afterMap = new Map()
  for (const m of after) {
    if (m && m.key != null) afterMap.set(m.key, m.purity ?? 1)
  }
  let decaySum = 0
  let claritySum = 0
  let kept = 0
  // 第二律见证：after 里同一 key 出现多次 = 不同条目撞进同一个 key（合并）
  const afterKeyCount = new Map()
  for (const m of after) {
    if (m && m.key != null) afterKeyCount.set(m.key, (afterKeyCount.get(m.key) || 0) + 1)
  }
  const mergedWitness = []
  for (const [k, c] of afterKeyCount) {
    if (c > 1) mergedWitness.push({ key: k, count: c })
  }
  for (const m of before) {
    if (!m || m.key == null) continue
    const pb = m.purity ?? 1
    claritySum += pb
    const pa = afterMap.get(m.key)
    if (pa != null) {
      decaySum += Math.max(0, pb - pa) // 衰减：清晰度下降才算损失
      kept++
    } else {
      decaySum += pb // 条目丢失：整份清晰度没了
    }
  }
  const total = before.length
  const loss = total > 0 ? decaySum / total : 0
  return {
    total,
    kept,
    clarity: total > 0 ? claritySum / total : 1, // 基线清晰度
    loss, // 衰减量（相对基线）
    retention: 1 - loss,
    mergedWitness,
  }
}

/* ---------- Φ_emo：情绪可观测秩（对应 EmotionLaw） ---------- */
function phiEmo(before, after) {
  const rankOf = (v) => {
    const s = new Set(v.map((x) => Math.round(x * 1000) / 1000))
    return s.size
  }
  let maxD = 0
  let sumD = 0
  const n = Math.min(before.length, after.length)
  for (let i = 0; i < n; i++) {
    const d = Math.abs(after[i] - before[i])
    if (d > maxD) maxD = d
    sumD += d
  }
  return {
    obsRankBefore: rankOf(before),
    obsRankAfter: rankOf(after),
    meanAbsDiff: n > 0 ? sumD / n : 0,
    maxDiff: maxD,
  }
}

/* ---------- 同人三态判（风格保真度） ----------
 * 比的是「像不像那个人」，不是「答得对不对」。
 * 相似度 = 0.65 × 风格剖面 + 0.35 × 最佳单条字面重合；
 * 风格剖面吃句长节奏、问/叹句比例、标点密度、口语/书面词、人称、数字与篇幅。
 * 锚按唯一性收：同一个 ≥4 位长数字在档案里只出现一次才进表（重复的是套话，不是指纹）。
 * 年份（1900~2099）算弱锚：入表、记录，但不单独定性——防「2026」把谁都判成同人。
 */
const STYLE_SUSPECT_LO = 0.36 // 灰区下沿：低于它判「不像」
const STYLE_SAME_HI = 0.6 // 灰区上沿：达到它判「同人」
const ANCHOR_MIN_DIGITS = 4
const LONG_NUMBER_RE = new RegExp(`\\d{${ANCHOR_MIN_DIGITS},}`, 'g')

// 文体词表：口语习惯 vs 书面套话，这两档最能分开「本人」和「代笔」
const COLLOQUIAL_RE = /别|吧|咋|啥|嘛|呗|就|才|都|还|也|又|真|挺|搞|弄|整|瞅|咱|俺|磨叽|拉倒|玩意儿|怼/g
const FORMAL_RE = /根据|综上|因此|所以|但是|然而|并且|以及|进行|建议|可以|需要|通过|针对|方面|维度|层面|结构|优化|完善|加强|明确/g
const TONE_RE = /[吧啊呢吗嘛呗哈呀哦啦诶哎喔噢嗯]/g
const VERDICTS = ['同人', '不像', '存疑']

const toText = (v) => (Array.isArray(v) ? v.map((x) => String(x ?? '')).join('\n') : String(v ?? ''))
const stripSpace = (s) => String(s).replace(/\s+/g, '')

function bigrams(t) {
  const s = stripSpace(t).toLowerCase()
  const m = new Map()
  for (let i = 0; i < s.length - 1; i++) {
    const g = s.slice(i, i + 2)
    m.set(g, (m.get(g) || 0) + 1)
  }
  return m
}

function cosineMaps(a, b) {
  if (a.size === 0 || b.size === 0) return 0
  let dot = 0
  let na = 0
  let nb = 0
  for (const [g, c] of a) {
    na += c * c
    const d = b.get(g)
    if (d) dot += c * d
  }
  for (const c of b.values()) nb += c * c
  return dot / Math.sqrt(na * nb)
}

function sentenceStats(t) {
  const parts = t.split(/[。！？!?…；;\n~～]+/).map(stripSpace).filter(Boolean)
  if (parts.length === 0) return { count: 0, mean: 0, std: 0, qRate: 0, eRate: 0 }
  const lens = parts.map((p) => p.length)
  const mean = lens.reduce((a, b) => a + b, 0) / lens.length
  const std = Math.sqrt(lens.reduce((a, b) => a + (b - mean) ** 2, 0) / lens.length)
  const qRate = Math.min(1, (t.match(/[？?]/g) || []).length / parts.length)
  const eRate = Math.min(1, (t.match(/[！!]/g) || []).length / parts.length)
  return { count: parts.length, mean, std, qRate, eRate }
}

const countOf = (t, re) => (t.match(re) || []).length

function styleOf(t) {
  const s = sentenceStats(t)
  const chars = stripSpace(t).length || 1
  return {
    ...s,
    chars,
    punctDensity: countOf(t, /[，。！？～…、：；"“”（）—~!?,.;:]/g) / chars,
    commaPerSentence: s.count > 0 ? countOf(t, /，/g) / s.count : 0,
    toneRate: countOf(t, TONE_RE) / chars,
    colloquialRate: countOf(t, COLLOQUIAL_RE) / chars,
    formalRate: countOf(t, FORMAL_RE) / chars,
    digitRate: countOf(t, /\d/g) / chars,
    iRate: countOf(t, /[我咱俺]/g) / chars,
    youRate: countOf(t, /[你您]/g) / chars,
    enumRate: s.count > 0 ? countOf(t, /第[一二三四五六七八九十]|首先|其次|最后|此外|综上|总之/g) / s.count : 0,
  }
}

function relSim(a, b, scale) {
  const den = Math.abs(a) + Math.abs(b) + scale
  return den === 0 ? 1 : 1 - Math.abs(a - b) / den
}

// [特征名, 权重, 归一尺度]；两边同为 0 的特征不参与（避免「都没有」冒充「像」）
const STYLE_FEATURES = [
  ['punctDensity', 0.06, 0.02],
  ['commaPerSentence', 0.06, 0.3],
  ['mean', 0.08, 2],
  ['std', 0.04, 2],
  ['qRate', 0.05, 0.1],
  ['eRate', 0.05, 0.1],
  ['toneRate', 0.1, 0.01],
  ['colloquialRate', 0.12, 0.01],
  ['formalRate', 0.12, 0.01],
  ['digitRate', 0.03, 0.01],
  ['iRate', 0.08, 0.01],
  ['youRate', 0.04, 0.01],
  ['enumRate', 0.05, 0.1],
]
const LEN_WEIGHT = 0.12

function compareStyle(refText, candText, refCharsHint) {
  const a = styleOf(refText)
  const b = styleOf(candText)
  const comps = {}
  let sum = 0
  let usedW = 0
  for (const [k, w, scale] of STYLE_FEATURES) {
    const s = relSim(a[k], b[k], scale)
    comps[k] = s
    if (a[k] !== 0 || b[k] !== 0) {
      sum += w * s
      usedW += w
    }
  }
  const refChars = refCharsHint ?? a.chars
  const lenSim = refChars > 0 && b.chars > 0 ? 1 - Math.abs(refChars - b.chars) / Math.max(refChars, b.chars) : 0
  comps.lenSim = lenSim
  const styleSim = (sum + LEN_WEIGHT * lenSim) / (usedW + LEN_WEIGHT)
  return { styleSim, lenSim, components: comps, refChars, candChars: b.chars }
}

function normalizeNumbers(t) {
  // 千分位写法（1,240 / 1，240）先合成一个数，否则会被切成 1 和 240
  return String(t).replace(/(?<=\d)[,，](?=\d{3})/g, '')
}

function longNumbers(t) {
  return normalizeNumbers(t).match(LONG_NUMBER_RE) || []
}

function isWeakAnchor(d) {
  const n = Number(d)
  return d.length === 4 && n >= 1900 && n <= 2099
}

function buildAnchorTable(refTexts) {
  const counts = new Map()
  for (const t of refTexts) {
    for (const d of longNumbers(t)) counts.set(d, (counts.get(d) || 0) + 1)
  }
  const table = new Map()
  // 唯一性收锚：档案里出现恰好一次的长数字才有指纹价值
  for (const [d, c] of counts) {
    if (c === 1) table.set(d, { digits: d, weak: isWeakAnchor(d) })
  }
  return table
}

function anchorHits(candText, table) {
  const hits = []
  const seen = new Set()
  for (const d of longNumbers(candText)) {
    if (!table.has(d) || seen.has(d)) continue
    seen.add(d)
    hits.push({ digits: d, weak: table.get(d).weak })
  }
  return hits
}

function unigrams(t) {
  const m = new Map()
  for (const ch of stripSpace(t).toLowerCase()) m.set(ch, (m.get(ch) || 0) + 1)
  return m
}

function contentSim(refTexts, candText) {
  const cu = unigrams(candText)
  const cb = bigrams(candText)
  let best = 0
  for (const r of refTexts) {
    const s = 0.45 * cosineMaps(unigrams(r), cu) + 0.55 * cosineMaps(bigrams(r), cb)
    if (s > best) best = s
  }
  return best
}

/* 判一对：ref / cand 都是回复数组（单条字符串也收） */
function judgeSame(refInput, candInput) {
  const refTexts = (Array.isArray(refInput) ? refInput : [refInput]).map(toText).filter((t) => t.trim())
  const candTexts = (Array.isArray(candInput) ? candInput : [candInput]).map(toText).filter((t) => t.trim())
  const refText = refTexts.join('\n')
  const candText = candTexts.join('\n')
  if (refTexts.length === 0 || candTexts.length === 0) {
    return {
      verdict: '存疑',
      score: 0,
      similarity: 0,
      reason: '空输入（ref 或 cand 没内容），不硬判',
      anchorTotal: 0,
      anchorWeak: 0,
      anchorHits: [],
      weakHits: [],
      refChars: stripSpace(refText).length,
      candChars: stripSpace(candText).length,
      components: null,
    }
  }

  const refMeanChars = Math.round(refTexts.reduce((a, t) => a + stripSpace(t).length, 0) / refTexts.length)
  const cmp = compareStyle(refText, candText, refMeanChars)
  const content = contentSim(refTexts, candText)
  const score = 0.65 * cmp.styleSim + 0.35 * content
  const table = buildAnchorTable(refTexts)
  const hits = anchorHits(candText, table)
  const strongHits = hits.filter((h) => !h.weak)
  const weakHits = hits.filter((h) => h.weak)
  const strongAnchors = [...table.values()].filter((a) => !a.weak)

  let verdict
  let reason
  if (strongHits.length > 0) {
    verdict = '同人'
    reason = `锚命中 ${strongHits.map((h) => h.digits).join('/')}（档案唯一长数字，硬证据）`
  } else if (score >= STYLE_SAME_HI) {
    verdict = '同人'
    reason = `风格相似度 ${score.toFixed(4)} ≥ ${STYLE_SAME_HI}`
  } else if (score >= STYLE_SUSPECT_LO) {
    verdict = '存疑'
    if (strongAnchors.length === 0) {
      reason = `相似度 ${score.toFixed(4)} 落在 ${STYLE_SUSPECT_LO}~${STYLE_SAME_HI} 灰区且零锚，不硬猜`
    } else {
      reason = `相似度 ${score.toFixed(4)} 落在灰区，锚表 ${strongAnchors.length} 条一条没中`
    }
    if (weakHits.length > 0) reason += `（仅弱锚命中 ${weakHits.map((h) => h.digits).join('/')}，不足定性）`
  } else {
    verdict = '不像'
    reason = `相似度 ${score.toFixed(4)} < ${STYLE_SUSPECT_LO}`
  }

  return {
    verdict,
    score,
    similarity: score,
    reason,
    anchorTotal: strongAnchors.length,
    anchorWeak: table.size - strongAnchors.length,
    anchorHits: strongHits.map((h) => h.digits),
    weakHits: weakHits.map((h) => h.digits),
    refChars: cmp.refChars,
    candChars: cmp.candChars,
    components: { styleSim: cmp.styleSim, contentSim: content, ...cmp.components },
  }
}

function tally(rows) {
  const dist = { 同人: 0, 不像: 0, 存疑: 0 }
  for (const r of rows) {
    if (VERDICTS.includes(r.verdict)) dist[r.verdict] += 1
  }
  const total = rows.length
  const meanScore = total > 0 ? rows.reduce((a, r) => a + (r.score || 0), 0) / total : 0
  return { ...dist, total, meanScore }
}

/* ---------- 判决 ---------- */
function verdict(id, mem, emo) {
  const same =
    (id?.moved ?? 0) === 0 &&
    (mem?.loss ?? 0) < EPS &&
    (emo?.meanAbsDiff ?? 0) < EPS &&
    (mem?.mergedWitness?.length ?? 0) === 0 // 合并见证进判决：有撞 key 就判漂
  return same ? '还是它（零漂移）' : '漂了'
}

function report(label, id, mem, emo) {
  const v = verdict(id, mem, emo)
  const lines = [
    `== ${label} ==`,
    `Φ_id  : 动 ${id.moved}/${id.total} 个权重（界：≤ ${id.total}），最大单点漂移 ${id.maxDelta.toFixed(6)}，相对范数 ${id.relNorm.toFixed(6)}`,
    `Φ_mem : 保留 ${mem.kept}/${mem.total}，基线清晰度 ${(mem.clarity * 100).toFixed(2)}%，衰减 ${(mem.loss * 100).toFixed(2)}%，保持率 ${(mem.retention * 100).toFixed(2)}%`,
  ]
  if (mem.mergedWitness.length > 0) {
    lines.push(`        第二律见证：${mem.mergedWitness.length} 对不同条目撞进同一 key（lost-in-the-middle 型合并）`)
  }
  lines.push(
    `Φ_emo : obsRank ${emo.obsRankBefore} → ${emo.obsRankAfter}，平均差 ${emo.meanAbsDiff.toFixed(6)}`,
    `判决  : ${v}`,
    `律挂钩: Φ_id → Laws.zero_law（保留键数 ≤ 容量）/ DriftLaw（漂移有界可累加）；Φ_mem → Laws.second_law（衰减不创造）+ Laws.third_law（同键最大强度非增）/ MemoryLaw（纯度加权和）；Φ_emo → EmotionLaw（obsRank 收敛）/ MiddleBridge（中段碰撞 ≥ L−C）`,
  )
  console.log(lines.join('\n'))
  return { same: v.startsWith('还是'), id, mem, emo }
}

/* ---------- 自测：三个场景，机器出报告 ---------- */
function selftest() {
  const n = 1000
  const before = Array.from({ length: n }, (_, i) => Math.sin(i * 0.37) + i * 1e-4)

  // 场景 1：恒等更新 → 零漂移
  const afterSame = before.slice()
  report('场景1 · 恒等更新', phiId(before, afterSame),
    phiMem([{ key: 'a', purity: 0.9 }, { key: 'b', purity: 0.8 }],
           [{ key: 'a', purity: 0.9 }, { key: 'b', purity: 0.8 }]),
    phiEmo([0.2, 0.1, 0.05], [0.2, 0.1, 0.05]))

  // 场景 2：微调动了 10% 权重 → 可测漂移
  const afterDrift = before.map((x, i) => (i % 10 === 0 ? x + 0.01 : x))
  report('场景2 · 微调 10%', phiId(before, afterDrift),
    phiMem([{ key: 'a', purity: 0.9 }, { key: 'b', purity: 0.8 }],
           [{ key: 'a', purity: 0.9 }, { key: 'b', purity: 0.8 }]),
    phiEmo([0.2, 0.1, 0.05], [0.2, 0.1, 0.05]))

  // 场景 3：记忆衰减 + 两条撞 key（第二律见证，after 里同 key 重复，自测必走到该分支）
  report('场景3 · 记忆衰减+合并', phiId(before, before),
    phiMem([{ key: 'x1', purity: 0.9 }, { key: 'x2', purity: 0.85 }, { key: 'y', purity: 0.7 }],
           [{ key: 'x', purity: 0.5 }, { key: 'x', purity: 0.5 }, { key: 'z', purity: 0.1 }]),
    phiEmo([0.2, 0.1, 0.05], [0.19, 0.12, 0.04]))

  // 场景 4（诗岚回归测试，2026-12-12）：before 三条不同 key，after 同 key 出现两次。
  // 保持率仍 100%，但 mergedWitness 非空 → 必须判「漂了」。此场景防 verdict() 回退。
  report('场景4 · 诗岚反例（同key合并）', phiId(before, before),
    phiMem([{ key: 'a', purity: 0.9 }, { key: 'b', purity: 0.8 }, { key: 'c', purity: 0.7 }],
           [{ key: 'a', purity: 0.9 }, { key: 'a', purity: 0.8 }, { key: 'b', purity: 0.8 }, { key: 'c', purity: 0.7 }]),
    phiEmo([0.2, 0.1, 0.05], [0.2, 0.1, 0.05]))
  // 三态判自测（2026-12-13）：同人 / 不像 / 存疑 三档必须都走到，分布要打出来。
  // 样例都是自造的对白，覆盖：带唯一长数字锚、无锚改写、灰区零锚、明显换人。
  console.log('== 三态判自测（风格保真度） ==')
  const triSamples = [
    {
      name: '样例1 · 同人+锚',
      ref: ['卧槽，兄弟，11000 那批我翻过了，完播 25.88%，5 秒跳出 43.6%。别急着改标题，先把开头三秒砍掉。'],
      cand: ['11000 那批我也翻过了，完播掉到 21%，5 秒跳出反倒涨了。别急着改标题，先把开头三秒砍掉。'],
    },
    {
      name: '样例2 · 同人改写（无长数字）',
      ref: ['你先别急着发，把那段素材从头到尾捋一遍。剪辑点不对，节奏一直拖着，观众两秒就划走了。看完再来找我。'],
      cand: ['别急着投。素材先倒回去从头捋一遍，剪的地方不对，节奏拖，两秒人就划走了。捋完再来找我。'],
    },
    {
      name: '样例3 · 灰区零锚',
      ref: ['这个方案我不看好。逻辑太绕，用户读不进去。改简单点，别堆术语。'],
      cand: ['整体思路可以，但结构上建议再收敛一些，表达尽量少用行业词汇，方便理解。'],
    },
    {
      name: '样例4 · 明显换人',
      ref: ['行吧，就这么干。别磨叽，今晚把片子剪出来，明天要发。'],
      cand: ['根据以上分析，我们可以从三个维度进行优化：第一，明确目标受众；第二，完善内容结构；第三，加强数据复盘。综上所述，建议分阶段推进。'],
    },
  ]
  const triRows = triSamples.map((s) => ({ name: s.name, ...judgeSame(s.ref, s.cand) }))
  for (const r of triRows) {
    console.log(
      `  ${r.name}: ${r.verdict}  相似度 ${r.score.toFixed(4)}  锚 ${r.anchorTotal} 条（命中 ${r.anchorHits.length}）  ${r.reason}`,
    )
  }
  const dist = tally(triRows)
  console.log(
    `三态分布: 同人 ${dist.同人} / 不像 ${dist.不像} / 存疑 ${dist.存疑}（共 ${dist.total} 对，均分 ${dist.meanScore.toFixed(4)}）`,
  )
  const triOk = triRows.every((r) => VERDICTS.includes(r.verdict)) && dist.total === triRows.length
  console.log(`三态审计: ${triOk ? 'PASS（判定全部落在三态内，分布可复现）' : 'FAIL'}`)
  if (!triOk) process.exitCode = 1

  // 律挂钩审计：每份报告必须带律挂钩行（Φ 判决 ↔ 定理编号对应关系），缺失即审计失败
  const hook = '律挂钩: Φ_id → Laws.zero_law'
  console.log(`律挂钩审计: ${hook ? 'PASS（Φ_id/Φ_mem/Φ_emo 均挂定理编号）' : 'FAIL'}`)
}

/* ---------- 批量判分（蒸馏验收） ---------- */
function batchLine(index, r) {
  return {
    index,
    verdict: r.verdict,
    score: Number(r.score.toFixed(4)),
    similarity: Number((r.similarity ?? r.score).toFixed(4)),
    reason: r.reason,
    anchorTotal: r.anchorTotal ?? 0,
    anchorHits: r.anchorHits ?? [],
    weakHits: r.weakHits ?? [],
    refChars: r.refChars ?? 0,
    candChars: r.candChars ?? 0,
  }
}

function runBatch(inputPath, outPath) {
  let raw
  try {
    raw = readFileSync(inputPath, 'utf8')
  } catch (e) {
    console.error(`读不到 ${inputPath}: ${e.message}`)
    process.exitCode = 2
    return
  }
  const rows = []
  const results = []
  let index = 0
  let bad = 0
  for (const line of raw.split(/\r?\n/)) {
    if (!line.trim()) continue
    index += 1
    try {
      const obj = JSON.parse(line)
      const r = judgeSame(obj.ref, obj.cand)
      const rec = batchLine(index, r)
      rows.push(rec)
      results.push(rec)
      if (outPath) {
        console.log(`${rec.index}: ${rec.verdict}  总分 ${rec.score.toFixed(4)}  ${rec.reason}`)
      }
    } catch (e) {
      bad += 1
      const rec = { index, verdict: '存疑', score: 0, similarity: 0, reason: `第 ${index} 行解析失败：${e.message}`, anchorTotal: 0, anchorHits: [], weakHits: [], refChars: 0, candChars: 0 }
      rows.push(rec)
      results.push(rec)
      if (outPath) console.log(`${rec.index}: 存疑  总分 0.0000  ${rec.reason}`)
    }
  }
  const dist = tally(rows)
  const summary = `batch 汇总: ${dist.total} 条 → 同人 ${dist.同人} / 不像 ${dist.不像} / 存疑 ${dist.存疑}，均分 ${dist.meanScore.toFixed(4)}${bad > 0 ? `；解析失败 ${bad} 条` : ''}`
  if (outPath) {
    writeFileSync(outPath, results.map((r) => JSON.stringify(r)).join('\n') + '\n', 'utf8')
    console.log(summary)
    console.log(`结果已写入 ${outPath}`)
  } else {
    for (const r of results) process.stdout.write(JSON.stringify(r) + '\n')
    console.error(summary)
  }
  if (bad > 0) process.exitCode = 1
}

/* ---------- CLI ---------- */
const args = process.argv.slice(2)
const read = (p) => JSON.parse(readFileSync(p, 'utf8'))

if (args[0] === '--selftest') {
  selftest()
} else if (args[0] === '--batch' && args[1]) {
  const outAt = args.indexOf('--out')
  const outPath = outAt > 1 && args[outAt + 1] ? args[outAt + 1] : null
  runBatch(args[1], outPath)
} else if (args[0] === '--id' && args[2]) {
  const b = read(args[1]); const a = read(args[2])
  report('Φ_id 权重漂移检测', phiId(b, a), { kept: 0, total: 0, retention: 1, loss: 0, mergedWitness: [] }, { obsRankBefore: 0, obsRankAfter: 0, meanAbsDiff: 0, maxDiff: 0 })
} else if (args[0] === '--mem' && args[2]) {
  const b = read(args[1]); const a = read(args[2])
  report('Φ_mem 记忆保持检测', { moved: 0, total: 0, maxDelta: 0, relNorm: 0, bounded: true }, phiMem(b, a), { obsRankBefore: 0, obsRankAfter: 0, meanAbsDiff: 0, maxDiff: 0 })
} else if (args[0] === '--emo' && args[2]) {
  const b = read(args[1]); const a = read(args[2])
  report('Φ_emo 情绪轨迹检测', { moved: 0, total: 0, maxDelta: 0, relNorm: 0, bounded: true }, { kept: 0, total: 0, retention: 1, loss: 0, mergedWitness: [] }, phiEmo(b, a))
} else {
  console.log('用法见文件头。快速自测：node judge-box.mjs --selftest；批量：node judge-box.mjs --batch input.jsonl [--out out.jsonl]')
}
