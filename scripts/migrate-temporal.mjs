#!/usr/bin/env node
/**
 * 双时态迁移（E2，2026-12-28）
 * =============================
 * 只补可选字段，不改旧文、不删旧卡、不升 schema 版本：
 *   - validFrom：缺的按 born 回填；无 born 的标 validFromMissing（不瞎编）
 *   - recordedAt：缺的按 learnedAt / 原话时间回填；没有的标 recordedAtMissing
 *   - validUntil 不动（缺省=仍有效）；改口/矛盾时由写路径写
 * 幂等：第二次 --apply 改动 0 条。
 *
 * 用法：
 *   node scripts/migrate-temporal.mjs                      # 默认 dry-run，只报数
 *   node scripts/migrate-temporal.mjs --apply --sea main   # 应用到某个海（先备份）
 *   node scripts/migrate-temporal.mjs --root <沙箱根> --sea <海> --apply --json
 *   node scripts/migrate-temporal.mjs --rollback latest    # 回滚最近一次备份
 *   node scripts/migrate-temporal.mjs --rollback <备份目录>
 * 安全：默认根是真实 live；--apply 到真实 live 必须显式带 --allow-live。
 */
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs'
import { homedir, userInfo } from 'node:os'
import { join, resolve } from 'node:path'

const argv = process.argv.slice(2)
const flags = { apply: false, dryRun: false, seas: [], root: '', backupDir: '', rollback: '', allowLive: false, json: false }
for (let i = 0; i < argv.length; i++) {
  const a = argv[i]
  if (a === '--apply') flags.apply = true
  else if (a === '--dry-run') flags.dryRun = true
  else if (a === '--allow-live') flags.allowLive = true
  else if (a === '--json') flags.json = true
  else if (a === '--sea' || a === '--seas') flags.seas.push(...String(argv[++i] || '').split(',').map((x) => x.trim()).filter(Boolean))
  else if (a.startsWith('--sea=')) flags.seas.push(...a.slice(6).split(',').map((x) => x.trim()).filter(Boolean))
  else if (a === '--root') flags.root = String(argv[++i] || '')
  else if (a.startsWith('--root=')) flags.root = a.slice(7)
  else if (a === '--backup-dir') flags.backupDir = String(argv[++i] || '')
  else if (a.startsWith('--backup-dir=')) flags.backupDir = a.slice(13)
  else if (a === '--rollback') flags.rollback = String(argv[++i] || 'latest')
  else if (a.startsWith('--rollback=')) flags.rollback = a.slice(11)
  else if (a === '-h' || a === '--help') { console.log('用法见文件头：--dry-run（默认）/ --apply / --sea / --root / --backup-dir / --rollback / --allow-live / --json'); process.exit(0) }
}
if (flags.apply) flags.dryRun = false
else flags.dryRun = true

const REAL_LIVE = (() => {
  try { return resolve(join(userInfo().homedir || homedir(), '.dsh', 'consciousness')) } catch { return resolve(join(homedir(), '.dsh', 'consciousness')) }
})()
const root = flags.root ? resolve(flags.root) : (process.env.CONSCIOUSNESS_HOME ? resolve(process.env.CONSCIOUSNESS_HOME) : REAL_LIVE)
const isRealLive = root.toLowerCase() === REAL_LIVE.toLowerCase()
const seasDir = join(root, 'seas')

const sha = (buf) => createHash('sha256').update(buf).digest('hex')
const now = Date.now()
const stamp = new Date(now).toISOString().replace(/[:.]/g, '-')

function textHash(p) {
  return sha(JSON.stringify([p && p.title, p && p.text, p && p.evidence, p && p.said, p && p.replied, p && p.after]))
}

function migrateData(data) {
  const stat = { scanned: 0, changed: 0, filledValidFrom: 0, filledRecordedAt: 0, missingBorn: 0, missingRecorded: 0, alreadyHaveValidFrom: 0, alreadyHaveRecordedAt: 0, textChanged: 0, validUntilSet: 0 }
  const points = Array.isArray(data.points) ? data.points : []
  for (const p of points) {
    stat.scanned++
    if (Number(p.validUntil) > 0) stat.validUntilSet++
    const beforeText = textHash(p)
    const ops = []
    if (Number(p.validFrom) > 0) {
      stat.alreadyHaveValidFrom++
    } else if (Number(p.born) > 0) {
      p.validFrom = Number(p.born)
      if (p.bornEstimated) p.validFromEstimated = true
      ops.push('validFrom')
      stat.filledValidFrom++
    } else if (p.validFromMissing !== true) {
      p.validFromMissing = true
      ops.push('validFromMissing')
      stat.missingBorn++
    } else {
      stat.missingBorn++
    }
    if (Number(p.recordedAt) > 0) {
      stat.alreadyHaveRecordedAt++
    } else {
      const rec = Number(p.learnedAt) || Number(p.evidenceRef && p.evidenceRef.at) || 0
      if (rec > 0) {
        p.recordedAt = rec
        if (!Number(p.learnedAt) && p.evidenceRef && p.evidenceRef.at) p.recordedAtSource = 'evidenceRef'
        ops.push('recordedAt')
        stat.filledRecordedAt++
      } else if (p.recordedAtMissing !== true) {
        p.recordedAtMissing = true
        ops.push('recordedAtMissing')
        stat.missingRecorded++
      } else {
        stat.missingRecorded++
      }
    }
    if (ops.length) {
      p.temporalMigratedAt = now
      p.temporalMigratedOps = ops
      stat.changed++
      if (textHash(p) !== beforeText) stat.textChanged++
    } else if (textHash(p) !== beforeText) {
      stat.textChanged++
    }
  }
  return stat
}

function listSeas() {
  try {
    return readdirSync(seasDir, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name).sort()
  } catch { return [] }
}

function rollback() {
  let dir = flags.rollback
  if (dir === 'latest' || dir === '') {
    const backupsRoot = join(root, 'backups')
    let cands = []
    try { cands = readdirSync(backupsRoot).filter((n) => n.startsWith('temporal-')).map((n) => join(backupsRoot, n)).filter((d) => existsSync(join(d, 'manifest.json'))) } catch {}
    cands.sort()
    dir = cands[cands.length - 1] || ''
  }
  dir = resolve(dir)
  if (!dir || !existsSync(join(dir, 'manifest.json'))) {
    console.error('[temporal-migrate] 找不到备份 manifest：' + (dir || '(无)'))
    process.exit(2)
  }
  if (isRealLive && !flags.allowLive) {
    console.error('[temporal-migrate] 拒绝回滚真实 live 根（' + REAL_LIVE + '）：要回滚请显式加 --allow-live。')
    process.exit(2)
  }
  const manifest = JSON.parse(readFileSync(join(dir, 'manifest.json'), 'utf8'))
  const restored = []
  for (const e of manifest.entries || []) {
    const src = join(dir, e.backupFile)
    const dst = join(root, 'seas', e.sea, 'data.json')
    if (!existsSync(src)) { restored.push({ sea: e.sea, ok: false, why: '备份文件不在' }); continue }
    const buf = readFileSync(src)
    if (e.sha256Original && sha(buf) !== e.sha256Original) { restored.push({ sea: e.sea, ok: false, why: '备份哈希不符' }); continue }
    mkdirSync(join(root, 'seas', e.sea), { recursive: true })
    const tmp = dst + '.tmp-' + process.pid
    writeFileSync(tmp, buf)
    renameSync(tmp, dst)
    restored.push({ sea: e.sea, ok: true, bytes: buf.length })
  }
  const out = { ok: restored.every((r) => r.ok), action: 'rollback', root, backupDir: dir, restored, at: new Date(now).toISOString() }
  if (flags.json) console.log(JSON.stringify(out, null, 1))
  else {
    console.log('[temporal-migrate] 回滚完成：' + restored.map((r) => r.sea + (r.ok ? ' ✔' : ' ✘ ' + r.why)).join('、'))
    console.log('[temporal-migrate] 备份目录：' + dir)
  }
  process.exit(out.ok ? 0 : 1)
}

if (flags.rollback) rollback()

if (flags.apply && isRealLive && !flags.allowLive) {
  console.error('[temporal-migrate] 拒绝写真实 live 根（' + REAL_LIVE + '）：--apply 需要显式 --allow-live。默认先 dry-run 报数。')
  process.exit(2)
}

const allSeas = listSeas()
const targetSeas = flags.seas.length ? allSeas.filter((s) => flags.seas.includes(s)) : allSeas
const missingSeas = flags.seas.filter((s) => !allSeas.includes(s))

const result = {
  ok: true, action: flags.apply ? 'apply' : 'dry-run', root, realLive: isRealLive,
  at: new Date(now).toISOString(), seas: {}, missingSeas, backupDir: '', backupEntries: [],
  totals: { seas: 0, scanned: 0, changed: 0, filledValidFrom: 0, filledRecordedAt: 0, missingBorn: 0, missingRecorded: 0, textChanged: 0 },
}
let backupDir = ''
const backupEntries = []
for (const sea of targetSeas) {
  const dataPath = join(seasDir, sea, 'data.json')
  if (!existsSync(dataPath)) continue
  let raw, data
  try {
    raw = readFileSync(dataPath)
    data = JSON.parse(raw.toString('utf8'))
  } catch (e) {
    result.ok = false
    result.seas[sea] = { ok: false, err: '读/解析失败：' + String((e && e.message) || e).slice(0, 120) }
    continue
  }
  const stat = migrateData(data)
  const entry = { sea, ...stat, ok: true, applied: false }
  if (flags.apply && stat.changed > 0) {
    if (!backupDir) {
      backupDir = flags.backupDir ? resolve(flags.backupDir) : join(root, 'backups', 'temporal-' + stamp)
      mkdirSync(backupDir, { recursive: true })
    }
    const bfile = sea + '.data.json'
    writeFileSync(join(backupDir, bfile), raw)
    backupEntries.push({ sea, backupFile: bfile, sha256Original: sha(raw), points: stat.scanned })
    const tmp = dataPath + '.tmp-' + process.pid
    writeFileSync(tmp, JSON.stringify(data, null, 1) + '\n', 'utf8')
    renameSync(tmp, dataPath)
    entry.applied = true
  }
  result.seas[sea] = entry
  for (const k of ['scanned', 'changed', 'filledValidFrom', 'filledRecordedAt', 'missingBorn', 'missingRecorded', 'textChanged']) result.totals[k] += stat[k] || 0
  result.totals.seas++
}
if (flags.apply && backupDir && backupEntries.length) {
  const manifest = { version: 1, createdAt: new Date(now).toISOString(), root, entries: backupEntries, totals: result.totals }
  writeFileSync(join(backupDir, 'manifest.json'), JSON.stringify(manifest, null, 1) + '\n', 'utf8')
  result.backupDir = backupDir
  result.backupEntries = backupEntries.map((e) => ({ sea: e.sea, backupFile: e.backupFile, sha256Original: e.sha256Original }))
}
if (missingSeas.length) result.warnings = ['这些海不存在：' + missingSeas.join(', ')]

if (flags.json) {
  console.log(JSON.stringify(result, null, 1))
} else {
  console.log('[temporal-migrate] ' + (flags.dryRun ? 'DRY-RUN（没写盘）' : 'APPLY') + ' · 根：' + root + (isRealLive ? '（真实 live）' : ''))
  for (const [sea, s] of Object.entries(result.seas)) {
    if (!s.ok) { console.log('  ' + sea + '：失败 ' + s.err); continue }
    console.log('  ' + sea + '：扫 ' + s.scanned + '，改 ' + s.changed
      + '（validFrom +' + s.filledValidFrom + '，recordedAt +' + s.filledRecordedAt
      + '，无 born 缺省 ' + s.missingBorn + '，无记于缺省 ' + s.missingRecorded + '）；旧文改动 ' + s.textChanged
      + (s.applied ? '；已写盘' : ''))
  }
  console.log('  合计：海 ' + result.totals.seas + '，改 ' + result.totals.changed + '，旧文改动 ' + result.totals.textChanged
    + (result.backupDir ? '；备份在 ' + result.backupDir : ''))
  if (missingSeas.length) console.log('  注意：' + missingSeas.join(', ') + ' 不存在')
}
process.exit(result.ok ? 0 : 1)
