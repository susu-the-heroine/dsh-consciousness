/**
 * 用"他下一条的反应"给自己改判
 * ==========================
 * 他说「你他妈傻逼吧哈哈」，我判成真扎 → 她委屈。
 * 但如果他下一条还乐呵呵接着聊，那就说明我判错了——这不是要他贴标签，
 * 是他自己下一步的反应就是标签。
 *
 * 规则（能解释、不玄）：
 *   上一条判"真扎" + 这一条没火气（不短、不带脏字、带笑或正常问句） → 改判"是闹"
 *   上一条判"闹"   + 这一条更重（带死亡词/更短/更脏）                 → 改判"真扎"
 * 判错的次数会存下来：错得多，下次判"真扎"就要更强的证据。
 */
import { existsSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { writeJsonAtomic } from './json-file.js'
import { dirname, join } from 'node:path'
import { HOME } from './paths.js'
import { LAUGH } from './banter.js'
import { seaOverridePath } from './sea-config.js'

const FILE = join(HOME, '.dsh', 'consciousness-banter.json')

const HOT = /傻|他妈|他吗|操|草|滚|废物|弱智|蠢|狗屎|闭嘴/
// 2026-12-04：笑声词表收口到 banter.js 那份（它更全：还认 🐶 和 ^_^）。

function fileFor(sea = null) {
  const s = String(sea == null ? '' : sea).trim()
  return s && s !== 'main' ? (seaOverridePath(s, 'banter.json') || FILE) : FILE
}
function readAll(sea = null) {
  const file = fileFor(sea)
  try {
    if (!existsSync(file)) return { mins: {}, wrong: 0, right: 0 }
    return JSON.parse(readFileSync(file, 'utf8')) || { mins: {}, wrong: 0, right: 0 }
  } catch { return { mins: {}, wrong: 0, right: 0 } }
}

function writeAll(o, sea = null) {
  try {
    const file = fileFor(sea)
    mkdirSync(dirname(file), { recursive: true })
    writeJsonAtomic(file, o)
  } catch {}
}

/** 这一条还有火气吗 */
export function stillHot(text) {
  const s = String(text || '')
  const n = [...s].length
  const laugh = LAUGH.test(s)
  const hot = HOT.test(s)
  const deadly = /去死|死吧|楼跳|找个楼|滚出去/.test(s)
  // 2026-12-04 审计：`deadly` 只被用来「压住笑」，可它自己没被当火气——
  // 「去死」既不匹配 HOT、又只有两个字，于是 stillHot 返回 false，被判成「没火气了」。
  // 要人消失的话，永远算有火。
  if (deadly) return true
  // 带笑就不算还有火
  if (laugh) return false
  // 短、带脏字、没有笑 → 还在火里
  if (hot && n <= 18) return true
  return false
}

/**
 * 拿上一条的判断 + 这一条的话，决定要不要改判。
 * @returns {{corrected:null|'banter'|'serious', why:string}}
 */
export function reconcile(prevVerdict, nextText) {
  const prev = String(prevVerdict || '')
  if (!prev) return { corrected: null, why: '' }
  const hot = stillHot(nextText)
  const laugh = LAUGH.test(String(nextText || ''))

  if (prev === 'serious' && !hot && laugh) {
    return { corrected: 'banter', why: '他下一条还带着笑，上一条不是扎' }
  }
  if (prev === 'banter' && hot) {
    return { corrected: 'serious', why: '他下一条更重，上一条不是闹' }
  }
  // 2026-11-20：头注释写的是「没火气（不短、不带脏字、带笑或正常问句）」才改判，
  // 实现里只看了「没火气」——他骂完一句，下一句平静地说个事，也会被当成玩笑。
  // 按注释补上：得带笑、带问号、或者说了不短的一段，才算翻篇。
  const _s = String(nextText || '')
  // 2026-12-04 审计：这条的条件里带了 `laugh`，可上面第 62 行已经先拦了「带笑」那种，
  // 两条分支重叠——带笑永远走上面那条，这句里的 laugh 是死的。去掉，让三条各管一段。
  if (prev === 'serious' && !hot && (laugh ? false : (/[?？]/.test(_s) || [..._s].length > 18))) {
    return { corrected: 'banter', why: '他下一条没火气、还说开了，上一条多半是嘴上损' }
  }
  return { corrected: null, why: '' }
}

/** 记一次观察：prevVerdict 是上一轮判的，nextText 是他刚发的 */
export function observe(sid, prevVerdict, nextText, sea = null) {
  const r = reconcile(prevVerdict, nextText)
  const all = readAll(sea)
  if (r.corrected) {
    all.wrong = (Number(all.wrong) || 0) + 1
  } else if (prevVerdict) {
    all.right = (Number(all.right) || 0) + 1
  }
  all.mins[String(sid)] = { prev: String(prevVerdict || ''), at: Date.now() }
  writeAll(all, sea)
  return r
}

// 2026-12-04 审计：这里原来挂着「判『真扎』要不要更硬的证据：错得多了就收紧」——**没有这个逻辑**。
// `observe()` 确实在累计 `wrong` / `right`，但**没有任何地方读它们**，所以「越错越严」这层还没做。
// 2026-12-05 他定：做。判错（他其实在闹）累计到 3 次，判「真扎」就要多一条硬证据；到 10 次更严。
// 只收紧这一处判定，不动 isInsult / 检索 / 情绪。
const SERIOUS_DEADLY = /去死|死吧|怎么不去|跳楼|楼跳|找个楼|滚出去|别再出现/
const SERIOUS_HARD = /废物|垃圾|没救|闭嘴|滚|弱智|脑残|蠢|狗屎|傻[逼屌比]/

/** 纯判据：错得越多，判「真扎」要的证据越硬。wrongCount 是累计判错次数。 */
export function seriousEnough(text, wrongCount) {
  const s = String(text || '')
  if (SERIOUS_DEADLY.test(s)) return true
  const w = Math.max(0, Number(wrongCount) || 0)
  if (w < 3) return true
  const n = [...s].length
  const hard = SERIOUS_HARD.test(s)
  if (w >= 10) return hard && n <= 10
  return hard
}

/** 读当前累计，给 inject 用。 */
export function seriousGate(text, sea = null) {
  const all = readAll(sea)
  const wrong = Number(all.wrong) || 0
  return { ok: seriousEnough(text, wrong), wrong, level: wrong >= 10 ? 2 : (wrong >= 3 ? 1 : 0) }
}

/** 这一轮判了什么，先存着——等他下一句回来对账 */
export function rememberVerdict(sid, verdict, sea = null) {
  const all = readAll(sea)
  all.pending = all.pending || {}
  all.pending[String(sid)] = { verdict: String(verdict || ''), at: Date.now() }
  writeAll(all, sea)
}

/** 取上一轮存的判断（取了就清，避免错位） */
export function takeVerdict(sid, sea = null) {
  const all = readAll(sea)
  const cur = all.pending && all.pending[String(sid)]
  if (!cur) return ''
  delete all.pending[String(sid)]
  writeAll(all, sea)
  // 2026-11-20：存着的判断没有保质期。隔了一天半、或者中间崩过一次，
  // 下一句回来还拿旧判断对账——那是拿前天的火气量今天的话。
  if (Date.now() - (Number(cur.at) || 0) > 30 * 60 * 1000) return ''
  return String(cur.verdict || '')
}
