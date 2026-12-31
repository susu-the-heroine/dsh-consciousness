/**
 * 2026-12-29：规则栏不能注入已被更正/取代的旧规矩。
 * 事故：#1069「圆桌由他自己开」早被 #1089 更正，但 kind=taboo + supersededBy
 * 没被过滤，每轮【规矩·不许忘】仍挂旧句；本测锁住 superseded/merged 过滤。
 */
import './helpers/test-isolation.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { rulesBlock } from '../lib/hottext.js'

test('规则栏：superseded/merged 的旧 taboo/rule 不注入，只留现行版本', () => {
  const root = mkdtempSync(join(tmpdir(), 'fusion-rule-sup-'))
  try {
    const pts = [
      { id: 1069, title: '圆桌由他自己开，不该开就不硬凑', kind: 'taboo', supersededBy: 1089, text: '以后除非他叫开，不主动开圆桌；不许硬凑。' },
      { id: 1089, title: '圆桌由大肥鱼自己判断开、不该开就不硬凑（更正 #1069）', kind: 'taboo', supersedes: [1069], text: '这是规矩：以后由大肥鱼自己判断，不该开就不硬凑。' },
      { id: 9999, title: '旧规矩已被取代', kind: 'taboo', rule: true, supersededBy: 10000, text: '不许旧规矩' },
      { id: 10000, title: '新规矩在', kind: 'taboo', rule: true, text: '不许新规矩' },
      { id: 9998, title: '已合并的旧规矩', kind: 'taboo', rule: true, mergedInto: 10000, text: '不许已合并' },
    ]
    const blk = rulesBlock(pts, { sea: 'main', root, pinsFile: join(root, 'pins.json') })
    assert.ok(blk.includes('圆桌由大肥鱼自己判断开'), '现行规则应出现：' + blk)
    assert.ok(!blk.includes('圆桌由他自己开'), '被更正的旧规则不应出现：' + blk)
    assert.ok(blk.includes('新规矩在'), '现行显式 rule 应出现：' + blk)
    assert.ok(!blk.includes('旧规矩已被取代'), 'superseded rule 不应出现：' + blk)
    assert.ok(!blk.includes('已合并的旧规矩'), 'merged rule 不应出现：' + blk)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})
