/** H248（R-P0-06 尾）：历史日志洗明文 q/rawPreview → qh+qLen；先备份、坏行保留、幂等、默认 dry-run。 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync, readdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = dirname(fileURLToPath(import.meta.url)); const REPO = resolve(HERE, '..')
const SCRIPT = join(REPO, 'scripts', 'log-hash-old.mjs')
const run = (args) => spawnSync(process.execPath, [SCRIPT, ...args], { cwd: REPO, encoding: 'utf8' })

test('H248：老日志明文 q/rawPreview 洗掉；dry-run 不写；apply 先备份、幂等、坏行保留', () => {
  const home = mkdtempSync(join(tmpdir(), 'loghash-h248-'))
  const dsh = join(home, '.dsh'); mkdirSync(join(dsh, 'consciousness', 'seas', 'main'), { recursive: true })
  const searchLog = join(dsh, 'consciousness-search-log.jsonl')
  writeFileSync(searchLog, JSON.stringify({ t: 1, k: 's', q: '他住哪', top: [{ id: 1 }] }) + '\n不是JSON的坏行\n' + JSON.stringify({ t: 2, k: 's', q: '旧相机', top: [] }) + '\n', 'utf8')
  const auditLog = join(dsh, 'consciousness-audit.log')
  writeFileSync(auditLog, JSON.stringify({ t: 1, k: 'memory-add', q: '明文q', rawPreview: '这一段是原文预览' }) + '\n', 'utf8')
  const injectLog = join(dsh, 'consciousness', 'seas', 'main', 'inject.log')
  writeFileSync(injectLog, JSON.stringify({ t: 1, q: '注入里的问句' }) + '\n', 'utf8')
  // dry-run 不写
  const dry = run(['--home', home, '--json'])
  assert.equal(dry.status, 0, dry.stderr)
  const dj = JSON.parse(dry.stdout)
  assert.equal(dj.dryRun, true); assert.equal(dj.changed, 4); assert.equal(dj.badLines, 1)
  assert.match(readFileSync(searchLog, 'utf8'), /"q":"他住哪"/, 'dry-run 不该改文件')
  // apply
  const ap = run(['--home', home, '--apply', '--json'])
  assert.equal(ap.status, 0, ap.stderr)
  const aj = JSON.parse(ap.stdout)
  assert.equal(aj.dryRun, false); assert.equal(aj.changed, 4)
  const sl = readFileSync(searchLog, 'utf8')
  assert.ok(!sl.includes('"q":"'), '搜索日志还有明文 q：' + sl)
  assert.match(sl, /"qh":"[0-9a-f]{12}"/); assert.match(sl, /"qLen":3/)
  assert.ok(sl.includes('不是JSON的坏行'), '坏行被删了')
  const al = readFileSync(auditLog, 'utf8')
  assert.ok(!al.includes('明文q') && !al.includes('这一段是原文预览'), '审计日志还有明文：' + al)
  assert.match(al, /"qh":"[0-9a-f]{12}"/); assert.match(al, /"rawPreviewLen":8/)
  const il = readFileSync(injectLog, 'utf8')
  assert.ok(!il.includes('注入里的问句') && /"qh":"[0-9a-f]{12}"/.test(il), '海内 inject.log 没洗：' + il)
  const bks = join(dsh, 'consciousness-log-backups')
  assert.ok(existsSync(bks) && readdirSync(bks).length === 1, '没留备份')
  const bkFiles = readdirSync(join(bks, readdirSync(bks)[0]))
  assert.ok(bkFiles.length >= 3, '备份不全：' + JSON.stringify(bkFiles))
  // 幂等
  const again = run(['--home', home, '--apply', '--json'])
  assert.equal(JSON.parse(again.stdout).changed, 0, '二跑还在改')
})
