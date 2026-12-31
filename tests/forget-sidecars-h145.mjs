#!/usr/bin/env node
/** H145（C11c）侧车清理：dry-run 只扫；apply 默认只报；--include-sidecars 才清；复扫 0 命中。
 * 只碰临时 HOME。跑法：node tests/forget-sidecars-h145.mjs */
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
const HERE = dirname(fileURLToPath(import.meta.url)); const REPO = resolve(HERE, '..'); const CLI = join(REPO, 'scripts', 'forget-execute.mjs')
const TITLE = '侧车清理测试标题：薯片与阑尾炎'; const TEXT = '这是侧车清理测试正文。阑尾炎连着打了八天吊针，洋葱圈又划伤了舌头，哮喘还在。'
const T = 1796100000000; const KEY = 'test-h145-key'
const writeFile = (p, d) => { mkdirSync(dirname(p), { recursive: true }); writeFileSync(p, d) }
const writeJson = (p, o) => writeFile(p, JSON.stringify(o, null, 1))
function runCli(args, env = {}) {
  const base = { ...process.env }; for (const k of ['C2_FORGET_HOME', 'C2_FORGET_ROOT', 'C2_FORGET_HMAC_KEY', 'C2_FORGET_ALLOW_DSH', 'C2_FORGET_ALLOW_DRIFT']) delete base[k]
  const r = spawnSync(process.execPath, [CLI, ...args], { cwd: REPO, env: { ...base, ...env }, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, timeout: 180000 })
  let json = null; try { json = JSON.parse(r.stdout) } catch {}
  return { code: r.status, stdout: r.stdout || '', stderr: r.stderr || '', json }
}
function fixture(withSidecars = true) {
  const home = mkdtempSync(join(tmpdir(), 'forget-side-'))
  const newRoot = join(home, '.dsh', 'consciousness'); const seaDir = join(newRoot, 'seas', 'main')
  mkdirSync(join(seaDir, 'raw'), { recursive: true }); mkdirSync(join(newRoot, 'identity'), { recursive: true }); mkdirSync(join(newRoot, 'backups', 'main'), { recursive: true })
  writeJson(join(newRoot, 'identity', 'identity.json'), { version: 1, name: '主', relationship: '并肩', tone: { address: '主' }, boundaries: [] })
  writeJson(join(newRoot, 'identity', 'persona.json'), { text: '' })
  for (const f of ['self.jsonl', 'narrative.jsonl', 'episodes.jsonl', 'identity.jsonl']) writeFile(join(newRoot, 'identity', f), '')
  writeJson(join(seaDir, 'data.json'), { schema: 1, points: [
    { id: 7, title: TITLE, text: TEXT, kind: 'fact', imp: 0.7, arousal: 2, polarity: 0, born: T, lastSeen: T, strength: 40, recallCount: 3, entities: [], category: ['日常'] },
    { id: 8, title: '留下的八号', text: '八号正文，无关。', kind: 'fact', imp: 0.5, arousal: 2, polarity: 0, born: T, lastSeen: T, strength: 20, recallCount: 1, entities: [], category: ['日常'] },
  ], edges: [] })
  writeFile(join(seaDir, 'raw', '2026-12-01.jsonl'), JSON.stringify({ at: T, who: 'user', text: TITLE + ' 出现了' }) + '\n' + JSON.stringify({ at: T + 1, who: 'memory', text: TEXT }) + '\n')
  if (withSidecars) {
    writeFile(join(home, '.dsh', 'consciousness-audit.log'), JSON.stringify({ t: T, k: 'memory-add', id: 7, title: TITLE }) + '\n' + JSON.stringify({ t: T + 1, k: 'inject-tick' }) + '\n')
    writeFile(join(home, '.dsh', 'consciousness-search-log.jsonl'), JSON.stringify({ k: 's', q: TITLE, top: [{ id: 7, t: TITLE }] }) + '\n')
    writeFile(join(home, '.dsh', 'consciousness-inject.log'), JSON.stringify({ id: 7, title: TITLE, text: TEXT.slice(0, 30) }) + '\n')
    writeFile(join(home, '.dsh', 'consciousness-pick-log.jsonl'), JSON.stringify({ id: 7, top: [{ id: 7 }] }) + '\n')
    writeFile(join(seaDir, 'inject.log'), JSON.stringify({ id: 7, title: TITLE }) + '\n')
  }
  return home
}
// 1) dry-run：只扫，不改
{
  const home = fixture(true); const r = runCli(['--home', home, '--id', '7', '--json'])
  assert.equal(r.code, 0); assert.equal(r.json.sidecars.hits > 0, true, 'dry-run 应报侧车命中'); assert.equal(r.json.sidecars.included, true, 'H207：默认计划会清侧车')
  assert.equal(readFileSync(join(home, '.dsh', 'consciousness-audit.log'), 'utf8').includes(TITLE), true, 'dry-run 不改日志')
  console.log('ok 1 - dry-run 只扫侧车不改文件；hits=' + r.json.sidecars.hits)
}
// 2) apply --no-sidecars（旧行为保留）：只报不删，receipt 列 sidecar uncovered
{
  const home = fixture(true); const r = runCli(['--home', home, '--id', '7', '--apply', '--no-sidecars', '--manifest-id', 'fm-side-def', '--confirm', 'FORGET fm-side-def', '--json'], { C2_FORGET_HMAC_KEY: KEY })
  assert.equal(r.code, 0, r.stderr); const rc = JSON.parse(readFileSync(r.json.receipt.path, 'utf8'))
  assert.equal(rc.sidecars.included, false); assert.equal(rc.sidecars.hits_after > 0, true)
  assert.equal(rc.uncovered.some((u) => u.layer === 'sidecar'), true, '未清侧车要如实列 uncovered')
  assert.equal(readFileSync(join(home, '.dsh', 'consciousness-audit.log'), 'utf8').includes(TITLE), true, '默认不改日志')
  console.log('ok 2 - apply --no-sidecars 只报：hits_after=' + rc.sidecars.hits_after + '，列 uncovered')
}
// 2b) H207：apply 默认连侧车一起清，复扫 0，receipt 不再挂旧侧车未覆盖
{
  const home = fixture(true); const r = runCli(['--home', home, '--id', '7', '--apply', '--manifest-id', 'fm-side-def2', '--confirm', 'FORGET fm-side-def2', '--json'], { C2_FORGET_HMAC_KEY: KEY })
  assert.equal(r.code, 0, r.stderr); const rc = JSON.parse(readFileSync(r.json.receipt.path, 'utf8'))
  assert.equal(rc.sidecars.included, true); assert.equal(rc.sidecars.hits_after, 0, '默认应清干净复扫 0')
  for (const f of ['consciousness-audit.log', 'consciousness-search-log.jsonl', 'consciousness-inject.log', 'consciousness-pick-log.jsonl']) {
    const t = readFileSync(join(home, '.dsh', f), 'utf8'); assert.equal(t.includes(TITLE), false, f + ' 默认删后不应再含标题'); assert.equal(t.includes(TEXT.slice(0, 12)), false, f + ' 默认删后不应再含正文')
  }
  assert.equal(rc.uncovered.some((u) => /日志侧车不删/.test(String(u.reason || ''))), false, '默认清后不再挂旧侧车未覆盖声明')
  console.log('ok 2b - apply 默认清侧车：复扫 0；标题/正文都不在')
}
// 3) apply --include-sidecars：命中行替换为占位；复扫 0；日志正文消失
{
  const home = fixture(true); const r = runCli(['--home', home, '--id', '7', '--apply', '--manifest-id', 'fm-side-inc', '--confirm', 'FORGET fm-side-inc', '--include-sidecars', '--json'], { C2_FORGET_HMAC_KEY: KEY })
  assert.equal(r.code, 0, JSON.stringify(r.json && r.json.blockers || r.stderr)); const rc = JSON.parse(readFileSync(r.json.receipt.path, 'utf8'))
  assert.equal(rc.sidecars.included, true); assert.equal(rc.sidecars.hits_after, 0, '清完复扫应 0 命中')
  for (const f of ['consciousness-audit.log', 'consciousness-search-log.jsonl', 'consciousness-inject.log', 'consciousness-pick-log.jsonl']) {
    const t = readFileSync(join(home, '.dsh', f), 'utf8'); assert.equal(t.includes(TITLE), false, f + ' 不应再含标题'); assert.equal(t.includes(TEXT.slice(0, 12)), false, f + ' 不应再含正文')
  }
  const errLine = readFileSync(join(home, '.dsh', 'consciousness-audit.log'), 'utf8').split(/\r?\n/).find((l) => l.includes('erased'))
  assert.ok(errLine, '应留删除占位行')
  const inj = readFileSync(join(home, '.dsh', 'consciousness', 'seas', 'main', 'inject.log'), 'utf8'); assert.equal(inj.includes(TITLE), false)
  assert.equal(rc.uncovered.some((u) => /日志侧车不删/.test(String(u.reason || ''))), false, '已清后不再挂旧未覆盖声明')
  console.log('ok 3 - --include-sidecars：清零复扫 0；占位行保留；receipt 无旧侧车未覆盖声明')
}
console.log('H145 sidecars: all ok')
