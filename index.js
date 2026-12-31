/**
 * dsh-consciousness —— 识海
 *
 * 干三件事：2026-11-20 逐行核对，头注释还是老黄历，按现在的实现改准。
 *   1. 注册工具 memory_add / memory_list / memory_render 等——写入早在 11-12 就搬到 Node 了，
 *      不再调 记忆海\add_memory.py，坐标、连边、去重都在 lib/ 里。
 *   2. 开一条路由 /consciousness，在 DSH 这个端口上把识海页面吐出来。
 *   3. 数据按海各一份：~/.dsh/consciousness-seas/<海名>/data.json（老版本单文件时代已过去）。
 *
 * Python 只还在两处帮忙：查词典/分词这类资产、以及可选的向量服务（本地模型在时也不起）。
 * 2026-12-04 审计：这个文件原来 import 了 `pickPython` / `run`，**两个一次没用过**（向量 12-03 收进进程内了）——
 * 调用口现在只在 `lib/routes.js`、`lib/tools.js` 里。删掉，别让人以为入口这边还留着 Python 那条路。
 */
import { execFile } from 'node:child_process'
import { createSelfUpdate } from './selfupdate.mjs'
import { appendFileSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, unlinkSync, writeFileSync } from 'node:fs'
// 2026-12-04 审计：这里原来整块导入 assets/retention.js 的 12 个函数，一个都没用到（间隔复习那套没接上）。
import {
  MOODS, MOOD_LABEL, EMO_TO_MOOD, MOOD_TONE,
  readHeart, writeHeart, tickHeart, defaultMood, applyMood, judgeEmotion,
} from './lib/mood.js'
// 2026-12-04 审计：这一块（EMOTIONS/decayMix/dominant/padOf/octantOf/say/pairOf/describe）
// 注释说 buildText 要用，实际一个都没引用——buildText 走的是 lib/mood.js 的 moodText。整块删。
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

import {
  HOME, HERE, ASSETS, HTML, SEAS_DIR,
  BACKUP_DIR, HEART_FILE, refreshActiveRoot, writeLoadError,
} from './lib/paths.js'
import { seaPath, readSea, writeSea, backupSea, readMeta, writeMeta } from './lib/store.js'
import {
  STOP_CHARS, STOP_WORDS, loadDict, segmentWords, gramsOf, SYNONYMS, expandQuery,
} from './lib/text.js'
import { audit } from './lib/log.js'
import { loadVectors, embedQuery, cosine, getIndex, expandByGraph, syncVectors } from './lib/vectors.js'
import { fmtDay, findAnalogy, buildStoryline, findSedimentCandidates, predictRhythm } from './lib/analysis.js'
import {
  KINDS, kindOf, kindCfg, forgettable, injectMode, isSingleton, isSetting,
} from './lib/kinds.js'
import { decayOf, rawDecayOf, byDecay, FADE_STAGES, stageOf, canRecallDetail } from './lib/decay.js'
import { reinforcePoint } from './lib/reinforce.js'
import { setQuality, qualityRank, qOn } from './lib/quality.js'
import { TIME_WINDOWS, parseTimeWindow, NEG_PATTERNS, parseNegations } from './lib/parse.js'
import { shouldArchive, sweepArchive, unarchive } from './lib/archive.js'
import { rawDir, rawFileFor, appendRaw, readRaw, rawStats, verifyRaw } from './lib/evidence.js'
import { lockPath, acquireWriteLock } from './lib/lock.js'
import { seaForSession, bindSession, seaOfSession } from './lib/session.js'
import { readRoles, writeRoles, roleOfSea, readLinks, writeLinks, bridgedMemories } from './lib/roles.js'
// 2026-12-04 审计：这里原来自己抄了一份 23 个工具的清单（还从四处分别 import），
// 而 `core/index.mjs` 里已经有一份一模一样的 TOOLS 表——两份迟早会差一个。
// 现在只认 core 那份，加工具只加在 core 一处。
// T-P2-12：默认全量注册给 DSH 模型（2026-12-31 苏苏侠拍板改回全量）；C2_TOOL_SURFACE=core 可收窄到 6 个高频。
import { listModelTools, modelToolSurface } from './core/index.mjs'
import { wrapToolForAudit, withAccessAudit } from './lib/access-audit.js'
import { tickOnce } from './lib/tick.js'
import { runSelfmindBackground } from './lib/thinkauto.js'
import { mountRoutes } from './lib/routes.js'
import { mountFusionPanel } from './lib/fusion-mount.js'
import { startupBootstrap } from './lib/fusion-bootstrap.js'
import { LICENSE_ID, LICENSED_TO } from './lib/license.js'
import { temperamentOf, toneFor, underToneFor } from './lib/temperament.js'
import { INJECT_TEXT, mountAutoInject } from './lib/inject.js'
import { currentCount, listSeas, listWorkspaces, listWindows, cachedInfo, ensureSamples } from './lib/seas.js'

// 2026-12-04 审计：ensureEmbedService() 这个空壳已删——它只剩一个 return false，没人调用。


// 2026-12-04 审计：这中间原来插着四段**没有一行代码**的说明——审计日志、归档、类型注册表、证据层。
// 四件事分别实现在 lib/log.js / lib/archive.js / lib/kinds.js / lib/evidence.js，上面都 import 了；
// 留在入口文件里只会让人以为入口自己还藏着一套实现。删掉，要查去那几个文件。
/* 会话绑到哪个识海：反查所有海的 _meta.json，带 30 秒缓存 */
let _seaOfSidCache = new Map()
let _seaOfSidAt = 0








/* ---------- 写锁 ----------
 * 同一个识海同时只能有一个写。
 * 风险文档：「并发读写数据库锁竞争卡死」
 * 这是进程内锁，跨进程靠 data.json.tmp + rename 的原子性。
 */
/* 跨进程写锁：靠磁盘上的 .lock 文件
 * 进程内锁管不了两个 DSH 窗口，必须落盘
 * 过期时间 60 秒——进程被杀留下的锁不会永久卡住 */



// 2026-12-04 审计：这里原来又插着五段空头注释——三档、类比、故事线、沉淀候选、预测、自动注入。
// 实现分别在 lib/tier.js、lib/analysis.js（类比/故事线/沉淀/预测）、lib/inject.js，入口上面都 import 了。
// 入口文件只该留「怎么挂」，不该留「这些功能是干什么的」——那种说明放各自的模块里。

// 只声明宿主真的有的服务。
// inject 名单 = 插件启动时向宿主索要的服务。
// 历史坑：名单里写了宿主没有的服务，Cordis 会**静默跳过整个插件**——不报错、不写日志、界面上什么都没有。
// 2026-12-04 审计发现注释和代码打架：注释说「agents / systemPrompt 已改成运行时探测」，可下面数组里两个都还在。
// 现在这版宿主确实提供这两个（插件能起来就是证据），所以代码保留；注释按实际改准——
// 要动这个名单，先确认宿主到底给不给，别照着旧注释删。
export const inject = ['tools', 'webServer', 'workspaceRegistry', 'sessions', 'sessionTitle',
                        'agents', 'systemPrompt']

/* 2026-12-28 全修：三守恒/内核默认开（未设时 C2_KERNEL=on、CONSERVATION_MODE 跟随内核），
 * 显式 off/shadow 仍可关（不覆盖用户显式值）。必须在挂工具/注入/路由之前跑。 */
function ensureConservationEnv() {
  try {
    const rawK = String(process.env.C2_KERNEL == null ? '' : process.env.C2_KERNEL).trim().toLowerCase()
    if (!rawK || !['off', 'shadow', 'on'].includes(rawK)) process.env.C2_KERNEL = 'on'
    const k = String(process.env.C2_KERNEL).toLowerCase()
    const rawC = String(process.env.CONSERVATION_MODE == null ? '' : process.env.CONSERVATION_MODE).trim().toLowerCase()
    if (!rawC || !['shadow', 'enforce'].includes(rawC)) process.env.CONSERVATION_MODE = k === 'on' ? 'enforce' : 'shadow'
  } catch {}
}

/* 治理日衰减/情绪回落：每小时轻量巡检（每海 24h 最多一次，幂等）；C2_NO_GOVERNANCE=1 关。
 * 不阻塞启动、不拦回复；错误只审计不抛。 */
function scheduleGovernanceTicker() {
  try {
    if (String(process.env.C2_NO_GOVERNANCE || '') === '1') return
    const run = async () => {
      try {
        // 可测试函数在 lib/fusion-conservation.js：runGovernanceSweep（每海 24h 幂等；C2_NO_GOVERNANCE=1 跳过）
        const C = await import('./lib/fusion-conservation.js')
        const sweep = await C.runGovernanceSweep({})
        if (sweep && sweep.ran) { try { audit('governance-tick', { ran: sweep.ran, errors: sweep.errors, seas: (sweep.seas || []).map((x) => ({ sea: x.sea, ran: x.ran, reason: x.reason })) }) } catch {} }
      } catch {}
    }
    const t = setTimeout(run, 15000)
    if (t && typeof t.unref === 'function') t.unref()
    const iv = setInterval(run, 60 * 60 * 1000)
    if (iv && typeof iv.unref === 'function') iv.unref()
  } catch {}
}

/* 体检计时器：每天存一次快照，每周出一份汇总。关掉：C2_NO_MONITOR=1 */
async function scheduleHealthMonitor() {
  try {
    if (String(process.env.C2_NO_MONITOR || '') === '1') return
    const M = await import('./lib/monitor.js')
    const S = await import('./lib/store.js')
    const V = await import('./lib/vectors.js')
    const P = await import('./lib/paths.js')
    const { readdirSync } = await import('node:fs')
    const once = async () => {
      try {
        for (const sea of readdirSync(P.SEAS_DIR)) {
          try {
            const d = S.readSea(sea)
            if (!d) continue
            const h = V.vectorHealth(sea, d)
            M.recordSnapshot(sea, h)
          } catch {}
        }
      } catch {}
    }
    setTimeout(once, 20000)
    // 2026-11-20：跟注入那边一样，定时器不 unref 会拽住进程（自测、脚本都退不出去）。
    const _t1 = setInterval(once, 3 * 3600 * 1000)
    if (_t1 && typeof _t1.unref === 'function') _t1.unref()
    const weekly = async () => {
      try {
        const last = M.weeklyReport_()
        const prev = Array.isArray(last) && last.length ? last[last.length - 1] : null
        if (prev && Date.now() - Number(prev.at || 0) < 6 * 86400000) return
        await M.weeklyReport()
      } catch {}
    }
    setTimeout(weekly, 60000)
    const _t2 = setInterval(weekly, 12 * 3600 * 1000)
    if (_t2 && typeof _t2.unref === 'function') _t2.unref()
  } catch {}
}

export function apply(ctx) {
  // 2026-12-28 全修：默认三守恒运行时开（off/shadow 显式可关）；治理 tick 后台巡检。
  ensureConservationEnv()
  scheduleGovernanceTicker()
  // 后台把向量模型预热一下：冷启动第一问实测 3.5 秒，热了 0.2 秒。
  // 不挡任何人——失败也不管，只是少省一点时间（2026-12-04）。
  if (String(process.env.C2_NO_WARM || '') !== '1') {
    setTimeout(() => {
      import('./lib/embed-onnx.js').then((m) => (m.warmup ? m.warmup() : 0)).catch(() => {})
    }, 800)
  }
  // 加载期间的错，DSH 是静默吞掉的（插件直接消失，界面上一片干净）。
  // 这里包一层，把真实的错写盘，不然永远不知道死在哪。
  try {
    return _applyInner(ctx)
  } catch (e) {
    // 2026-12-28 H5：跟 paths.HOME 走（隔离 HOME / 显式 root 后落临时根），不再直接读真实用户主目录。
    try { writeLoadError(e) } catch {}
    throw e
  }
}

function _applyInner(ctx) {
  /* 每个 ctx.effect 都单独兜住。
   * Cordis 的 effect 里 fn 一抛，整个 apply 就没了 —— 静默卸载，界面上什么都看不到。
   * 包一层，至少知道是哪个挂的、挂在哪。
   */
  let _effN = 0
  const safeEffect = (fn, tag) => {
    _effN++
    const n = _effN
    if (n <= 5) { try { audit('effect-call', { n, tag: tag || '' }) } catch {} }
    try {
      return ctx.effect(fn)
    } catch (e) {
      try { audit('effect-fail', { n, tag: tag || '', err: String((e && e.message) || e) }) } catch {}
      return () => {}
    }
  }
  // 水印：每份发出的包 ID 不同，泄露了能查到是谁传的
  try { audit('license', { id: LICENSE_ID, to: LICENSED_TO }) } catch {}
  try { audit('boot-0-webServer', { wbType: typeof ctx.webServer, hasReg: !!(ctx.webServer && ctx.webServer.register) }) } catch {}

  /* ---------- 全自动启动（2026-12-28） ----------
   * 一、autoBootstrap：老用户自动迁到新根、新用户建白板；旧根最近还在写就 deferred（下次启动再试）。
   *     只在默认新根上跑；显式 CONSCIOUSNESS_HOME / 临时 HOME 由 startupBootstrap 自己跳过。
   * 二、refreshActiveRoot：把老引擎（注入 / 写入 / 旧星图 / 检索）的活动根刷到刚决定的根；
   *     下面挂注入、工具、路由、示例、补向量全在它之后，这一轮就不会先写旧根。
   * 三、C2_FUSION_PANEL 只管面板；C2_AUTO_BOOTSTRAP=0 才关迁移（排查用）。
   */
  try {
    const _bootRep = startupBootstrap()
    const _ri = refreshActiveRoot()
    try {
      audit('boot-active-root', {
        source: _ri.source, root: _ri.root, usingNew: _ri.usingNew,
        bootstrap: _bootRep && _bootRep.mode, migrated: (_bootRep && _bootRep.migrated) || [],
        deferred: !!(_bootRep && _bootRep.deferred), notes: (_bootRep && _bootRep.notes) || [],
      })
    } catch {}
  } catch (e) {
    try { audit('boot-bootstrap-err', { err: String((e && e.message) || e).slice(0, 160) }) } catch {}
    try { refreshActiveRoot() } catch {}
  }

  /* ---------- 自动注入：每轮把「她记得什么」递进上下文 ----------
   * 走 systemPrompt.context()，不走 section()：
   *   section 拼进系统提示词，一变整段缓存全废（成本 ×20）
   *   context 追加到对话末尾，只有内容变了才追加，缓存一直命中
   * 这是 dsh-fish-memory 用两次实测换来的经验，直接照抄。
   */
  // 向量全在进程内算（lib/embed-onnx.js），不再起 Python 服务（2026-12-03 拆的）

  try {
    try {
      const keys = ctx.agents ? Object.keys(ctx.agents) : []
      const proto = ctx.agents ? Object.getOwnPropertyNames(Object.getPrototypeOf(ctx.agents) || {}) : []
      audit('inject-mount', {
        ok: true,
        hasAgents: !!ctx.agents,
        keys: keys.slice(0, 20),
        proto: proto.slice(0, 20),
        hasInterval: typeof ctx.interval,
        hasEffect: typeof ctx.effect,
      })
    } catch (e) {
      try { audit('inject-mount', { ok: true, probeErr: String(e && e.message) }) } catch {}
    }
    try { scheduleHealthMonitor() } catch {}
  mountAutoInject(ctx)
    // 2026-12-26：自动写 live 自检开关。只有 ~/.dsh/autoextract-selftest.flag 存在时跑一次，
    // 用当前进程的真实 llm 抽一条合成事实写进 autowrite-selftest 海（不碰 main），验完删 flag。
    try {
      const _sf = join(HOME, '.dsh', 'autoextract-selftest.flag')
      if (existsSync(_sf)) {
        try { unlinkSync(_sf) } catch {}
        setTimeout(async () => {
          try {
            const { runAutoExtractSelfTest } = await import('./lib/autoextract.js')
            await runAutoExtractSelfTest(ctx)
          } catch (e) {
            try { audit('auto-extract-selftest', { ok: false, err: String((e && e.message) || e).slice(0, 160) }) } catch {}
          }
        }, 3000)
      }
    } catch {}
  } catch (e) {
    try { audit('inject-mount-err', { err: String(e && e.message), stack: String(e && e.stack).slice(0, 300) }) } catch {}
  }

  // 空闲补向量：老条目一条条补太慢，开窗口后自己在后台补齐。
  // 2026-11-18 用户反馈：两百多条要一百多次搜索才追平，新条目压着老条目。
  // 这里不阻塞启动（延后 6 秒），也不无限跑（每条海给 20 秒预算）。
  try {
    if (String(process.env.C2_NO_VECTOR_BACKFILL || '') !== '1') {
      const t = setTimeout(async () => {
        try {
          const { readdirSync } = await import('node:fs')
          const { SEAS_DIR } = await import('./lib/paths.js')
          const { readSea } = await import('./lib/store.js')
          const { backfillVectors, vectorGap } = await import('./lib/vectors.js')
          let seas = []
          try {
            seas = readdirSync(SEAS_DIR, { withFileTypes: true })
              .filter((d) => d.isDirectory()).map((d) => d.name)
          } catch {}
          for (const sea of seas) {
            try {
              const data = readSea(sea)
              if (!data) continue
              const g = vectorGap(sea, data)
              if (!g.need) continue
              await backfillVectors(sea, data, { batch: 20, budgetMs: 20000 })
            } catch {}
          }
        } catch {}
      }, 6000)
      try { t.unref && t.unref() } catch {}
    }
  } catch {}

  // 注入表是启动时一次性收集的，这一行必须尽早进表
  try {
    safeEffect(() =>
      ctx.on('webserver/index-inject', (table) => {
        try {
          if (!Array.isArray(table)) return
          // 2026-11-28：挂件脚本关掉了（INJECT_TEXT 已置空），别往表里推空条目
          if (!INJECT_TEXT) return
          if (table.some((r) => r && typeof r.text === 'string' && r.text.includes('/dsh-consciousness/widget.js'))) return
          table.push({ kind: 'script', placement: 'body', text: INJECT_TEXT })
        } catch {
          /* 忽略 */
        }
      }),
    )
  } catch {
    /* 宿主没有这个事件就跳过，挂件不出现而已 */
  }

  // 2026-12-28 全自动启动：示例海不再默认装（新用户拿到白板；老用户旧根里的 sample-* 随迁移过来）。
  // 要示例：C2_INSTALL_SAMPLES=1（或在面板/旧页里另建）。必须等 autoBootstrap 跑完再装——
  // 先装的话 sample-* 会被当成“新根已有数据”，把自动迁移/建白板挡掉。
  try { audit('boot-1-before-samples', {}) } catch {}
  if (String(process.env.C2_INSTALL_SAMPLES || '') === '1') {
    try { ensureSamples() } catch {}
  }

  // 启动后把还没向量化的记忆补上（每次 20 条，补完为止）。2026-12-28 G8：每海各补各的；
  // 之前只补 main，非 main 新写的记忆一直是语义盲区。
  try {
    const _rounds = new Map()
    const _tickSea = async (sea) => {
      const r = _rounds.get(sea) || 0
      if (r >= 10) return
      const d2 = readSea(sea)
      if (!d2) return
      _rounds.set(sea, r + 1)
      const n = await syncVectors(sea, d2, 20)
      if (n > 0) {
        const t = setTimeout(() => { void _tickSea(sea) }, 2000)
        try { t.unref && t.unref() } catch {}
      }
    }
    const tick2 = async () => {
      let seas = ['main']
      try {
        const rows = listSeas()
        seas = [...new Set(['main', ...rows.map((x) => String((x && x.id) || '')).filter(Boolean)])]
      } catch {}
      const list = seas.slice(0, 24)
      for (const sea of list) { try { await _tickSea(sea) } catch {} }
      try { audit('vector-backfill-seas', { seas: list }) } catch {}
    }
    const _tb = setTimeout(() => { void tick2() }, 8000)
    try { _tb.unref && _tb.unref() } catch {}
  } catch {}

  // 自心模式的后台步进：每 20 分钟跑一格（只在 high/max 档）
  // 这是"活着"真正活着的地方——不调模型，只让数值和线索动起来。
  try {
    // 只许注册一次：插件重载时 apply 会再进一次，不挡就会叠出十几个定时器
    if (globalThis.__dshSelfmindTimer) throw new Error('already-mounted')
    globalThis.__dshSelfmindTimer = true
    let _tickBusy = false
    const _tick = () => {
      if (_tickBusy) return
      _tickBusy = true
      // 2026-12-28 G8：按海遍历（每海本海 selfmode / tickOnce(sea) / readSea+readHeart(sea) /
      // consolidate(sea)）；main 只跑一次；细节与审计在 runSelfmindBackground。
      void (async () => {
        try {
          const r = await runSelfmindBackground({ env: process.env })
          if (!r.ok) {
            for (const x of (r.results || [])) {
              if (x.tickErr || x.consErr) {
                try { audit('selfmind-tick-err', { sea: x.sea, err: String(x.tickErr || x.consErr).slice(0, 80) }) } catch {}
              }
            }
          }
          try { audit('selfmind-tick-seas', { seas: r.seas, on: (r.results || []).filter((x) => x.on).map((x) => x.sea) }) } catch {}
        } catch (e) {
          try { audit('selfmind-tick-err', { err: String((e && e.message) || e).slice(0, 80) }) } catch {}
        } finally { _tickBusy = false }
      })()
    }
    const _t1 = setTimeout(() => {
      _tick()
      // 2026-11-20：这个内层定时器没 unref——九十秒一过就又把进程钉住，前面补的那些白补。
      const _tickTimer = setInterval(_tick, 20 * 60 * 1000)
      if (_tickTimer && typeof _tickTimer.unref === 'function') _tickTimer.unref()
    }, 90 * 1000)
    try { _t1.unref && _t1.unref() } catch {}

    // 档案同步：开机 3 分钟扫一次，之后每 20 分钟一次。
    // 不扫的话，文件改了索引不知道，注入里那句「档案变了」永远不会出现。
    try {
      // 注意：这里是 ESM，不能用 require（用了会每轮抛 require is not defined，
      // 定时器照注册、同步一次都不成——2026-11-08 就这么空转了四十几分钟才被审计抓到）。
      const _syncOnce = async () => {
        try {
          const { execFile } = await import('node:child_process')
          const path = await import('node:path')
          const url = await import('node:url')
          const here = path.dirname(url.fileURLToPath(import.meta.url))
          const _script = path.join(here, 'scripts', 'sync-docs.mjs')
          // 2026-11-21：打包白名单里只收了 scripts/count.mjs，这个同步脚本没进去——
          // 装上的包每二十分钟空跑一次、每次记一条失败审计。没这个文件就干脆不跑。
          if (!existsSync(_script)) return
          await new Promise((resolve, reject) => {
            execFile(process.execPath, [_script],
              { timeout: 30000 }, (e) => (e ? reject(e) : resolve()))
          })
        } catch (e) {
          try { audit('docs-sync-throw', { err: String((e && e.message) || e).slice(0, 80) }) } catch {}
        }
      }
      _syncOnce()
      const _t2 = setInterval(_syncOnce, 20 * 60 * 1000)
      try { _t2.unref && _t2.unref() } catch {}
      try { audit('docs-sync-timer', { first: '3min' }) } catch {}
    } catch {}
    try { audit('selfmind-tick-timer', { firstSec: 90, everyMin: 20 }) } catch {}
  } catch {}

  // 开一次就查一遍链：原话有没有被改过、被删过。
  // 老行没有哈希，会算成 legacy——这是老实话，不是失败。
  try {
    const v = verifyRaw('main')
    audit('chain-verify', {
      ok: v.ok, files: v.files, lines: v.lines,
      hashed: v.hashed, legacy: v.legacy, legacyHashed: v.legacyHashed,
      forks: v.forks, linear: v.linear, problems: (v.problems || []).length,
    })
  } catch (e) {
    try { audit('chain-verify-err', { err: String((e && e.message) || e) }) } catch {}
  }
  try { audit('boot-2-after-samples', {}) } catch {}
  const off = []
  // 2026-12-04 审计：下面这段原来是 23 个**手抄的一模一样**的 IIFE——
  // 每个都是 try/catch 包一次 register、失败记一条 audit、返回空函数。缩进还越写越歪。
  // 抄 23 遍的后果：谁加一个工具，忘了 catch 就整个 apply 抛掉、插件静默消失。
  // 收成一张表 + 一个循环，加工具只加一行。
  const _surface = modelToolSurface()
  const _TOOLS = listModelTools().map((t) => [
    t.name, wrapToolForAudit(t, { via: 'tool' }), t.name === 'memory_count' ? 'boot-tool-count-fail' : null,
  ])
  for (const [name, tool, auditKey] of _TOOLS) {
    try {
      off.push(ctx.tools.register(tool))
    } catch (e) {
      try { audit(auditKey || 'boot-tool-fail', { tool: name, err: String((e && e.message) || e) }) } catch {}
      off.push(() => {})
    }
  }
  try {
    audit('boot-3-tools-ok', {
      n: off.length,
      surface: _surface.mode,
      total: _surface.total,
      registered: _surface.registered,
      missing: _surface.missing.length ? _surface.missing : undefined,
    })
  } catch {}
  try { audit('boot-4-before-routes', { hasWS: !!(ctx.webServer && ctx.webServer.register) }) } catch {}


  // T-P2-13：所有经 ctx.webServer.register 挂的路由统一包一层访问审计（谁/何时/哪个口/哪片海/状态码）。
  // 只读/轮询/静态资源由 withAccessAudit 自己筛掉；不改路由行为，审计写失败不拖垮请求。
  const _auditedWebServer = new Proxy(ctx.webServer, {
    get(t, prop) {
      if (prop === 'register') return (spec) => t.register(withAccessAudit(spec, { via: 'route' }))
      const v = t[prop]
      return typeof v === 'function' ? v.bind(t) : v
    },
  })
  const _ctxAudited = new Proxy(ctx, {
    get(t, prop) {
      if (prop === 'webServer') return _auditedWebServer
      const v = t[prop]
      return typeof v === 'function' ? v.bind(t) : v
    },
  })
  // 换成审计代理后再挂路由；保留 `mountRoutes(ctx)`/`mountFusionPanel(ctx)` 字面量（启动接线测试按源码顺序查这两个串）。
  ctx = _ctxAudited
  // 路由全部搬去 lib/routes.js 了，这里只收返回值
  for (const f of mountRoutes(ctx)) off.push(f)
  // 识海更新（0.8.0）：新面板先挂 /consciousness/home + /consciousness/panel/*（只读）；
  // 旧 /consciousness 星图保持不动，切窗时再换并加 /star。失败不影响启动。
  try {
    for (const f of mountFusionPanel(ctx)) off.push(f)
  } catch (e) {
    try { audit('fusion-panel-mount-err', { err: String((e && e.message) || e) }) } catch {}
  }

  // 开机预热：先把索引和向量建起来，第一句问别吃那一百多毫秒（2026-11-19）
  // 实测冷首问 253ms：字面 95（头一次建表）、向量 106（头一次载模型）；第二问 24ms。
  // 2026-12-28 H5：从只 warm main 改成按海遍历（每海 1 轮、最多 24 海守预算；审计带 sea）。
  try {
    if (String(process.env.C2_NO_WARM || '') !== '1') {
      const timer = setTimeout(() => {
        Promise.all([import('./lib/store.js'), import('./lib/vectors.js')])
          .then(([S, V]) => {
            let ids = ['main']
            try {
              const rows = listSeas()
              ids = [...new Set(['main', ...rows.map((x) => String((x && x.id) || '')).filter(Boolean)])]
            } catch {}
            const list = ids.slice(0, 24)
            let warmed = 0
            for (const sea of list) {
              try {
                const data = S.readSea(sea)
                if (!data || !Array.isArray(data.points)) continue
                try { V.getIndex(sea, data) } catch {}
                try { V.loadVectors(sea) } catch {}
                warmed++
                try { audit('boot-warm-sea', { sea, points: data.points.length }) } catch {}
              } catch {}
            }
            // 模型也要先跑一次，不然第一问还要等一百毫秒（2026-11-19）
            try { V.embedQuery('预热') } catch {}
            try { audit('boot-warm', { seas: warmed, total: list.length }) } catch {}
          })
          .catch(() => {})
      }, 2500)
      if (timer.unref) timer.unref()
    }
  } catch {}

  return () => {
    for (const f of off) {
      try {
        if (typeof f === 'function') f()
      } catch {
        /* 忽略 */
      }
    }
  }
}
