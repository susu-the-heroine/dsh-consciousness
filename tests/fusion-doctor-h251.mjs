/** H251（T-P1-17）：首装体检 doctor——一键列检查项、脱敏、可写诊断包；缺数据根如实 FAIL 并给下一步。 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = dirname(fileURLToPath(import.meta.url)); const REPO = resolve(HERE, '..')
const DOCTOR = join(REPO, 'scripts', 'doctor.mjs')
const run = (args) => spawnSync(process.execPath, [DOCTOR, ...args], { cwd: REPO, encoding: 'utf8' })
const NOW = Date.now()

test('H251：体检能定位问题（有数据/日志残明文/缺数据根三种）；输出脱敏；诊断包不落正文', () => {
  // 1) 干净沙箱：有数据、有备份、日志一条明文 q
  const home = mkdtempSync(join(tmpdir(), 'doctor-h251-'))
  const root = join(home, '.dsh', 'consciousness'); const sea = join(root, 'seas', 'main')
  mkdirSync(join(sea, 'raw'), { recursive: true }); mkdirSync(join(root, 'backups', 'main'), { recursive: true })
  writeFileSync(join(sea, 'data.json'), JSON.stringify({ points: [
    { id: 1, title: '隐私卡标题不该出现在诊断里', text: '正文金丝雀 CANARY-DOC-字', kind: 'fact', born: NOW, lastSeen: NOW, layer: 'core', confidence: 0.85, quotes: [{ text: '原话金丝雀', role: 'user' }], writer: 'auto-extract' },
    { id: 2, title: '待复核卡', text: '这条待复核。', kind: 'fact', born: NOW, needsReview: true },
  ], edges: [] }), 'utf8')
  writeFileSync(join(root, 'backups', 'main', 'x.json'), '{}', 'utf8')
  mkdirSync(join(home, '.dsh'), { recursive: true })
  writeFileSync(join(home, '.dsh', 'consciousness-live.json'), '{"capMax":3200}')
  writeFileSync(join(home, '.dsh', 'consciousness-audit.log'), JSON.stringify({ t: 1, k: 'memory-add', q: '明文查询金丝雀' }) + '\n', 'utf8')
  const pkgDir = join(home, '.dsh', 'profiles', 'desktop', 'node_modules', 'dsh-consciousness2')
  mkdirSync(pkgDir, { recursive: true })
  writeFileSync(join(pkgDir, 'package.json'), JSON.stringify({ name: 'dsh-consciousness2', version: '0.8.0' }), 'utf8')
  const outFile = join(home, 'diag.json')
  const r = run(['--home', home, '--json', '--out', outFile])
  assert.equal(r.status, 0, '只有提醒不该非 0：' + r.stdout.slice(0, 200))
  const j = JSON.parse(r.stdout)
  const by = Object.fromEntries(j.checks.map((c) => [c.id, c]))
  assert.equal(by['data-root'].level, 'ok'); assert.match(by['data-root'].detail, /2 张活卡/)
  assert.equal(by['backup'].level, 'ok')
  assert.equal(by['logs'].level, 'warn'); assert.match(by['logs'].detail, /明文 q/); assert.match(by['logs'].hint, /log-hash-old/)
  assert.equal(by['evidence'].level, 'ok'); assert.match(by['evidence'].detail, /1 张卡带 quotes/)
  assert.ok(j.summary.ok >= 2 && j.summary.warn >= 1)
  // 脱敏：不含 HOME、不含卡片标题/正文/原话
  const all = r.stdout + readFileSync(outFile, 'utf8')
  assert.ok(!all.includes(home), '输出里带了 home 绝对路径')
  assert.ok(!all.includes('隐私卡标题不该出现在诊断里'), '诊断漏了标题')
  assert.ok(!all.includes('CANARY-DOC'), '诊断漏了正文金丝雀')
  assert.ok(!all.includes('原话金丝雀'), '诊断漏了原话')
  assert.ok(!all.includes('明文查询金丝雀'), '诊断漏了日志查询')
  // 2) 空 home：缺数据根 → FAIL + 给下一步，退出码 1
  const empty = mkdtempSync(join(tmpdir(), 'doctor-h251-empty-'))
  const r2 = run(['--home', empty, '--json'])
  assert.equal(r2.status, 1, '缺数据根应非 0')
  const j2 = JSON.parse(r2.stdout)
  const dr = j2.checks.find((c) => c.id === 'data-root')
  assert.equal(dr.level, 'fail'); assert.match(dr.hint, /初始化|数据根/)
})
