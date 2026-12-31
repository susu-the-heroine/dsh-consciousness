/** H76 event-card child fixture: runs inject/tools in off/shadow/on/budget + conflict query; zero LLM/zero live. */
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const Q = '林舟养过几只猫？'
const CQ = '林舟住哪？'
function fixture() {
  const D = (y, m, d) => new Date(y, m - 1, d, 10).getTime()
  const p = (id, title, text, extra = {}) => ({
    id, title, titleFull: title, text, kind: 'fact', era: 'dsh', imp: 0.9, src: 'n' + id, x: 0, y: 0, z: 0,
    born: D(2026, 11, 1), lastSeen: Date.now(), recallCount: 10, strength: 100, arousal: 3, polarity: 0,
    category: ['事件'], confidence: 0.9, entities: ['林舟'], origin: 'user', ...extra,
  })
  return [
    p(1, '林舟养猫', '林舟一共养过 3 只猫：团子、煤球、年糕。', { entities: ['林舟', '猫'] }),
    p(2, '林舟住址', '林舟以前住济南，现在住青岛。', { entities: ['林舟', '济南', '青岛'] }),
    p(3, '林舟工作', '林舟在收容所当志愿者，具体职业没提。', { entities: ['林舟'] }),
    ...Array.from({ length: 9 }, (_, i) => p(10 + i, '日常' + i, '今天天气不错，出门散步，买了点水果，编号' + i + '。', { entities: ['天气'] })),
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
  const setEnv = (name, extra = {}) => {
    delete process.env.C2_EVENT_CARDS; delete process.env.C2_EVENT_CARDS_MAX_TOKENS; delete process.env.C2_DEEP
    if (name) process.env.C2_EVENT_CARDS = name
    Object.assign(process.env, extra)
  }
  const modes = [['off', '', {}], ['shadow', 'shadow', {}], ['on', 'on', {}], ['budget', 'on', { C2_EVENT_CARDS_MAX_TOKENS: '1' }]]
  const out = { modes: {}, conflict: {} }
  if (process.env.H76_CASE === 'tools') {
    const { searchTool } = await import('../../lib/tools.js')
    const run = async (q) => {
      const r = await searchTool.executeInline({ query: q, sea: 'main', limit: 10, review: false })
      return { log: r.log || '', ev: r.event_cards || null }
    }
    for (const [name, mode, extra] of modes) { setEnv(mode, extra); out.modes[name] = await run(Q) }
    setEnv(''); out.conflict.off = await run(CQ)
    setEnv('on'); out.conflict.on = await run(CQ)
    setEnv('shadow'); out.conflict.shadow = await run(CQ)
  } else {
    const { mountAutoInject } = await import('../../lib/inject.js')
    mountAutoInject({ on() {}, get() { return null } })
    const run = (q) => globalThis.__dshInjectBuild('test', q) || ''
    for (const [name, mode, extra] of modes) { setEnv(mode, extra); out.modes[name] = { log: run(Q), ev: null } }
    setEnv(''); out.conflict.off = { log: run(CQ), ev: null }
    setEnv('on'); out.conflict.on = { log: run(CQ), ev: null }
    setEnv('shadow'); out.conflict.shadow = { log: run(CQ), ev: null }
  }
  console.log('__H76__' + JSON.stringify(out))
}

main().then(() => process.exit(0)).catch((e) => { console.error('H76 CHILD FAIL ' + ((e && e.stack) || e)); process.exit(1) })
