/**
 * H40 · 整根加密备份/恢复 gate 测试（临时 HOME/root；不碰 live；不改 H5 包）
 * 覆盖：往返一致、加密不泄明文、排除 key/凭证/缓存/旧备份、错误口令/损坏/截断/路径穿越/缺文件/哈希不符、
 *       非空 out 拒绝/force+confirm 覆盖/默认新目录、dry-run/verify-only、CLI 安全（不收命令行口令）、零新依赖。
 */
import './helpers/test-isolation.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { spawnSync } from 'node:child_process'
import { realLiveRoot, TEST_HOME } from './helpers/test-isolation.mjs'
import { buildManifest, sealBackup, validateRelPath, FORMAT, sha256Buf, DEFAULT_EXCLUDES } from '../scripts/backup-full.mjs'

const WORK = fileURLToPath(new URL('..', import.meta.url))
const PASS = 'H40-Test-Passphrase-2f9a7c'
const TOKEN = 'H40CANARY-' + Math.random().toString(36).slice(2, 10)
const CANARY = 'TOP-SECRET-CANARY-' + TOKEN
const CANARY2 = 'RAW-CANARY-' + TOKEN

function tmpBase() { return mkdtempSync(join(TEST_HOME, 'h40-')) }
function runCli(script, args, env = {}, { omitPass = false } = {}) {
  const e = { ...process.env, ...env }
  if (omitPass) delete e.C2_BACKUP_PASSPHRASE
  if (!('C2_BACKUP_PASSPHRASE' in env) && !omitPass) e.C2_BACKUP_PASSPHRASE = PASS
  return spawnSync(process.execPath, [join(WORK, 'scripts', script), ...args], { cwd: WORK, env: e, encoding: 'utf8', timeout: 60000, windowsHide: true })
}
function parseJson(r) { try { return JSON.parse(String(r.stdout || '').trim()) } catch { return null } }
function listFiles(dir, base = dir) {
  const out = []
  let es = []
  try { es = readdirSync(dir, { withFileTypes: true }) } catch { return out }
  for (const e of es) {
    const p = join(dir, e.name)
    if (e.isDirectory()) out.push(...listFiles(p, base))
    else if (e.isFile()) out.push(relative(base, p).replace(/\\/g, '/'))
  }
  return out.sort()
}
function hashTree(dir) {
  const out = {}
  for (const f of listFiles(dir)) {
    const st = statSync(join(dir, f))
    out[f] = { size: st.size, sha256: createHash('sha256').update(readFileSync(join(dir, f))).digest('hex') }
  }
  return out
}
function writeFile(root, rel, content) {
  const p = join(root, ...rel.split('/'))
  mkdirSync(join(p, '..'), { recursive: true })
  writeFileSync(p, content)
}

/** 合成一个“像识海 root”的小库（含应排除的 key/凭证/缓存/旧备份/锁/临时）。 */
function seedRoot(base) {
  const root = join(base, 'root')
  const files = {
    'seas/main/data.json': JSON.stringify({ points: [{ id: 1, title: 'H40 测试卡', text: '可恢复' }], edges: [] }),
    'seas/main/raw/2026-12-29.jsonl': JSON.stringify({ who: 'user', text: CANARY2 }) + '\n',
    'seas/main/meta.json': JSON.stringify({ count: 1 }),
    'seas/alpha/data.json': JSON.stringify({ points: [], edges: [] }),
    'identity/identity.json': JSON.stringify({ name: '测试鱼', secrets: CANARY }),
    'identity/persona.json': '{"tone":"先核事实"}',
    'state/governance/main.json': '{"at":1}',
    'state/write-ops/main.jsonl': '{"opId":"wo-test","mode":"shadow"}\n',
    'ledger/conservation.jsonl': '{"k":"mem","p0":0}\n',
    'ops/turns/2026-12-29.jsonl': '{"turnId":"t1"}\n',
    'pins.json': '{"pins":[]}',
    'top.txt': 'H40 top file\n',
  }
  for (const [rel, content] of Object.entries(files)) writeFile(root, rel, content)
  mkdirSync(join(root, 'empty-dir'), { recursive: true })
  // 应被默认排除的东西（内容都是可检测 canary）
  writeFile(root, 'backups/old-backup.json', 'OLD-BACKUP-' + TOKEN)
  writeFile(root, 'seas/main/data.json.bak-20261229', 'BAK-' + TOKEN)
  writeFile(root, 'seas/main/data.json.decay_2026-12-28.bak', 'BAK2-' + TOKEN)
  writeFile(root, 'cache/big.bin', 'CACHE-' + TOKEN)
  writeFile(root, 'tmp/scratch.txt', 'TMP-' + TOKEN)
  writeFile(root, 'keys/server.key', 'KEY-' + TOKEN)
  writeFile(root, '.credentials.json', 'CRED-' + TOKEN)
  writeFile(root, 'identity/api-token.txt', 'TOKEN-' + TOKEN)
  writeFile(root, 'ops/write-lock.json', '{"pid":1}')
  writeFile(root, 'state/conservation-stop.json.bak-001', 'STOPBAK-' + TOKEN)
  let symlinkMade = false
  try { symlinkSync(join(root, 'pins.json'), join(root, 'state', 'link-to-pins')); symlinkMade = true } catch {}
  return { root, files, symlinkMade }
}

function manifestBase(entries, { dirs = [], root = 'C:/fake-root' } = {}) {
  return {
    format: FORMAT, version: 1, createdAt: new Date().toISOString(), root,
    fileCount: entries.length, totalBytes: entries.reduce((n, e) => n + e.size, 0), dirCount: dirs.length,
    include: [], exclude: [], defaultExcludes: [...DEFAULT_EXCLUDES], entries, dirs, excluded: [],
  }
}

test('H40 往返：备份→verify→restore 逐文件 sha 一致；默认排除 key/凭证/缓存/旧备份/锁；密文无明文/口令', () => {
  const base = tmpBase()
  const liveBefore = (() => { try { return createHash('sha256').update(readFileSync(join(realLiveRoot(), 'seas', 'main', 'data.json'))).digest('hex') } catch { return null } })()
  try {
    const { root, files, symlinkMade } = seedRoot(base)
    const before = hashTree(root)
    const { manifest } = buildManifest(root)
    const inc = manifest.entries.map((e) => e.path)
    assert.ok(inc.includes('seas/main/data.json'))
    assert.ok(inc.includes('seas/main/raw/2026-12-29.jsonl'))
    assert.ok(inc.includes('identity/identity.json'))
    assert.ok(inc.includes('state/write-ops/main.jsonl'))
    assert.ok(inc.includes('pins.json'))
    const badPaths = ['backups/old-backup.json', 'seas/main/data.json.bak-20261229', 'cache/big.bin', 'tmp/scratch.txt', 'keys/server.key', '.credentials.json', 'identity/api-token.txt', 'ops/write-lock.json', 'state/conservation-stop.json.bak-001']
    for (const bad of badPaths) {
      assert.equal(inc.includes(bad), false, '不应进包：' + bad)
    }
    // 目录级排除（backups/cache/tmp/keys）记录目录本身；文件级排除记录文件
    for (const badDir of ['backups', 'cache', 'tmp', 'keys']) {
      assert.equal(manifest.excluded.some((x) => x.path === badDir), true, 'excluded 缺目录：' + badDir)
    }
    for (const badFile of ['seas/main/data.json.bak-20261229', '.credentials.json', 'identity/api-token.txt', 'ops/write-lock.json', 'state/conservation-stop.json.bak-001']) {
      assert.equal(manifest.excluded.some((x) => x.path === badFile), true, 'excluded 缺文件：' + badFile)
    }
    if (symlinkMade) assert.equal(manifest.excluded.some((x) => x.path === 'state/link-to-pins' && x.reason === 'symlink'), true, '符号链接应跳过并记录')
    assert.equal(manifest.fileCount, manifest.entries.length)
    assert.equal(manifest.totalBytes, manifest.entries.reduce((n, e) => n + e.size, 0))

    const outDir = join(base, 'backups-out')
    const r1 = runCli('backup-full.mjs', ['--root', root, '--out', outDir, '--json'], { C2_BACKUP_PASSPHRASE: PASS })
    assert.equal(r1.status, 0, r1.stderr + r1.stdout)
    const b = parseJson(r1)
    assert.equal(b.ok, true); assert.equal(b.encrypted, true); assert.equal(b.dryRun, false)
    assert.equal(b.files, manifest.fileCount); assert.equal(b.totalBytes, manifest.totalBytes)
    assert.ok(existsSync(b.backupFile)); assert.equal(statSync(b.backupFile).size, b.backupBytes)
    assert.equal(createHash('sha256').update(readFileSync(b.backupFile)).digest('hex'), b.backupSha256)
    assert.ok(b.backupFile.endsWith('.shbak'))
    // 密文不出现明文/口令/路径
    const enc = readFileSync(b.backupFile)
    for (const needle of [PASS, CANARY, CANARY2, 'TOP-SECRET', 'seas/main/raw', 'identity/identity.json', 'H40 top file']) {
      assert.equal(enc.includes(Buffer.from(needle)), false, '密文出现明文：' + needle.slice(0, 24))
    }
    for (const needle of [PASS, CANARY, CANARY2]) {
      assert.equal(String(r1.stdout + r1.stderr).includes(needle), false, '输出泄漏：' + needle.slice(0, 20))
    }
    assert.deepEqual(hashTree(root), before, '备份改了 root（应只读）')

    // verify-only（不写）
    const v = runCli('restore-full.mjs', ['--backup', b.backupFile, '--verify-only', '--json'], { C2_BACKUP_PASSPHRASE: PASS })
    assert.equal(v.status, 0, v.stderr + v.stdout)
    const vj = parseJson(v)
    assert.equal(vj.ok, true); assert.equal(vj.verified, true); assert.equal(vj.mode, 'verify-only'); assert.equal(vj.files, manifest.fileCount)
    assert.equal(String(v.stdout + v.stderr).includes(PASS), false)

    // 错口令拒绝、不写 out
    const wrongOut = join(base, 'wrong-out')
    const w = runCli('restore-full.mjs', ['--backup', b.backupFile, '--out', wrongOut, '--json'], { C2_BACKUP_PASSPHRASE: 'WRONG-' + PASS })
    assert.notEqual(w.status, 0); assert.equal(parseJson(w)?.ok, false)
    assert.equal(existsSync(wrongOut), false, '错口令不应创建 out')
    assert.match(parseJson(w)?.error || '', /认证失败|口令错误|损坏/)

    // 正常恢复
    const out = join(base, 'restored')
    const r2 = runCli('restore-full.mjs', ['--backup', b.backupFile, '--out', out, '--json'], { C2_BACKUP_PASSPHRASE: PASS })
    assert.equal(r2.status, 0, r2.stderr + r2.stdout)
    const rj = parseJson(r2)
    assert.equal(rj.ok, true); assert.equal(rj.mode, 'restore'); assert.equal(rj.written, manifest.fileCount); assert.equal(rj.verifiedAfterWrite, true)
    for (const e of manifest.entries) {
      const p = join(out, ...e.path.split('/'))
      assert.ok(existsSync(p), '缺恢复文件：' + e.path)
      assert.equal(sha256Buf(readFileSync(p)), e.sha256, 'sha 不符：' + e.path)
    }
    assert.deepEqual(listFiles(out), inc, '恢复文件清单应与 manifest 完全一致')
    for (const bad of ['backups/old-backup.json', 'cache/big.bin', 'keys/server.key', '.credentials.json', 'identity/api-token.txt']) {
      assert.equal(existsSync(join(out, ...bad.split('/'))), false, '排除项被恢复：' + bad)
    }
    assert.equal(existsSync(join(out, 'empty-dir')), true, '空目录应恢复')
    // 真实 live 未被本测试写（canary 不出现；根本不在 live 下；live 一致性留给 guard 快照）
    assert.equal(String(root).toLowerCase().startsWith(String(realLiveRoot()).toLowerCase()), false)
    try { assert.equal(readFileSync(join(realLiveRoot(), 'seas', 'main', 'data.json'), 'utf8').includes(TOKEN), false) } catch {}
  } finally { rmSync(base, { recursive: true, force: true }) }
})

test('H40 损坏/错口令/截断：认证失败拒绝，不落半截/不建 out', () => {
  const base = tmpBase()
  try {
    const { root } = seedRoot(base)
    const r = runCli('backup-full.mjs', ['--root', root, '--out', join(base, 'out'), '--json'], { C2_BACKUP_PASSPHRASE: PASS })
    assert.equal(r.status, 0)
    const file = parseJson(r).backupFile
    const orig = readFileSync(file)
    const variants = []
    // 篡改 tag 最后 1 字节
    const t1 = Buffer.from(orig); t1[t1.length - 1] ^= 0x5a; variants.push(['tag', t1])
    // 篡改密文中部
    const t2 = Buffer.from(orig); t2[Math.floor(t2.length / 2)] ^= 0x01; variants.push(['cipher', t2])
    // 篡改头部（salt/nonce 区）
    const t3 = Buffer.from(orig); t3[12] ^= 0x01; variants.push(['header', t3])
    // 截断
    variants.push(['truncated', orig.subarray(0, Math.floor(orig.length / 2))])
    for (const [name, buf] of variants) {
      const f = join(base, `bad-${name}.shbak`); writeFileSync(f, buf)
      const out = join(base, `out-${name}`)
      const rr = runCli('restore-full.mjs', ['--backup', f, '--out', out, '--json'], { C2_BACKUP_PASSPHRASE: PASS })
      assert.notEqual(rr.status, 0, name + ' 应拒绝')
      assert.equal(parseJson(rr)?.ok, false, name)
      assert.equal(existsSync(out), false, name + ' 不应留下 out')
      const vv = runCli('restore-full.mjs', ['--backup', f, '--verify-only', '--json'], { C2_BACKUP_PASSPHRASE: PASS })
      assert.notEqual(vv.status, 0, name + ' verify 应拒绝')
    }
  } finally { rmSync(base, { recursive: true, force: true }) }
})

test('H40 路径穿越/恶意 manifest/缺文件/哈希不符：全部拒绝且不写出 out', () => {
  const base = tmpBase()
  try {
    const good = Buffer.from('hello-h40')
    const bads = [
      ['traversal', '../evil.txt'],
      ['absolute', '/evil.txt'],
      ['drive', 'C:/evil.txt'],
      ['nested-traversal', 'a/../../evil.txt'],
      ['backslash', 'a\\evil.txt'],
    ]
    for (const [name, p] of bads) {
      const entries = [{ path: p, sha256: sha256Buf(good), size: good.length, mode: 0o644, mtimeMs: Date.now() }]
      const m = manifestBase(entries)
      const sealed = sealBackup({ manifest: m, files: new Map([[p, good]]), passphrase: PASS })
      const f = join(base, `evil-${name}.shbak`); writeFileSync(f, sealed)
      const out = join(base, `evil-out-${name}`)
      const r = runCli('restore-full.mjs', ['--backup', f, '--out', out, '--json'], { C2_BACKUP_PASSPHRASE: PASS })
      assert.notEqual(r.status, 0, name + ' 应拒绝')
      assert.match(parseJson(r)?.error || '', /非法文件路径|路径逃逸/, name + ': ' + (parseJson(r)?.error || ''))
      assert.equal(existsSync(out), false, name + ' 不应写 out')
      assert.equal(existsSync(join(base, 'evil.txt')), false, name + ' 不应写出到父目录')
      const v = runCli('restore-full.mjs', ['--backup', f, '--verify-only', '--json'], { C2_BACKUP_PASSPHRASE: PASS })
      assert.notEqual(v.status, 0, name + ' verify 应拒绝')
    }
    // sha 不符
    const badSha = '0'.repeat(64)
    let m = manifestBase([{ path: 'ok.txt', sha256: badSha, size: good.length, mode: 0o644, mtimeMs: Date.now() }])
    let f = join(base, 'bad-sha.shbak'); writeFileSync(f, sealBackup({ manifest: m, files: new Map([['ok.txt', good]]), passphrase: PASS }))
    let out = join(base, 'bad-sha-out')
    let r = runCli('restore-full.mjs', ['--backup', f, '--out', out, '--json'], { C2_BACKUP_PASSPHRASE: PASS })
    assert.notEqual(r.status, 0); assert.match(parseJson(r)?.error || '', /sha256 不符/); assert.equal(existsSync(out), false)
    // 缺文件内容
    m = manifestBase([{ path: 'missing.txt', sha256: sha256Buf(good), size: good.length, mode: 0o644, mtimeMs: Date.now() }])
    f = join(base, 'missing.shbak'); writeFileSync(f, sealBackup({ manifest: m, files: new Map(), passphrase: PASS }))
    out = join(base, 'missing-out')
    r = runCli('restore-full.mjs', ['--backup', f, '--out', out, '--json'], { C2_BACKUP_PASSPHRASE: PASS })
    assert.notEqual(r.status, 0); assert.equal(existsSync(out), false)
    // 文件/目录冲突 + 重复路径
    assert.throws(() => validateRelPath('a/../b'), /非法文件路径/)
    assert.throws(() => validateRelPath('a\\b'), /非法文件路径/)
    m = manifestBase([{ path: 'a', sha256: sha256Buf(good), size: good.length, mode: 0o644, mtimeMs: Date.now() }], { dirs: ['a/b'] })
    f = join(base, 'conflict.shbak'); writeFileSync(f, sealBackup({ manifest: m, files: new Map([['a', good]]), passphrase: PASS }))
    r = runCli('restore-full.mjs', ['--backup', f, '--verify-only', '--json'], { C2_BACKUP_PASSPHRASE: PASS })
    assert.notEqual(r.status, 0); assert.match(parseJson(r)?.error || '', /冲突/)
  } finally { rmSync(base, { recursive: true, force: true }) }
})

test('H40 恢复保护：非空 out 拒绝；--force 仍拒；--force --confirm-overwrite 才覆盖（旧目录移走）；默认新目录；live/源 root 拒绝', () => {
  const base = tmpBase()
  try {
    const { root } = seedRoot(base)
    const r = runCli('backup-full.mjs', ['--root', root, '--out', join(base, 'out'), '--json'], { C2_BACKUP_PASSPHRASE: PASS })
    const file = parseJson(r).backupFile
    const outNon = join(base, 'nonempty'); mkdirSync(outNon, { recursive: true }); writeFileSync(join(outNon, 'sentinel.txt'), 'keep-me')
    let rr = runCli('restore-full.mjs', ['--backup', file, '--out', outNon, '--json'], { C2_BACKUP_PASSPHRASE: PASS })
    assert.notEqual(rr.status, 0); assert.match(parseJson(rr)?.error || '', /非空目录/); assert.equal(readFileSync(join(outNon, 'sentinel.txt'), 'utf8'), 'keep-me')
    rr = runCli('restore-full.mjs', ['--backup', file, '--out', outNon, '--force', '--json'], { C2_BACKUP_PASSPHRASE: PASS })
    assert.notEqual(rr.status, 0); assert.match(parseJson(rr)?.error || '', /confirm-overwrite/); assert.equal(readFileSync(join(outNon, 'sentinel.txt'), 'utf8'), 'keep-me')
    rr = runCli('restore-full.mjs', ['--backup', file, '--out', outNon, '--force', '--confirm-overwrite', '--json'], { C2_BACKUP_PASSPHRASE: PASS })
    assert.equal(rr.status, 0, rr.stderr + rr.stdout)
    const rj = parseJson(rr)
    assert.equal(rj.ok, true); assert.equal(rj.overwrote, true); assert.ok(rj.previousOut && existsSync(rj.previousOut))
    assert.equal(readFileSync(join(rj.previousOut, 'sentinel.txt'), 'utf8'), 'keep-me', '旧 out 应完整移走而非删除')
    assert.equal(existsSync(join(outNon, 'sentinel.txt')), false)
    assert.ok(existsSync(join(outNon, 'top.txt')))

    // 默认新目录（不传 --out）
    rr = runCli('restore-full.mjs', ['--backup', file, '--json'], { C2_BACKUP_PASSPHRASE: PASS })
    assert.equal(rr.status, 0, rr.stderr + rr.stdout)
    const dj = parseJson(rr)
    assert.equal(dj.ok, true); assert.equal(dj.mode, 'restore'); assert.ok(dj.out && existsSync(dj.out)); assert.ok(dj.out.includes('restored-'))

    // 不让写进源 root / live；不让写 live 根（fake live = TEST_HOME/.dsh/consciousness）
    for (const badOut of [join(root, 'restored-inside'), join(TEST_HOME, '.dsh', 'consciousness'), join(TEST_HOME, '.dsh', 'consciousness', 'nested')]) {
      const x = runCli('restore-full.mjs', ['--backup', file, '--out', badOut, '--force', '--confirm-overwrite', '--json'], { C2_BACKUP_PASSPHRASE: PASS })
      assert.notEqual(x.status, 0, '应拒绝 out=' + badOut)
      assert.equal(existsSync(join(root, 'restored-inside')), false)
      assert.equal(existsSync(join(TEST_HOME, '.dsh', 'consciousness')), false)
    }
    // dry-run 恢复不写 out
    const dryOut = join(base, 'dry-out')
    rr = runCli('restore-full.mjs', ['--backup', file, '--out', dryOut, '--dry-run', '--json'], { C2_BACKUP_PASSPHRASE: PASS })
    assert.equal(rr.status, 0, rr.stderr + rr.stdout); assert.equal(parseJson(rr)?.mode, 'dry-run'); assert.equal(existsSync(dryOut), false)
  } finally { rmSync(base, { recursive: true, force: true }) }
})

test('H40 dry-run、include/exclude、CLI 安全：不收命令行口令、缺口令拒绝、未知参数拒绝、零新依赖', () => {
  const base = tmpBase()
  try {
    const { root } = seedRoot(base)
    // backup dry-run：不写文件、不需要口令（omitPass）
    const outDry = join(base, 'dry-backup')
    let r = runCli('backup-full.mjs', ['--root', root, '--out', outDry, '--dry-run', '--json'], {}, { omitPass: true })
    assert.equal(r.status, 0, r.stderr + r.stdout)
    const dj = parseJson(r)
    assert.equal(dj.ok, true); assert.equal(dj.dryRun, true); assert.equal(dj.encrypted, false); assert.equal(existsSync(outDry), false)
    assert.equal(dj.files > 0, true)

    // 缺口令：backup 拒绝且不建 out
    r = runCli('backup-full.mjs', ['--root', root, '--out', join(base, 'nopass'), '--json'], {}, { omitPass: true })
    assert.notEqual(r.status, 0); assert.match(parseJson(r)?.error || '', /C2_BACKUP_PASSPHRASE|口令/)
    assert.equal(existsSync(join(base, 'nopass')), false)

    // 命令行明文口令一律拒绝
    for (const badArg of [['--passphrase', PASS], ['--passphrase=' + PASS], ['--password', PASS]]) {
      r = runCli('backup-full.mjs', ['--root', root, '--out', join(base, 'pwn'), ...badArg, '--json'], { C2_BACKUP_PASSPHRASE: PASS })
      assert.notEqual(r.status, 0, '应拒绝命令行口令 ' + badArg[0])
      assert.match(parseJson(r)?.error || '', /不接受命令行明文口令/)
      assert.equal(existsSync(join(base, 'pwn')), false)
    }

    // 自定义 --passphrase-env
    const outC = join(base, 'custom')
    r = runCli('backup-full.mjs', ['--root', root, '--out', outC, '--passphrase-env', 'H40_CUSTOM_PASS', '--json'], { H40_CUSTOM_PASS: PASS })
    assert.equal(r.status, 0, r.stderr + r.stdout)
    const cj = parseJson(r); assert.equal(cj.ok, true)
    const v = runCli('restore-full.mjs', ['--backup', cj.backupFile, '--verify-only', '--passphrase-env', 'H40_CUSTOM_PASS', '--json'], { H40_CUSTOM_PASS: PASS })
    assert.equal(v.status, 0, v.stderr + v.stdout)

    // include/exclude
    const incOut = join(base, 'inc')
    r = runCli('backup-full.mjs', ['--root', root, '--out', incOut, '--include', 'seas/main/**', '--exclude', 'seas/main/meta.json', '--json'], { C2_BACKUP_PASSPHRASE: PASS })
    assert.equal(r.status, 0, r.stderr + r.stdout)
    const b = parseJson(r)
    const rr = runCli('restore-full.mjs', ['--backup', b.backupFile, '--out', join(base, 'inc-restored'), '--json'], { C2_BACKUP_PASSPHRASE: PASS })
    assert.equal(rr.status, 0, rr.stderr + rr.stdout)
    const incOutRestored = join(base, 'inc-restored')
    assert.ok(existsSync(join(incOutRestored, 'seas', 'main', 'data.json')))
    assert.ok(existsSync(join(incOutRestored, 'seas', 'main', 'raw', '2026-12-29.jsonl')))
    assert.equal(existsSync(join(incOutRestored, 'seas', 'main', 'meta.json')), false, '--exclude 未生效')
    assert.equal(existsSync(join(incOutRestored, 'identity', 'identity.json')), false, '--include 未生效')
    assert.equal(existsSync(join(incOutRestored, 'pins.json')), false, '--include 未生效')

    // 未知参数 / 缺 root / root 不像数据根
    r = runCli('backup-full.mjs', ['--root', root, '--out', join(base, 'x'), '--bogus', '--json'], { C2_BACKUP_PASSPHRASE: PASS })
    assert.notEqual(r.status, 0); assert.match(parseJson(r)?.error || '', /未知参数/)
    r = runCli('backup-full.mjs', ['--out', join(base, 'x'), '--json'], { C2_BACKUP_PASSPHRASE: PASS })
    assert.notEqual(r.status, 0); assert.match(parseJson(r)?.error || '', /--root 必填/)
    const notRoot = join(base, 'not-root'); mkdirSync(notRoot, { recursive: true }); writeFileSync(join(notRoot, 'a.txt'), 'x')
    r = runCli('backup-full.mjs', ['--root', notRoot, '--out', join(base, 'x'), '--json'], { C2_BACKUP_PASSPHRASE: PASS })
    assert.notEqual(r.status, 0); assert.match(parseJson(r)?.error || '', /不像识海数据根/)
    // 输出到 root / live 内拒绝
    r = runCli('backup-full.mjs', ['--root', root, '--out', join(root, 'inside-out'), '--json'], { C2_BACKUP_PASSPHRASE: PASS })
    assert.notEqual(r.status, 0); assert.match(parseJson(r)?.error || '', /拒绝把备份输出写进 --root/)
    assert.equal(existsSync(join(root, 'inside-out')), false)
    r = runCli('backup-full.mjs', ['--root', root, '--out', join(TEST_HOME, '.dsh', 'consciousness', 'bk'), '--json'], { C2_BACKUP_PASSPHRASE: PASS })
    assert.notEqual(r.status, 0); assert.match(parseJson(r)?.error || '', /live\/旧根/)
    assert.equal(existsSync(join(TEST_HOME, '.dsh', 'consciousness')), false)
    // restore 不接受 --root/--to-root
    r = runCli('restore-full.mjs', ['--backup', join(base, 'nope.shbak'), '--to-root', root, '--json'], { C2_BACKUP_PASSPHRASE: PASS })
    assert.notEqual(r.status, 0); assert.match(parseJson(r)?.error || '', /未知参数/)
    r = runCli('restore-full.mjs', ['--backup', join(base, 'nope.shbak'), '--root', root, '--json'], { C2_BACKUP_PASSPHRASE: PASS })
    assert.notEqual(r.status, 0); assert.match(parseJson(r)?.error || '', /不接受 --root/)

    // 零新依赖：仅 node: 内置 + 同目录 backup-full；package.json 无 dependencies；scripts 已登记（若存在）
    const pkg = JSON.parse(readFileSync(join(WORK, 'package.json'), 'utf8'))
    assert.equal(Boolean(pkg.dependencies && Object.keys(pkg.dependencies).length), false, '不应新增运行时依赖')
    for (const rel of ['scripts/backup-full.mjs', 'scripts/restore-full.mjs', 'tests/fusion-backup-restore.mjs']) {
      const src = readFileSync(join(WORK, rel), 'utf8')
      const specs = [...src.matchAll(/^\s*import\s+[^'"]*?from\s+['"]([^'"]+)['"]/gm)].map((m) => m[1])
      for (const s of specs) {
        const allowed = s.startsWith('node:') || s === './backup-full.mjs' || s === '../scripts/backup-full.mjs' || s.startsWith('./helpers/')
        assert.ok(allowed, '不允许第三方依赖 ' + s + ' @ ' + rel)
      }
    }
    for (const k of ['backup:full', 'restore:full']) if (pkg.scripts && pkg.scripts[k]) assert.match(pkg.scripts[k], /scripts\/(backup|restore)-full\.mjs/)
  } finally { rmSync(base, { recursive: true, force: true }) }
})
