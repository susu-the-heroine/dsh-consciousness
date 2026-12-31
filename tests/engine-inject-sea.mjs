#!/usr/bin/env node
/**
 * 旧引擎按海 · 整条注入链端到端（双窗口 → 双海 → 注入文本各归各海）
 * =====================================================================
 * 2026-12-28：设 CONSCIOUSNESS_HOME=新根 后，旧引擎按海读新根：
 *   - lib/paths.js    SEAS_DIR → 新根/seas
 *   - lib/session.js  窗口绑定表 → 新根/state/bindings.json
 *   - lib/inject.js   858 行 seaForSession(sid) → 这个窗口的海
 *                     1621 行 _hisName(seaOfSession(sid)) 读 seas/<海>/identity/identity.json
 *                     1668 行 selfForInject(sea) 读 seas/<海>/identity/self.jsonl
 *
 * 前面的 tests/engine-sea.mjs 只单测了 绑定→海 / 称呼 / 自述 这几个函数；
 * 这里补整条注入构建：真跑 mountAutoInject，挂两个假窗口，再走两条路取注入文本：
 *   A. 宿主注册的 systemPrompt.context().text()（线上钩子实际走的路）
 *   B. globalThis.__dshInjectBuild(sid, q)（注入内部 buildText 入口）
 * 断言 xiaoming 窗口只出现「小明 / 我是小明 / xiaoming 的记忆」，
 *      xiaohong 窗口只出现「小红 / 我是小红 / xiaohong 的记忆」，两边互不串，
 *      也不回落新根 identity/（main 的 大肥鱼 / 苏苏侠）。
 *
 * 注意（调用点的门，本次实测钉死）：
 *   - 1621 行在 voiceOn=1 门后；
 *   - 1668 行在 voiceOn=1 且 styleOn=1 门后（还要过 style-breaker 的 200ms 熔断）。
 *   live 默认 voiceOn=0 时这两处都不执行。本测试在临时 HOME 写
 *   consciousness-tuning.json {voiceOn:1, styleOn:1} 才走到这两个读胎点。
 *
 * 隔离（硬）：
 *   父进程在系统临时目录建临时 HOME + 新根；子进程先断言 homedir() 就是临时 HOME、
 *   新根在临时 HOME 里，才 import lib。不读 live、不写 live、不改数据根、不改 lib。
 *
 * 用法：node tests/engine-inject-sea.mjs
 */
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir, homedir } from 'node:os'
import { join, resolve, relative, isAbsolute, dirname } from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const self = fileURLToPath(import.meta.url)
const CHILD_FLAG = 'ENGINE_INJECT_SEA_CHILD'
const HOME_ENV = 'ENGINE_INJECT_SEA_HOME'
const QUERY = '今天怎么样？'

function card(id, title, text, extra = {}) {
  const now = Date.now()
  return {
    id, title, titleFull: title, text,
    kind: 'fact', tag: '〔实〕', era: 'dsh', layer: 'core', imp: 0.8, src: 'fixture',
    x: 0, y: 0, z: 0,
    born: now - 2 * 86400000, lastSeen: now - 3600000,
    recallCount: 0, strength: 45, arousal: 2, polarity: 0,
    category: ['生活'], evidenceRef: null, confidence: 0.9,
    ...extra,
  }
}

function writeSea(dir, point) {
  const { mkdirSync, writeFileSync } = nodeFs
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, 'data.json'), JSON.stringify({
    version: 1,
    points: [point],
    edges: [],
    stats: { points: 1, edges: 0, kinds: { fact: 1 } },
  }), 'utf8')
}

let nodeFs = null

async function child() {
  nodeFs = await import('node:fs')
  const { mkdirSync, writeFileSync, existsSync, readFileSync } = nodeFs
  const home = process.env[HOME_ENV]
  const root = process.env.CONSCIOUSNESS_HOME

  // ---- 先断言隔离，再 import lib（任何写盘都只能落在临时目录） ----
  assert.ok(home && resolve(home) === resolve(homedir()), 'homedir() 没落到临时 HOME：' + homedir())
  assert.ok(root && resolve(root) !== resolve(home), 'CONSCIOUSNESS_HOME 必须是临时 HOME 下的新根')
  const relRoot = relative(resolve(home), resolve(root))
  assert.ok(relRoot && !relRoot.startsWith('..') && !isAbsolute(relRoot), '新根不在临时 HOME 里：' + root)

  // ---- 临时 HOME：只放 tuning；故意不放 consciousness-user.json，称呼串了就会露「他」 ----
  const dsh = join(home, '.dsh')
  mkdirSync(dsh, { recursive: true })
  writeFileSync(join(dsh, 'consciousness-tuning.json'), JSON.stringify({ voiceOn: 1, styleOn: 1 }), 'utf8')

  // ---- 新根：main 胎（用来证明绑定窗口不回落 identity/）+ 两海胎 + 两海记忆 + 绑定表 ----
  mkdirSync(join(root, 'identity'), { recursive: true })
  mkdirSync(join(root, 'state'), { recursive: true })
  writeFileSync(join(root, 'identity', 'identity.json'), JSON.stringify({
    version: 2, name: '大肥鱼', tone: { address: '苏苏侠' },
  }), 'utf8')
  writeFileSync(join(root, 'identity', 'self.jsonl'),
    JSON.stringify({ id: 'm1', text: '我是大肥鱼', selfAt: new Date().toISOString() }) + '\n', 'utf8')

  const xmDir = join(root, 'seas', 'xiaoming')
  const xhDir = join(root, 'seas', 'xiaohong')
  for (const [dir, name, selfText] of [
    [xmDir, '小明', '我是小明'],
    [xhDir, '小红', '我是小红'],
  ]) {
    mkdirSync(join(dir, 'identity'), { recursive: true })
    writeFileSync(join(dir, 'identity', 'identity.json'),
      JSON.stringify({ version: 1, name, tone: { address: name } }), 'utf8')
    writeFileSync(join(dir, 'identity', 'self.jsonl'),
      JSON.stringify({ id: name + '-self', text: selfText, selfAt: new Date().toISOString() }) + '\n', 'utf8')
  }
  // 两海各一条核心记忆，标题不带上名字：这样文本里出现「小明/小红」只能来自胎文件，不是记忆冒充的
  writeSea(xmDir, card(1, '早上必喝豆浆', '他每天早上都要喝一杯热豆浆。'))
  writeSea(xhDir, card(1, '午后必喝奶茶', '他下午三点总要一杯少糖奶茶。'))
  writeFileSync(join(root, 'state', 'bindings.json'), JSON.stringify({
    v: 1,
    bySid: {
      'w-xm': { sea: 'xiaoming', at: Date.now() },
      'w-xh': { sea: 'xiaohong', at: Date.now() },
    },
  }), 'utf8')

  // ---- 挂两个假窗口：每个窗口有独立 agent.ctx + systemPrompt.context() ----
  const { mountAutoInject } = await import('../lib/inject.js')
  const makeWindow = (sid) => {
    const contexts = []
    const agent = {
      session: { header: { id: sid }, snapshotEvents: () => [] },
      ctx: {
        on() { return () => {} },
        get(name) {
          if (name === 'systemPrompt') {
            return {
              context(def) {
                contexts.push(def)
                return () => {}
              },
            }
          }
          return null
        },
      },
    }
    return { sid, agent, contexts }
  }
  const windows = [makeWindow('w-xm'), makeWindow('w-xh')]
  const ctx = {
    get(name) {
      if (name === 'agents') return { list: () => windows.map((w) => w.agent) }
      return null
    },
    on() { return () => {} },
  }
  mountAutoInject(ctx)
  // 等热措辞异步加载完，避免两条路的规则块半途换版（与身份/自述无关，只为输出稳定）
  await new Promise((r) => setTimeout(r, 300))

  let n = 0
  const ok = (cond, msg) => { n++; assert.ok(cond, msg) }
  ok(typeof globalThis.__dshInjectBuild === 'function', 'mountAutoInject 没挂上 __dshInjectBuild')
  ok(windows[0].contexts.length === 1, 'w-xm 没注册到 systemPrompt context：' + windows[0].contexts.length)
  ok(windows[1].contexts.length === 1, 'w-xh 没注册到 systemPrompt context：' + windows[1].contexts.length)

  const timings = {}
  const hookOut = {}
  for (const w of windows) {
    const t0 = Date.now()
    hookOut[w.sid] = String(w.contexts[0].text() || '')
    timings['hook:' + w.sid] = Date.now() - t0
  }
  const directOut = {}
  for (const w of windows) {
    const t0 = Date.now()
    directOut[w.sid] = String(globalThis.__dshInjectBuild(w.sid, QUERY) || '')
    timings['build:' + w.sid] = Date.now() - t0
  }

  const checkMode = (mode, outs) => {
    const xm = outs['w-xm']
    const xh = outs['w-xh']
    ok(xm.length >= 80, `${mode}: w-xm 注入文本太短/为空（${xm.length} 字）`)
    ok(xh.length >= 80, `${mode}: w-xh 注入文本太短/为空（${xh.length} 字）`)
    // 称呼：_hisName(seaOfSession(sid)) → 各自海的 identity.json
    ok(xm.includes('这四条是小明说话的样子'), `${mode}: w-xm 的称呼没读到 xiaoming 胎（小明）`)
    ok(xh.includes('这四条是小红说话的样子'), `${mode}: w-xh 的称呼没读到 xiaohong 胎（小红）`)
    // 自述：selfForInject(sea) → 各自海的 identity/self.jsonl
    ok(xm.includes('你现在是这样：我是小明'), `${mode}: w-xm 的自述没读到 xiaoming 的 self.jsonl`)
    ok(xh.includes('你现在是这样：我是小红'), `${mode}: w-xh 的自述没读到 xiaohong 的 self.jsonl`)
    // 记忆本身也必须各归各海
    ok(xm.includes('早上必喝豆浆'), `${mode}: w-xm 注入里没有 xiaoming 的核心记忆`)
    ok(xh.includes('午后必喝奶茶'), `${mode}: w-xh 注入里没有 xiaohong 的核心记忆`)
    ok(!xm.includes('午后必喝奶茶'), `${mode}: w-xm 串进了 xiaohong 的记忆`)
    ok(!xh.includes('早上必喝豆浆'), `${mode}: w-xh 串进了 xiaoming 的记忆`)
    // 称呼/自述互不串
    ok(!xm.includes('小红'), `${mode}: w-xm 注入里出现小红（串海）`)
    ok(!xh.includes('小明'), `${mode}: w-xh 注入里出现小明（串海）`)
    // 没绑定到 main，不该回落到新根 identity/（大肥鱼 / 苏苏侠）
    ok(!xm.includes('大肥鱼') && !xm.includes('苏苏侠'), `${mode}: w-xm 回落到了 main 胎`)
    ok(!xh.includes('大肥鱼') && !xh.includes('苏苏侠'), `${mode}: w-xh 回落到了 main 胎`)
  }
  checkMode('hook', hookOut)
  checkMode('build', directOut)

  // 证据摘录：只留能直接核对的短句
  const pick = (s) => {
    const out = []
    for (const re of [/这四条是[^，。）]{1,8}说话的样子/g, /你现在是这样：[^）]{1,20}/g, /早上必喝豆浆|午后必喝奶茶/g]) {
      const m = String(s).match(re)
      if (m) out.push(...m)
    }
    return [...new Set(out)]
  }
  let styleCost = ''
  try { styleCost = readFileSync(join(dsh, 'consciousness-style-cost.json'), 'utf8') } catch {}
  const result = {
    ok: true,
    assertions: n,
    query: QUERY,
    timings,
    lens: {
      'hook:w-xm': hookOut['w-xm'].length,
      'hook:w-xh': hookOut['w-xh'].length,
      'build:w-xm': directOut['w-xm'].length,
      'build:w-xh': directOut['w-xh'].length,
    },
    evidence: {
      hook: { xm: pick(hookOut['w-xm']), xh: pick(hookOut['w-xh']) },
      build: { xm: pick(directOut['w-xm']), xh: pick(directOut['w-xh']) },
    },
    styleCost,
    tmpHome: home,
    newRoot: root,
    bindingsFileExisted: existsSync(join(root, 'state', 'bindings.json')),
  }
  try { globalThis.__dshConsciousnessInjectLifecycle__?.dispose?.() } catch {}
  console.log(JSON.stringify(result))
}

/** 父进程：清掉本机行为开关，只给临时 HOME / 临时新根 / 临时 TMP。 */
function cleanEnv() {
  const env = {}
  for (const [k, v] of Object.entries(process.env)) {
    if (/^(DSH_|C2_|ENGINE_INJECT_SEA_)/.test(k)) continue
    env[k] = v
  }
  return env
}

function parent() {
  const home = mkdtempSync(join(tmpdir(), 'engine-inject-sea-'))
  const root = join(home, 'new-root')
  try {
    const r = spawnSync(process.execPath, [self], {
      cwd: resolve(dirname(self), '..'),
      env: {
        ...cleanEnv(),
        [CHILD_FLAG]: '1',
        [HOME_ENV]: home,
        CONSCIOUSNESS_HOME: root,
        USERPROFILE: home,
        HOME: home,
        TMP: join(home, 'tmp'),
        TEMP: join(home, 'tmp'),
        DSH_AUTO_WRITE: '1',
        C2_NO_REFUSAL_LOG: '1',
      },
      encoding: 'utf8',
      timeout: 120000,
    })
    if (r.error) throw r.error
    if (r.status !== 0) {
      throw new Error('子进程失败（status=' + r.status + '）：' + (r.stderr || r.stdout || '').slice(0, 2400))
    }
    const lines = (r.stdout || '').trim().split(/\r?\n/).filter(Boolean)
    let parsed = null
    try { parsed = JSON.parse(lines[lines.length - 1] || '') } catch {}
    if (!parsed || parsed.ok !== true) {
      throw new Error('子进程没有返回 ok：' + (r.stdout || '').slice(0, 1200) + ' ' + (r.stderr || '').slice(0, 1200))
    }
    assert.ok(parsed.assertions >= 20, '断言数异常：' + parsed.assertions)
    assert.deepEqual(parsed.evidence.hook.xm.sort(), ['你现在是这样：我是小明', '早上必喝豆浆', '这四条是小明说话的样子'].sort())
    assert.deepEqual(parsed.evidence.hook.xh.sort(), ['你现在是这样：我是小红', '午后必喝奶茶', '这四条是小红说话的样子'].sort())
    console.log(
      'PASS 旧引擎按海 · 整条注入端到端：' + parsed.assertions + ' 条子进程断言；'
      + '双窗口（w-xm→xiaoming / w-xh→xiaohong）在 hook 与 __dshInjectBuild 两条路上各归各海、互不串'
    )
    console.log(JSON.stringify({
      assertions: parsed.assertions,
      timings: parsed.timings,
      lens: parsed.lens,
      evidence: parsed.evidence,
      styleCost: parsed.styleCost,
    }))
  } finally {
    rmSync(home, { recursive: true, force: true })
  }
}

try {
  if (process.env[CHILD_FLAG] === '1') await child()
  else parent()
} catch (e) {
  console.error('FAIL ' + (e && e.stack ? e.stack : e))
  process.exitCode = 1
}
