/** H278（T-P1-17）：一键体检接口 helper 只读跑 doctor 返回脱敏摘要；路由与面板按钮接线在；诊断包不含 HOME 绝对路径。 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { runDoctor } from '../lib/doctor-api.js'

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const NOW = Date.now()
test('H278：runDoctor 返回 summary/checks/report 且脱敏；路由 /consciousness/doctor 与面板「体检」都在', () => {
  const home = mkdtempSync(join(tmpdir(), 'doctor-api-h278-'))
  const root = join(home, '.dsh', 'consciousness'); const sea = join(root, 'seas', 'main')
  mkdirSync(join(sea, 'raw'), { recursive: true })
  writeFileSync(join(sea, 'data.json'), JSON.stringify({ points: [{ id: 1, title: '普通卡', text: '内容。', kind: 'fact', born: NOW, lastSeen: NOW, confidence: 0.85 }], edges: [] }), 'utf8')
  writeFileSync(join(home, '.dsh', 'consciousness-audit.log'), JSON.stringify({ t: NOW, k: 'boot-1-before-samples' }) + '\n', 'utf8')
  const r = runDoctor({ home })
  assert.equal(r.ok, true, JSON.stringify(r).slice(0, 300))
  assert.ok(r.summary && typeof r.summary.ok === 'number' && typeof r.summary.warn === 'number' && typeof r.summary.fail === 'number', 'summary 不对：' + JSON.stringify(r.summary))
  assert.ok(Array.isArray(r.checks) && r.checks.length >= 8, 'checks 太少：' + (r.checks || []).length)
  assert.ok(r.report && r.report.summary, 'report 缺失')
  const blob = JSON.stringify(r.report)
  assert.ok(!blob.includes(home), '报告里带上了 HOME 绝对路径')
  assert.ok(!blob.includes(home.replace(/\\/g, '/')), '报告里带上了 HOME 绝对路径（/）')
  // 接线：路由 + 面板按钮 + 下载诊断包
  const routes = readFileSync(join(REPO, 'lib', 'routes.js'), 'utf8')
  assert.match(routes, /path: '\/consciousness\/doctor'/, '没注册体检路由')
  assert.match(routes, /runDoctor\(\{ home: HOME \}\)/, '路由没调 runDoctor')
  const panel = readFileSync(join(REPO, 'assets', 'panel-v04', 'v04-turn.js'), 'utf8')
  assert.match(panel, /id="v04-doctor-btn"/, '面板没体检按钮')
  assert.match(panel, /fetch\('\/consciousness\/doctor'/, '面板没调体检接口')
  assert.match(panel, /doctor-.*\.json|诊断包已下载/, '面板没诊断包下载')
})
