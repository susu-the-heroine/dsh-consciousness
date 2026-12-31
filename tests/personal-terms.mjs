#!/usr/bin/env node
/** 私人词可选配置：默认中性；配置后恢复私人泛词/称呼匹配；坏配置不报错；检索侧真的按配置走。 */
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'

const dir = mkdtempSync(join(tmpdir(), 'c2-personal-terms-'))
const missing = join(dir, 'not-here.json')
process.env.C2_PERSONAL_FILE = missing
delete process.env.C2_PERSONAL_TERMS
delete process.env.C2_PERSONAL_GENERIC
delete process.env.C2_PERSONAL_NAMES

const pt = await import('../lib/personal-terms.js')
const qi = await import('../lib/query-intent.js')
const { asideFor } = await import('../lib/tools.js')

const BASE = ['识海', '识胎', 'DSH', '他', '我']
const orderQ = (name) => `排序：先改口叫${name}还是先发布别的？`

try {
  // 1) 默认：文件不存在 → 空配置，通用行为不变
  assert.deepEqual(pt.genericEntities(), BASE, '默认泛实体该只有通用词')
  assert.deepEqual(pt.nameTerms(), [], '默认没有私人称呼')
  assert.equal(qi.isOrderEventQuery(orderQ('阿明')), false, '默认不该认私人称呼去触发三事排序')
  assert.equal(
    qi.intentBoost('当面该怎么称呼他？真名还能叫吗？', { id: 1, title: '他让我叫他阿明', text: '' }).flag,
    true,
    '没配名字时也该认「叫我/叫他」这种通用称呼卡'
  )

  // 2) 配置文件：私人泛词追加到通用词上；称呼只认 names 里配的
  const cfg1 = join(dir, 'cfg1.json')
  writeFileSync(cfg1, '\uFEFF' + JSON.stringify({ genericEntities: ['阿明', '阿红'], names: ['阿明'] }), 'utf8')
  process.env.C2_PERSONAL_FILE = cfg1
  assert.deepEqual(pt.nameTerms(), ['阿明'])
  assert.deepEqual(pt.genericEntities(), [...BASE, '阿明', '阿红'])
  assert.equal(qi.isOrderEventQuery(orderQ('阿明')), true, '配置称呼后排序题该认')
  assert.equal(qi.isOrderEventQuery(orderQ('阿红')), false, '泛实体里的词不该顺带当称呼')
  assert.deepEqual(pt.personalConfig().terms, [], '没写 terms 时空，不回填成私人词')

  // 3) 称呼按字面匹配：配置里有正则特殊字符也不炸、不误配
  const cfg2 = join(dir, 'cfg2.json')
  writeFileSync(cfg2, JSON.stringify({ names: ['A+B'] }), 'utf8')
  process.env.C2_PERSONAL_FILE = cfg2
  assert.equal(
    qi.intentBoost('当面该怎么称呼他？真名还能叫吗？', { id: 1, title: '他让我叫他A+B', text: '' }).flag,
    true,
    '私人称呼里的 + 号该按字面匹配'
  )
  assert.equal(
    qi.intentBoost('当面该怎么称呼他？真名还能叫吗？', { id: 1, title: '他让我叫他AAB', text: '' }).flag,
    undefined,
    'A+B 不该被当成正则去匹配 AAB'
  )

  // 4) 环境变量：优先级高于文件；只给 TERMS 时泛词/称呼都用它，单独覆盖项只改自己
  const cfg4 = join(dir, 'cfg4.json')
  writeFileSync(cfg4, JSON.stringify({ names: ['文件里的'] }), 'utf8')
  process.env.C2_PERSONAL_FILE = cfg4
  process.env.C2_PERSONAL_TERMS = '阿明，阿红'
  assert.deepEqual(pt.genericEntities(), [...BASE, '阿明', '阿红'], 'C2_PERSONAL_TERMS 应同时供给泛词')
  assert.deepEqual(pt.nameTerms(), ['阿明', '阿红'], 'C2_PERSONAL_TERMS 应同时供给称呼')
  assert.equal(qi.isOrderEventQuery(orderQ('阿明')), true)
  process.env.C2_PERSONAL_GENERIC = '阿红'
  process.env.C2_PERSONAL_NAMES = ''
  assert.deepEqual(pt.genericEntities(), [...BASE, '阿红'])
  assert.deepEqual(pt.nameTerms(), [], '空的 C2_PERSONAL_NAMES 表示有意清空，不回退')
  delete process.env.C2_PERSONAL_TERMS
  delete process.env.C2_PERSONAL_GENERIC
  delete process.env.C2_PERSONAL_NAMES

  // 5) 坏配置 / 类型不对：当空、不抛错
  const bad = join(dir, 'bad.json')
  writeFileSync(bad, '{not json', 'utf8')
  process.env.C2_PERSONAL_FILE = bad
  assert.deepEqual(pt.genericEntities(), BASE)
  assert.deepEqual(pt.nameTerms(), [])
  const weird = join(dir, 'weird.json')
  writeFileSync(weird, JSON.stringify({ terms: '阿明, 阿红', names: 123, genericEntities: { x: 1 } }), 'utf8')
  process.env.C2_PERSONAL_FILE = weird
  assert.deepEqual(pt.nameTerms(), [])
  assert.deepEqual(pt.genericEntities(), BASE, 'genericEntities 类型不对就当空，不回退成 terms')

  // 6) 检索侧真的按配置走：asideFor 共享实体加分认不认「泛词」
  const data = {
    points: [
      { id: 1, title: '目标卡', text: '这是一条足够长的目标卡正文，用来和邻居发生关系，长度要过六十个字符才不算短命令卡。', entities: ['阿明'], born: 1 },
      { id: 2, title: '阿明相关', text: '这条也足够长，和目标是同一个实体阿明，但边权低一点，需要靠共享实体加分才会被选中，否则会被边权高的抢走，所以要写得足够长超过六十个字符。', entities: ['阿明'], born: 1 },
      { id: 3, title: '别的相关', text: '这条也足够长，和目标是另一个实体别的，边权高一点，但不共享实体，所以没有共享实体加分可用，也得写得足够长超过六十个字符才不会挨罚。', entities: ['别的'], born: 1 },
    ],
    edges: [
      { a: 1, b: 2, w: 0.1, type: 'related' },
      { a: 1, b: 3, w: 0.15, type: 'related' },
    ],
  }
  process.env.C2_PERSONAL_FILE = missing
  assert.match(asideFor(1, data, [1]), /阿明相关/, '默认不把私人词当泛实体，共享实体该加分')
  const cfg3 = join(dir, 'cfg3.json')
  writeFileSync(cfg3, JSON.stringify({ genericEntities: ['阿明'] }), 'utf8')
  process.env.C2_PERSONAL_FILE = cfg3
  assert.match(asideFor(1, data, [1]), /别的相关/, '配置成泛实体后，共享实体不该再加分')
  assert.ok(!pt.genericEntitySet().has('阿红'), '另一个配置里的词不该串进来')

  console.log('PASS 私人词可选配置：默认空、文件/环境变量注入、坏配置降级、检索侧生效')
} finally {
  try { rmSync(dir, { recursive: true, force: true }) } catch {}
}
