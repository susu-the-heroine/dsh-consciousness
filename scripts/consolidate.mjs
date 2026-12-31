#!/usr/bin/env node
/**
 * 休眠巩固 v1 · 离线批次（E6，2026-12-28）
 * ==========================================
 *
 * 纯确定性、不调模型、不联网。默认 dry-run：只算、只报告，不写任何文件。
 * 写盘只有两种显式动作：
 *   --apply-proposals   只把提案写进本海提案账（state/consolidate/<海>.jsonl），**不动卡、不删、不改旧句**
 *   --emit [路径]        导出报告（默认 state/consolidate/reports/<海>-<时间>.json）
 * 以及两个可回滚动作：--reject <id> / --rollback <batchId|id>。
 *
 * 规矩：
 *   - 按海独立（--sea，默认 main）；不读其它海的数据，也不写其它海的账。
 *   - 近重复只出「主卡 + 备注/别名，旧卡保留」的合并提案；规则/承诺/画像/证据链/pinned/gold 不进合并。
 *   - 冲突/待复核只出体检提案（带证据、可批可驳），不自动下结论。
 *   - 临时 root 请用 --root --sea，并建议同时把 HOME/USERPROFILE 指到临时目录（G3 事故教训）。
 *
 * 用法：
 *   node scripts/consolidate.mjs --root <根> --sea main            # dry-run（默认）
 *   node scripts/consolidate.mjs --root <根> --sea main --json     # 机器可读
 *   node scripts/consolidate.mjs --root <根> --sea main --apply-proposals
 *   node scripts/consolidate.mjs --root <根> --sea main --emit experiments/consolidate/report.json
 *   node scripts/consolidate.mjs --root <根> --sea main --reject scp-m-12-87
 *   node scripts/consolidate.mjs --root <根> --sea main --rollback scb-xxxxxxxxxxxx
 */
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  sleepConsolidate, applySleepProposals, rejectSleepProposals, rollbackSleepProposals,
  effectiveSleep, sleepPins, sleepPaths, sleepLast, SLEEP_DEFAULTS,
} from '../lib/consolidate.js'
import { isSafeSeaName, resolveRoot, writeJsonAtomic } from '../lib/fusion-root.js'

const USAGE = [
  '用法：node scripts/consolidate.mjs [--root <目录>] [--sea <海>] [选项]',
  '',
  '  --root <目录>         新根（默认 CONSCIOUSNESS_HOME 或 ~/.dsh/consciousness；只读本海 data.json）',
  '  --sea <海名>          只跑这个海（默认 main；每海独立）',
  '  --dry-run             显式 dry-run（默认就是；与 --apply-proposals 同用时以 dry-run 为准）',
  '  --json                只输出 JSON（便于脚本/测试解析）',
  '  --list                只读：按海列提案账（全部状态）+ 上次自动运行状态；不读 data.json',
  '  --pending             只读：只列本海待决（pending）提案 + 摘要；不读 data.json',
  '  --limit <N>           每类提案最多 N 条（默认 200）',
  '  --threshold <0-1>     近重复综合分阈值（默认 0.60）',
  '  --max-pairs <N>       近重复成对上限（默认 200）',
  '  --apply-proposals     只把提案写进本海提案账；不改卡、不删、不改旧句；幂等',
  '  --emit [路径]         导出报告（.json 或 .md；不写路径则落到 state/consolidate/reports/）',
  '  --reject <id[,id]>    拒提案（可重复；幂等；已拒/已回滚不会复活）',
  '  --rollback <批|id>    回滚一批或一条提案（幂等；v1 未改卡，回滚=撤提案）',
  '  --now <ISO|毫秒>      指定“现在”（测试/演示）',
  '  --help                看这段',
  '',
  '数据：<root>/seas/<海>/data.json（只读）；提案账：<root>/state/consolidate/<海>.jsonl',
  '不调 LLM、不联网、不读密钥；不碰其它海、不碰 live/profile/DSH。',
].join('\n')

export function parseArgs(argv = process.argv.slice(2)) {
  const out = {
    root: '', sea: 'main', dryRun: true, explicitDryRun: false, json: false, limit: 0, threshold: 0,
    maxPairs: 0, applyProposals: false, emit: null, reject: [], rollback: [],
    now: '', help: false, list: false, pending: false,
  }
  const args = Array.isArray(argv) ? argv : []
  for (let i = 0; i < args.length; i++) {
    const raw = String(args[i])
    let a = raw, val = null
    if (a.startsWith('--') && a.includes('=')) { const k = a.indexOf('='); val = a.slice(k + 1); a = a.slice(0, k) }
    const take = () => {
      if (val !== null) return val
      const v = args[++i]
      return v === undefined ? '' : String(v)
    }
    if (a === '--root') out.root = take()
    else if (a === '--sea') out.sea = take()
    else if (a === '--dry-run') { out.dryRun = true; out.explicitDryRun = true }
    else if (a === '--json') out.json = true
    else if (a === '--list') out.list = true
    else if (a === '--pending') out.pending = true
    else if (a === '--limit') out.limit = Number(take())
    else if (a === '--threshold') out.threshold = Number(take())
    else if (a === '--max-pairs') out.maxPairs = Number(take())
    else if (a === '--apply-proposals') out.applyProposals = true
    else if (a === '--emit') {
      const nxt = args[i + 1]
      if (val !== null) out.emit = val || ''
      else if (nxt !== undefined && !String(nxt).startsWith('-')) { out.emit = String(nxt); i++ }
      else out.emit = ''
    } else if (a === '--reject') {
      for (const x of take().split(',')) if (x.trim()) out.reject.push(x.trim())
    } else if (a === '--rollback') {
      for (const x of take().split(',')) if (x.trim()) out.rollback.push(x.trim())
    } else if (a === '--now') out.now = take()
    else if (a === '--help' || a === '-h') out.help = true
    else return { ...out, error: '未知参数：' + raw }
  }
  return out
}

const sha256 = (buf) => createHash('sha256').update(buf).digest('hex')

function resolveNow(v) {
  if (v === '' || v == null) return Date.now()
  if (Number.isFinite(Number(v))) return Number(v)
  const t = Date.parse(String(v))
  return Number.isFinite(t) ? t : NaN
}

function emitPath(opt, pth, now) {
  if (opt.emit === null) return ''
  if (opt.emit && String(opt.emit).trim()) return resolve(String(opt.emit))
  const stamp = new Date(now).toISOString().replace(/[:.]/g, '-')
  return join(pth.reports, pth.sea + '-' + stamp + '.json')
}

function reportMarkdown(report) {
  const c = report.counts || {}
  const lines = []
  lines.push('# 休眠巩固 v1 报告（' + report.sea + '）')
  lines.push('')
  lines.push('- 生成：' + report.generatedAt + '；root：`' + report.root + '`')
  lines.push('- 模式：' + (report.dryRun ? 'dry-run（不写提案账）' : 'apply-proposals（只写提案账）'))
  lines.push('- 卡：' + (report.cards ? report.cards.total : 0) + '（活 ' + (report.cards ? report.cards.alive : 0) + '）；可进合并 ' + report.eligibleForMerge + '；旧句指纹：`' + String(report.contentHash || '').slice(0, 16) + '…`')
  lines.push('- 提案：' + (c.totalProposals || 0) + ' = 合并 ' + (c.mergeProposals || 0) + ' + 冲突 ' + (c.conflictsConfirmed || 0) + ' + 旧标记 ' + (c.staleConflictMarkers || 0) + ' + 待复核 ' + (c.reviewProposals || 0))
  lines.push('- 近重复：候选对 ' + (c.nearDupPairs || 0) + ' / 原始高分对 ' + (c.rawNearDupPairs || 0) + '；待复核处理率 ' + ((c.reviewHandledRate || 0) * 100).toFixed(1) + '%')
  lines.push('- 耗时：' + report.elapsedMs + 'ms（纯确定性，无模型/无网络）')
  lines.push('')
  lines.push('## 合并提案（只提案；主卡加备注/别名，旧卡保留）')
  const merges = (report.proposals || []).filter((x) => x.kind === 'merge')
  if (!merges.length) lines.push('（无）')
  for (const m of merges) {
    lines.push('- `' + m.id + '` #' + m.diff.primaryId + ' ← #' + m.diff.secondaryId + '：分 ' + m.evidence.score + '（J ' + m.evidence.jaccard + '，' + m.evidence.reasons.join('/') + '）' + m.why)
  }
  lines.push('')
  lines.push('## 冲突 / 旧标记体检（不自动结论）')
  const confs = (report.proposals || []).filter((x) => x.kind === 'conflict')
  if (!confs.length) lines.push('（无）')
  for (const x of confs) lines.push('- `' + x.id + '` [' + x.subtype + '] #' + x.diff.cardA + ' ↔ #' + x.diff.cardB + '：' + x.evidence.why + ' → 建议 ' + x.suggested)
  lines.push('')
  lines.push('## 待复核体检（建议 confirm/doubt/annotate）')
  const revs = (report.proposals || []).filter((x) => x.kind === 'review')
  if (!revs.length) lines.push('（无）')
  for (const x of revs) lines.push('- `' + x.id + '` #' + x.diff.cardId + '：' + x.why + ' → 建议 ' + x.suggested)
  lines.push('')
  lines.push('> 旧句、原文、规则/承诺/画像/证据链/pinned/gold 均未改；不删卡；不调 LLM；不联网。')
  return lines.join('\n') + '\n'
}

export function runCli(argv = process.argv.slice(2)) {
  const opt = parseArgs(argv)
  if (opt.error) { process.stderr.write(opt.error + '\n\n' + USAGE + '\n'); return 2 }
  if (opt.help) { process.stdout.write(USAGE + '\n'); return 0 }
  const sea = String(opt.sea || 'main').trim() || 'main'
  if (!isSafeSeaName(sea)) { process.stderr.write('--sea 非法：' + sea + '\n'); return 2 }
  const now = resolveNow(opt.now)
  if (!Number.isFinite(now)) { process.stderr.write('--now 非法：' + opt.now + '\n'); return 2 }
  const root = resolve(String(opt.root || '').trim() || resolveRoot(process.env))
  if (!existsSync(root)) { process.stderr.write('根不存在：' + root + '\n'); return 2 }
  let pth
  try { pth = sleepPaths(root, sea) } catch (e) { process.stderr.write(String((e && e.message) || e) + '\n'); return 2 }

  // --list / --pending：只读提案账（不读 data.json、不写盘、不需要 data.json 存在）。
  if (opt.list || opt.pending) {
    if (opt.applyProposals || opt.reject.length || opt.rollback.length) {
      process.stderr.write('--list/--pending 是只读查看；不能和 --apply-proposals/--reject/--rollback 同用\n')
      return 2
    }
    const eff = effectiveSleep(root, sea)
    const last = sleepLast(root, sea)
    const byStatus = { pending: 0, approved: 0, rejected: 0, rolled_back: 0, expired: 0 }
    const byKind = {}
    const pendingByKind = {}
    for (const p of eff.proposals) {
      const st = p.status || 'pending'
      byStatus[st] = (byStatus[st] || 0) + 1
      byKind[p.kind] = (byKind[p.kind] || 0) + 1
      if (st === 'pending') pendingByKind[p.kind] = (pendingByKind[p.kind] || 0) + 1
    }
    const rows = opt.pending ? eff.proposals.filter((p) => (p.status || 'pending') === 'pending') : eff.proposals
    const cap = Number.isFinite(opt.limit) && opt.limit > 0 ? Math.floor(opt.limit) : 100
    const shown = rows.slice(0, cap)
    const brief = (p) => {
      if (p.kind === 'merge') return `主卡 #${p.diff.primaryId} ← 旧卡 #${p.diff.secondaryId}（分 ${p.evidence && p.evidence.score}）`
      if (p.kind === 'conflict') return `#${p.diff.cardA} ↔ #${p.diff.cardB}${p.subtype === 'stale-marker' ? '［旧标记复核］' : '［冲突］'}`
      if (p.kind === 'review') return `#${p.diff.cardId} → 建议 ${p.suggested || 'annotate'}`
      return ''
    }
    const out = {
      ok: true, sea, root, mode: opt.pending ? 'pending' : 'list',
      ledger: pth.ledger, last,
      counts: {
        total: eff.proposals.length, pending: byStatus.pending, approved: byStatus.approved,
        rejected: byStatus.rejected, rolled_back: byStatus.rolled_back, expired: byStatus.expired,
        batches: eff.batches.length,
      },
      byKind, pendingByKind, shown: shown.length,
      proposals: shown.map((p) => ({
        id: p.id, kind: p.kind, subtype: p.subtype || null, status: p.status || 'pending',
        batchId: p.batchId || null, at: p.at || null, sea: p.sea || sea,
        cardIds: p.kind === 'merge' ? [p.diff.primaryId, p.diff.secondaryId]
          : (p.kind === 'review' ? [p.diff.cardId] : [p.diff.cardA, p.diff.cardB]),
        suggested: p.suggested || null, why: String(p.why || '').slice(0, 200),
        basis: p.basis || [],
      })),
    }
    if (opt.emit !== null) {
      const ep = emitPath(opt, pth, now)
      writeJsonAtomic(ep, out)
      out.reportPath = ep
    }
    if (opt.json) {
      process.stdout.write(JSON.stringify(out, null, 1) + '\n')
    } else {
      const pickN = (k) => `${byKind[k] || 0}`
      process.stdout.write([
        `[consolidate] sea=${sea} root=${root} 提案账：共 ${out.counts.total} · 待决 ${byStatus.pending}（合并 ${pendingByKind.merge || 0} / 冲突 ${pendingByKind.conflict || 0} / 待复核 ${pendingByKind.review || 0}）· 已拒 ${byStatus.rejected} · 已回滚 ${byStatus.rolled_back} · 批次 ${out.counts.batches}`,
        `[consolidate] 全量分布：合并 ${pickN('merge')} / 冲突 ${pickN('conflict')} / 待复核 ${pickN('review')}`,
        last
          ? `[consolidate] 上次自动：${last.at} · added=${last.added == null ? '?' : last.added} · total=${last.total == null ? '?' : last.total} · ${last.ms == null ? '?' : last.ms}ms${last.budgetHit ? ' · budgetHit' : ''}${last.ok === false ? ' · 失败：' + String(last.error || '').slice(0, 60) : ''}`
          : '[consolidate] 上次自动：未记录（还没跑过自动巩固，或只有手工 --apply-proposals）',
        `[consolidate] ${opt.pending ? '待决' : '全部'}提案（显示 ${shown.length}/${rows.length}）：`,
        ...shown.map((p) => `  - ${p.id} [${p.kind}${p.subtype ? '/' + p.subtype : ''}] ${(p.status || 'pending')} ${brief(p)}`),
        shown.length < rows.length ? `  …还有 ${rows.length - shown.length} 条；用 --limit 放大或 --json 看全量` : '',
        '[consolidate] 只读；提案均为待人工决定，不会自动合并/改卡。',
      ].filter(Boolean).join('\n') + '\n')
    }
    return 0
  }

  if (!existsSync(pth.data)) { process.stderr.write('本海 data.json 不存在：' + pth.data + '\n'); return 2 }

  // 只读本海 data.json；任何写都只落到 state/consolidate/<海>.jsonl 或显式 --emit。
  const rawBuf = readFileSync(pth.data)
  const dataSha = sha256(rawBuf)
  let data
  try { data = JSON.parse(rawBuf.toString('utf8').replace(/^\uFEFF/, '')) } catch (e) { process.stderr.write('data.json 解析失败：' + pth.data + '\n'); return 2 }

  const t0 = Date.now()
  const pins = sleepPins(root, sea)
  const willApply = opt.applyProposals && !opt.explicitDryRun
  const opts = { sea, root, now, pins, dryRun: !willApply }
  if (Number.isFinite(opt.limit) && opt.limit > 0) opts.limit = Math.floor(opt.limit)
  if (Number.isFinite(opt.threshold) && opt.threshold > 0) opts.threshold = Number(opt.threshold)
  if (Number.isFinite(opt.maxPairs) && opt.maxPairs > 0) { opts.maxPairs = Math.floor(opt.maxPairs); if (!opts.limit) opts.limit = opts.maxPairs }
  const report = sleepConsolidate(data, opts)

  // 写提案账（仅 --apply-proposals 且非 dry-run）；只写提案，不碰 data.json。
  let apply = null
  if (willApply) {
    apply = applySleepProposals(root, sea, report.proposals, { now, sourceHash: dataSha })
  }
  // 拒 / 回滚（可回滚；幂等）
  const actions = { rejected: [], rolledBack: [], notFound: [], skipped: [], errors: [] }
  if (opt.reject.length) {
    const r = rejectSleepProposals(root, sea, opt.reject, { by: 'user', at: now })
    actions.rejected.push(...r.rejected); actions.skipped.push(...r.skipped.map((id) => 'reject:' + id))
    if (r.notFound.length) actions.notFound.push(...r.notFound.map((id) => 'reject:' + id))
  }
  for (const target of opt.rollback) {
    const r = rollbackSleepProposals(root, sea, target, { by: 'user', at: now })
    if (!r.ok) actions.errors.push(r.error || ('rollback failed: ' + target))
    else { actions.rolledBack.push(...r.rolledBack); actions.skipped.push(...r.skipped.map((id) => 'rollback:' + id)) }
  }

  // 复核：data.json 字节未被改动。
  const afterBuf = readFileSync(pth.data)
  const sourceUnchanged = sha256(afterBuf) === dataSha
  const elapsedMs = Date.now() - t0

  const out = {
    ...report,
    root,
    dryRun: !willApply,
    applyRequested: !!opt.applyProposals,
    apply: apply || { added: 0, skipped: report.proposals.length, applied: false },
    sourceUnchanged,
    dataPath: pth.data,
    dataSha256: dataSha,
    sleepMs: report.elapsedMs,
    elapsedMs,
    actions: (opt.reject.length || opt.rollback.length) ? actions : undefined,
    ledger: pth.ledger,
  }
  if (willApply) {
    const eff = effectiveSleep(root, sea)
    out.ledgerAfter = { total: eff.proposals.length, pending: eff.proposals.filter((x) => x.status === 'pending').length, batches: eff.batches.length }
  }

  // --emit：显式导出报告（不改变提案账）。
  let emitted = ''
  if (opt.emit !== null) {
    emitted = emitPath(opt, pth, now)
    mkdirSync(dirname(emitted), { recursive: true })
    if (/\.md$/i.test(emitted)) writeFileSync(emitted, reportMarkdown(out), 'utf8')
    else writeJsonAtomic(emitted, out)
    out.reportPath = emitted
  }

  const failed = (apply && apply.ok === false) || actions.errors.length > 0 || actions.notFound.length > 0 || !sourceUnchanged
  if (opt.json) {
    process.stdout.write(JSON.stringify(out, null, 1) + '\n')
  } else {
    const c = out.counts || {}
    process.stdout.write([
      '[consolidate] sea=' + sea + ' root=' + root + (willApply ? ' 写提案账' : ' dry-run（不写提案账；--emit 除外）'),
      '[consolidate] 卡 ' + (out.cards ? out.cards.total : 0) + '（活 ' + (out.cards ? out.cards.alive : 0) + '）· 合并提案 ' + (c.mergeProposals || 0) + ' · 冲突 ' + (c.conflictsConfirmed || 0) + ' · 旧标记 ' + (c.staleConflictMarkers || 0) + ' · 待复核 ' + (c.reviewProposals || 0) + '/' + (c.reviewCandidates || 0),
      '[consolidate] 近重复候选对 ' + (c.nearDupPairs || 0) + '（原始高分 ' + (c.rawNearDupPairs || 0) + '）· 旧句指纹 ' + String(out.contentHash || '').slice(0, 16) + '… · 耗时 ' + out.elapsedMs + 'ms',
      '[consolidate] 旧句未改：' + (out.sourceUnchanged ? '是（data.json 哈希一致）' : '否！') + ' · 数据：' + out.dataPath,
      willApply ? '[consolidate] 提案账 +' + (apply && apply.added || 0) + ' 条 → ' + pth.ledger : '[consolidate] 未写盘；加 --apply-proposals 才写提案账',
      emitted ? '[consolidate] 报告：' + emitted : '',
      (out.actions && (actions.rejected.length || actions.rolledBack.length || actions.notFound.length || actions.errors.length))
        ? '[consolidate] 动作：拒 ' + actions.rejected.length + ' / 回滚 ' + actions.rolledBack.length + ' / 跳过 ' + actions.skipped.length + ' / 未找到 ' + actions.notFound.length + (actions.errors.length ? ' / 错误 ' + actions.errors.join('; ') : '')
        : '',
    ].filter(Boolean).join('\n') + '\n')
  }
  return failed ? 1 : 0
}

const isMain = (() => {
  try {
    const entry = process.argv[1] ? resolve(process.argv[1]) : ''
    const self = fileURLToPath(import.meta.url)
    return process.platform === 'win32' ? entry.toLowerCase() === self.toLowerCase() : entry === self
  } catch { return false }
})()

if (isMain) process.exitCode = runCli(process.argv.slice(2))
