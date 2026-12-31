import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { aggregateSC3, conclusionOf, jaccard, reorderUser, tokens, wilson } from '../experiments/answer-eval/reader-v2/lib/strategy.mjs'

const mk = () => `[问题]\nQ?\n\n[记忆]\n记忆 1｜#a｜t1\nbody A\n记忆 2｜#b｜t2\nbody B\n记忆 3｜#c｜t3\nbody C\n`

test('reorderUser: orig unchanged; rev reverses blocks and renumbers; shuf is permutation', () => {
  const u = mk()
  assert.equal(reorderUser(u, 'orig'), u)
  const rev = reorderUser(u, 'rev')
  assert.match(rev, /^\[问题\]\nQ\?/)
  assert.ok(rev.indexOf('记忆 1｜#c｜t3') < rev.indexOf('记忆 2｜#b｜t2'))
  assert.ok(rev.indexOf('记忆 2｜#b｜t2') < rev.indexOf('记忆 3｜#a｜t1'))
  assert.ok(rev.includes('body A') && rev.includes('body B') && rev.includes('body C'))
  const sh = reorderUser(u, 'shuf', 12345)
  for (const id of ['#a', '#b', '#c']) assert.ok(sh.includes(id))
  assert.equal((sh.match(/^记忆 \d+｜/gm) || []).length, 3)
  assert.equal(reorderUser(u, 'shuf', 12345), sh)
})

test('conclusionOf: reads 结论 line; falls back to first line', () => {
  assert.equal(conclusionOf('结论：A is X。\n依据：...'), 'A is X。')
  assert.equal(conclusionOf('Answer is Y.\nmore'), 'Answer is Y.')
  assert.equal(conclusionOf(''), '')
})

test('aggregateSC3: majority wins; medoid chosen when all differ; ties prefer original', () => {
  const m = aggregateSC3([
    { answer: '结论：125 stars.\n依据：a', source: 'orig' },
    { answer: '结论：125 stars.\n依据：b', source: 'rev' },
    { answer: '结论：120 stars.\n依据：c', source: 'shuf' },
  ])
  assert.equal(m.rule, 'majority'); assert.equal(m.agreement, 2 / 3); assert.match(m.answer, /125/)
  const md = aggregateSC3([
    { answer: '结论：A B C D.\n依据：a', source: 'orig' },
    { answer: '结论：A B C E.\n依据：b', source: 'rev' },
    { answer: '结论：A B C D.\n依据：c', source: 'shuf' },
  ])
  assert.equal(md.rule, 'majority')
  const med = aggregateSC3([
    { answer: '结论：A B C D.\n依据：a', source: 'orig' },
    { answer: '结论：A B C E.\n依据：b', source: 'rev' },
    { answer: '结论：A B X Y.\n依据：c', source: 'shuf' },
  ])
  assert.equal(med.rule, 'medoid'); assert.match(med.answer, /A B C D|A B C E/)
})

test('tokens/jaccard/wilson sane', () => {
  assert.deepEqual(tokens('A/B, 125 stars!'), ['a', 'b', '125', 'stars'])
  assert.equal(jaccard(['a', 'b'], ['a', 'b']), 1)
  assert.equal(jaccard(['a'], ['b']), 0)
  const [lo, hi] = wilson(146, 200)
  assert.ok(lo < 0.73 && hi > 0.73 && lo > 0.6 && hi < 0.85)
})

test('H46 prompts carry no gold/arm/answer leakage tokens', () => {
  const base = '../experiments/answer-eval/reader-v2/prompts/'
  for (const f of ['evidence.system.txt', 'premise.addendum.txt', 'verify.addendum.txt']) {
    const t = readFileSync(new URL(base + f, import.meta.url), 'utf8')
    assert.ok(!/\bgold\b|标准答案|packet_id|answerable|H26|H33|full_top10|plain/i.test(t), f)
  }
})
