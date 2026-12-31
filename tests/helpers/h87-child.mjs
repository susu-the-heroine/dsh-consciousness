/** H87 state shadow child: tools/inject under C2_STATE off/shadow/on; temp root; zero LLM/zero live. */
import { mkdirSync, writeFileSync, readFileSync, existsSync } from 'node:fs'
import { join } from 'node:path'

const Q = 'When did John start playing professionally?'
function fixture() {
  const D = (y, m, d) => new Date(y, m - 1, d, 10).getTime()
  const p = (id, title, text, extra = {}) => ({
    id, title, titleFull: title, text, kind: 'fact', era: 'dsh', imp: 0.9, src: 'n' + id, x: 0, y: 0, z: 0,
    born: D(2026, 11, 1), lastSeen: Date.now(), recallCount: 10, strength: 100, arousal: 3, polarity: 0,
    category: ['事件'], confidence: 0.9, entities: ['John'], origin: 'user', ...extra,
  })
  return [
    p(1, 'session 1', 'John: I just signed with a new team - excited for the season!', { entities: ['John', 'basketball'], speaker: 'John', born: D(2023, 5, 21), addedAt: D(2023, 5, 21) }),
    p(2, 'session 21', "John: I've been playing professionally for just under a year now. It's been a wild ride.", { entities: ['John', 'basketball'], speaker: 'John', born: D(2023, 12, 6), addedAt: D(2023, 12, 6) }),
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
  const setEnv = (mode) => {
    delete process.env.C2_STATE; delete process.env.C2_DEEP; delete process.env.C2_EVENT_CARDS
    if (mode) process.env.C2_STATE = mode
  }
  const out = { modes: {}, auditShadowCount: 0 }
  let AUDIT_FILE = ''
  try { AUDIT_FILE = (await import('../../lib/paths.js')).AUDIT_FILE || '' } catch {}
  const auditCount = () => { try { if (!AUDIT_FILE || !existsSync(AUDIT_FILE)) return 0; return readFileSync(AUDIT_FILE, 'utf8').split(/\r?\n/).filter((l) => l.includes('"k":"state-shadow"')).length } catch { return 0 } }
  if (process.env.H87_CASE === 'tools') {
    const { searchTool } = await import('../../lib/tools.js')
    const run = async () => { const r = await searchTool.executeInline({ query: Q, sea: 'main', limit: 10, review: false }); return { log: r.log || '', keys: Object.keys(r), state: r.state || null, verify: r.verify || null } }
    for (const [name, mode] of [['off', ''], ['shadow', 'shadow'], ['on', 'on']]) { setEnv(mode); out.modes[name] = await run() }
    setEnv(''); out.modes.offAgain = await run()
  } else {
    const { mountAutoInject } = await import('../../lib/inject.js')
    mountAutoInject({ on() {}, get() { return null } })
    const run = () => { try { delete globalThis.__dshStateShadowAudit } catch {}; const s = globalThis.__dshInjectBuild('test', Q) || ''; const a = globalThis.__dshStateShadowAudit || null; return { out: s, audit: a } }
    for (const [name, mode] of [['off', ''], ['shadow', 'shadow'], ['on', 'on']]) { setEnv(mode); out.modes[name] = run() }
    setEnv(''); out.modes.offAgain = run()
  }
  out.auditShadowCount = auditCount()
  console.log('__H87__' + JSON.stringify(out))
}
main().then(() => process.exit(0)).catch((e) => { console.error('H87 CHILD FAIL ' + ((e && e.stack) || e)); process.exit(1) })
