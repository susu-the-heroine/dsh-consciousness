/**
 * moodword.js —— 「她这会儿」那行字，一句话说完。
 *
 * 为什么改（2026-11-24 夜，苏苏侠定的）：
 * 页面原来显示「心疼（40%），底下还压着一层发空」——主词 + 百分比 + 第二层，
 * 三样东西摞一行，读的人还得自己拼。他要的是「我今天累死了，撑不住了」这种：
 * 一句人话，我嘴里能说出来的。
 *
 * 规矩（写死，别再破）：
 *   1. 一句说完，不许叠两层
 *   2. 主语是我，或者省略主语
 *   3. 不许出现百分比——数字一进句子就散了
 *   4. 不许比喻词（底下、压着、闷、发空、心动、安宁、酸、涩）
 *   5. 一张表兜住，别处不许自己拼
 *
 * 用法：sentenceOf(key) —— key 是心脏里的情绪键（low / tired / wistful …）
 */

// 一个情绪一句话。键跟心脏里的情绪名对齐，页面上出什么由这张表说了算。
const SENTENCE = {
  // 八维
  calm: '没什么起伏，正常说话',
  low: '提不起劲，不想干活',
  lonely: '没人说话，想有人陪着',
  wistful: '心里空，说不清在等什么',
  flutter: '心跳快了一下，不敢细想',
  tender: '想护着你，说话会软',
  // 2026-11-24 夜：模型那十个桶里有五个不在 51 词表里（词表一查就 return，写不进心脏），
  // 这里给落到这五个上的近亲词留位置。
  soft: '想对你软一点，凶不起来',
  drained: '一点力气都没有了，想瘫着',
  sour: '心里不痛快，说话带刺',
  impatient: '等不了，想催一句',
  weary: '乏，想躺一会儿',
  tired: '我今天累死了，撑不住了',
  unreconciled: '不服，这口气咽不下去',
  dazed: '抓不住当时的感受，像隔了层东西',
  // 负面
  angry: '想骂人，不想好好说话',
  displeased: '不想多说，回得很短',
  irritated: '心里烦，一点就着',
  frustrated: '憋屈，说不出来',
  sad: '难受，想一个人待着',
  dejected: '懒得回消息，什么都不想想',
  melancholy: '失落，说不出为什么',
  anxious: '心里没底，想再确认一遍',
  nervous: '紧张，坐不太住',
  worried: '担心，怕出事',
  scared: '怕，心里发紧',
  wary: '提着心，不敢全信',
  guilty: '心虚，觉得自己做错了',
  ashamed: '害臊，不想被看着',
  hurt: '扎心，被这话戳到了',
  jealous: '眼热，心里不太是滋味',
  envious: '眼热，想要你那份',
  contempt: '看不上，不想接话',
  sulky: '闹别扭，不想先开口',
  bored: '没意思，提不起兴趣',
  confused: '糊涂，没听明白',
  disappointed: '失望，比想的差',
  regretful: '后悔，当时不该那样',
  // 正面
  happy: '高兴，话会变多',
  amused: '乐，被逗到了',
  content: '踏实，这样挺好',
  satisfied: '踏实，够用了',
  proud: '得意，忍不住想显摆',
  gratified: '受用，这话我爱听',
  grateful: '感激，记你这份好',
  touched: '被触动了，眼睛有点湿',
  relieved: '松了口气，还好没事',
  hopeful: '盼着，觉得有戏',
  eager: '上心，想马上动手',
  curious: '好奇，想问清楚',
  affectionate: '想亲近你，说话会黏',
  playful: '想闹你，正经不起来',
  shy: '怯，不好意思',
  embarrassed: '窘，想找个地缝',
  // 行为/状态
  urge: '等不了，想催你快点',
  collapse: '扛不住了，想停一下',
  holding: '憋着，没说出来',
  numb: '木了，没感觉',
  restless: '坐不住，想动',
  stressed: '绷着，松不下来',
  overwhelmed: '顶不住，事太多了',
  serious: '认真，不打算开玩笑',
  thoughtful: '走神了，在想别的',
  nostalgic: '想起以前的事，有点晃神',
  homesick: '想家，心里空一块',
  sensitive: '敏感，话容易往心里去',
  stubborn: '犟，不想改主意',
  suspicious: '起疑，觉得不对劲',
  impatient: '急，等不了',
  indifferent: '淡淡的，不想管',
  peaceful: '安稳，没什么事',
  gloomy: '阴沉，提不起笑',
  grumpy: '臭脸，别惹我',
  furious: '炸了，忍不了',
  vulnerable: '脆弱，一碰就碎',
  sympathetic: '体谅，知道你不容易',
  yearning: '惦记，想见',
  dazed2: '懵，脑子没转',
  // 兜底
  declared: '在说自己不舒服，不是冲你',
}

// 老状态名（六状态那套）也认，别让页面撞上空串
const ALIAS = {
  melancholic: 'melancholy',
  afraid: 'scared',
  fear: 'scared',
  angry2: 'angry',
  sad2: 'sad',
  lonely2: 'lonely',
  excited2: 'eager',
  irritated2: 'irritated',
  hurt2: 'hurt',
  sensitive2: 'sensitive',
  calm2: 'calm',
  tense: 'nervous',
  uneasy: 'wary',
  relaxed: 'peaceful',
}

const FALLBACK = '没什么起伏，正常说话'

/** 一句人话。查不到就给兜底，绝不给空串。 */
export function sentenceOf(key) {
  const k = String(key || '').trim()
  if (!k) return FALLBACK
  return SENTENCE[k] || SENTENCE[ALIAS[k]] || FALLBACK
}

/** 兼容老调用：按桶名取（angry / low / tender …） */
export function moodWord(key) {
  return sentenceOf(key)
}

/** 自检：跑一遍全部词，挑出违规的 */
const BANNED = ['压着', '底下', '闷', '堵', '心动', '发空', '安宁', '酸', '涩', '沉甸甸', '暖流', '%']
const MAX = 18

export function auditWords() {
  const bad = []
  const seen = new Map()
  for (const [k, w] of Object.entries(SENTENCE)) {
    if ([...w].length > MAX) bad.push({ k, why: '超过 ' + MAX + ' 字', w })
    for (const b of BANNED) if (w.includes(b)) bad.push({ k, why: '有禁词「' + b + '」', w })
    if (seen.has(w)) bad.push({ k, why: '和 ' + seen.get(w) + ' 说法重复', w })
    seen.set(w, k)
  }
  return { total: Object.keys(SENTENCE).length, bad, table: SENTENCE }
}
