#!/usr/bin/env node
/**
 * G16 时态对账回归（2026-12-28）
 * --------------------------------
 * 内部 118 题评测里 E2 上线后掉分的 5 题，逐条钉住：
 *   F09「他每周三晚上干嘛」——每周三不是某个周三，不能按 12-30 硬筛；
 *   T02「11月11日他买了什么」——日期问句不能被当空（hollow 列表），事件卡正文日期命中；
 *   T03「12月26日他干嘛了」——泛问 + 正文日期命中，不能空；
 *   T01「12月20日他去干嘛了」——同泛问，top1 要回到 12-20 那张；
 *   T07/T08「他住在哪」+ asOf（11-05 / 12-27）——旧/新住址按区间出，且不被拼音兜底把范围外那版顶到第一；
 *   X 防回归：正文带日期的无关卡（12-01 / 12-10）不能因为日期命中就顶上来。
 * 卡里故意把 validFrom 设成创建时刻（12-28）+ validFromEstimated，模拟 memory-eval patchSea 只改 born 的现场。
 */
import './helpers/test-isolation.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { parseTemporal, cardTimes, cardTimeFit, textDateMatch } from '../lib/temporal.js'

const SELF = fileURLToPath(import.meta.url)
const WORK = resolve(dirname(SELF), '..')
const WORKER = join(WORK, 'tests', 'helpers', 'temporal-worker.mjs')
const D = (s) => new Date(s).getTime()
const STALE = D('2026-12-28T10:00:00+08:00')

function cleanEnv(extra = {}) {
  const env = {}
  for (const [k, v] of Object.entries(process.env)) {
    if (/^(DSH_|C2_|CONSERVATION_|CONSCIOUSNESS_|SHITAI_|FUSION_|FUSE_)/.test(k)) continue
    env[k] = v
  }
  return { ...env, ...extra }
}

const base = (id, o) => ({
  id, kind: 'fact', polarity: 0, arousal: 3.5, imp: 0.7, strength: 30, layer: 'experience', category: ['事实'],
  entities: [], evidenceRef: null, conflictWith: [], notes: [], era: 'dsh', tag: '〔实〕', learnedAt: STALE, recordedAt: STALE,
  ...o,
})

function buildCards() {
  const stale = { validFrom: STALE, validFromEstimated: true } // 模拟 patchSea：born 改了、validFrom 还是创建时刻
  return [
    base(13, { title: '他每周三晚上打羽毛球', text: '他每周三晚上打羽毛球，雷打不动。', alias: '他什么时候打羽毛球', entities: ['羽毛球'], category: ['生活'], born: D('2026-12-10T10:00:00+08:00'), bornEstimated: false, validFrom: D('2026-12-10T10:00:00+08:00') }),
    base(20, { title: '他双十一买了一把木吉他', text: '2026年11月11日，他买了一把木吉他，说要学《成都》。', alias: '他双十一买了什么', entities: ['吉他', '双十一'], category: ['事件'], born: D('2026-11-11T20:00:00+08:00'), bornEstimated: false, ...stale }),
    base(21, { title: '他 12 月 26 日去滑雪', text: '2026年12月26日，他去滑雪，摔了两跤。', alias: '他什么时候去滑雪', entities: ['滑雪'], category: ['事件'], born: D('2026-12-26T09:00:00+08:00'), bornEstimated: false, ...stale }),
    base(22, { title: '他 12 月 20 日去爬山', text: '2026年12月20日，他去爬山，看了日出。', alias: '他什么时候去爬山', entities: ['爬山'], category: ['事件'], born: D('2026-12-20T05:30:00+08:00'), bornEstimated: false, ...stale }),
    base(23, { title: '他 11 月 3 日搬进青岚的新家', text: '2026年11月3日，他搬进青岚的新家，住三号楼。', alias: '他什么时候搬家的', entities: ['搬家', '青岚'], category: ['事件'], born: D('2026-11-03T14:00:00+08:00'), bornEstimated: false, ...stale }),
    base(24, { title: '他 12 月 15 日去面试', text: '2026年12月15日，他去青柚面试，聊了两个小时。', alias: '他什么时候去面试的', entities: ['面试', '青柚'], category: ['事件'], born: D('2026-12-15T10:00:00+08:00'), bornEstimated: false, ...stale }),
    base(25, { title: '他之前住在望川', text: '他之前住在望川，住了两年。', alias: '他以前住哪', entities: ['望川', '住处'], born: D('2026-10-01T10:00:00+08:00'), bornEstimated: false, validFrom: D('2026-10-01T10:00:00+08:00'), validFromEstimated: undefined, validUntil: D('2026-12-20T18:00:00+08:00'), supersededBy: 26 }),
    base(26, { title: '他改住青岚了', text: '他改住青岚了，上个月刚搬过去。', alias: '他现在住哪', entities: ['青岚', '住处'], born: D('2026-12-20T18:00:00+08:00'), bornEstimated: false, validFrom: D('2026-12-20T18:00:00+08:00'), validFromEstimated: true, supersedes: [25] }),
    // 真库式干扰卡：正文都带日期，但没有问句里的具体内容词
    base(257, { title: '自研模型真正的瓶颈是底座', text: '2026-12-01 凌晨到早上，折腾一整夜，六条数据线全卡在 71 分。', alias: '', entities: ['模型'], born: D('2026-12-01T06:00:00+08:00'), bornEstimated: false, validFrom: D('2026-12-01T06:00:00+08:00') }),
    base(970, { title: '爱发电首日 216 元 11 笔', text: '2026-12-10 晚，爱发电当天收入 216 元、11 笔。', alias: '', entities: ['爱发电'], born: D('2026-12-10T20:00:00+08:00'), bornEstimated: false, validFrom: D('2026-12-10T20:00:00+08:00') }),
    // 凑够 ≥20 条，让 memory_search 走 fusion 路径（真 eval 世界有 60+ 条）
    ...Array.from({ length: 12 }, (_, i) => base(100 + i, {
      title: '日常碎片 ' + (i + 1), text: '今天聊了剪辑、素材、天气和别的第 ' + (i + 1) + ' 件小事。',
      alias: '', entities: [], category: ['生活'], born: D('2026-11-01T10:00:00+08:00'), bornEstimated: true,
    })),
  ]
}

test('G16 解析：「每周三/每星期X」是频率，不触发具体日期', () => {
  for (const q of ['他每周三晚上干嘛', '他每星期三晚上干嘛', '他每个周三晚上干嘛']) {
    const s = parseTemporal(q, { now: D('2026-12-28T20:00:00+08:00') })
    assert.equal(s.active, false, q + ' 不该触发时间窗（实际 ' + s.kind + ' ' + s.label + '）')
  }
  // 不带「每」的周三仍然按日历日工作
  const s2 = parseTemporal('上周三他干嘛了', { now: D('2026-12-28T20:00:00+08:00') })
  assert.equal(s2.active, true)
  assert.equal(s2.kind, 'range')
})

test('G16 时间源：born 可靠时以 born 为准（不被 stale validFrom 带偏）；正文日期命中可放行', () => {
  const pts = buildCards()
  const g = pts.find((p) => p.id === 20)
  const t = cardTimes(g)
  assert.equal(t.vf, D('2026-11-11T20:00:00+08:00'), 'stale validFrom 不该盖过 born')
  const sAsof = parseTemporal('11月11日他买了什么', { now: D('2026-12-28T20:00:00+08:00') })
  assert.equal(sAsof.kind, 'asof')
  assert.equal(cardTimeFit(g, sAsof, { now: D('2026-12-28T20:00:00+08:00') }).match, true)
  const ski = pts.find((p) => p.id === 21)
  assert.equal(cardTimeFit(ski, parseTemporal('12月26日他干嘛了', { now: D('2026-12-28T20:00:00+08:00') }), { now: D('2026-12-28T20:00:00+08:00') }).match, true)
  assert.equal(cardTimeFit(ski, sAsof, { now: D('2026-12-28T20:00:00+08:00') }).match, false, '12-26 的卡不能进 11-11')
  assert.equal(textDateMatch(ski, sAsof).match, false)
  assert.equal(textDateMatch(ski, parseTemporal('12月26日', { now: D('2026-12-28T20:00:00+08:00') })).match, true)
})

test('G16 端到端：F09/T02/T03/T01/T07/T08 回归 + 正文日期不灌水（临时 HOME/root）', () => {
  const sb = mkdtempSync(join(tmpdir(), 'c2-g16-'))
  const home = join(sb, 'home')
  const root = join(sb, 'root')
  mkdirSync(join(home, 'tmp'), { recursive: true })
  mkdirSync(join(root, 'seas', 'g16'), { recursive: true })
  mkdirSync(join(root, 'identity'), { recursive: true })
  const pts = buildCards()
  writeFileSync(join(root, 'seas', 'g16', 'data.json'), JSON.stringify({ points: pts, edges: [], stats: { points: pts.length, edges: 0 } }), 'utf8')
  writeFileSync(join(root, 'seas', 'g16', 'meta.json'), JSON.stringify({ name: 'g16', relationship: '并肩' }), 'utf8')
  writeFileSync(join(root, 'identity', 'identity.json'), JSON.stringify({ version: 1, name: 'g16' }), 'utf8')
  try {
    const env = cleanEnv({
      USERPROFILE: home, HOME: home, TMP: join(home, 'tmp'), TEMP: join(home, 'tmp'), CONSCIOUSNESS_HOME: root,
      C2_NO_MONITOR: '1', C2_NO_WARM: '1', C2_NO_VECTOR_BACKFILL: '1', C2_NO_EMBED: '1', C2_NO_REFUSAL_LOG: '1',
      C2_KERNEL: 'off', C2_FUSION_PANEL: '0', DSH_AUTO_WRITE: '0', DSH_AUTO_EXTRACT: '0', DSH_SQLITE_MIRROR: '0', DSH_WRITER: 'js', C2_BACKUP_PRUNE: '0',
      C2_TEMPORAL: '1', C2_TEMPORAL_NOW: String(D('2026-12-28T20:00:00+08:00')), FT_MODE: 'g16', FT_SEA: 'g16',
    })
    const r = spawnSync(process.execPath, [WORKER], { cwd: WORK, env, encoding: 'utf8', timeout: 180000, windowsHide: true })
    assert.equal(r.status, 0, 'G16 worker 失败：' + String(r.stderr || r.stdout || '').slice(0, 1500))
    const line = String(r.stdout || '').trim().split(/\r?\n/).filter(Boolean).pop() || ''
    const { out } = JSON.parse(line)
    const get = (q, asOf) => out.find((x) => x.q === q && String(x.extra && x.extra.asOf || '') === String(asOf || ''))
    // F09：每周三 → 仍能答羽毛球
    const f09 = get('他每周三晚上干嘛')
    assert.ok(f09.ids.includes(13), 'F09 应含 #13，实际 ' + JSON.stringify(f09.ids) + '；' + f09.log.slice(0, 260))
    assert.match(f09.log, /羽毛球/, 'F09 日志缺「羽毛球」')
    // T02：11-11 → 吉他 top1
    const t02 = get('11月11日他买了什么')
    assert.equal(t02.top1, 20, 'T02 top1 应 #20，实际 #' + t02.top1 + '；' + t02.log.slice(0, 300))
    assert.match(t02.log, /吉他/)
    // T03：12-26 泛问 → 滑雪 top1
    const t03 = get('12月26日他干嘛了')
    assert.equal(t03.top1, 21, 'T03 top1 应 #21，实际 #' + t03.top1 + '；' + t03.log.slice(0, 300))
    assert.match(t03.log, /滑雪/)
    // T01：12-20 泛问 → 爬山 top1（不能被 12-26/12-15 抢）
    const t01 = get('12月20日他去干嘛了')
    assert.equal(t01.top1, 22, 'T01 top1 应 #22，实际 #' + t01.top1 + '；' + t01.log.slice(0, 300))
    assert.match(t01.log, /爬山/)
    // T07/T08：asOf 旧/新住址
    const t07 = get('他住在哪', '2026-11-05')
    assert.equal(t07.top1, 25, 'T07 top1 应 #25，实际 #' + t07.top1 + '；' + t07.log.slice(0, 300))
    assert.match(t07.log, /望川/)
    assert.doesNotMatch(t07.log, /青岚/, 'T07 不该出青岚（新住址）')
    const t08 = get('他住在哪', '2026-12-27')
    assert.equal(t08.top1, 26, 'T08 top1 应 #26，实际 #' + t08.top1 + '；' + t08.log.slice(0, 300))
    assert.match(t08.log, /青岚/)
    assert.doesNotMatch(t08.log, /望川/, 'T08 不该出望川（旧住址）')
    // X：正文带日期的无关卡不能因为「正文日期命中」被拉上来
    const x1 = get('12月1日他在西岸泳馆吗')
    assert.equal(x1.empty, true, 'X1 应无解，实际 ' + JSON.stringify(x1.ids) + '；' + x1.log.slice(0, 260))
    const x2 = get('12月10日的挂号信呢')
    assert.equal(x2.empty, true, 'X2 应无解，实际 ' + JSON.stringify(x2.ids) + '；' + x2.log.slice(0, 260))
  } finally {
    rmSync(sb, { recursive: true, force: true })
  }
})
