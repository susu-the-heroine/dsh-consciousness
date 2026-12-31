/**
 * LongMemEval-S cleaned 适配器（HF xiaowu0162/longmemeval-cleaned@98d7416c，MIT）
 *
 * 预注册协议见 docs/公开基准-预注册-20261228.md：
 *   - 子集：500 题按 question_type 比例分配 100 题（最大余数法）；seed 20261228；
 *     seedKey=20261228:lme:<question_type>；`_abs` 题型照常抽，但单列、不进主召回分母。
 *   - 一题一个海；每 haystack 会话一张卡；标题含 question_id / session_id / 日期；
 *     正文首行含 session_id + 原始日期，逐轮保留 role: content（不截断）。
 *   - 主金标 = answer_session_ids（会话级）；500/500 在 haystack 内（结构校验）。
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { allocateProportional, seededShuffle, subsetHash } from '../subset.mjs'

export const META = {
  dataset: 'lme',
  name: 'LongMemEval-S cleaned',
  repo: 'https://huggingface.co/datasets/xiaowu0162/longmemeval-cleaned',
  commit: '98d7416c24c778c2fee6e6f3006e7a073259d48f',
  file: 'longmemeval_s_cleaned.json',
  sha256: 'D6F21EA9D60A0D56F34A05B609C79C88A451D2AE03597821EA3D5A9678C3A442',
  license: 'MIT（数据卡）；上游会话来自 ShareGPT/UltraChat（论文 §3.2），商用前另核；不重新分发',
  types: ['single-session-user', 'single-session-assistant', 'single-session-preference', 'multi-session', 'temporal-reasoning', 'knowledge-update'],
  abilities: {
    'single-session-user': 'IE',
    'single-session-assistant': 'IE',
    'single-session-preference': 'IE',
    'multi-session': 'MR',
    'temporal-reasoning': 'TR',
    'knowledge-update': 'KU',
    abs: 'ABS',
  },
}

export function parseLmeDate(raw) {
  const s = String(raw == null ? '' : raw).trim()
  const m = s.match(/^(\d{4})\/(\d{2})\/(\d{2})\s*\([^)]*\)\s*(\d{2}):(\d{2})$/)
  if (!m) return null
  const [y, mo, d, h, mi] = m.slice(1).map(Number)
  const ms = Date.UTC(y, mo - 1, d, h, mi)
  return { ms, label: `${m[1]}-${m[2]}-${m[3]} ${m[4]}:${m[5]}` }
}

/** 从写进沙箱的卡标题反解会话 key（写后映射 id 用；标题格式写死为 [lme <qid> s <sid>] ...）。 */
export function titleKey(title) {
  const m = String(title == null ? '' : title).match(/^\[lme (\S+) s (\S+)\]/)
  return m ? { questionId: m[1], key: m[2] } : null
}

export function load(dataDir) {
  const file = join(dataDir, 'longmemeval_s_cleaned.json')
  const raw = readFileSync(file, 'utf8')
  const arr = JSON.parse(raw)
  if (!Array.isArray(arr)) throw new Error('LME: 顶层不是数组')
  const byId = new Map()
  for (const q of arr) {
    if (!q || typeof q.question_id !== 'string' || !Array.isArray(q.haystack_sessions)) throw new Error('LME: 题目结构不符')
    byId.set(q.question_id, q)
  }
  return { raw, list: arr, byId }
}

export function buildSubset(ds, { n = 100, seed = 20261228 } = {}) {
  const counts = META.types.map((t) => [t, ds.list.filter((q) => q.question_type === t).length])
  const alloc = allocateProportional(counts, n)
  const selected = []
  for (const t of META.types) {
    const cands = ds.list
      .filter((q) => q.question_type === t)
      .map((q) => q.question_id)
      .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))
    const shuffled = seededShuffle(cands, `${seed}:lme:${t}`)
    for (const id of shuffled.slice(0, alloc[t] || 0)) {
      const q = ds.byId.get(id)
      const gold = [...new Set((q.answer_session_ids || []).map(String))]
      selected.push({
        key: q.question_id,
        dataset: 'lme',
        sampleId: q.question_id,
        questionType: q.question_type,
        type: q.question_type,
        category: q.question_type,
        ability: String(q.question_id).endsWith('_abs') ? 'ABS' : META.abilities[q.question_type] || q.question_type,
        isAbs: String(q.question_id).endsWith('_abs'),
        query: String(q.question || '').trim(),
        goldUnits: gold,
        sea: `lme_${q.question_id}`,
      })
    }
  }
  selected.sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0))
  const byType = {}
  const byAbility = {}
  for (const q of selected) {
    byType[q.type] = (byType[q.type] || 0) + 1
    byAbility[q.ability] = (byAbility[q.ability] || 0) + 1
  }
  return {
    dataset: 'lme',
    name: `LongMemEval-S-${selected.length}`,
    seed,
    meta: { ...META, dataDir: 'experiments/bench-public/data' },
    selection: {
      eligibleTotal: ds.list.length,
      allocation: alloc,
      typeCountsInFull: Object.fromEntries(counts),
      byType,
      byAbility,
      nAbs: selected.filter((q) => q.isAbs).length,
      hash: subsetHash(selected.map((q) => q.key)),
      keys: selected.map((q) => q.key),
      note: '题号 = question_id；按 question_type 最大余数分层；先预注册后跑分；跑后不改题。',
    },
    questions: selected,
  }
}

/**
 * 世界：一题一个海；每 haystack 会话一张卡；金标 = answer_session_ids。
 */
export function buildWorld(ds, subset) {
  const seas = []
  const bySea = new Map()
  const warnings = []
  for (const qq of subset.questions) {
    const q = ds.byId.get(qq.key)
    if (!q) throw new Error('LME: 缺题 ' + qq.key)
    const ids = q.haystack_session_ids || []
    const dates = q.haystack_dates || []
    const sessions = q.haystack_sessions || []
    if (ids.length !== sessions.length || ids.length !== dates.length) {
      throw new Error(`LME: 长度不一致 ${qq.key}: ids=${ids.length} dates=${dates.length} sessions=${sessions.length}`)
    }
    const used = new Map()
    const cards = []
    for (let i = 0; i < sessions.length; i++) {
      const sidRaw = String(ids[i])
      const n = (used.get(sidRaw) || 0) + 1
      used.set(sidRaw, n)
      const key = n === 1 ? sidRaw : `${sidRaw}#${n}`
      if (n > 1) warnings.push(`重复 session_id ${qq.key}/${sidRaw} → ${key}`)
      const dateRaw = dates[i]
      const parsed = parseLmeDate(dateRaw)
      if (!parsed) throw new Error(`LME: 日期解析失败 ${qq.key}/${sidRaw}: ${dateRaw}`)
      const turns = sessions[i] || []
      const lines = turns.map((t) => `${t && t.role ? t.role : 'user'}: ${t && t.content != null ? t.content : ''}`)
      const text = `[session ${sidRaw} | ${dateRaw}]\n` + lines.join('\n')
      cards.push({
        key,
        title: `[lme ${qq.key} s ${sidRaw}] ${parsed.label}`,
        text,
        born: parsed.ms,
        dateRaw,
        dateLabel: parsed.label,
        entity: [],
        meta: { sessionId: sidRaw, turns: turns.length, chars: text.length },
      })
    }
    const sea = `lme_${qq.key}`
    const w = { sea, questionId: qq.key, cards, cardByKey: new Map(cards.map((c) => [c.key, c])) }
    seas.push(w)
    bySea.set(sea, w)
  }
  const questions = subset.questions.map((q) => {
    const w = bySea.get(q.sea)
    const missing = q.goldUnits.filter((u) => !w.cardByKey.has(u))
    return {
      ...q,
      goldInPool: q.goldUnits.length > 0 && missing.length === 0,
      goldMissing: { units: missing },
      worldStats: { cards: w.cards.length, chars: w.cards.reduce((a, c) => a + c.text.length, 0) },
    }
  })
  const totals = {
    seas: seas.length,
    cards: seas.reduce((a, s) => a + s.cards.length, 0),
    chars: seas.reduce((a, s) => a + s.cards.reduce((b, c) => b + c.text.length, 0), 0),
    maxCardChars: Math.max(0, ...seas.flatMap((s) => s.cards.map((c) => c.text.length))),
  }
  return { seas, questions, bySea, warnings, totals }
}
