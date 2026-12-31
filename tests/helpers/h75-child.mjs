/** H75 deep-mode child fixture: runs inject or tools across C2_DEEP modes; zero LLM/zero live. */
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const Q = '为什么林舟和苏苏侠一起做茶具？'
function fixture() {
  const D = (y, m, d) => new Date(y, m - 1, d, 10).getTime()
  const p = (id, title, text, extra = {}) => ({
    id, title, titleFull: title, text, kind: 'fact', era: 'dsh', imp: 0.9, src: 'n' + id, x: 0, y: 0, z: 0,
    born: D(2026, 11, 1), lastSeen: Date.now(), recallCount: 10, strength: 100, arousal: 3, polarity: 0,
    category: ['事件'], confidence: 0.9, entities: [], ...extra,
  })
  return [
    p(1, '林舟和苏苏侠做茶具', '林舟和苏苏侠一起做茶具，还一起去了景德镇。', { born: D(2026, 11, 1), entities: ['林舟', '苏苏侠', '茶具'] }),
    p(2, '林舟喜欢喝茶', '林舟喜欢喝乌龙茶。', { born: D(2026, 10, 20), entities: ['林舟', '乌龙茶'] }),
    p(3, '景德镇之行', '那次去景德镇，苏苏侠买了瓷土，林舟画了杯子。', { born: D(2026, 11, 2), entities: ['苏苏侠', '林舟', '景德镇', '瓷土'] }),
    ...Array.from({ length: 9 }, (_, i) => p(10 + i, '日常记录' + (i + 1), '今天天气不错，出门散步，买了点水果，看了会儿文档，编号' + (i + 1) + '。', { born: D(2026, 9, 1 + i), entities: ['天气', '散步'] })),
    p(13, '杯子与瓷土', '苏苏侠买了瓷土，林舟画了杯子，那趟景德镇带回来的。', { born: D(2026, 11, 2), entities: ['苏苏侠', '林舟', '景德镇', '瓷土'] }),
  ]
}

async function main() {
  const root = process.env.CONSCIOUSNESS_HOME
  const sea = join(root, 'seas', 'main')
  mkdirSync(join(sea, 'raw'), { recursive: true })
  mkdirSync(join(root, 'identity'), { recursive: true })
  writeFileSync(join(sea, 'data.json'), JSON.stringify({ schema: 1, points: fixture(), edges: [] }), 'utf8')
  writeFileSync(join(root, 'identity', 'identity.json'), JSON.stringify({ name: '大肥鱼', tone: { address: '苏苏侠' } }), 'utf8')
  writeFileSync(join(root, 'pins.json'), '{"pins":[]}')
  const out = {}
  const modes = [['off', '', {}], ['shadow', 'shadow', {}], ['on', 'on', {}], ['budget', 'on', { C2_DEEP_BUDGET_TOK: '1' }]]
  const setDeep = (mode, extra = {}) => {
    if (!mode) delete process.env.C2_DEEP; else process.env.C2_DEEP = mode
    delete process.env.C2_DEEP_BUDGET_TOK; delete process.env.C2_DEEP_ORDER
    Object.assign(process.env, extra)
  }
  if (process.env.H75_CASE === 'tools') {
    const { searchTool } = await import('../../lib/tools.js')
    for (const [name, mode, extra] of modes) {
      setDeep(mode, extra)
      const r = await searchTool.executeInline({ query: Q, sea: 'main', limit: 10, review: false })
      out[name] = { keys: Object.keys(r), log: r.log || '', deep: r.deep || null }
    }
  } else {
    const { mountAutoInject } = await import('../../lib/inject.js')
    mountAutoInject({ on() {}, get() { return null } })
    for (const [name, mode, extra] of modes) {
      setDeep(mode, extra)
      out[name] = globalThis.__dshInjectBuild('test', Q) || ''
    }
  }
  console.log('__H75__' + JSON.stringify(out))
}

main().then(() => process.exit(0)).catch((e) => { console.error('H75 CHILD FAIL ' + ((e && e.stack) || e)); process.exit(1) })
