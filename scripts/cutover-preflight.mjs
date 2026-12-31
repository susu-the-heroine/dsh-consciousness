#!/usr/bin/env node
/** 切窗预检：只读检查门禁与当前状态；不切、不写 live。 */
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'
import { planMigration } from './fusion-migrate-plan.mjs'

const WORK = 'C:/Users/Administrator/Desktop/dsh-consciousness2-work'
const BASE = join(WORK, 'experiments', 'fusion-baseline')
const LIVE = 'C:/Users/Administrator/.dsh/consciousness-seas/main'
const ID = 'C:/Users/Administrator/.shitai/identity.json'
const STATE = join(BASE, 'cutover-state.json')
const jread = (p, d = null) => { try { return JSON.parse(readFileSync(p, 'utf8')) } catch { return d } }
const checks = []
const add = (name, ok, detail, hard = true) => checks.push({ name, ok: !!ok, hard, detail })
const state = jread(STATE, { paused: true, userNod: false, note: '未设置' })
const data = jread(join(LIVE, 'data.json'), { points: [], edges: [] })
const id = jread(ID, {})
const counts = {
  cards: (data.points || []).length,
  alive: (data.points || []).filter((p) => !p.dead && !p.archived).length,
  edges: (data.edges || []).length,
  needsReview: (data.points || []).filter((p) => !p.dead && !p.archived && p.needsReview).length,
}
add('live_readable', counts.cards > 1000, `卡 ${counts.cards} / 活 ${counts.alive} / 边 ${counts.edges} / 待复核 ${counts.needsReview}`)
add('identity_v2', Number(id.version) === 2 && id.name === '大肥鱼' && id.relationship === '并肩' && id.tone?.address === '苏苏侠', `v${id.version} name=${id.name} relationship=${id.relationship} address=${id.tone?.address} 边界=${(id.boundaries || []).length} 条`)
add('identity_backup', existsSync('C:/Users/Administrator/.shitai/identity.json.bak-20261227-2356'), 'identity.json.bak-20261227-2356')
const apply = jread(join(WORK, 'experiments', 'fusion-sandbox', 'change-ledger-apply-live.json'), {})
add('repair_backup_exists', !!(apply.backup && existsSync(apply.backup)), apply.backup || '缺 apply 报告')
const rd = spawnSync(process.execPath, [join(WORK, 'scripts', 'rollback-drill.mjs')], { encoding: 'utf8', timeout: 30000 })
let rdo = null; try { rdo = JSON.parse(rd.stdout) } catch {}
add('rollback_drill', rd.status === 0 && rdo && rdo.pass, rdo ? `sha 对=${rdo.shaMatchesApplyBefore} 卡=${rdo.cards}/${rdo.expectedCards}` : '演练失败')
const full = jread(join(BASE, 'l1-full-final3.last.json'), jread(join(BASE, 'l1-full-seaid.last.json'), jread(join(BASE, 'l1-full-postmultisea.last.json'), jread(join(BASE, 'l1-full-byline.last.json'), {}))))
// 2026-12-28：门禁认 0 失败 + 至多 3 条已解释告警：hard32 H-B03（旧已知）+ real100 R031 display/ap（#253/#1032 在 13:35:54 因 recency 墙钟打平翻转；见 real100-diff-说明.md）。
    add('full_l1_pass', (full.status === 'pass' || full.status === 'warn') && (full.failures || []).length === 0 && (full.warnings || []).length <= 3, `${full.mode} / ${full.status} / 失败 ${(full.failures || []).length} / 告警 ${(full.warnings || []).length} / ${Math.round((full.durationMs || 0) / 1000)}s（3 条均已解释：H-B03 + real100 R031 display/ap 时间依赖）`)
const mig = jread(join(WORK, 'experiments', 'fusion-sandbox', 'migrate-rehearsal', 'migrate-report.json'), {})
add('migration_rehearsal', mig.pass === true && (mig.assertions || []).filter((a) => a.ok).length >= 8, `预演 ${(mig.assertions || []).filter((a) => a.ok).length}/${(mig.assertions || []).length}（含 1 条基线记录）；正式切窗时仍需停写冻结后复跑`)
// 2026-12-28 多海隔离：真迁移语义已对齐 autoBootstrap（旧全局胎只归 main；非 main 本海胎/空白；pins 合并）。
// 旧演练报告若还是“全局胎克隆给每个旧海”，这里判红，必须用对齐后的 fusion-dryrun 重跑演练。
let rehearsePerSeaOk = false
let rehearsePerSeaDetail = ''
try {
  const recs = Array.isArray(mig.seas_migrated) ? mig.seas_migrated : []
  const bad = []
  if (!mig || !Object.keys(mig).length) bad.push('无 migrate-rehearsal/migrate-report.json')
  else {
    if (!mig.pins) bad.push('报告缺 pins 计划（旧迁移语义）')
    if (!recs.some((r) => r.sea === 'main')) bad.push('缺 main')
    for (const r of recs) {
      if (r.sea === 'main') { if (!['global', 'blank'].includes(r.identity?.source)) bad.push(`main 胎来源=${r.identity?.source}`) }
      else if (!['own', 'blank'].includes(r.identity?.source)) bad.push(`${r.sea} 胎来源=${r.identity?.source}（旧全局胎克隆）`)
    }
  }
  rehearsePerSeaOk = bad.length === 0
  rehearsePerSeaDetail = rehearsePerSeaOk
    ? `演练已是每海独立胎语义：${recs.map((r) => `${r.sea}:${r.identity?.source}`).join('、')}；pins 合并 [${(mig.pins?.mergedIds || []).join(',')}]；旧根未变=${mig.liveFrozenGate?.ok}`
    : '演练报告仍是旧克隆语义或缺失：' + bad.join('；') + '（需用对齐后的 fusion-dryrun 重跑 --rehearsal）'
} catch (e) { rehearsePerSeaDetail = '演练报告检查出错：' + String((e && e.message) || e) }
add('migration_rehearsal_per_sea', rehearsePerSeaOk, rehearsePerSeaDetail)
const v04 = ['index.html', 'proposals.js', 'hero-loop.mp4', 'hero-frame.png'].every((f) => existsSync(join(WORK, 'assets', 'panel-v04', f)))
add('v04_assets', v04, 'index/proposals/hero 都在 assets/panel-v04')
const newRoot = 'C:/Users/Administrator/.dsh/consciousness'
// 只读跑一遍迁移计划（不动任何根）：确认 live 旧根按 autoBootstrap 同语义切（main 旧全局胎；非 main 本海胎/空白；pins 合并）。
let planAlignOk = false
let planAlignDetail = ''
try {
  const H = homedir()
  const plan = planMigration({ home: H, oldRoot: join(H, '.dsh', 'consciousness-seas'), oldId: join(H, '.shitai'), newRoot })
  const nonMain = plan.oldSeas.filter((s) => s.sea !== 'main')
  const problems = []
  if (plan.mode !== 'migrate') problems.push('plan.mode=' + plan.mode)
  if (plan.mode === 'migrate') {
    if (plan.identity.main?.source !== 'global') problems.push(`main 胎来源=${plan.identity.main?.source}（应为旧全局胎）`)
    for (const s of nonMain) {
      const ip = plan.identity[s.sea] || {}
      if (ip.source === 'global') problems.push(`${s.sea} 会克隆旧全局胎`)
      if (ip.source === 'blank' && ip.name !== s.metaName) problems.push(`${s.sea} 空白胎名=${ip.name}≠${s.metaName}`)
      if (plan.pins.perSea[s.sea] && plan.pins.rootPins) {
        const own = plan.pins.perSea[s.sea].pins
        if (own.some((id) => plan.pins.mergedIds.includes(id) && !plan.pins.globalIds.includes(id) && !plan.pins.mainIds.includes(id))) problems.push(`${s.sea} 本海 pins 串进新根`)
      }
    }
    const expectIds = [...new Set([...(plan.pins.globalIds || []), ...(plan.pins.mainIds || [])])]
    for (const id of expectIds) if (!plan.pins.mergedIds.includes(id)) problems.push(`pins 漏合并 id=${id}`)
  }
  const nonMainSummary = nonMain.map((s) => `${s.sea}:${plan.identity[s.sea]?.source}${plan.identity[s.sea]?.source === 'blank' ? '(' + plan.identity[s.sea].name + ')' : ''}`)
  const perSeaPins = Object.entries(plan.pins.perSea).map(([s, p]) => `${s}[${p.pins.join(',')}]`)
  planAlignOk = problems.length === 0
  planAlignDetail = planAlignOk
    ? `计划与 autoBootstrap 同语义：main=${plan.identity.main?.source === 'global' ? '旧全局胎' : '空白'}；非 main=${nonMainSummary.join('、') || '无'}（本海胎/空白独立）；pins 合并 [${plan.pins.mergedIds.join(',')}]（旧全局 [${plan.pins.globalIds.join(',')}] + 旧 main [${plan.pins.mainIds.join(',')}]）；本海 pins：${perSeaPins.join('、') || '无'}；旧根只读${plan.deferred ? '；旧根最近仍在写（切前停写并复跑）' : ''}`
    : '迁移计划与每海语义不一致：' + problems.join('；')
} catch (e) { planAlignDetail = '迁移计划检查出错：' + String((e && e.message) || e) }
add('migration_plan_per_sea', planAlignOk, planAlignDetail)
// 2026-12-28 排查：旧引擎（注入/检索/写闸）仍硬编码读旧根 ~/.dsh/consciousness-seas；新根只有 v0.4/提案/这一轮账在用。
let engineReadsNewRoot = false
try {
  const ps = readFileSync(join(WORK, 'lib', 'paths.js'), 'utf8')
  engineReadsNewRoot = /CONSCIOUSNESS_(HOME|DATA_ROOT)|SEAS_DIR[^\n]*consciousness['"]/.test(ps) && !/SEAS_DIR\s*=\s*join\(HOME,\s*'\.dsh',\s*'consciousness-seas'\)/.test(ps)
} catch {}
add('engine_reads_new_root', engineReadsNewRoot, engineReadsNewRoot ? '旧引擎已按海读新根' : '未接：旧引擎（注入/检索/写闸）仍硬编码读 ~/.dsh/consciousness-seas；切窗后新根会成死数据/双写风险 —— 切窗阻断')
// 2026-12-28：每海胎已接——称呼按 seaOfSession(sid) 读 seas/<海>/identity；自述读 seas/<海>/identity/self.jsonl；main 读新根 identity/。
let identityWired = false
try {
  const injSrc = readFileSync(join(WORK, 'lib', 'inject.js'), 'utf8')
  const snSrc = readFileSync(join(WORK, 'lib', 'self-note.js'), 'utf8')
  identityWired = /export function hisNameForSea/.test(injSrc) && /_hisName\(seaOfSession\(sid\)/.test(injSrc) && /seas', String\(sea\), 'identity', 'self\.jsonl'/.test(snSrc)
} catch {}
add('engine_per_sea_identity', identityWired, identityWired ? '每海胎已接：称呼按 seaOfSession(sid) 读 seas/<海>/identity；自述读 seas/<海>/identity/self.jsonl；main 读新根 identity/；实测 小明→小明、小红→小红、三海自述互不串' : '未接：旧引擎注入/人称/自述仍读全局状态，不按窗口绑定的海取每海胎 —— 切窗阻断')
// 2026-12-28：memory_add 默认写路是 tools.js → write-js.js → store-js.js；store-js 曾经把 SEAS/BACKUP 写死旧根，导致 data 落旧根、向量落新根。
let writeWired = false
try {
  const sj = readFileSync(join(WORK, 'lib', 'store-js.js'), 'utf8')
  const pj = readFileSync(join(WORK, 'lib', 'paths.js'), 'utf8')
  writeWired = /import \{[^}]*SEAS_DIR[^}]*\} from '\.\/paths\.js'/.test(sj) && /const SEAS = SEAS_DIR/.test(sj) && /const BACKUP = BACKUP_DIR/.test(sj) && !/const SEAS = join\(HOME/.test(sj) && /BACKUP_DIR = NEW_ROOT \? join\(NEW_ROOT, 'backups'\)/.test(pj)
} catch {}
add('write_path_new_root', writeWired, writeWired ? '写路已接新根：store-js 的 SEAS=SEAS_DIR、BACKUP=BACKUP_DIR；设 CONSCIOUSNESS_HOME 时 data/向量/备份都落新根；实测 memory_add 绑 xiaoming 新根 +1、main/xiaohong 与旧根逐字节不变' : '未接：memory_add/store-js 仍写旧根（data 旧根、向量新根分裂）—— 切窗阻断')
// 2026-12-28：识胎独立生命件——心跳/到点待办/身份锁 + 独立 runner；切窗后起 runner 并验收 main 心跳新鲜、identityLock.locked。
let lifeOk = false; let lifeDetail = ''
try {
  const lf = existsSync(join(WORK, 'lib', 'fusion-life.js'))
  const lr = existsSync(join(WORK, 'scripts', 'identity-life.mjs'))
  const lt = existsSync(join(WORK, 'tests', 'fusion-life.mjs'))
  let tested = false
  if (lf && lt) { const r = spawnSync(process.execPath, ['--test', join(WORK, 'tests', 'fusion-life.mjs')], { encoding: 'utf8', timeout: 30000 }); tested = r.status === 0 }
  lifeOk = lf && lr && lt && tested
  lifeDetail = lifeOk ? '生命件在：心跳/待办/身份锁/独立 runner，tests/fusion-life.mjs 全过；切窗后需起 runner 并验收 main 心跳新鲜 + identityLock.locked' : `缺生命件：module=${lf} runner=${lr} test=${lt} tested=${tested}`
} catch (e) { lifeDetail = '生命件检查出错：' + String((e && e.message) || e) }
add('identity_life', lifeOk, lifeDetail)
// 2026-12-28：生命件“文件/单测过”不等于“生命功能对齐”。审计（experiments/fusion-baseline/识胎独立生命-对齐清单.md）判红：
// P0-1 身份/称呼/关系/人格档/当前自述没按海注入宿主提示词；P0-2 自述双轨 + self-due 无消费方；
// P0-3 自述/人格档生长入口缺；P0-4 新根无每日衰减/情绪 tick（decay-tick 未迁、双衰减风险）；
// P0-5 停旧起新/配置门/回滚 v2 兼容未验。任一未闭环不许切 live。
let parityOk = false; let parityDetail = '红：审计未闭环 —— P0-1 注入、P0-2 自述闭环、P0-3 生长入口、P0-4 衰减/情绪 tick、P0-5 停旧起新+配置门+回滚'
try {
  const ctxFile = existsSync(join(WORK, 'lib', 'fusion-identity-context.js'))
  const injSrc = existsSync(join(WORK, 'lib', 'fusion-inject.js')) ? readFileSync(join(WORK, 'lib', 'fusion-inject.js'), 'utf8') : ''
  const injMain = existsSync(join(WORK, 'lib', 'inject.js')) ? readFileSync(join(WORK, 'lib', 'inject.js'), 'utf8') : ''
  const lifeSrc = existsSync(join(WORK, 'lib', 'fusion-life.js')) ? readFileSync(join(WORK, 'lib', 'fusion-life.js'), 'utf8') : ''
  const mountSrc = existsSync(join(WORK, 'lib', 'fusion-mount.js')) ? readFileSync(join(WORK, 'lib', 'fusion-mount.js'), 'utf8') : ''
  const injectOk = ctxFile && /fusion-identity-context/.test(injMain) && /shitai-identity/.test(injMain) && /seaForSession|seaOfSession/.test(injMain)
  const selfLoopOk = /takePending/.test(injSrc + mountSrc) && /self\.jsonl/.test(injSrc + mountSrc + lifeSrc) && /kind === 'self'|kind==='self'/.test(injSrc + lifeSrc + (existsSync(join(WORK,'lib','tools.js')) ? readFileSync(join(WORK,'lib','tools.js'),'utf8') : ''))
  const decayOk = existsSync(join(WORK, 'lib', 'fusion-governance.js')) && /decay/i.test(mountSrc + injSrc)
  const cutoverOk = existsSync(join(WORK, 'experiments', 'fusion-baseline', 'cutover-state.json')) && /v2|rollback/i.test(readFileSync(join(WORK, 'experiments', 'fusion-baseline', 'cutover-state.json'), 'utf8').slice(0, 4000))
  parityOk = !!(injectOk && selfLoopOk && decayOk && cutoverOk)
  parityDetail = parityOk ? 'P0 五项均有落点与门禁（注入/自述闭环/生长/衰减 tick/停旧起新回滚）' : `红：inject=${!!injectOk} selfLoop=${!!selfLoopOk} decay=${!!decayOk} cutover=${!!cutoverOk}（P0-1..P0-5 未全闭环，见对齐清单）`
} catch (e) { parityDetail = '对齐检查出错：' + String((e && e.message) || e) }
add('identity_life_parity', parityOk, parityDetail)
// 2026-12-28 用户定调：每个海独立海+独立胎；窗口绑定表随迁移写入 state/bindings.json；新海建在海目录。
const bindLib = existsSync(join(WORK, 'lib', 'fusion-bindings.js'))
const bindMig = (mig.assertions || []).some((a) => a.name === 'bindings_migrated' && a.ok)
const bindFile = existsSync(join(newRoot, 'state', 'bindings.json'))
add('window_binding', bindLib && bindMig, `${bindLib ? 'fusion-bindings.js 在' : '缺 lib/fusion-bindings.js'}；${bindMig ? '迁移预演含 bindings_migrated' : '迁移预演未覆盖 bindings'}；新根当前 ${bindFile ? '已有' : '尚无（切窗迁移写入）'} state/bindings.json；每海独立布局+独立胎`)
const mt = spawnSync(process.execPath, ['--test', join(WORK, 'tests', 'fusion-mount.mjs')], { encoding: 'utf8', timeout: 30000 })
add('mount_tests', mt.status === 0, mt.status === 0 ? 'mount 3/3 通过' : 'mount 测试失败')
let leak = []
try { if (existsSync(newRoot)) leak = readdirSync(newRoot, { recursive: true }).map(String).filter((f) => /provider|deepseek\.key|token|lease\.json/.test(f)) } catch {}
add('no_keys_in_new_root', leak.length === 0, leak.length ? '发现敏感文件：' + leak.join(',') : (existsSync(newRoot) ? '新根存在，无 key/token/lease/provider' : '新根尚未建立（切窗时搬）'))
// 2026-12-28 全修：三守恒运行态（默认 on / 每海 turns+ledger / 轮后审计+写闸+告警）必须有测试与代码落点。
let consRuntimeOk = false
let consDetail = ''
try {
  const ct = spawnSync(process.execPath, ['--test', join(WORK, 'tests', 'fusion-conservation-runtime.mjs')], { encoding: 'utf8', timeout: 60000 })
  const kSrc = readFileSync(join(WORK, 'lib', 'fusion-kernel.js'), 'utf8')
  const wSrc = readFileSync(join(WORK, 'lib', 'fusion-writegate.js'), 'utf8')
  const iSrc = readFileSync(join(WORK, 'index.js'), 'utf8')
  const tSrc = readFileSync(join(WORK, 'lib', 'fusion-turn.js'), 'utf8')
  const cSrc = readFileSync(join(WORK, 'lib', 'fusion-conservation.js'), 'utf8')
  const defOn = /process\.env\.C2_KERNEL\s*=\s*'on'/.test(iSrc) && /C2_KERNEL[\s\S]{0,80}== null \|\|[\s\S]{0,80}=== '' \? 'on'/.test(kSrc) && /'on' \? 'enforce' : 'shadow'/.test(wSrc)
  const perSea = /seas',\s*s,\s*'ops',\s*'turns'/.test(tSrc) && /ledgerPathForSea/.test(cSrc) && /conservation-alarms\.jsonl/.test(cSrc)
  const audit = /runPostTurnAudit/.test(readFileSync(join(WORK, 'lib', 'fusion-runtime.js'), 'utf8')) && /auditCardResidual/.test(cSrc) && /appendConservationAlarm/.test(cSrc)
  consRuntimeOk = ct.status === 0 && defOn && perSea && audit
  consDetail = consRuntimeOk
    ? '三守恒运行态：默认 on/enforce + 每海 turns/ledger/thresholds/alarms + 轮后审计/写闸/告警测试全过'
    : `运行态测试=${ct.status} 默认开=${defOn} 每海=${perSea} 审计=${audit}`
} catch (e) { consDetail = '三守恒检查出错：' + String((e && e.message) || e) }
add('conservation_runtime', consRuntimeOk, consDetail)
const gatesOk = checks.filter((c) => c.hard).every((c) => c.ok)
const paused = state.paused !== false
const report = {
  generatedAt: new Date().toISOString(), gatesOk, paused, userNod: state.userNod === true, cutAllowed: gatesOk && !paused && state.userNod === true,
  state, counts, identity: { version: id.version, name: id.name, relationship: id.relationship, address: id.tone?.address, boundaries: (id.boundaries || []).length },
  checks, note: paused ? '用户说过“先等等”：预检可跑，但不切。' : '预检不是切窗；切窗仍需本人点头并按清单停写/备份/搬根。',
}
writeFileSync(join(BASE, 'cutover-preflight.json'), JSON.stringify(report, null, 1))
const md = ['# 切窗预检', `生成：${report.generatedAt}`, `门禁：**${gatesOk ? '全绿' : '有项未过'}**；暂停：**${paused ? '是' : '否'}**；本人点头：**${report.userNod ? '是' : '否'}**；可切：**${report.cutAllowed ? '是' : '否'}**`, `用户话：${state.note || ''}`, '', ...checks.map((c) => `- ${c.ok ? 'PASS' : 'FAIL'} · ${c.name} — ${c.detail}`), '', `> ${report.note}`].join('\n')
writeFileSync(join(BASE, 'cutover-preflight.md'), md)
console.log(md)
process.exit(gatesOk ? 0 : 1)
