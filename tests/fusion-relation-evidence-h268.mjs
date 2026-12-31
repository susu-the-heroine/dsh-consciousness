/** H268（T-P1-09）：关系 events 只数有原话、未归档、非 promise/taboo 的卡；「最亮/最扎」不再按 arousal 硬挑（删）。 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { statsFrom } from '../lib/relation.js'

const REPO = dirname(dirname(fileURLToPath(import.meta.url)))

const NOW = Date.now()
const P = (id, extra = {}) => ({ id, title: '卡' + id, text: '内容' + id, kind: 'fact', born: NOW - id * 86400000, lastSeen: NOW, layer: 'experience', confidence: 0.85, ...extra })
test('H268：共同经历只认有原话未归档卡；注入源码里不再有「最亮/最扎的一件」', () => {
  const pts = [
    P(1, { evidenceSource: 'user', arousal: 9, polarity: 1 }),
    P(2, { evidenceSource: 'user', arousal: 9, polarity: -1, archived: true }),
    P(3, { provenance: 'inferred', evidenceSource: 'memory', arousal: 9, polarity: 1 }),
    P(4, { evidenceSource: 'user', kind: 'promise', promiseStatus: 'done' }),
    P(5, { provenance: 'quote', evidenceSource: 'memory', arousal: 8, polarity: 1 }),
    P(6, { evidenceSource: 'user', kind: 'taboo' }),
  ]
  const st = statsFrom({ points: pts }, NOW)
  assert.equal(st.events, 2, '共同经历数不对：' + JSON.stringify(st))
  assert.equal(st.kept, 1)
  // 源码里不再按 arousal 硬挑最亮/最扎（要挂就得走 we 证据；拿不出就删）
  const src = readFileSync(join(REPO, 'lib', 'inject.js'), 'utf8')
  assert.ok(!src.includes('最亮的一件'), '还在按 arousal 挂最亮')
  assert.ok(!src.includes('最扎的一件'), '还在按 arousal 挂最扎')
})
