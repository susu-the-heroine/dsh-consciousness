/** H261：重启后只读验收脚本 verify-live——装包哈希、真海链、日志明文、回执一次看全；只读不写。 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync, appendFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const SCRIPT = join(REPO, 'scripts', 'verify-live.mjs')
const manifest = JSON.parse(readFileSync(join(REPO, 'experiments', 'full-fix-sandbox', 'h74-candidate-manifest.json'), 'utf8'))
const run = (args) => spawnSync(process.execPath, [SCRIPT, ...args], { cwd: REPO, encoding: 'utf8' })

function fixture() {
  const home = mkdtempSync(join(tmpdir(), 'verify-live-h261-'))
  const root = join(home, '.dsh', 'consciousness'); const sea = join(root, 'seas', 'main')
  mkdirSync(join(sea, 'raw'), { recursive: true }); mkdirSync(join(home, '.dsh'), { recursive: true })
  const NOW = Date.now()
  writeFileSync(join(sea, 'data.json'), JSON.stringify({ points: [
    { id: 132, title: '旧约定', text: '旧。', kind: 'promise', promiseStatus: 'forget', resolvedBy: 212, resolvedAt: NOW, born: NOW - 9e7, lastSeen: NOW },
    { id: 982, title: '旧说法', text: '旧。', kind: 'fact', supersededBy: 1088, born: NOW - 9e7, lastSeen: NOW },
    { id: 1, title: '带原话', text: '普通。', kind: 'fact', quotes: [{ text: '好', role: 'user' }], sourceQuote: '好', claimGuard: 'money', sensitive: true, born: NOW - 1e6, lastSeen: NOW },
  ], edges: [] }), 'utf8')
  writeFileSync(join(home, '.dsh', 'consciousness-search-log.jsonl'), JSON.stringify({ t: 1, k: 's', q: '老明文' }) + '\n' + JSON.stringify({ t: 2, k: 's', qh: 'abcdef012345', qLen: 3 }) + '\n', 'utf8')
  writeFileSync(join(home, '.dsh', 'consciousness-audit.log'), JSON.stringify({ t: NOW, k: 'boot-1-before-samples' }) + '\n', 'utf8')
  // 已装插件：按候选 overlay 逐个拷贝
  const pkg = join(home, 'pkg-installed'); mkdirSync(pkg, { recursive: true })
  for (const o of manifest.overlay) {
    const src = join(REPO, o.f); const dst = join(pkg, o.f)
    mkdirSync(dirname(dst), { recursive: true }); copyFileSync(src, dst)
  }
  // 以当前工作区内容为准生成一份临时候选清单（模拟刚打完包），避免工作区已改动而清单陈旧
  const fresh = { candidate: { sha256: 'test-sha', files: manifest.overlay.length }, overlay: manifest.overlay.map((o) => ({ f: o.f, sha: createHash('sha256').update(readFileSync(join(REPO, o.f))).digest('hex') })) }
  const mf = join(home, 'fresh-manifest.json'); writeFileSync(mf, JSON.stringify(fresh), 'utf8')
  return { home, pkg, sea, mf }
}

test('H261：verify-live 全过（有老日志提醒）；装包对不上 → FAIL；只读不改真海', () => {
  const f = fixture()
  const before = readFileSync(join(f.sea, 'data.json'), 'utf8')
  const r = run(['--home', f.home, '--pkg-dir', f.pkg, '--manifest', f.mf, '--json'])
  assert.equal(r.status, 0, '应 0：' + r.stdout.slice(0, 300) + r.stderr.slice(0, 200))
  const j = JSON.parse(r.stdout)
  const by = Object.fromEntries(j.checks.map((c) => [c.id, c]))
  assert.equal(by.installed.level, 'ok'); assert.match(by.installed.detail, /哈希一致/)
  assert.equal(by['promise-chain'].level, 'ok'); assert.match(by['promise-chain'].detail, /#132 作罢由 #212 了结/)
  assert.equal(by.logs.level, 'warn'); assert.match(by.logs.detail, /1 行仍带明文 q/)
  assert.equal(by.quotes.level, 'ok'); assert.equal(by.claim.level, 'ok')
  assert.ok(j.summary.ok >= 5, JSON.stringify(j.summary))
  // 只读：没改 data.json
  assert.equal(readFileSync(join(f.sea, 'data.json'), 'utf8'), before)
  // 装包被改一个文件 → FAIL（退出 1）
  const target = join(f.pkg, 'lib', 'inject.js')
  appendFileSync(target, '\n// tamper\n')
  const r2 = run(['--home', f.home, '--pkg-dir', f.pkg, '--manifest', f.mf, '--json'])
  assert.equal(r2.status, 1, '被改文件后应 FAIL')
  assert.equal(JSON.parse(r2.stdout).checks.find((c) => c.id === 'installed').level, 'fail')
})
