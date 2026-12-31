/**
 * 调参口 · tuning
 * ==============
 *
 * 排位那几个数字（向量门槛、标题加权、实体加权、同义词桥）不放死在代码里。
 * 读 ~/.dsh/consciousness-tuning.json，文件改了就生效，不用重启。
 *
 * 为什么要这么干：改一次数要重启一次、量一次要重启一次，一天重启十来回。
 * 参数放进文件，改文件立刻能量下一组数。
 *
 * 默认值 = 当前线上行为，文件不存在时就是它。
 */
import { existsSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { HOME } from './paths.js'
import { seaOverridePath, readSeaOverride } from './sea-config.js'

const FILE = join(HOME, '.dsh', 'consciousness-tuning.json')

export const DEFAULTS = {
  vecMin: 0.4,      // 向量纳入门槛
  // 字面分的常见度加权：1 开、0 关。开着重惩罚角色名这种到处都在的词。
  textIdf: 1,
  // 字面路的总系数：1 是现状，压到 0 就等于只用向量（实测纯向量在前三/头名都更好）。
  textW: 1,
  // 下面四个以前只写在代码里当兜底，DEFAULTS 里没有——调参文件看见的谱子跟实际不一样。
  // 2026-11-14 夜对齐：值照抄代码里的兜底，行为不变，只是让配置文件能看见它们。
  minScore: 0,
  relSlots: 3,
  relatedLift: 0,
  recallGapMin: 12,
  dupMin: 0.86,     // 写完跟旧记忆多像算"同一件事"（0-1）。别人的库密度不同，这个该能调
  titleBoost: 3,    // 标题字命中一次加多少
  entBoost: 5,      // 实体名出现在问句里加多少
  synonym: {},      // 同义词桥：{"死": ["葬礼","消失"]}
  // 2026-11-19 夜（P03）：下面四个原来散在检索逻辑里，一起搬进来，值一字不改。
  confHigh: 0.8,    // 置信度「高把握」下沿（头名相对分）
  confMid: 0.4,     // 「一般」下沿；再低就只算沾边
  valueWin: 24,     // 值闸窗口：问一个值，只在主体词前后这么多字里找
  gatePool: 40,     // 形状闸/实体闸看多少条候选
  // 2026-11-19 夜（P66/P67）：下面四个也是写死的，一起搬进来
  weakCov: 0.2,     // 弱信号：问句实词覆盖率低于它，就说「对得不准」
  weakHit: 60,      // 弱信号：头名命中分低于它，也算弱
  divMax: 3,        // 同一主题最多留几条（多样性）
  divTh: 0.6,       // 多相似算「同一主题」
  // 2026-11-20 夜：问「最新/现在/最高」这类时，近期条目加权多少
  freshBoost: 0.25,
  freshDays: 7,     // 以一周为尺度：越近越接近满额
  // 2026-11-22 凌晨：回看那条闭环原来写死「连着两次才提醒」，中间会漏。
  // 现在两次都进配置：多少分算有腔、连着几次触发重说。
  replyBadScore: 0.35,
  retryStreak: 1,
  // 2026-11-22：短句分（shortvoice）校准结果不行——他自己的短句 100 条里 82 条落在 0.18 以下，
  // 这时它已经不是"不像她"，是"这条尺子不认她"。默认关掉，留着开关做实验。
  shortBadOn: 0,
  // 2026-11-22：风格采集默认关。第一版把海写卡死过一次（raw 171MB 全读 + 逐条重写 241MB 海）。
  // 想开：consciousness-tuning.json 里写 {"styleOn": 1}。
  styleOn: 0,
  // 2026-12-27 圆桌 P0 #2：人格/风格/情绪注入默认关（产品默认只给记忆 + 规矩）。
  // 你个人 live 要保留自己的风格：在 consciousness-tuning.json 写 {"voiceOn":1}，
  // 或走 ~/.dsh/consciousness-extend.json 的 promptFile 扩展；产品包不硬编码私人提示。
  voiceOn: 0,
  shortBadScore: 0.18,
}

const _cache = new Map()

function applyTuning(base, j) {
  const merged = { ...base }
  if (j && typeof j === 'object') {
    for (const [k, v] of Object.entries(j)) {
      if (!(k in DEFAULTS)) continue
      if (typeof DEFAULTS[k] === 'number') {
        const n = Number(v)
        if (Number.isFinite(n)) merged[k] = n
      } else {
        merged[k] = v
      }
    }
  }
  return merged
}

/** 读一份 tuning 文件（剥 BOM；数字键只收有限数）。缓存按路径+mtime。 */
function readTuningFile(file) {
  try {
    if (!existsSync(file)) return null
    const mt = statSync(file).mtimeMs
    const hit = _cache.get(file)
    if (hit && hit.mt === mt) return hit.merged
    // 2026-12-04 审计（要紧）：这里原来不剥 BOM。Windows 上用记事本 / PowerShell 改这个文件，
    // 存出来就是带 BOM 的 UTF-8 → `JSON.parse` 直接抛 → 被下面那个 catch 吞掉 → **整份配置被当成没有**，
    // 人改了参数以为生效，其实一直在跑默认值，还不报错。全仓别的配置读进来都剥，就这里漏了。
    const j = JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/, ''))
    const merged = applyTuning(DEFAULTS, j)
    _cache.set(file, { mt, merged })
    return merged
  } catch {
    return null
  }
}

/**
 * 当前 tuning：默认全局 consciousness-tuning.json；非 main 海可在
 * seas/<sea>/state/tuning.json 覆盖（只覆盖写了的键）；没覆盖回全局；坏文件回 DEFAULTS。
 * 2026-12-28 全修 C2：每海可覆盖、默认 main 回退、旧全局兼容。
 */
export function tuning(sea = null) {
  const s = String(sea == null ? '' : sea).trim()
  try {
    const global = readTuningFile(FILE) || DEFAULTS
    if (s && s !== 'main') {
      const overPath = seaOverridePath(s, 'tuning.json')
      const over = overPath ? readTuningFile(overPath) : null
      if (over) return applyTuning(global, over)
    }
    return global
  } catch {
    return DEFAULTS
  }
}

/** 把问句的词按同义词桥扩一圈：返回额外要参与匹配的词 */
export function expandTerms(query, sea = null) {
  const t = tuning(sea)
  const out = []
  const syn = t.synonym && typeof t.synonym === 'object' ? t.synonym : {}
  for (const [k, arr] of Object.entries(syn)) {
    if (!k || !query.includes(k)) continue
    for (const v of (Array.isArray(arr) ? arr : [])) {
      const w = String(v || '').trim()
      if (w) out.push(w)
    }
  }
  return out
}
