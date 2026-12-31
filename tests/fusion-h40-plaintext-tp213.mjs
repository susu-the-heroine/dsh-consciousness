/** T-P2-13：H40 停写演练（沙箱）+ 旧明文备份清点/清理（保留最新 N、确认+H40 加密包双闸、收据不落正文）。 */
import './helpers/test-isolation.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { spawnSync } from 'node:child_process'
import { verifyAuditChain, readAuditRecords } from '../lib/audit-chain.js'
import { TEST_HOME, childEnv } from './helpers/test-isolation.mjs'

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const sha = (p) => createHash('sha256').update(readFileSync(p)).digest('hex')
const PASS = 'drill-pass-tp213-9f3a'

function seedRoot(home) {
  const root = join(home, '.dsh', 'consciousness')
  mkdirSync(join(root, 'seas', 'main', 'raw'), { recursive: true })
  mkdirSync(join(root, 'identity'), { recursive: true }); mkdirSync(join(root, 'state'), { recursive: true }); mkdirSync(join(root, 'ledger'), { recursive: true })
  writeFileSync(join(root, 'seas', 'main', 'data.json'), JSON.stringify({ points: [{ id: 1, title: '卡一', text: '正文一' }, { id: 2, title: '卡二', text: '正文二', archived: true }], edges: [{ a: 1, b: 2, type: 'related', w: 0.6 }] }), 'utf8')
  writeFileSync(join(root, 'seas', 'main', 'raw', '2026-12-31.jsonl'), '{"at":1,"who":"user","text":"原话一"}\n', 'utf8')
  writeFileSync(join(root, 'identity', 'identity.json'), '{"name":"小海"}\n', 'utf8')
  writeFileSync(join(root, 'ledger', 'conservation.jsonl'), '{"k":"mem"}\n', 'utf8')
  mkdirSync(join(root, 'backups', 'main'), { recursive: true })
  writeFileSync(join(root, 'backups', 'main', '20261201-120000.json'), '{"old":1}\n', 'utf8')
  return root
}
const run = (script, args, env) => spawnSync(process.execPath, [join(REPO, 'scripts', script), ...args], { cwd: REPO, encoding: 'utf8', env, timeout: 5 * 60 * 1000, maxBuffer: 64 * 1024 * 1024 })
const childEnvFor = (home, root, extra = {}) => ({ ...childEnv({ home, root, extra }), HOME: home, USERPROFILE: home })

test('T-P2-13 H40 停写演练：备份前后 root 逐文件不变；错口令拒；恢复到新目录缺0/多0/差0；写锁存在时拒绝', () => {
  const home = mkdtempSync(join(TEST_HOME, 'h40-drill-'))
  const root = seedRoot(home)
  const dataSha = sha(join(root, 'seas', 'main', 'data.json'))
  const rawSha = sha(join(root, 'seas', 'main', 'raw', '2026-12-31.jsonl'))
  const outDir = join(home, 'h40-out')
  const env = childEnvFor(home, root, { C2_BACKUP_PASSPHRASE: PASS })
  const r = run('h40-stopwrite-drill.mjs', ['--root', root, '--out', outDir, '--json', '--keep-out'], env)
  assert.equal(r.status, 0, r.stdout.slice(0, 1200) + r.stderr.slice(0, 400))
  const j = JSON.parse(r.stdout)
  assert.equal(j.ok, true)
  assert.equal(j.rootUnchanged, true, '停写窗口内 root 应无变化')
  assert.equal(j.backup.encrypted, true)
  assert.equal(j.verify.ok, true)
  assert.equal(j.restore.verifiedAfterWrite, true)
  assert.deepEqual(j.mismatch.missing, []); assert.deepEqual(j.mismatch.extra, []); assert.deepEqual(j.mismatch.changed, [])
  assert.deepEqual(j.mismatch.dirsMissing, []); assert.deepEqual(j.mismatch.dirsExtra, [])
  assert.ok(j.stages.every((s) => s.ok), JSON.stringify(j.stages.filter((s) => !s.ok)))
  assert.ok(j.stages.some((s) => s.stage === 'wrong-pass' && s.ok), '应验过错口令被拒')
  // root 一个字节没动
  assert.equal(sha(join(root, 'seas', 'main', 'data.json')), dataSha)
  assert.equal(sha(join(root, 'seas', 'main', 'raw', '2026-12-31.jsonl')), rawSha)
  // 备份文件在 root 外；恢复目录内容与源一致
  const outFiles = readdirSync(outDir)
  assert.ok(outFiles.some((f) => f.endsWith('.shbak')), '没产生 .shbak')
  assert.ok(outFiles.some((f) => f.startsWith('restored-')), '没留恢复目录（--keep-out）')
  const restored = join(outDir, outFiles.find((f) => f.startsWith('restored-')))
  assert.equal(sha(join(restored, 'seas', 'main', 'data.json')), dataSha)
  // 演练进审计（backup-drill），链通
  const auditFile = join(home, '.dsh', 'consciousness-audit.log')
  assert.ok(readAuditRecords({ file: auditFile }).some((x) => x.k === 'access' && x.a === 'backup-drill'), '演练没进访问审计')
  const v = verifyAuditChain({ file: auditFile, env: {} })
  assert.equal(v.ok, true, JSON.stringify(v.problems))

  // 写锁存在 → 拒绝演练（不是停写状态）
  writeFileSync(join(root, 'seas', 'main', 'data.json.lock'), '{"pid":1}', 'utf8')
  const lk = run('h40-stopwrite-drill.mjs', ['--root', root, '--out', join(home, 'h40-out2'), '--json'], env)
  assert.equal(lk.status, 1, lk.stdout.slice(0, 800))
  const lj = JSON.parse(lk.stdout)
  assert.equal(lj.ok, false)
  assert.match(String(lj.error || ''), /写锁/)
  assert.equal(sha(join(root, 'seas', 'main', 'data.json')), dataSha, '被拒的演练也不该动 root')

  // 缺口令 → 参数/安全拒绝（exit 2）
  const noPass = { ...env }; delete noPass.C2_BACKUP_PASSPHRASE
  const np = run('h40-stopwrite-drill.mjs', ['--root', root, '--out', join(home, 'h40-out3'), '--json', '--allow-locks'], noPass)
  assert.equal(np.status, 2, np.stdout.slice(0, 400))
})

test('T-P2-13 明文备份：只读清点（不吐正文）；清理默认 dry-run；apply 要确认 + H40 加密包；保留最新 N 与 vectors 伴随；收据不含正文', () => {
  const home = mkdtempSync(join(TEST_HOME, 'plain-'))
  const root = join(home, '.dsh', 'consciousness')
  const bdir = join(root, 'backups', 'main')
  mkdirSync(bdir, { recursive: true }); mkdirSync(join(root, 'seas', 'main'), { recursive: true })
  mkdirSync(join(root, 'seas', 'main', 'raw'), { recursive: true })
  mkdirSync(join(home, '.dsh', 'consciousness-mirror', 'main'), { recursive: true })
  mkdirSync(join(home, 'Desktop'), { recursive: true })
  mkdirSync(join(home, '.dsh', 'consciousness-seas', 'main'), { recursive: true })
  mkdirSync(join(home, '.dsh', 'consciousness-log-backups', '2026'), { recursive: true })
  mkdirSync(join(home, '.dsh', 'backups-h40'), { recursive: true })
  const SECRET = 'TOP-SECRET-TP213-旧港77号'
  writeFileSync(join(root, 'seas', 'main', 'data.json'), JSON.stringify({ points: [{ id: 1, title: 'secret', text: SECRET }] }), 'utf8')
  writeFileSync(join(root, 'seas', 'main', 'raw', '2026-12-31.jsonl'), JSON.stringify({ text: SECRET }) + '\n', 'utf8')
  writeFileSync(join(home, '.dsh', 'consciousness-mirror', 'main', '_data.full.json'), JSON.stringify({ text: SECRET }), 'utf8')
  writeFileSync(join(home, 'Desktop', '识海-导出-20261231.json'), JSON.stringify({ text: SECRET }), 'utf8')
  writeFileSync(join(home, '.dsh', 'consciousness-seas', 'main', 'data.json'), JSON.stringify({ text: SECRET }), 'utf8')
  writeFileSync(join(home, '.dsh', 'consciousness-log-backups', '2026', 'a.log'), JSON.stringify({ text: SECRET }) + '\n', 'utf8')
  const shbak = join(home, '.dsh', 'backups-h40', 'shihai-backup-20261231.shbak')
  writeFileSync(shbak, 'ENCRYPTED-CANARY-' + SECRET, 'utf8')
  // 25 份写前备份：每份 data + vectors.json + vectors.bin（共 75 文件）
  for (let i = 1; i <= 25; i++) {
    const ts = '202612' + String(i).padStart(2, '0') + '-120000'
    writeFileSync(join(bdir, ts + '.json'), JSON.stringify({ points: [{ id: i, text: SECRET }] }), 'utf8')
    writeFileSync(join(bdir, ts + '.vectors.json'), '[]', 'utf8')
    writeFileSync(join(bdir, ts + '.vectors.bin'), 'VEC', 'utf8')
  }
  const env = childEnvFor(home, root)

  // 清点（只读）
  const inv = run('plaintext-backup-inventory.mjs', ['--home', home, '--root', root, '--keep', '20', '--json'], env)
  assert.equal(inv.status, 0, inv.stderr)
  const ij = JSON.parse(inv.stdout)
  const pw = ij.categories.find((c) => c.key === 'per-write-backups')
  const mir = ij.categories.find((c) => c.key === 'mirror')
  const desk = ij.categories.find((c) => c.key === 'desktop-copies')
  const old = ij.categories.find((c) => c.key === 'old-root')
  const enc = ij.categories.find((c) => c.key === 'h40-encrypted')
  assert.equal(pw.files, 75)
  assert.equal(pw.bySea[0].dataBackups, 25)
  assert.equal(ij.reclaimable.files, 15, '保留 20 份应可清 5 份×3 文件')
  let expectedReclaim = 0
  for (let i = 1; i <= 5; i++) {
    const ts = '202612' + String(i).padStart(2, '0') + '-120000'
    for (const suf of ['.json', '.vectors.json', '.vectors.bin']) expectedReclaim += readFileSync(join(bdir, ts + suf)).length
  }
  assert.equal(ij.reclaimable.bytes, expectedReclaim, '估算可清字节应与候选一致')
  assert.equal(pw.bySea[0].reclaimBytes, expectedReclaim)
  assert.ok(mir.files >= 1 && desk.files >= 1 && old.files >= 1 && enc.files === 1, '分类清点缺项：' + JSON.stringify(ij.categories.map((c) => [c.key, c.files])))
  assert.ok(!inv.stdout.includes(SECRET), '清点输出泄了正文')

  // dry-run：不删
  const dry = run('plaintext-backup-clean.mjs', ['--home', home, '--root', root, '--keep', '20', '--json'], env)
  assert.equal(dry.status, 0, dry.stderr)
  const dj = JSON.parse(dry.stdout)
  assert.equal(dj.dryRun, true); assert.equal(dj.files, 15); assert.equal(dj.deleted, 0)
  assert.equal(readdirSync(bdir).length, 75, 'dry-run 不应删文件')
  assert.ok(!dry.stdout.includes(SECRET))

  // apply 缺 H40 / 确认串不对 → 拒绝
  const noH = run('plaintext-backup-clean.mjs', ['--home', home, '--root', root, '--keep', '20', '--apply', '--confirm', 'CLEAN PLAINTEXT BACKUPS', '--json'], env)
  assert.equal(noH.status, 2)
  assert.match(JSON.parse(noH.stdout).error, /H40/)
  const badC = run('plaintext-backup-clean.mjs', ['--home', home, '--root', root, '--keep', '20', '--apply', '--confirm', 'nope', '--h40-backup', shbak, '--json'], env)
  assert.equal(badC.status, 2)
  assert.equal(readdirSync(bdir).length, 75)

  // apply：删旧 5 份（01–05）及伴随、留 06–25、当前数据/加密包不动、写收据
  const dataSha = sha(join(root, 'seas', 'main', 'data.json'))
  const ap = run('plaintext-backup-clean.mjs', ['--home', home, '--root', root, '--keep', '20', '--apply', '--confirm', 'CLEAN PLAINTEXT BACKUPS', '--h40-backup', shbak, '--json'], env)
  assert.equal(ap.status, 0, ap.stdout + ap.stderr)
  const aj = JSON.parse(ap.stdout)
  assert.equal(aj.ok, true); assert.equal(aj.deleted, 15); assert.equal(aj.files, 15)
  assert.equal(readdirSync(bdir).length, 60)
  for (let i = 1; i <= 5; i++) {
    const ts = '202612' + String(i).padStart(2, '0') + '-120000'
    for (const suf of ['.json', '.vectors.json', '.vectors.bin']) assert.equal(existsSync(join(bdir, ts + suf)), false, '应删掉 ' + ts + suf)
  }
  for (let i = 6; i <= 25; i++) {
    const ts = '202612' + String(i).padStart(2, '0') + '-120000'
    assert.equal(existsSync(join(bdir, ts + '.json')), true, '应保留 ' + ts)
    assert.equal(existsSync(join(bdir, ts + '.vectors.bin')), true)
  }
  assert.equal(sha(join(root, 'seas', 'main', 'data.json')), dataSha, '清理不应改当前 data.json')
  assert.equal(existsSync(join(root, 'seas', 'main', 'data.json')), true)
  assert.equal(existsSync(join(home, '.dsh', 'consciousness-mirror', 'main', '_data.full.json')), true)
  assert.equal(existsSync(shbak), true)
  assert.ok(aj.receipt && /^ops\//.test(aj.receipt), '应写收据：' + aj.receipt)
  const receipt = readFileSync(join(root, aj.receipt), 'utf8')
  assert.ok(!receipt.includes(SECRET), '收据泄了正文')
  assert.ok(!ap.stdout.includes(SECRET))
  assert.ok(receipt.includes('20261201-120000'), '收据应列被删文件名')
  assert.ok(receipt.includes('sha16'), '收据应带 H40 备份指纹')
  // 再跑一次：0 可清
  const again = run('plaintext-backup-clean.mjs', ['--home', home, '--root', root, '--keep', '20', '--apply', '--confirm', 'CLEAN PLAINTEXT BACKUPS', '--h40-backup', shbak, '--json'], env)
  assert.equal(again.status, 0)
  assert.equal(JSON.parse(again.stdout).files, 0)
  // 清理事件进审计链，链通
  const auditFile = join(home, '.dsh', 'consciousness-audit.log')
  const rows = readAuditRecords({ file: auditFile })
  assert.ok(rows.some((r) => r.k === 'access' && r.a === 'cleanup'), '清理没进访问审计')
  assert.ok(!JSON.stringify(rows).includes(SECRET))
  const v = verifyAuditChain({ file: auditFile, env: {} })
  assert.equal(v.ok, true, JSON.stringify(v.problems))
})
