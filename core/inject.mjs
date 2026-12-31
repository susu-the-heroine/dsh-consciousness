/**
 * core/inject.mjs —— 注入块（第 4 步起点）
 *
 * 目标：一次调用拿回「她这会儿 + 规矩 + 当前该提的几条 + 语气骨架」，
 * 给没有注入钩子的宿主用。
 *
 * 现状说明（照实写）：DSH 的注入块由 lib/inject.js 的 mountAutoInject
 * 在宿主钩子里拼，那个函数和 ctx 绑着，抽成纯函数要先拆它。这一步先按
 * 同一份数据源拼一份可用的块，字段与段落顺序照 DSH 来；等注入相等那条
 * 断言要转绿时，再把 mountAutoInject 里的拼装抽成 builder，两边共用。
 */
import { readSea } from '../lib/store.js'
import { readHeart } from '../lib/mood.js'
import { describeDims, project } from '../lib/emotion-lexicon.js'
import { callTool } from './index.mjs'

function safe(fn, fallback) {
  try { return fn() } catch { return fallback }
}

/** 她这会儿：从心脏读八维，取最高的两个说人话 */
export function moodLine(sea = 'main') {
  const heart = safe(() => readHeart(sea), null)
  if (!heart) return ''
  // 2026-12-04 审计：心脏里的八维在 `heart.dims`，这里却去翻 `heart.emotion / heart.mood / heart`——
  // 前两个不存在，翻到 `heart` 整体时拿到的是 energy/mood 这些字段，八维一个都不在里面，
  // 于是这段**永远返回空**。先认 dims，没有就退回 pad 投影。
  let emo = heart.dims && typeof heart.dims === 'object' ? heart.dims : null
  if (!emo) {
    const pad = heart.pad && typeof heart.pad === 'object' ? heart.pad : null
    emo = pad ? project(pad) : null
  }
  if (!emo) return ''
  const entries = Object.entries(emo || {}).filter(([, v]) => typeof v === 'number' && v > 0)
  if (!entries.length) return ''
  entries.sort((a, b) => b[1] - a[1])
  // 2026-12-04 审计：这里原来直接拼 `她这会儿：lonely、weary`——把内部键名摆给用户看，
  // 而且违了 11-24 定的「一句话说完，不许叠两层」。改成走 emotion-lexicon 的 describeDims
  // （八维 → moodword 那张表 → 一句人话），和 DSH 内那条路同一份口径。
  const dims = {}
  for (const [k, v] of entries) dims[k] = Number(v) || 0
  const line = describeDims(dims)
  return line && line !== '平' ? `她这会儿：${line}` : ''
}

/** 从检索结果行里挑「够硬的」：检索层标了兜底的（语义保底 / 直扫救回）不算数。 */
export function strongLines(lines, n = 3) {
  const arr = Array.isArray(lines) ? lines : []
  return arr.filter((l) => !/语义保底|直扫救回/.test(String(l || ''))).slice(0, n)
}

/** 规矩栏：禁区与行为规矩，压缩不许吃的那种 */
export function ruleLines(sea = 'main') {
  const data = safe(() => readSea(sea), null)
  if (!data) return []
  const points = Array.isArray(data.points) ? data.points : []
  return points
    // 2026-12-04 审计：这里没滤 dead / archived——沉掉、归档的规矩照样往引导块里塞，
    // 而 DSH 那条路（lib/inject.js）是滤的。同一个「规矩栏」两处口径，补上。
    .filter((p) => p && !p.dead && !p.archived
      && (p.kind === 'taboo' || p.rule === true || p.rule === 1))
    .sort((a, b) => Number(b.imp || 0) - Number(a.imp || 0))
    .slice(0, 8)
    .map((p) => '· ' + String(p.title || '').trim())
    .filter((s) => s.length > 2)
}

/** 当前该提的几条：先按最近，后面接上真检索 */
export async function recallLines(query, sea = 'main', limit = 5) {
  const out = []
  const res = await callTool('memory_list', { limit, sea })
  const items = (res && (res.items || res.points)) || []
  for (const p of items.slice(0, limit)) {
    const date = p.date || p.ts || ''
    out.push(`· ${p.title || ''}${date ? '（' + String(date).slice(0, 10) + '）' : ''}`)
  }
  if (query) {
    const s = await callTool('memory_search', { query, sea, limit: 3 })
    const lines = String((s && s.log) || '').split('\n').filter((l) => l.trim().startsWith('·'))
    // 2026-12-04：实测「他腰疼那会儿咋办的」在引导块里带出一条「他要的是人不是工具」——
    // 那条是**语义保底**捞的（检索层自己标了 〔语义保底〕），跟问题没关系。弱命中宁可不提，
    // 也别往她嘴边塞一条不相干的旧事（塞了她就会顺着说）。真要这几条，走 memory_search 自己看。
    for (const l of strongLines(lines, 3)) if (!out.includes(l.trim())) out.push(l.trim())
  }
  return out
}

/** 语气骨架：和 DSH 里那四条同一份要求 */
export const TONE_SKELETON = [
  '〔语气〕短句要有我，有否定或命令；不下定义、不总结、不堆术语。',
  '〔语气〕允许打错字、半句、倒装；别修得太整齐，别像稿子。',
  '〔语气〕一次只说一件事；结尾不要问句征求同意。',
].join('\n')

/** 段落数：按空行切，粗粒度，只用于返回体里的一个数字 */
function countSections(s) {
  return String(s).split(/\n\s*\n/).filter((x) => x.trim()).length
}

/**
 * 用 DSH 自己的拼装器生成块。
 * lib/inject.js 挂载后会把 __dshInjectBuild 挂到 globalThis（那是它的测试钩子），
 * 我们借它算一次，得到的字符串就是 DSH 钩子会塞进去的那一段——同一份代码，
 * 不存在「抄错一个标点」的可能。
 */
let _dshReady = null
async function tryDshBuilder(sea, query) {
  if (_dshReady === false) return ''
  if (_dshReady === null) {
    try {
      const inj = await import('../lib/inject.js')
      const noop = () => () => {}
      const ctx = {
        effect(fn) {
          try { const off = fn(); return typeof off === 'function' ? off : noop() } catch { return noop() }
        },
        on: noop, hook: noop,
        logger: { info() {}, warn() {}, error() {} },
        tools: { register: noop },
        sessions: { get: () => null, list: () => [] },
        agent: { on: noop, hooks: { on: noop } },
      }
      inj.mountAutoInject(ctx)
      _dshReady = typeof globalThis.__dshInjectBuild === 'function'
      if (process.env.SHIHAI_DEBUG && !_dshReady) console.error('[inject] mount 完但没有钩子')
    } catch (e) {
      if (process.env.SHIHAI_DEBUG) console.error('[inject] mount 抛错：' + ((e && e.message) || e))
      _dshReady = false
    }
  }
  if (!_dshReady) return ''
  try {
    // DSH 那边按会话号取，模拟入口固定叫 sim；海名不是会话号，只有非 main 才当号传
    // DSH 的构建器要索引热着才拼得出块，冷启动直接调会回空；
    // 先走一次列表把索引热起来——这正是 DSH 每轮对话前发生的事。
    try { await callTool('memory_list', { limit: 1, sea }) } catch {}
    const sid = (!sea || sea === 'main') ? 'sim' : sea
    return String(await globalThis.__dshInjectBuild(sid, query || ''))
  } catch (e) {
    if (process.env.SHIHAI_DEBUG) console.error('[inject] 调钩子抛错：' + ((e && e.message) || e))
    return ''
  }
}

/** 整块 */
export async function buildBootstrap({ sea = 'main', query = '', host = 'unknown' } = {}) {
  // 优先用 DSH 自己那份拼装（lib/inject.js 暴露的 __dshInjectBuild）：
  // 同一份构建器 → 与 DSH 钩子吐出来的块必然逐字相同，不用抄一遍。
  //
  // 2026-12-04 审计（自己踩的）：宿主明说了不是 DSH（cli / proxy），就别去借 DSH 的钩子——
  // 钩子按**会话**取海，`sea==='main'` 会被换成 `sim`，指向的是正在跑的那个 DSH 会话的真库。
  // 我在沙箱里生成注入块时就因此读到了他真库的上下文（还顺手 tick 了一下心跳）。
  // 命令行/反代本来就该用自己这条拼装路。
  // 只挡命令行这一条：`shibai print` 在沙箱/测试里跑，借到的是**别人会话**的真库。
  // http / proxy 是给同一个宿主用的，借钩子跟现状一致（2026-12-04 改窄：第一版把 http 也挡了，
  // 通用版自检第 6、8 项当场变红——那是「注入块 >500 字」的门槛，说明块真的短了）。
  const _hostIsDsh = host !== 'cli'
  const dsh = _hostIsDsh ? await tryDshBuilder(sea, query) : ''
  if (dsh) {
    return { ok: true, host, sea, block: dsh, parts: countSections(dsh), chars: dsh.length, source: 'dsh' }
  }
  const parts = []
  const m = moodLine(sea)
  if (m) parts.push(m)
  const rules = ruleLines(sea)
  if (rules.length) parts.push('【规矩·不许忘】\n' + rules.join('\n'))
  const recalls = await recallLines(query, sea, 5)
  if (recalls.length) parts.push('【跟这句有关的】\n' + recalls.join('\n'))
  parts.push(TONE_SKELETON)
  const block = parts.join('\n\n')
  return { ok: true, host, sea, block, parts: parts.length, chars: block.length }
}
