/**
 * 表达抑制：记忆浮上来了，也未必该说。
 *
 * 判断只看三件事，不猜：
 *   1. 这条是不是琐事（重要度和唤醒都低）
 *   2. 这会儿的氛围跟它冲不冲突（你正绷着，我偏提一件很轻的旧事）
 *   3. 刚说过没有（冷却）
 *
 * 返回 { speak, reason }，reason 一定是 trivial / clash / cooldown / ok 之一。
 * 2026-11-11 晚。
 */
import { readFileSync, writeFileSync, existsSync, mkdirSync, renameSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { HOME } from './paths.js'
import { renameRetry } from './rename-retry.js'   // Windows 上目标被占用会 EPERM
import { seaOverridePath } from './sea-config.js'

const DAY = 86400000

/* 冷却记账：说出口的时间要落盘。
 * 只放内存的话，重启就清空——同一件事开个新窗口就能再说一遍。2026-11-11。
 */
// 2026-11-20：原来只认 USERPROFILE——那是 Windows 的变量。mac/Linux 上它一空，
// 这个路径就变成相对路径，落到当前目录去；顺带读不到真正的记账，冷却等于没有。
// 跟前面几处同一个毛病，统一走 paths 里的主目录。
const SPOKEN_FILE = join(HOME, '.dsh', 'consciousness-spoken.json')

function spokenPath(sea = null) {
  const s = String(sea == null ? '' : sea).trim()
  if (s && s !== 'main') return seaOverridePath(s, 'spoken.json') || SPOKEN_FILE
  return SPOKEN_FILE
}
function loadSpoken(file = SPOKEN_FILE) {
  const m = new Map()
  try {
    if (!existsSync(file)) return m
    const raw = JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/, '')) || {}
    const cut = Date.now() - 7 * DAY
    for (const k of Object.keys(raw)) {
      const v = Number(raw[k]) || 0
      if (v > cut) m.set(k, v)
    }
  } catch {}
  return m
}

function saveSpoken(m, file = SPOKEN_FILE) {
  try {
    const o = {}
    for (const [k, v] of m) o[k] = v
    // 2026-11-20：目录不在就先建（新装机器上第一次说话，这文件是第一个落盘的，目录还没人建过）；
    // 再把「写临时再改名」补上——冷却记半截等于没记，下次开口还是同一件旧事。
    mkdirSync(dirname(file), { recursive: true })
    const tmp = file + '.tmp'
    writeFileSync(tmp, JSON.stringify(o), 'utf8')
    renameRetry(tmp, file)
  } catch {}
}

const _spoken = new Map()
function spokenFor(sea = null) {
  const key = String(sea == null ? '' : sea).trim() || 'main'
  let m = _spoken.get(key)
  if (!m) { m = loadSpoken(spokenPath(key === 'main' ? null : key)); _spoken.set(key, m) }
  return m
}

/** 归一化到 0~1 */
const n01 = (v, max = 1) => Math.max(0, Math.min(1, (Number(v) || 0) / max))

/**
 * @param {object} mem   记忆
 * @param {object} mood  { polarity, arousal } 当前氛围
 * @param {object} opt   { now, cooldownMin, trivialImp, trivialArousal, clashGap }
 */
export function shouldSpeak(mem, mood, opt = {}) {
  const spoken = spokenFor(opt && opt.sea)
  const now = opt.now || Date.now()
  const cooldownMs = (opt.cooldownMin == null ? 45 : opt.cooldownMin) * 60000
  const trivialImp = opt.trivialImp == null ? 0.35 : opt.trivialImp
  const trivialArousal = opt.trivialArousal == null ? 3 : opt.trivialArousal
  const clashGap = opt.clashGap == null ? 0.75 : opt.clashGap

  if (!mem) return { speak: false, reason: 'trivial' }

  const key = String(mem.id == null ? mem.title : mem.id)
  const last = spoken.get(key) || 0
  if (now - last < cooldownMs) return { speak: false, reason: 'cooldown' }

  const imp = n01(mem.imp)
  const ar = Number(mem.arousal) || 0

  // 相对判据：候选池里最弱的那批按住。
  // 为什么改：原来用绝对线（重要度 <0.35 且唤醒 <3）才算琐事，可真实记忆里
  // 几乎不存在这么低的——于是这道闸从来没合上过（实测 72 次主动想起，0 次按住）。
  // 人的抑制不是"低于某条线就不说"，是"这几个里面，弱的先让位"。
  const poolSize = Number(opt.poolSize) || 0
  const rank = Number(opt.rank) || 0
  const weakCut = opt.weakCut == null ? 0.3 : opt.weakCut   // 池子里最弱的 30%
  if (poolSize >= 4 && rank > 0) {
    const strength = (imp * 0.6 + n01(ar, 10) * 0.4)
    const poolAvg = Number(opt.poolAvg)
    if (Number.isFinite(poolAvg) && strength < poolAvg * (1 - weakCut) && rank > poolSize * (1 - weakCut)) {
      return { speak: false, reason: 'trivial' }
    }
  }

  // 绝对兜底：真的两样都低，那确实是琐事
  if (imp < trivialImp && ar < trivialArousal) return { speak: false, reason: 'trivial' }

  // 氛围冲突：极性相反、而且都够强，就别硬提
  const mp = Number(mem.polarity) || 0
  const ap = Number(mood && mood.polarity) || 0
  const moodA = n01((mood && mood.arousal) || 0, 10)
  const memA = n01(ar, 10)
  if (mp * ap < 0 && Math.abs(mp) > 0.4 && Math.abs(ap) > 0.4 && (memA + moodA) / 2 > 0.5) {
    return { speak: false, reason: 'clash' }
  }
  return { speak: true, reason: 'ok' }
}

/**
 * T-P1-10 产品侧补丁（2026-12-31）：主动想起先问「这条值不值得提」。
 *
 * 实海 2026-12-31 的 5 张 activeMentionAt 里，#481「建好了」、#492「可以」、
 * #469「没崩 我说你今天干的这些事」都是 imp=0.5、arousal≈0 的旧工作回执，
 * 却能被 7 日冷却放上屏；#82（core/imp=1）、#939（imp=0.85）才是该冒的。
 * 这里只做一条保守闸：重要度 ≥0.6、core、promise、open 才允许主动提；
 * 低价值卡不靠标题关键词猜内容，直接按重要度拦；`C2_MENTION_WORTH=0` 可回退。
 */
export function mentionWorth(mem, opt = {}) {
  if (!mem || typeof mem !== 'object') return { ok: false, reason: 'empty' }
  const title = String(mem.title || '').trim()
  const text = String(mem.text || '').trim()
  if (!title && !text) return { ok: false, reason: 'empty' }
  const imp = Number(mem.imp) || 0
  const core = mem.core === true || mem.layer === 'core'
  const open = mem.open === true || mem.status === 'open' || (mem.kind === 'promise' && mem.promiseStatus !== 'done')
  if (core || open || mem.kind === 'promise' || imp >= (opt.minImp == null ? 0.6 : opt.minImp)) {
    return { ok: true, reason: 'ok' }
  }
  const generic = /^(可以|好了|建好了|没崩|行|嗯|收到|知道了|没事|好|是的|对|哈哈)[。.!！,，…\s]*$/
  if (generic.test(title) || title.length <= 4 || text.length < 24) return { ok: false, reason: 'low-info' }
  return { ok: false, reason: 'low-imp' }
}

/** 说出口了，记一笔冷却 */
export function markSpoken(mem, now = Date.now(), sea = null) {
  if (!mem) return
  const spoken = spokenFor(sea)
  spoken.set(String(mem.id == null ? mem.title : mem.id), now)
  saveSpoken(spoken, spokenPath(sea))
}

// 2026-12-04 审计：文件尾原来挂着「给一组候选过一遍（带理由）」和「调试用：看看现在存了什么」——
// **两个函数都没有，也没人调**。调用方（inject）是自己循环调 `shouldSpeak` 的，所以不缺功能，删说明。
// 真要调试，`spoken` 就在模块里：加一行 `export const _spoken = spoken` 就能看，别单开一个函数。
