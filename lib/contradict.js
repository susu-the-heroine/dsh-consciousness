/**
 * 冲突判定：一句话和旧话打架，得标出来
 * ==================================
 * 现在的冲突只认"事实键"（he.weight 这种）。日常事没键——
 * 「我不吃辣」和「我昨天吃了爆辣火锅」两条都留着，谁也不提谁。
 * 将来问"他吃辣吗"，翻出两条自相矛盾的。
 *
 * 这层的原则：
 *   1. **只标，不改、不删**。两条都留着，等他自己说清哪条算。
 *   2. 宁可漏，不可乱标。乱标会让"冲突"两个字贬值。
 *   3. 判据简单到能解释：同一件事的关键字重了，一条是否定、一条不是。
 */
import { splitAssertions, looksLikeCodeOrDoc, MAX_ASSERTIONS } from './assertions.js'

/** 太常见的字，不参与"是不是同一件事" */
const STOP = new Set(
  ('的了是我你他她它在有和就不都很也这那个么啊吧呢嘛呗一上下里外中把被给对让还再又才只没别吧吗嘛哦'
    // 虚词也算噪声：「不能吃辣」「不太能吃辣」「吃不了辣」其实是同一件事
    + '能会太想该要需长得着过起去来说做搞弄').split(''),
)

/**
 * 太泛的动词和虚词：它们不能当"这两句在说同一件事"的证据。
 * 起因：实测误报——「自检闭环」那条新记忆被标成跟五条旧记忆"说反话"，
 * 共同字只有"说/我/不"这种，满篇都是，等于谁都能撞上。
 * 但"吃、喝、抽、辣、烟、酒"这类不能排除，它们才是真正指向同一件事的字。
 */
const GENERIC = new Set('说做看想会能给让去来要得着过起下上出进拿打到成开用打发弄搞叫问答觉知道是我你他她它了的不没别'.split(''))

/** 否定词
 * 2026-12-04：把「别」去掉了。它当「别的/别处」解的时候是**别的意思**，不是否定——
 * 实测「别的地方挺好的」对「这个地方挺好」被判成「一条否定一条肯定」，共同字还挺多，直接乱标。
 * 这条层的规矩是「宁可漏，不可乱标」，所以宁可漏掉「别吃辣」这一种祈使否定。
 */
const NEG = /不|没|甭|从不|从来|再也|并不/

/** 取内容字（去掉标点、数字、停用字） */
export function contentChars(text) {
  const s = String(text || '').replace(/[^\u4e00-\u9fa5]/g, '')
  const out = new Set()
  for (const ch of s) {
    if (STOP.has(ch)) continue
    out.add(ch)
  }
  return out
}

export function hasNegation(text) {
  return NEG.test(String(text || ''))
}

/**
 * 两条记忆是不是在说同一件事、但结论相反。
 * 返回 { conflict, shared: [...], why }
 */
export function contradicts(a, b) {
  const A = contentChars(a)
  const B = contentChars(b)
  const shared = []
  for (const ch of A) if (B.has(ch) && !GENERIC.has(ch)) shared.push(ch)
  if (shared.length < 2) return { conflict: false, shared, why: '共同内容字不够（泛字不算）' }

  const na = hasNegation(a)
  const nb = hasNegation(b)
  if (na === nb) return { conflict: false, shared, why: '否定一侧相同' }

  // 两条都太长时，主题容易被扯散，只在共同字占比够高时才判
  const ratio = shared.length / Math.min(A.size, B.size)
  // 门槛 0.28：实测「我不吃辣，一点辣都受不了」vs「我昨天吃了爆辣火锅，辣得直冒汗」
  // 共同字只有「吃辣」，占比 0.33——按 0.34 会漏。0.28 能收进来，负例测试仍然全过。
  if (ratio < 0.28) return { conflict: false, shared, why: '共同字占比低（' + ratio.toFixed(2) + '）' }

  return {
    conflict: true,
    shared,
    why: '同一件事，一条否定一条肯定（共同字：' + shared.join('') + '）',
  }
}

/* ============================================================
 * v2：字段 + 话题 + 同义 + 时间
 *
 * v1 的教训（2026-12-26 在真库只读抽样 30 对，30 对全是无关长文本）：
 *   单字重合 + 整篇只要有一个「不」就判反话，长卡片必然乱标。
 * v2 的原则还是那句：宁可漏，不可乱标。
 *   1. 先看 factKey 和 born：同一个键 + 数值/极性变了，才是真更新；
 *   2. 没键时，只在短句里认「同一个具体话题」；
 *   3. 否定要落在话题附近，不是整篇随便找一个「不」；
 *   4. 主语不同（我 / 他 / 我朋友）不标；
 *   5. 只是「准备 / 打算」还没落地，不标；
 *   6. 长文本、宽泛话题（识海、项目）不单独当证据。
 * ============================================================ */

const V2_NEG = /不|没|无|未|甭|从不|从未|再也不|不再|并不|没有/
const V2_CHANGE = /戒|辞|退|停|放弃|取消|作废|删|拉黑|离开|搬|换|改|转|撤/
const V2_PLAN = /准备|打算|计划|想要|想|考虑|以后|下周|明天|将来|回头/
const V2_DONE = /了|已经|不再|取消|作废|戒掉|停|搬|换回|改成|改拍|删了|清了/
const V2_POS_IDIOMS = /无辣不欢|不吐|不错|不少|不差|不赖|不讨厌|不反感|不排斥|不拒绝|不反对|不是不|没有不|并非不/g
const V2_ACTION = /吃|喝|抽|吸|养|玩|用|学|去|来|买|卖|做|录|拍|剪|打|练|加|戒|停|改|换|搬|辞|取消|作废|清|保留|送|沾|发|进|写|开|点|骑|跑|游|尝|碰|刷|看|听|说|叫|当|住|穿|加班|通宵|飞|出差|熬夜/
const V2_ACTION_NOISE = /发芽|发现|发生|发达|发货|发火|发愁|发票|好吃|好喝|好看|好玩|打折|打听|打算|打开|打扮|打印|打造|打扰|听说|说明|说法|开玩笑|开车|开门|看病|看门/g
// 断言级专用：只是「看见/遇到/路过」话题，不等于自己做了这件事，别当改口。
const V2_OBSERVE = /看见|看到|遇见|遇到|碰见|碰到|路过|听说|听见|梦见|想到|发现有/
const V2_LONG = 120

function _clip(s, n = 40) {
  const a = [...String(s || '').replace(/\s+/g, ' ').trim()]
  return a.length > n ? a.slice(0, n).join('') + '…' : a.join('')
}

const V2_TOPICS = [
  { key: 'spicy', words: ['辣', '麻辣', '爆辣', '火锅', '小米辣', '川菜', '吃辣'] },
  { key: 'smoke', words: ['抽烟', '吸烟', '烟', '戒烟', '徽商', '香烟', '电子烟', '烟灰缸', '抽了', '抽一根', '抽两根', '抽几根'] },
  { key: 'alcohol', words: ['喝酒', '饮酒', '白酒', '啤酒', '红酒', '酒', '戒酒', '滴酒不沾'] },
  { key: 'coffee', words: ['咖啡', '美式', '拿铁', '瑞幸', '星巴克'] },
  { key: 'milktea', words: ['奶茶'] },
  { key: 'sweets', words: ['甜食', '蛋糕', '甜品', '巧克力', '糖果'] },
  { key: 'cilantro', words: ['香菜'] },
  { key: 'cat', words: ['猫', '猫粮'] },
  { key: 'dog', words: ['狗', '狗粮'] },
  { key: 'running', words: ['跑步', '晨跑', '夜跑', '五公里', '跑完'] },
  { key: 'study', words: ['学车', '驾校', '练车', '科目二', '科目三'] },
  { key: 'gmod', words: ['gmod', '四段素材', '录素材', '素材'] },
  { key: 'video', words: ['短视频', '视频', '抖音', '剪片', '剪辑', '拍片', '做号', '停更', '剪了'] },
  { key: 'job', words: ['国家电网', '电网', '上班', '工作', '辞职', '全职', '铁饭碗', '就业'] },
  { key: 'overtime', words: ['加班', '通宵', '熬夜'] },
  { key: 'game', words: ['游戏', '打游戏'] },
  { key: 'name', words: ['名字', '真名', '改名', '名叫', '称呼', '昵称', '大名'] },
  { key: 'voice', words: ['声音', '声库', 'tts', '配音', 'rvc', 'indextts', '变声'] },
  { key: 'cdisk', words: ['c盘'] },
  { key: 'travel', words: ['北京', '上海', '广州', '深圳', '杭州', '成都', '重庆', '西安', '南京', '武汉', '长沙', '青岛', '天津', '苏州', '厦门', '出差', '旅游', '行程', '机票', '高铁'] },
  { key: 'wechat', words: ['微信'] },
  { key: 'seafood', words: ['海鲜', '生蚝', '大虾', '螃蟹', '虾', '蟹'] },
  { key: 'fish', words: ['养鱼', '鱼缸', '金鱼', '锦鲤'] },
  { key: 'swim', words: ['游泳', '泳池', '泳镜', '泳帽'] },
  { key: 'memory', words: ['记忆', '原话', '摘要', '证据', '识海'], broad: true },
  { key: 'project', words: ['项目', '产品', '应用'], broad: true },
  { key: 'plugin', words: ['插件', 'dsh', 'mcp'], broad: true },
]
const V2_TOPIC_BY_KEY = new Map(V2_TOPICS.map((t) => [t.key, t]))

function _normText(s) {
  return String(s || '').toLowerCase().replace(/\s+/g, ' ')
}

function _fullText(p) {
  return String(p.title || '') + (p.title ? '。' : '') + String(p.text || '')
}

function _stripPosIdioms(s) {
  return String(s || '').replace(V2_POS_IDIOMS, '')
}

function _allIndexes(hay, needle) {
  const out = []
  if (!needle) return out
  let i = 0
  while ((i = hay.indexOf(needle, i)) >= 0) {
    out.push(i)
    i += needle.length
  }
  return out
}

function _topicHits(text) {
  const s = _normText(text)
  const hits = new Map()
  for (const rule of V2_TOPICS) {
    for (const w of rule.words) {
      for (const at of _allIndexes(s, w)) {
        if (!hits.has(rule.key)) hits.set(rule.key, [])
        hits.get(rule.key).push({ at, end: at + w.length, word: w })
      }
    }
  }
  return { s, hits }
}

function _subjectBefore(text, at) {
  const win = text.slice(Math.max(0, at - 12), at)
  const third = ['我朋友', '我的朋友', '朋友', '同事', '邻居', '孩子', '我哥', '我爸', '我妈', '别人', '人家', '对方', '他', '她']
  for (const x of third) if (win.includes(x)) return 'third'
  if (/我们|咱们|我/.test(win)) return 'first'
  if (/你/.test(win)) return 'second'
  return 'none'
}

function _polarityAt(text, m) {
  const w = _stripPosIdioms(text.slice(Math.max(0, m.at - 12), Math.min(text.length, m.end + 12)))
  return V2_NEG.test(w) || V2_CHANGE.test(w) ? 'neg' : 'pos'
}

function _polarityWhole(text) {
  const w = _stripPosIdioms(text)
  return V2_NEG.test(w) || V2_CHANGE.test(w) ? 'neg' : 'pos'
}

function _hasActionNear(text, mentions) {
  for (const m of mentions) {
    const w = _stripPosIdioms(text.slice(Math.max(0, m.at - 10), Math.min(text.length, m.end + 10)))
      .replace(V2_ACTION_NOISE, '')
    if (V2_ACTION.test(w)) return true
  }
  return false
}

function _topicPolarity(text, mentions) {
  const ps = new Set(mentions.map((m) => _polarityAt(text, m)))
  if (ps.size > 1) return 'mixed'
  return ps.has('neg') ? 'neg' : 'pos'
}

function _subjectSet(text, mentions) {
  const out = new Set()
  for (const m of mentions) {
    const s = _subjectBefore(text, m.at)
    if (s !== 'none') out.add(s)
  }
  return out
}

function _subjectsCompatible(textA, mentionsA, textB, mentionsB) {
  const a = _subjectSet(textA, mentionsA)
  const b = _subjectSet(textB, mentionsB)
  if (a.size && b.size && ![...a].some((x) => b.has(x))) return false
  return true
}

function _entities(p) {
  if (!Array.isArray(p.entities)) return []
  return [...new Set(p.entities.map((x) => String(x || '').trim()).filter(Boolean))]
}

function _numbersOf(text) {
  return (String(text || '').match(/\d+(?:\.\d+)*/g) || []).slice().sort()
}

function _isPlanOnly(text) {
  const s = _stripPosIdioms(text)
  return V2_PLAN.test(s) && !V2_DONE.test(s)
}

function _prep(p) {
  if (typeof p === 'string') {
    return { id: 0, title: '', text: p, full: p, factKey: null, entities: [], born: 0 }
  }
  const o = p || {}
  const full = _fullText(o)
  return {
    id: Number(o.id) || 0,
    title: String(o.title || ''),
    text: String(o.text || ''),
    full,
    factKey: String(o.factKey || '').trim() || null,
    entities: _entities(o),
    born: Number(o.born) || 0,
  }
}

const _none = (why) => ({ conflict: false, strong: false, kind: 'none', why })

/**
 * 新版改口判定。参数顺序按调用习惯传「新、旧」；若两边都有 born，
 * 以 born 大的为「新」，这样不依赖调用方顺序。
 */
export function conflictBetween(a, b) {
  let A = _prep(a)
  let B = _prep(b)
  let newer = A
  let older = B
  if (A.born && B.born && B.born > A.born) { newer = B; older = A }
  else if (A.born && B.born && A.born < B.born) { newer = A; older = B }

  // 1. 同一个 factKey：数值变了或极性变了，才算旧值被盖过。
  if (newer.factKey && older.factKey) {
    if (newer.factKey !== older.factKey) return _none('factKey 不同，不当同一件事')
    const nNums = _numbersOf(newer.full)
    const oNums = _numbersOf(older.full)
    const numDiff = JSON.stringify(nNums) !== JSON.stringify(oNums)
    const polN = _polarityWhole(newer.full)
    const polO = _polarityWhole(older.full)
    if (newer.full.trim() === older.full.trim()) return _none('同 factKey，原文相同')
    if (numDiff || polN !== polO) {
      return {
        conflict: true,
        strong: true,
        kind: 'factKey',
        why: '同 factKey（' + newer.factKey + '）：'
          + (numDiff ? '数值变了' : '')
          + (numDiff && polN !== polO ? '，' : '')
          + (polN !== polO ? '一条否定/变更、一条肯定' : ''),
      }
    }
    return _none('同 factKey，但数值和极性都没变')
  }

  // 2. 长文本：拆成句子级断言再比；短文本直接比。
  //    2026-12-26：以前长文本直接放过，只认 factKey；真库 904/961 张卡是多句卡，
  //    等于改口判定几乎只作用在短卡上。现在按断言比，命中哪句就带哪句出来。
  if (newer.full.length > V2_LONG || older.full.length > V2_LONG) {
    // 只用正文断言，不把标题当一句——标题常是话题词（「吃辣和出差」），
    // 拿它去撞旧话会把改口归到标题上，匹配句就看不出来了。
    const nRaw = splitAssertions(newer.text || newer.full)
    const oRaw = splitAssertions(older.text || older.full)
    if (nRaw.length > MAX_ASSERTIONS || oRaw.length > MAX_ASSERTIONS) {
      return _none('长文本拆出来断言太多（文档/日志/长贴），不按断言判')
    }
    const nList = nRaw.filter((a) => !looksLikeCodeOrDoc(a.text)).slice(0, 8)
    const oList = oRaw.filter((a) => !looksLikeCodeOrDoc(a.text)).slice(0, 8)
    for (const n of nList) {
      if (n.text.length > V2_LONG) continue
      for (const o of oList) {
        if (o.text.length > V2_LONG) continue
        const r = _compareShort(
          { ...newer, full: n.text, text: n.text },
          { ...older, full: o.text, text: o.text },
          { assertion: true },
        )
        if (r.conflict) {
          return {
            ...r,
            kind: 'assertion',
            why: '断言级：' + r.why + '（新：' + _clip(n.text) + '；旧：' + _clip(o.text) + '）',
            matched: { newer: n.text, older: o.text },
          }
        }
      }
    }
    return _none('长文本按断言也没找到同一话题上的相反表述')
  }

  return _compareShort(newer, older)
}

/** 短文本/单句断言的比较主体。调用方已经处理 factKey 和长文本分拆。 */
function _compareShort(newer, older, opts = {}) {

  // 3. 新说法只是「准备/打算」还没落地，不标。
  if (_isPlanOnly(newer.full)) return _none('新说法只是打算，还没落地')

  const sharedEnt = newer.entities.filter((e) => older.entities.includes(e))
  // 两边都明确带实体、且完全没有交集：说的是不同对象，不当同一件事。
  if (newer.entities.length && older.entities.length && !sharedEnt.length) {
    return _none('两边实体没有交集')
  }

  const oldT = _topicHits(older.full)
  const newT = _topicHits(newer.full)
  const sharedTopics = [...oldT.hits.keys()].filter((k) => newT.hits.has(k))

  // 4. 同一个具体话题：否定要落在话题附近，不是整篇随便一个「不」。
  //    实体只当辅助：两边实体明确、且完全没有交集时第 3 步已经挡掉了；
  //    只有共同实体、没有共同话题时不再单独判（真库里「大魔王」「识海」这种
  //    高频实体一撞就误报，2026-12-26 只读审计抓到 6 对，全是这种）。
  for (const key of sharedTopics) {
    const rule = V2_TOPIC_BY_KEY.get(key)
    if (!rule || rule.broad) continue
    const oM = oldT.hits.get(key)
    const nM = newT.hits.get(key)
    const oPol = _topicPolarity(older.full, oM)
    const nPol = _topicPolarity(newer.full, nM)
    if (oPol === 'mixed' || nPol === 'mixed') continue
    if (oPol === nPol) continue
    if (!_subjectsCompatible(older.full, oM, newer.full, nM)) continue
    if (!_hasActionNear(newer.full, nM)) continue
    if (opts.assertion && V2_OBSERVE.test(newer.full)) continue
    return {
      conflict: true,
      strong: true,
      kind: 'topic',
      why: '同一话题（' + key + '）' + (sharedEnt.length ? ' · 共同实体 ' + sharedEnt.slice(0, 3).join('、') : '')
        + '；一条否定/变更、一条肯定',
    }
  }

  return _none('没找到同一个话题上的相反表述')
}
