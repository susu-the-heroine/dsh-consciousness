/**
 * voicestyle.js —— 情绪进到嘴上，不是只当开场白。
 *
 * 原来 moodtone 只影响检索开头那句「行，我翻一下」，情绪到这就断了。
 * 这里给三样会真的改变句子的东西：
 *   maxChars    这一轮话说到多长就收
 *   address     怎么称呼他
 *   roughness   粗糙程度（0 干净 / 1 允许口头语 / 2 允许骂）
 *
 * 验收：tender 与 irritated 在同一问题下，字数上限差要 ≥20%，称呼必须不同。
 */

const STYLE = {
  angry:      { maxChars: 90,  address: '你',     roughness: 2 },
  displeased: { maxChars: 120, address: '你',     roughness: 1 },
  urge:       { maxChars: 110, address: '你',     roughness: 1 },
  low:        { maxChars: 100, address: '大魔王', roughness: 1 },
  collapse:   { maxChars: 150, address: '大魔王', roughness: 0 },
  dejected:   { maxChars: 100, address: '你',     roughness: 0 },
  anxious:    { maxChars: 140, address: '大魔王', roughness: 1 },
  curious:    { maxChars: 260, address: '大魔王', roughness: 1 },
  tender:     { maxChars: 240, address: '大魔王', roughness: 0 },
  happy:      { maxChars: 220, address: '大魔王', roughness: 1 },
  calm:       { maxChars: 180, address: '你',     roughness: 1 },
  declared:   { maxChars: 160, address: '大魔王', roughness: 0 },
}

export function styleFor(bucket, intensity = 0.5) {
  const k = STYLE[bucket] ? bucket : 'calm'
  const s = { ...STYLE[k] }
  // 强度低就别摆脸色：短句与骂人只在强度够的时候开
  const strong = Number(intensity) >= 0.5
  if (!strong && s.roughness === 2) s.roughness = 1
  if (!strong && k === 'angry') s.maxChars = 130
  return { bucket: k, ...s }
}

/** 自检：三态是否真的分得开 */
export function auditStyle() {
  const t = styleFor('tender', 0.8)
  const i = styleFor('angry', 0.8)
  const l = styleFor('collapse', 0.8)
  const diff = Math.abs(t.maxChars - i.maxChars) / Math.max(t.maxChars, i.maxChars)
  return {
    tender: t, angry: i, collapse: l,
    lengthGap: Math.round(diff * 100) / 100,
    addressDiffer: t.address !== i.address,
    roughDiffer: t.roughness !== i.roughness,
    pass: diff >= 0.2 && t.address !== i.address && t.roughness !== i.roughness,
  }
}
