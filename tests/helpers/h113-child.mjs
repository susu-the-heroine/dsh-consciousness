/** H113 inject child fixture: runs mountAutoInject across C2_ANSWER_V2 modes; temp HOME only; zero LLM/zero live. */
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
    p(1, '签约', 'John: I just signed with a new team - excited for the season!', { born: D(2023, 5, 21), entities: ['John', 'signed'] }),
    p(2, '职业一年', "John: I've been playing professionally for just under a year now.", { born: D(2023, 12, 6), entities: ['John', 'professional'] }),
    p(3, '职业起点', 'John: I started playing professionally in May 2023.', { born: D(2023, 12, 20), entities: ['John', 'professional'] }),
  ]
  for (let i = 0; i < 10; i++) cards.push(p(10 + i, '日常记录' + (i + 1), '今天天气不错，出门散步，买了点水果，看了会儿文档，编号' + (i + 1) + '。', { born: D(2023, 1, 1 + i), entities: ['天气', '散步'] }))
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
  const { mountAutoInject } = await import('../../lib/inject.js')
  mountAutoInject({ on() {}, get() { return null } })
  const QD = 'When did John start playing professionally?'
  const QN = '今天天气怎么样？'
  const out = {}
  for (const [name, mode] of [['off', ''], ['shadow', 'shadow'], ['on', 'on']]) {
    delete process.env.C2_ANSWER_V2; delete process.env.C2_DEEP; delete process.env.C2_EVENT_CARDS; delete process.env.C2_STATE
    if (mode) process.env.C2_ANSWER_V2 = mode
    out[name + 'Date'] = globalThis.__dshInjectBuild('test', QD) || ''
    out[name + 'Non'] = globalThis.__dshInjectBuild('test', QN) || ''
  }
  // H118：shadow 审计落盘（temp root 下为 root/.dsh/consciousness-audit.log）
  try {
    const { existsSync, readFileSync } = await import('node:fs')
    const home = process.env.USERPROFILE || process.env.HOME || ''
    const paths = [join(root, '.dsh', 'consciousness-audit.log'), home ? join(home, '.dsh', 'consciousness-audit.log') : ''].filter(Boolean)
    out.audit = paths.flatMap((ap) => (existsSync(ap) ? readFileSync(ap, 'utf8').trim().split(/\r?\n/).filter(Boolean).map((l) => { try { return JSON.parse(l) } catch { return null } }).filter((x) => x && x.k === 'answer-v2-shadow' && x.src === 'inject') : []))
  } catch { out.audit = [] }
  console.log('__H113__' + JSON.stringify(out))
}

main().then(() => process.exit(0)).catch((e) => { console.error('H113 CHILD FAIL ' + ((e && e.stack) || e)); process.exit(1) })
