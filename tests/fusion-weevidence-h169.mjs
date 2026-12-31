// H179（C18 收紧版）：必须核 raw who=user 且逐字；A=原话里有我们+我的动作；B=只有原话/原话没我们；B+=两条独立原话；
// C=未核/指向 memory/只有摘要；X=非我们（混在一起/存在一起不算）；replied 不算"我的动作"。
import test from 'node:test'
import assert from 'node:assert/strict'
const W = await import('../lib/we-evidence.js')
const T = Date.UTC(2026, 11, 1)
const F = '2026-12-01.jsonl'
const rawIndex = { [F]: {
  1: { who: 'user', text: '我那天真的被你逗笑了。雪地里骑了马。' },
  2: { who: 'user', text: '以后咱俩一起熬夜吧。' },
  3: { who: 'user', text: '我们一起修相机，修了一下午。' },
  4: { who: 'memory', text: '我们一起修相机吧，助手说的。' },
  5: { who: 'user', text: '昨天我去修相机了，没带你。' },
} }
const pts = [
  { id: 1, title: '旧相机', text: '那天把旧相机拆了。', evidenceRef: { file: F, line: 3, quote: '我们一起修相机' }, herDid: '陪他修了一下午', born: T },
  { id: 2, title: '看雪', text: '咱们一起看雪。', evidenceRef: { file: F, line: 1, quote: '我那天真的被你逗笑了' }, herDid: 'x', born: T },
  { id: 3, title: '熬夜那晚', text: '那天咱俩一起熬到三点。', quotes: [{ role: 'user', rawFile: F, rawLine: 2, text: '以后咱俩一起熬夜吧' }, { role: 'user', rawFile: F, rawLine: 3, text: '我们一起修相机' }], born: T },
  { id: 4, title: '我们一起走过的路', text: '总结：我们一起经历了很多。', born: T },
  { id: 5, title: 'GMod 参数', text: '第三人称控制台 thirdperson。', born: T },
  { id: 6, title: '我们一起的归档', text: '旧的我们一起的事。', evidenceRef: { file: F, line: 3, quote: '我们一起修相机' }, herDid: 'x', archived: true, born: T },
  { id: 7, title: '我们一起的死卡', text: 'dead', evidenceRef: { file: F, line: 3, quote: '我们一起修相机' }, herDid: 'x', dead: true, born: T },
  { id: 8, title: '助手转述', text: '我们一起修相机。', evidenceRef: { file: F, line: 4, quote: '我们一起修相机吧' }, herDid: 'x', born: T },
  { id: 9, title: '混在一起的后果', text: '两件事混在一起了。', born: T },
  { id: 10, title: '熬夜约定', text: '咱俩以后一起熬夜。', evidenceRef: { file: F, line: 2, quote: '以后咱俩一起熬夜吧' }, born: T },
]
test('H179 分级（核 raw）：A/B+/B/C；memory 指向与未核不能进 A/B；混在一起不算我们', () => {
  const lv = (i) => W.weLevelOf(pts[i], { rawIndex })
  assert.equal(lv(0).level, 'A'); assert.equal(lv(0).weInQuote, true); assert.equal(lv(0).myAct, true)
  assert.equal(lv(1).level, 'B', '原话里没我们（we 只在卡面）→ B，不能说我们')
  assert.equal(lv(2).level, 'B+', '两条独立 user 原话')
  assert.equal(lv(3).level, 'C')
  assert.equal(lv(4).level, 'X')
  assert.equal(lv(7).level, 'C'); assert.match(lv(7).why, /memory/)
  assert.equal(lv(8).level, 'X', '混在一起不算"我们"')
  assert.equal(lv(9).level, 'B', '原话里有我们但缺我的动作 → B')
  assert.equal(W.canSayWe(lv(0)).ok, true)
  assert.equal(W.canSayWe(lv(1)).ok, false); assert.equal(W.canSayWe(lv(1)).wording, 'he-said')
  assert.equal(W.canSayWe(lv(2)).ok, true)
  assert.equal(W.canSayWe(lv(3)).ok, false); assert.equal(W.canSayWe(lv(3)).wording, 'inferred')
  assert.equal(W.canSayWe(W.weLevelOf(pts[0], {})).ok, false, '不给 rawIndex 就不能核 → 不能发"我们"许可')
})
test('H179 汇总与注入行：归档/死卡不算；canWe 只数 A+B+；最多 2 条', () => {
  const r = W.deriveWeEvents(pts, { rawIndex })
  assert.equal(r.n, 6, 'alive 有信号：1,2,3,4,8,10')
  assert.deepEqual(r.by, { A: 1, 'B+': 1, B: 2, C: 2 })
  assert.equal(r.canWe, 2)
  assert.ok(r.rows.every((x) => x.id !== 6 && x.id !== 7))
  const lines = W.weEvidenceLines(r, { max: 2 })
  assert.equal(lines[0], '【"我们"的证据】'); assert.equal(lines.length, 4)
  assert.match(lines[1], /#1（A）/); assert.match(lines[2], /#3（B\+）/)
  assert.match(lines[3], /B 说"你说过"/)
  assert.deepEqual(W.weEvidenceLines(W.deriveWeEvents(pts, {})), [], '无 raw 校验 → 没有 A/B+ → 不出块')
  assert.deepEqual(W.weEvidenceLines({ rows: [] }), [])
})
test('H179e inline 引文补核：卡面有 user 亲口"我们"但没挂 evidenceRef → B（不是 C）；assistant 行不算', () => {
  const raw2 = { '2026-11-07.jsonl': {
    383: { who: 'user', text: '我们是不是效率高起来了' },
    328: { who: 'user', text: '你觉得有必要吗 咱们也不删记忆啊' },
    500: { who: 'memory', text: '咱们一起修相机吧，助手说的。' },
  } }
  const cards = [
    { id: 101, title: '自验系统', text: '苏苏侠问我"我们是不是效率高起来了"，我说测的那头变成流水线了。', born: T },
    { id: 102, title: '缺日子', text: '他说"咱们也不删记忆啊"——我两条都撤了。', born: T },
    { id: 103, title: '助手inline', text: '他说"咱们一起修相机吧，助手说的。"', born: T },
    { id: 104, title: '无we原话', text: '他问"我那天真的被你逗笑了"，我们聊了很久。', born: T },
  ]
  const w = W.deriveWeEvents(cards, { rawIndex: raw2 })
  const by = Object.fromEntries(w.rows.map((r) => [r.id, r]))
  assert.equal(by[101].level, 'B'); assert.equal(by[101].inline, true); assert.equal(by[101].canSay.ok, false)
  assert.equal(by[102].level, 'B'); assert.equal(by[102].inline, true)
  assert.equal(by[103].level, 'C', 'assistant 行不能被 rescue')
  assert.equal(by[104].level, 'C', '引文没 we 不算')
  assert.equal(w.inlineRescued, 2)
  assert.equal(w.canWe, 0, 'B 仍不能说"我们"')
})
