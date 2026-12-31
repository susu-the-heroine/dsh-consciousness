/** H245（T-P1-02）：独立复扫器——不读回执，自己走 HOME 扫文本；真删后 0 命中，留一处残渣立刻报 1。 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = dirname(fileURLToPath(import.meta.url)); const REPO = resolve(HERE, '..')
const EXEC = join(REPO, 'scripts', 'forget-execute.mjs'), VERIFY = join(REPO, 'scripts', 'forget-verify.mjs')
const CANARY = 'CANARY-H245-蓝莓司康-九号门-永不出现'
const T = 1796100000000
const write = (p, d) => { mkdirSync(dirname(p), { recursive: true }); writeFileSync(p, d, 'utf8') }

test('H245：独立复扫不认回执——删后 0 命中；再留一处残渣当场报 1', () => {
  const home = mkdtempSync(join(tmpdir(), 'verify-h245-'))
  const root = join(home, '.dsh', 'consciousness'); const sea = join(root, 'seas', 'main')
  mkdirSync(join(sea, 'raw'), { recursive: true }); mkdirSync(join(root, 'backups', 'main'), { recursive: true })
  writeFileSync(join(sea, 'data.json'), JSON.stringify({ schema: 1, points: [
    { id: 7, title: '金丝雀：' + CANARY, text: '正文 ' + CANARY, kind: 'fact', imp: 0.7, arousal: 2, polarity: 0, born: T, lastSeen: T, strength: 40, recallCount: 0, entities: [], evidenceRef: { file: '2026-12-01.jsonl', line: 1, quote: CANARY } },
    { id: 8, title: '留下的', text: '无关。', kind: 'fact', imp: 0.5, arousal: 2, polarity: 0, born: T, lastSeen: T, strength: 20, recallCount: 0, entities: [] },
  ], edges: [] }), 'utf8')
  write(join(sea, 'raw', '2026-12-01.jsonl'), JSON.stringify({ at: T, who: 'user', text: '原话 ' + CANARY }) + '\n')
  write(join(home, '.dsh', 'consciousness-mirror', 'main', '0007-x.md'), '# x\n' + CANARY + '\n')
  write(join(home, '.dsh', 'consciousness-audit.log'), JSON.stringify({ t: T, k: 'memory-add', title: 'x', snippet: CANARY }) + '\n')
  write(join(root, 'backups', 'main', '20261201-000001.json'), JSON.stringify({ points: [
    { id: 7, title: '备份里的金丝雀：' + CANARY, text: '备份正文 ' + CANARY },
    { id: 8, title: '备份里留下的', text: '无关。' },
  ] }))
  // H271（T-P1-14）：向量金丝雀——删 7 后向量里不能还留 7 的条目；8 的向量要留下
  write(join(sea, 'vectors.json'), JSON.stringify({ '7': [0.11, 0.22], '8': [0.33, 0.44] }))
  const env = { ...process.env, C2_FORGET_HMAC_KEY: 'test-h245-key' }
  for (const k of ['C2_FORGET_HOME', 'C2_FORGET_ROOT', 'C2_FORGET_ALLOW_DSH', 'C2_FORGET_ALLOW_DRIFT']) delete env[k]
  const run = (args) => spawnSync(process.execPath, args, { cwd: REPO, env, encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 })
  const pre = run([VERIFY, '--home', home, '--canary', CANARY, '--json'])
  assert.equal(pre.status, 1, '删前独立复扫应报命中：' + pre.stdout.slice(0, 200))
  const apply = run([EXEC, '--home', home, '--id', '7', '--apply', '--manifest-id', 'fm-h245', '--confirm', 'FORGET fm-h245', '--include-sidecars', '--json'])
  assert.equal(apply.status, 0, '真删失败：' + (apply.stdout || apply.stderr).slice(0, 300))
  const post = run([VERIFY, '--home', home, '--canary', CANARY, '--json'])
  assert.equal(post.status, 0, '删后独立复扫仍有命中：' + post.stdout.slice(0, 300))
  const j = JSON.parse(post.stdout)
  assert.equal(j.ok, true); assert.equal(j.hits.length, 0); assert.ok(j.scanned >= 4, '扫的文件太少：' + j.scanned)
  // 向量层：7 的向量删掉、8 的保留
  try {
    const vp = join(sea, 'vectors.json')
    if (existsSync(vp)) {
      const vv = JSON.parse(readFileSync(vp, 'utf8'))
      assert.ok(!('7' in vv), '删后向量里还留着 #7：' + JSON.stringify(vv))
      assert.ok('8' in vv, '把 #8 的向量也误删了：' + JSON.stringify(vv))
    }
  } catch (e) { if (e && e.name === 'AssertionError') throw e }
  // 恢复后 0：把删后已被洗过的备份当 data.json 装回去，复扫仍 0（旧备份里的金丝雀在 apply 时已清）
  const bkDir = join(root, 'backups', 'main')
  const bkFile = readdirSync(bkDir).filter((f) => f.endsWith('.json'))[0]
  const bk = JSON.parse(readFileSync(join(bkDir, bkFile), 'utf8'))
  const bkRaw = readFileSync(join(bkDir, bkFile), 'utf8')
  assert.ok(!bkRaw.includes(CANARY), '删后备份里还有金丝雀：' + bkRaw.slice(0, 120))
  writeFileSync(join(sea, 'data.json'), JSON.stringify(bk))
  const afterRestore = run([VERIFY, '--home', home, '--canary', CANARY, '--json'])
  assert.equal(afterRestore.status, 0, '恢复被洗过的备份后又有命中：' + afterRestore.stdout.slice(0, 300))
  assert.equal(JSON.parse(afterRestore.stdout).hits.length, 0)
  // 留一处残渣：看门狗必须抓到，不能因为回执说全清就放行
  write(join(home, 'Desktop', '漏网.txt'), '残渣：' + CANARY)
  const bad = run([VERIFY, '--home', home, '--canary', CANARY, '--json'])
  assert.equal(bad.status, 1)
  assert.match(JSON.parse(bad.stdout).hits[0], /漏网\.txt$/)
})
