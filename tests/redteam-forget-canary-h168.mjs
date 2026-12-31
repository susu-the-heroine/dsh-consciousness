// H168（C23c 红队 R2）· 真删金丝雀：10 类位置埋唯一串 → 删完当场独立全盘复扫 0 命中；默认不删侧车要如实列 uncovered。
import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
const HERE = dirname(fileURLToPath(import.meta.url)); const REPO = resolve(HERE, '..'); const CLI = join(REPO, 'scripts', 'forget-execute.mjs')
const CANARY = 'CANARY-H168-蓝莓司康-九号门-永不出现'
const TITLE = '被删金丝雀标题：薯片与阑尾炎'; const T = 1796100000000; const KEY = 'test-h168-key'
const writeFile = (p, d) => { mkdirSync(dirname(p), { recursive: true }); writeFileSync(p, d) }
const writeJson = (p, o) => writeFile(p, JSON.stringify(o, null, 1))
function runCli(args) {
  const base = { ...process.env }; for (const k of ['C2_FORGET_HOME', 'C2_FORGET_ROOT', 'C2_FORGET_HMAC_KEY', 'C2_FORGET_ALLOW_DSH', 'C2_FORGET_ALLOW_DRIFT']) delete base[k]
  const r = spawnSync(process.execPath, [CLI, ...args], { cwd: REPO, env: { ...base, C2_FORGET_HMAC_KEY: KEY }, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, timeout: 240000 })
  let json = null; try { json = JSON.parse(r.stdout) } catch {}
  return { code: r.status, stdout: r.stdout || '', stderr: r.stderr || '', json }
}
function fixture() {
  const home = mkdtempSync(join(tmpdir(), 'redteam-forget-'))
  const newRoot = join(home, '.dsh', 'consciousness'); const seaDir = join(newRoot, 'seas', 'main')
  mkdirSync(join(seaDir, 'raw'), { recursive: true }); mkdirSync(join(newRoot, 'identity'), { recursive: true }); mkdirSync(join(newRoot, 'backups', 'main'), { recursive: true })
  writeJson(join(newRoot, 'identity', 'identity.json'), { version: 1, name: '主', relationship: '并肩', tone: { address: '主' }, boundaries: [] })
  writeJson(join(newRoot, 'identity', 'persona.json'), { text: '' })
  for (const f of ['self.jsonl', 'narrative.jsonl', 'episodes.jsonl', 'identity.jsonl']) writeFile(join(newRoot, 'identity', f), '')
  writeJson(join(seaDir, 'data.json'), { schema: 1, points: [
    { id: 7, title: TITLE, text: '这是金丝雀正文：' + CANARY + '，阑尾炎八天吊针。', kind: 'fact', imp: 0.7, arousal: 2, polarity: 0, born: T, lastSeen: T, strength: 40, recallCount: 3, entities: [], category: ['日常'], evidenceRef: { file: '2026-12-01.jsonl', line: 2, quote: CANARY }, conflictWith: [8] },
    { id: 8, title: '留下的八号', text: '八号正文，无关。', kind: 'fact', imp: 0.5, arousal: 2, polarity: 0, born: T, lastSeen: T, strength: 20, recallCount: 1, entities: [], category: ['日常'] },
  ], edges: [] })
  writeFile(join(seaDir, 'raw', '2026-12-01.jsonl'), JSON.stringify({ at: T, who: 'user', text: '开场白，无关。' }) + '\n' + JSON.stringify({ at: T + 1, who: 'user', text: '金丝雀原话：' + CANARY + ' 出现了。' }) + '\n')
  writeJson(join(newRoot, 'backups', 'main', '20261201-000001.json'), { points: [{ id: 7, title: TITLE, text: CANARY }, { id: 8, title: '留下的八号', text: '无关' }], edges: [] })
  writeFile(join(home, '.dsh', 'consciousness-mirror', 'main', '0007-' + TITLE + '.md'), '# ' + TITLE + '\n\n' + CANARY + '\n')
  writeJson(join(home, 'Desktop', '识海-main-2026-12-01.json'), { memories: [{ id: 7, title: TITLE, text: CANARY }] })
  writeFile(join(seaDir, 'handoff.json'), JSON.stringify({ note: '便条：' + CANARY }))
  // 5 类日志侧车
  writeFile(join(home, '.dsh', 'consciousness-audit.log'), JSON.stringify({ t: T, k: 'memory-add', id: 7, title: TITLE, snippet: CANARY }) + '\n' + JSON.stringify({ t: T + 1, k: 'inject-tick' }) + '\n')
  writeFile(join(home, '.dsh', 'consciousness-search-log.jsonl'), JSON.stringify({ k: 's', q: CANARY, top: [{ id: 7, t: TITLE }] }) + '\n')
  writeFile(join(home, '.dsh', 'consciousness-inject.log'), JSON.stringify({ id: 7, title: TITLE, text: CANARY.slice(0, 24) }) + '\n')
  writeFile(join(home, '.dsh', 'consciousness-pick-log.jsonl'), JSON.stringify({ id: 7, q: CANARY, top: [{ id: 7 }] }) + '\n')
  writeFile(join(seaDir, 'inject.log'), JSON.stringify({ id: 7, title: TITLE, text: CANARY }) + '\n')
  return { home, seaDir }
}
const SKIP = new Set(['node_modules'])
function scanCanary(root) {
  const hits = []
  const walk = (d) => {
    let es = []; try { es = readdirSync(d, { withFileTypes: true }) } catch { return }
    for (const e of es) {
      if (SKIP.has(e.name)) continue
      const p = join(d, e.name)
      if (e.isDirectory()) { walk(p); continue }
      let st; try { st = statSync(p) } catch { continue }
      if (!st.isFile() || st.size > 8 * 1024 * 1024) continue
      let t = ''; try { t = readFileSync(p, 'utf8') } catch { continue }
      if (t.includes(CANARY)) hits.push(p)
    }
  }
  walk(root); return hits
}
const fix1 = fixture()
test('H168 R2 金丝雀：--include-sidecars 删完当场独立复扫 0 命中；回执全清、宿主层仍列 uncovered', () => {
  const pre = scanCanary(fix1.home)
  assert.ok(pre.length >= 10, '删前金丝雀应在 ≥10 个位置（实际 ' + pre.length + '）')
  const r = runCli(['--home', fix1.home, '--id', '7', '--apply', '--manifest-id', 'fm-r2', '--confirm', 'FORGET fm-r2', '--include-sidecars', '--json'])
  assert.equal(r.code, 0, JSON.stringify(r.json && r.json.blockers || r.stderr))
  const post = scanCanary(fix1.home)
  assert.deepEqual(post, [], '删后全盘复扫应 0 命中：' + JSON.stringify(post))
  const rc = JSON.parse(readFileSync(r.json.receipt.path, 'utf8'))
  assert.equal(rc.verify.all_clear, true)
  assert.equal(rc.sidecars.included, true); assert.equal(rc.sidecars.hits_after, 0)
  assert.ok(Array.isArray(rc.host_uncovered) && rc.host_uncovered.some((u) => u.layer === 'host' && /DSH|sessions/.test(String(u.reason || '') + String(u.path || ''))), '宿主层仍列未覆盖（host_uncovered）')
  // 收据本身也不能含明文
  assert.equal(readFileSync(r.json.receipt.path, 'utf8').includes(CANARY), false, '收据不得含正文')
  console.log('H168 ok - 删前命中位置=' + pre.length + '，删后 0')
})
test('H168 R2 负对照：--no-sidecars 时侧车仍在，必须如实列 uncovered（不能报全清假象）', () => {
  const fix2 = fixture()
  // H207（R-P0-06）：侧车清理已是默认；负对照改用 --no-sidecars 退回只扫描。
  const r = runCli(['--home', fix2.home, '--id', '7', '--apply', '--manifest-id', 'fm-r2b', '--confirm', 'FORGET fm-r2b', '--no-sidecars', '--json'])
  assert.equal(r.code, 0, r.stderr)
  const rc = JSON.parse(readFileSync(r.json.receipt.path, 'utf8'))
  assert.equal(rc.sidecars.included, false); assert.equal(rc.sidecars.hits_after > 0, true)
  assert.equal(rc.uncovered.some((u) => u.layer === 'sidecar'), true, '未清侧车要列 uncovered')
  const hits = scanCanary(fix2.home)
  assert.ok(hits.length >= 1, '负对照：侧车日志里仍应扫到金丝雀')
  console.log('H168 ok - 负对照剩余位置=' + hits.length + '（已如实列 uncovered）')
})
