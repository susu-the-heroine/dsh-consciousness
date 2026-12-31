/**
 * 显式的缺口：你说的那件东西，我没记过
 * ==================================
 *
 * 被「配对评测」逼出来的：反例把物件换成库里没有的（那台老式打字机），
 * 以前它会因为「老周」这两个字命中，拿别人的事来答。
 *
 * 但也不能一刀切——打错一个字是手滑，不是没这件东西。
 * 所以要先有「物件名册」：
 *   - 名册只从条目标题、别名里抽（不拿正文整段滑窗，那会把句子当东西）
 *   - 问句里的物件词先查名册；查不到再看「只差一个字」
 *   - 两样都不是，才说没记过
 */

import { isWhyAsk } from './whyask.js'
import { MEASURE_CHARS, STRONG_MEASURE } from './measure.js'

// 2026-11-21：量词表原来只有十几个，「那架钢琴」「那艘船」「那棵榕树」「那座桥」「那匹老马」
// 一律抽不出物件，于是这些问题不会被判成「没记过」，照样拿不相干的事来答。补常见的。
const MEASURE = MEASURE_CHARS
// 2026-12-04（他点的头）：单字物件被「≥2 字」这条规则全滤掉了——「那艘船后来咋样了」库里没有「船」，
// 本该拒答，实测返回空（当成正常去找）。这几组量词后面跟的几乎一定是**实物件**，
// 所以只有它们放开单字（船/桥/马/琴/树/狗/车…）；其余量词仍要求 ≥2 字，免得把「那个人」当东西。
// 强量词表（为什么只放这几组，见 lib/measure.js 的注释）
const singleOK = (measure, head) => [...head].length >= 2 || (STRONG_MEASURE.includes(measure) && [...head].length === 1)

// 问句要有「问法」在后头；条目标题没有，所以用两套。
const OBJ_Q = new RegExp('(?:那|这)\\s*([' + MEASURE + '])\\s*([\\u4e00-\\u9fa5]{1,8}?)(?=后来|咋样|怎么样|怎么|如何|呢|吗|来着|哪儿|哪里|$|[，,。！？!?])', 'g')
const OBJ_T = new RegExp('(?:那|这)\\s*([' + MEASURE + '])\\s*([\\u4e00-\\u9fa5]{1,8})', 'g')

/** 物件词尾巴常粘着动词：「菜忘在车上」——切在这些字前面。 */
// 2026-12-27：「三守恒那条线又补了什么」被抽成「线又补」——副词/动词没切干净，
// 缺口闸拿这个不存在的物件把 Q250 整题拒了。补上常见副词与改动动词。
const VERB_CUT = /[了在送换修摔偷借丢扔卖买给造做弄装被坏没得着过出进上下走开掉又再还也就才先补改加放搁摆]/

// 2026-12-04：光切动词不够。实测「那座桥还记得吗」抽出来是「桥还记」，
// 拒答文案会把这串垃圾原样念给用户听；名册那边也混进「视频后来爆」「片叫什么」这种。
// 问句尾巴（后来／咋样／还记得／呢／吗…）一律切掉，名册里再滤掉不像物件的。
const TRAIL = /(后来|咋样|怎么样|怎么|如何|来着|还记得|记得|还记|当时|本身|叫什么|是哪条|现在|如今|还能|还会|还在|还挂|放在|搁在)/

function cutHead(raw) {
  const s = String(raw || '')
  let t = s
  // 2026-12-04 审计：切尾巴的顺序有讲究——**先切问句尾、再切动词**。
  // 反过来的话「那匹马现在怎么样」先被动词「在」切在「现」，得到「马现」；
  // 先按 TRAIL 切掉「现在怎么样」，剩下的「马」才对。
  const j = t.search(TRAIL)
  if (j > 0) t = t.slice(0, j)
  // 「那艘船的照片」——物件后面常跟「的…」，切在「的」前面。
  const k = t.indexOf('的')
  if (k > 0) t = t.slice(0, k)
  const i = t.search(VERB_CUT)
  if (i > 0) t = t.slice(0, i)
  return t.trim()
}

/** 名册里只留像物件的：别把「视频后来爆」这种半句话当东西 */
function plausible(name) {
  if (!name) return false
  if (name.includes('的')) return false
  if (TRAIL.test(name)) return false
  // 尾巴是动词的（「视频爆」「规矩一直」）也不像物件名
  if (/[了过爆落起上下走开掉坏]$/.test(name)) return false
  return true
}

/**
 * 从条目里抽物件名册。只认标题和别名，不认正文。
 *
 * 2026-12-04 改名：原来也叫 `buildLexicon`，和 `lib/objects.js` 里那个**同名不同实现**
 * （这个回 Set、只收标题别名；那个回 Map、标题别名正文都收、还多带一个 repairQuery 修手滑）。
 * 同名最容易在 import 时拿错——这个管「缺口闸」（问的东西库里有没有），
 * 那个管「手滑修复」。改叫 gapLexicon，别再混。
 */
export function gapLexicon(points) {
  const out = new Set()
  for (const item of Array.isArray(points) ? points : []) {
    const p = item && item.p ? item.p : item
    if (!p) continue
    for (const field of [p.title, p.alias]) {
      const t = String(field || '')
      if (!t) continue
      OBJ_T.lastIndex = 0
      let m
      while ((m = OBJ_T.exec(t))) {
        const head = cutHead(m[2])
        if (singleOK(m[1], head) && [...head].length <= 6 && plausible(head)) out.add(head)
      }
    }
  }
  return out
}

/** 从问句里挑出指名道姓的物件（同样切掉动词尾巴）。 */
export function askedObjects(query) {
  const q = String(query || '')
  const out = []
  OBJ_Q.lastIndex = 0
  let m
  while ((m = OBJ_Q.exec(q))) {
    let head = cutHead(m[2])
    // 2026-12-05：强量词后面的单字物件，「那匹马跑了没」会抽成「马跑」、「那架琴谁在弹」抽成「琴谁」。
    // 只在「头正好两个字、第二个字是常见动词/疑问词」时切回一个字；「游船」「远洋船」不受影响。
    if ([...head].length === 2 && STRONG_MEASURE.includes(String(m[1] || '').trim())
      && /[跑走飞叫唱弹游停沉塌断响亮灭转开关长病死丢谁啥]/.test(head[1])) {
      head = head[0]
    }
    if (singleOK(m[1], head) && [...head].length <= 6 && !head.includes('的')) out.push(head)
  }
  return [...new Set(out)]
}

function nearOne(a, b) {
  const x = String(a || '')
  const y = String(b || '')
  // 2026-12-05：单字物件不能按「差一个字」算近——船/桥/马/琴会被当成同一个，
  // 「那辆车呢」在海里只有「船」时就不会拒答。单字必须一模一样。
  if (x.length === 1 || y.length === 1) return x === y
  const dx = Math.abs(x.length - y.length)
  if (dx > 1) return false
  if (dx === 0) {
    let diff = 0
    for (let i = 0; i < x.length; i++) if (x[i] !== y[i]) diff++
    return diff <= 1
  }
  const short = x.length < y.length ? x : y
  const long = x.length < y.length ? y : x
  let i = 0
  let j = 0
  let skip = 0
  while (i < short.length && j < long.length) {
    if (short[i] === long[j]) { i++; j++ } else { skip++; j++; if (skip > 1) return false }
  }
  return true
}

function nearestName(head, lexicon) {
  for (const name of lexicon) if (nearOne(head, name)) return name
  return ''
}

export function gapRefusal(query, points, textOf) {
  const q = String(query || '')
  // 2026-12-04：「为什么…」问的是缘由，不是「有没有这件东西」。
  // 实测那条被拒 58 次：「他问我几点的时候我为什么答不上来」——它在问为何答不上，
  // 这层却当成「在找一个没记过的东西」。解释型问句不归这层管。C2_WHY_OPEN=0 可关。
  // 判据收在 lib/whyask.js（原来这里和 tools.js 各写一份）
  if (isWhyAsk(q)) return ''
  try {
    const objs = askedObjects(query)
    if (!objs.length) return ''
    const arr = Array.isArray(points) ? points : []
    if (!arr.length) return ''
    const lexicon = gapLexicon(arr)
    if (!lexicon.size) return ''
    const get = typeof textOf === 'function' ? textOf : null
    const allText = get ? arr.map(get).join('\n') : ''
    for (const o of objs) {
      // 2026-12-27：隐喻/泛称不是「物件」——「三守恒那条线」的「线」被当成没记过的物件，
      // 把 Q250（12-12 三守恒后来补了什么）整题拒成 hold。泛称不做缺口拒答。
      if (['线', '事', '事情', '东西', '话', '问题', '情况', '项目', '地方', '时候', '人', '方面', '部分', '这个', '那个'].includes(o)) continue
      if (lexicon.has(o)) continue
      if (allText && allText.includes(o)) continue
      // 名册里有「只差一个字」的——分两种：
      // 主人也对得上：那是手滑，照常去找，别打断。
      // 主人对不上：那不是手滑，是两样东西，反问一句，不替人改。
      const near = nearestName(o, lexicon)
      if (near) {
        const owner = q.indexOf('那') > 0 ? q.slice(0, q.indexOf('那')).replace(new RegExp('[' + MEASURE + '把]$'), '') : ''
        const sameOwner = owner && arr.some((item) => {
          const p0 = item && item.p ? item.p : item
          const t = String((p0 && p0.title) || '')
          return t.includes(near) && t.includes(owner)
        })
        if (!sameOwner) {
          return '你说的「' + o + '」，我这儿记的是「' + near + '」——问的是这个吗？\n（名字差一个字，我不敢替你改。）'
        }
        // 2026-11-20：主人也对得上＝手滑，按注释该照常去找，不该拦。
        // 原来这里没 continue，一路掉到下面那句「我没记过」——手滑也被判成没这件东西。
        continue
      }
      return '你说的「' + o + '」我没记过。\n（不是想不起来——是我这儿确实没这一件。要是你记错了说法，换个叫法再问一次。）'
    }
    return ''
  } catch {
    return ''
  }
}
