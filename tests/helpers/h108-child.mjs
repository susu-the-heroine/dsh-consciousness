/** H108 answer-v2 child fixture: runs memory_search tool across C2_ANSWER_V2 modes; temp HOME only; zero LLM/zero live. */
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

function fixture() {
  const D = (y, m, d) => new Date(y, m - 1, d, 10).getTime()
  const p = (id, title, text, extra = {}) => ({
    id, title, titleFull: title, text, kind: 'fact', era: 'dsh', imp: 0.9, src: 'n' + id, x: 0, y: 0, z: 0,
    born: D(2023, 6, 1), lastSeen: Date.now(), recallCount: 10, strength: 100, arousal: 3, polarity: 0,
    category: ['事件'], confidence: 0.9, entities: [], ...extra,
  })
  const cards = [
    p(1, '狗标签', 'Audrey: So I got these new collars and tags for my dogs - so cute!', { born: D(2023, 3, 27), entities: ['Audrey', 'dogs', 'collars', 'tags'] }),
    p(12, 'Toby 来了', 'Andrew: So much has changed since last time we talked - meet Toby, my puppy.', { born: D(2023, 7, 11), entities: ['Andrew', 'Toby'] }),
    p(28, '去公园', "Andrew: We're gonna take Scout, Toby, and Buddy to a nearby park.", { born: D(2023, 11, 22), entities: ['Andrew', 'Scout', 'Toby', 'Buddy'] }),
    p(21, '签约', 'John: I just signed with a new team - excited for the season!', { born: D(2023, 5, 21), entities: ['John', 'signed'] }),
    p(22, '职业一年', "John: I've been playing professionally for just under a year now.", { born: D(2023, 12, 6), entities: ['John', 'professional'] }),
  ]
  for (let i = 0; i < 8; i++) cards.push(p(30 + i, '日常记录' + (i + 1), '今天天气不错，出门散步，买了点水果，看了会儿文档，编号' + (i + 1) + '。', { born: D(2023, 1, 1 + i), entities: ['天气', '散步'] }))
  cards.push(p(40, '遛狗', 'Audrey: We meet other dog owners in the park every weekend and have a doggie playdate.', { born: D(2023, 4, 4), entities: ['Audrey', 'dogs', 'park'] }))
  return cards
}

async function main() {
  const root = process.env.CONSCIOUSNESS_HOME
  const sea = join(root, 'seas', 'main')
  mkdirSync(join(sea, 'raw'), { recursive: true })
  mkdirSync(join(root, 'identity'), { recursive: true })
  writeFileSync(join(sea, 'data.json'), JSON.stringify({ schema: 1, points: fixture(), edges: [] }), 'utf8')
  writeFileSync(join(root, 'identity', 'identity.json'), JSON.stringify({ name: '大肥鱼', tone: { address: '苏苏侠' } }), 'utf8')
  writeFileSync(join(root, 'pins.json'), '{"pins":[]}')
  const { searchTool } = await import('../../lib/tools.js')
  const out = {}
  const cases = {
    off: { q: "What are the names of Andrew's dogs?", probes: ['Scout', 'Toby', 'Buddy', 'dog names', 'named'] },
    offNoProbes: { q: "What are the names of Andrew's dogs?" },
    shadow: { q: "What are the names of Andrew's dogs?", probes: ['Scout', 'Toby', 'Buddy', 'dog names', 'named'] },
    on: { q: "What are the names of Andrew's dogs?", probes: ['Scout', 'Toby', 'Buddy', 'dog names', 'named'] },
    onDate: { q: 'When did John start playing professionally?', probes: ['signed', 'professional', 'started'] },
    onNoProbes: { q: 'When did John start playing professionally?' },
  }
  const modes = { off: '', offNoProbes: '', shadow: 'shadow', on: 'on', onDate: 'on', onNoProbes: 'on' }
  for (const [name, c] of Object.entries(cases)) {
    delete process.env.C2_ANSWER_V2; delete process.env.C2_DEEP; delete process.env.C2_EVENT_CARDS; delete process.env.C2_STATE
    if (modes[name]) process.env.C2_ANSWER_V2 = modes[name]
    const r = await searchTool.executeInline({ query: c.q, sea: 'main', limit: 10, review: false, ...(c.probes ? { probes: c.probes } : {}) })
    out[name] = { keys: Object.keys(r), log: r.log || '', answer_v2: r.answer_v2 || null }
  }
  try {
    const { existsSync, readFileSync } = await import('node:fs')
    const home = process.env.USERPROFILE || process.env.HOME || ''
    const paths = [join(root, '.dsh', 'consciousness-audit.log'), home ? join(home, '.dsh', 'consciousness-audit.log') : ''].filter(Boolean)
    out.audit = paths.flatMap((ap) => (existsSync(ap) ? readFileSync(ap, 'utf8').trim().split(/\r?\n/).filter(Boolean).map((l) => { try { return JSON.parse(l) } catch { return null } }).filter((x) => x && x.k === 'answer-v2-shadow' && x.src === 'tool') : []))
  } catch { out.audit = [] }
  console.log('__H108__' + JSON.stringify(out))
}

main().then(() => process.exit(0)).catch((e) => { console.error('H108 CHILD FAIL ' + ((e && e.stack) || e)); process.exit(1) })
