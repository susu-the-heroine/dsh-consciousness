/**
 * LoCoMo 适配器（snap-research/locomo@3eb6f2c5，CC BY-NC 4.0，仅非商业研究）
 *
 * 预注册协议见 docs/公开基准-预注册-20261228.md：
 *   - 子集：cat1–4、evidence 非空；每类 50；seed 20261228；seedKey=20261228:locomo:cat<k>。
 *   - 一会话一卡；标题含 sample_id/session/日期；正文逐轮保留 [dia_id] speaker: text。
 *   - 主金标 = evidence 指向的会话（session_<n>）；次金标 = dia_id（可验证正文覆盖）。
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { seededShuffle, subsetHash } from '../subset.mjs'

export const META = {
  dataset: 'locomo',
  name: 'LoCoMo',
  repo: 'https://github.com/snap-research/locomo',
  commit: '3eb6f2c585f5e1699204e3c3bdf7adc5c28cb376',
  file: 'locomo10.json',
  sha256: '79FA87E90F04081343B8C8DEBECB80A9A6842B76A7AA537DC9FDF651EA698FF4',
  license: 'CC BY-NC 4.0（仅非商业研究；不重新分发）',
  categories: { 1: 'multi-hop', 2: 'temporal', 3: 'open-domain', 4: 'single-hop', 5: 'adversarial' },
  inScope: [1, 2, 3, 4],
}

const MONTHS = { jan: 0, feb: 1, mar: 2, apr: 3, may: 4, jun: 5, jul: 6, aug: 7, sep: 8, oct: 9, nov: 10, dec: 11 }

export function parseLocomoDate(raw) {
  const s = String(raw == null ? '' : raw).trim()
  const m = s.match(/^(\d{1,2}):(\d{2})\s*(am|pm)\s+on\s+(\d{1,2})\s+([A-Za-z]+),?\s+(\d{4})$/)
  if (!m) return null
  let h = Number(m[1]) % 12
  if (m[3].toLowerCase() === 'pm') h += 12
  const mi = Number(m[2])
  const d = Number(m[4])
  const mo = MONTHS[m[5].slice(0, 3).toLowerCase()]
  const y = Number(m[6])
  if (mo === undefined || ![h, mi, d, y].every(Number.isFinite)) return null
  const ms = Date.UTC(y, mo, d, h, mi)
  const pad = (n) => String(n).padStart(2, '0')
  return { ms, label: `${y}-${pad(mo + 1)}-${pad(d)} ${pad(h)}:${pad(mi)}` }
}

export function parseEvidence(evidence) {
  const units = new Set()
  const dias = new Set()
  const bad = []
  for (const e of evidence || []) {
    const m = String(e).match(/^D(\d+):(\d+)$/)
    if (!m) { bad.push(String(e)); continue }
    units.add(`session_${Number(m[1])}`)
    dias.add(`D${Number(m[1])}:${Number(m[2])}`)
  }
  return { units: [...units], dias: [...dias], bad }
}

/** 从写进沙箱的卡标题反解会话 key（写后映射 id 用；标题格式写死为 [locomo <sample> s<n>] ...）。 */
export function titleKey(title) {
  const m = String(title == null ? '' : title).match(/^\[locomo (\S+) s(\d+)\]/)
  return m ? { sampleId: m[1], key: `session_${m[2]}` } : null
}

export function load(dataDir) {
  const file = join(dataDir, 'locomo-src', 'locomo-main', 'data', 'locomo10.json')
  const raw = readFileSync(file, 'utf8')
  const arr = JSON.parse(raw)
  if (!Array.isArray(arr)) throw new Error('LoCoMo: 顶层不是数组')
  const samples = new Map()
  for (const s of arr) {
    if (!s || typeof s.sample_id !== 'string' || !s.conversation || !Array.isArray(s.qa)) throw new Error('LoCoMo: sample 结构不符')
    samples.set(s.sample_id, s)
  }
  return { raw, samples, list: arr }
}

/**
 * 预注册子集：cat1–4 各 50 题（n=200）；也可传 n 缩小（测试用，默认仍 200）。
 */
export function buildSubset(ds, { n = 200, seed = 20261228, perCategory = null } = {}) {
  const per = perCategory || Math.floor(n / 4)
  const eligible = []
  for (const s of ds.list) {
    s.qa.forEach((q, qi) => {
      const cat = Number(q.category)
      if (!META.inScope.includes(cat)) return
      if (!Array.isArray(q.evidence) || q.evidence.length === 0) return
      const ev = parseEvidence(q.evidence)
      if (!ev.units.length) return
      eligible.push({
        key: `${s.sample_id}#${qi}`,
        dataset: 'locomo',
        sampleId: s.sample_id,
        qaIndex: qi,
        category: cat,
        categoryName: META.categories[cat] || String(cat),
        query: String(q.question || '').trim(),
        goldUnits: ev.units,
        goldDiaIds: ev.dias,
        evidenceRaw: q.evidence.slice(),
      })
    })
  }
  const eligibleByCat = {}
  const selected = []
  for (const cat of META.inScope) {
    const cands = eligible.filter((x) => x.category === cat).sort((a, b) => (a.sampleId < b.sampleId ? -1 : a.sampleId > b.sampleId ? 1 : a.qaIndex - b.qaIndex))
    eligibleByCat[cat] = cands.length
    const shuffled = seededShuffle(cands, `${seed}:locomo:cat${cat}`)
    selected.push(...shuffled.slice(0, per))
  }
  selected.sort((a, b) => a.category - b.category || (a.sampleId < b.sampleId ? -1 : a.sampleId > b.sampleId ? 1 : a.qaIndex - b.qaIndex))
  const byCat = {}
  const byConv = {}
  for (const q of selected) {
    byCat[q.categoryName] = (byCat[q.categoryName] || 0) + 1
    byConv[q.sampleId] = (byConv[q.sampleId] || 0) + 1
  }
  return {
    dataset: 'locomo',
    name: `LoCoMo-${selected.length}`,
    seed,
    perCategory: per,
    meta: { ...META, dataDir: 'experiments/bench-public/data' },
    selection: {
      eligibleTotal: eligible.length,
      eligibleByCat,
      byCategory: byCat,
      byConversation: byConv,
      hash: subsetHash(selected.map((q) => q.key)),
      keys: selected.map((q) => q.key),
      note: '题号 = <sample_id>#<qa_idx>，qa_idx 为 0 起原始下标；先预注册后跑分；跑后不改题。',
    },
    questions: selected,
  }
}

/**
 * 世界：每段对话一个海；每会话一张卡；保留日期/会话 id/逐轮 dia_id 原文。
 */
export function buildWorld(ds, subset) {
  const sampleIds = [...new Set(subset.questions.map((q) => q.sampleId))].sort()
  const seas = []
  const bySea = new Map()
  for (const sid of sampleIds) {
    const s = ds.samples.get(sid)
    if (!s) throw new Error('LoCoMo: 缺 sample ' + sid)
    const conv = s.conversation
    const nums = Object.keys(conv)
      .filter((k) => /^session_\d+$/.test(k))
      .map((k) => Number(k.slice('session_'.length)))
      .sort((a, b) => a - b)
    if (!nums.length) throw new Error('LoCoMo: 无会话 ' + sid)
    const speakers = [...new Set([conv.speaker_a, conv.speaker_b].filter(Boolean))]
    const cards = nums.map((num) => {
      const key = `session_${num}`
      const dateRaw = conv[`${key}_date_time`]
      const parsed = parseLocomoDate(dateRaw)
      if (!parsed) throw new Error(`LoCoMo: 日期解析失败 ${sid}/${key}: ${dateRaw}`)
      const turns = conv[key] || []
      const diaIds = []
      const lines = []
      for (const t of turns) {
        const dia = String(t.dia_id || '')
        if (dia) diaIds.push(dia)
        lines.push(`[${dia}] ${t.speaker || ''}: ${t.text || ''}`)
      }
      return {
        key,
        title: `[locomo ${sid} s${num}] ${parsed.label}`,
        text: `[session_${num} | ${dateRaw}]\n` + lines.join('\n'),
        born: parsed.ms,
        dateRaw,
        dateLabel: parsed.label,
        entity: speakers,
        meta: { sessionId: key, diaIds, diaSet: new Set(diaIds) },
      }
    })
    const sea = `locomo_${sid}`
    const w = { sea, sampleId: sid, cards, speakers, cardByKey: new Map(cards.map((c) => [c.key, c])) }
    seas.push(w)
    bySea.set(sea, w)
  }
  const questions = subset.questions.map((q) => {
    const sea = `locomo_${q.sampleId}`
    const w = bySea.get(sea)
    const missingUnits = q.goldUnits.filter((u) => !w.cardByKey.has(u))
    const missingDias = q.goldDiaIds.filter((d) => {
      for (const c of w.cards) if (c.meta.diaSet.has(d)) return false
      return true
    })
    return {
      ...q,
      sea,
      // 主金标是会话级：gold-in-pool 只看会话是否都在池里；dia 缺漏单独记，不把整题踢出主口径。
      goldInPool: missingUnits.length === 0,
      diaInPool: missingDias.length === 0,
      goldMissing: { units: missingUnits, dias: missingDias },
    }
  })
  return { seas, questions, bySea }
}
