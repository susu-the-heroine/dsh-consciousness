/** H269（T-P1-05）：导出→新海恢复 diff=0；导出清单（raw/pins/heart/audit/vectors）恢复一致；H40 加密整根备份→恢复到新目录逐文件一致、错口令拒。**5/5 轮**。 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const NOW = Date.now()
function sandbox() {
  const home = mkdtempSync(join(tmpdir(), 'h269-drill-'))
  const root = join(home, '.dsh', 'consciousness'); const sea = join(root, 'seas', 'main')
  mkdirSync(join(sea, 'raw'), { recursive: true }); mkdirSync(join(root, 'identity'), { recursive: true })
  const data = { points: [
    { id: 1, title: '卡一', text: '正文一', kind: 'fact', born: NOW - 86400000, lastSeen: NOW, confidence: 0.85, entities: ['济南'], category: ['事实'] },
    { id: 2, title: '卡二', text: '正文二', kind: 'feeling', born: NOW - 172800000, lastSeen: NOW, confidence: 0.8, archived: true },
  ], edges: [{ a: 1, b: 2, from: 1, to: 2, type: 'related', w: 0.6 }], stats: {} }
  writeFileSync(join(sea, 'data.json'), JSON.stringify(data))
  writeFileSync(join(sea, 'raw', '2026-12-29.jsonl'), JSON.stringify({ t: NOW, role: 'user', text: '原话一' }) + '\n')
  writeFileSync(join(sea, 'vectors.json'), JSON.stringify({ '1': [0.1, 0.2] }))
  writeFileSync(join(root, 'pins.json'), JSON.stringify({ pins: [1] }))
  writeFileSync(join(home, '.dsh', 'consciousness-heart.json'), JSON.stringify({ mood: 'ok', energy: 0.7 }))
  writeFileSync(join(home, '.dsh', 'consciousness-audit.log'), JSON.stringify({ t: NOW, k: 'drill' }) + '\n')
  writeFileSync(join(root, 'identity', 'persona.md'), '# 胎\n')
  const env = { ...process.env, HOME: home, USERPROFILE: home, CONSCIOUSNESS_HOME: root }
  for (const k of Object.keys(env)) if (/^(?:C2_|DSH_|CONSERVATION_|CONSCIOUSNESS_)/.test(k) && k !== 'CONSCIOUSNESS_HOME') delete env[k]
  return { home, root, sea, data, env }
}
function walk(dir, base = dir, out = []) {
  for (const f of readdirSync(dir)) {
    const p = join(dir, f); const st = statSync(p)
    if (st.isDirectory()) walk(p, base, out)
    else out.push({ rel: relative(base, p).replace(/\\/g, '/'), sha: createHash('sha256').update(readFileSync(p)).digest('hex') })
  }
  return out.sort((a, b) => a.rel.localeCompare(b.rel))
}
function diffOf(a, b) {
  const am = new Map(a.map((x) => [x.rel, x.sha])); const bm = new Map(b.map((x) => [x.rel, x.sha]))
  return {
    miss: a.filter((x) => !bm.has(x.rel)).map((x) => x.rel),
    extra: b.filter((x) => !am.has(x.rel)).map((x) => x.rel),
    changed: a.filter((x) => bm.has(x.rel) && bm.get(x.rel) !== x.sha).map((x) => x.rel),
  }
}
test('H269：5/5 轮——导出→新海 diff=0+清单齐全；H40 备份→恢复到新目录逐文件一致；错口令拒', () => {
  const s = sandbox()
  for (let round = 1; round <= 5; round++) {
    // A) 导出 → 新海
    const out = join(s.home, 'export-' + round + '.json')
    let r = spawnSync(process.execPath, ['bin/sea-export.mjs', '--sea', 'main', '--out', out], { cwd: REPO, encoding: 'utf8', env: s.env })
    assert.equal(r.status, 0, '第' + round + '轮导出失败：' + r.stdout + r.stderr)
    const ex = JSON.parse(readFileSync(out, 'utf8'))
    assert.equal(ex.memories.length, 2, '第' + round + '轮导出条数不对')
    assert.ok(ex.data && ex.data.points, '第' + round + '轮导出没带全量 data')
    const exKeys = Object.keys(ex.extras || {})
    for (const k of ['raw', 'pins', 'heart', 'audit', 'vectors']) assert.ok(exKeys.includes(k), '第' + round + '轮导出清单缺 ' + k + '：' + exKeys.join(','))
    const target = 'restored' + round
    r = spawnSync(process.execPath, ['bin/sea-restore.mjs', out, target, '--with-fetus'], { cwd: REPO, encoding: 'utf8', env: s.env })
    assert.equal(r.status, 0, '第' + round + '轮恢复失败：' + r.stdout + r.stderr)
    const d2 = JSON.parse(readFileSync(join(s.root, 'seas', target, 'data.json'), 'utf8'))
    assert.deepEqual(d2.points, s.data.points, '第' + round + '轮恢复后卡不一致')
    assert.deepEqual(d2.edges, s.data.edges, '第' + round + '轮恢复后边不一致')
    for (const f of ['raw', 'pins.json', 'heart.json', 'audit.log', 'vectors.json']) assert.ok(existsSync(join(s.root, 'seas', target, f)), '第' + round + '轮恢复缺 ' + f)
    assert.equal(readFileSync(join(s.root, 'seas', target, 'raw', '2026-12-29.jsonl'), 'utf8'), readFileSync(join(s.sea, 'raw', '2026-12-29.jsonl'), 'utf8'))

    // B) H40 加密整根备份 → 恢复到新目录（临时 root，不碰 live）
    const bkDir = join(s.home, 'backups-h40-' + round); const pass = 'drill-pass-269-' + round
    r = spawnSync(process.execPath, ['scripts/backup-full.mjs', '--root', s.root, '--out', bkDir], { cwd: REPO, encoding: 'utf8', env: { ...s.env, C2_BACKUP_PASSPHRASE: pass } })
    assert.equal(r.status, 0, '第' + round + '轮备份失败：' + r.stdout.slice(0, 200) + r.stderr.slice(0, 160))
    const bkFile = readdirSync(bkDir).find((f) => f.endsWith('.shbak'))
    assert.ok(bkFile, '第' + round + '轮没产生 .shbak')
    r = spawnSync(process.execPath, ['scripts/restore-full.mjs', '--backup', join(bkDir, bkFile), '--verify-only'], { cwd: REPO, encoding: 'utf8', env: { ...s.env, C2_BACKUP_PASSPHRASE: 'wrong-pass-' + round } })
    assert.notEqual(r.status, 0, '第' + round + '轮错口令竟然通过')
    const restoredRoot = join(s.home, 'restored-root-' + round)
    r = spawnSync(process.execPath, ['scripts/restore-full.mjs', '--backup', join(bkDir, bkFile), '--out', restoredRoot], { cwd: REPO, encoding: 'utf8', env: { ...s.env, C2_BACKUP_PASSPHRASE: pass } })
    assert.equal(r.status, 0, '第' + round + '轮 H40 恢复失败：' + r.stdout.slice(0, 200) + r.stderr.slice(0, 160))
    const a = walk(s.root), b = walk(restoredRoot)
    const df = diffOf(a, b)
    assert.deepEqual(df.miss, [], '第' + round + '轮恢复缺文件'); assert.deepEqual(df.extra, [], '第' + round + '轮恢复多文件'); assert.deepEqual(df.changed, [], '第' + round + '轮恢复内容不一致')
    assert.ok(a.length >= 8, '第' + round + '轮文件数太少：' + a.length)
  }
})
