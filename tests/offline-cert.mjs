#!/usr/bin/env node
/**
 * 断网证书 v1 的轻量校验（不重跑链路，只校验证书与证据是否自洽）。
 *
 * 先跑：node scripts/offline-cert.mjs
 * 再跑：node tests/offline-cert.mjs
 *
 * 它检查的是“证书没吹牛”：本地链路 7/7、guard 无非回环、负控 3/3 被拦、
 * 抓包如实标未做、矩阵里宿主模型/反代/自动提取/更新检查都标成未覆盖、
 * 面板只读前后哈希一致、证据文件齐全、禁止话术没被当成结论。
 */
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const CERT = join(ROOT, 'experiments', 'net-audit', 'cert-20261228.json')
const DOC = join(ROOT, 'docs', '断网证书-2026-12-28.md')
const EVID = join(ROOT, 'experiments', 'net-audit', 'evidence', 'cert-20261228')
const sha256 = (p) => createHash('sha256').update(readFileSync(p)).digest('hex')

assert.ok(existsSync(CERT), '证书不存在：先跑 node scripts/offline-cert.mjs')
assert.ok(existsSync(DOC), '证书文档不存在：docs/断网证书-2026-12-28.md')
const c = JSON.parse(readFileSync(CERT, 'utf8'))

// 1) 身份与工件绑定
assert.equal(c.certificate, 'offline-cert-v1')
assert.equal(c.date, '2026-12-28')
assert.equal(c.version, '0.8.0')
assert.equal(c.artifact.version, '0.8.0')
const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8').replace(/^\uFEFF/, ''))
assert.equal(pkg.version, '0.8.0')
assert.equal(c.artifact.packageJsonSha256, sha256(join(ROOT, 'package.json')), 'package.json 已变，证书需要重跑')
const tgz = c.artifact.tgz
assert.ok(tgz && existsSync(join(ROOT, tgz.file)), 'tgz 工件不在')
assert.equal(tgz.sha256, sha256(join(ROOT, tgz.file)), 'tgz 已变，证书需要重跑')

// 2) 沙箱边界
assert.equal(c.scope.sandbox.liveHomeUntouched, true)
assert.equal(c.scope.sandbox.liveRootUntouched, true)
assert.match(c.scope.sandbox.tempBase, /c2-offline-cert-/i, '临时沙箱路径不像临时目录')
assert.ok(!c.scope.sandbox.tempBase.startsWith(process.env.USERPROFILE || '\u0000'), '临时沙箱落在真实 HOME 下')

// 3) 本地链路：7/7，且全部关键步骤通过
const chain = c.runtime.localChain
assert.equal(chain.ok, true, '本地链路整体未通过')
assert.equal(chain.steps.length, 7, '本地链路步数不是 7')
assert.equal(chain.steps.filter((s) => s.ok).length, 7, '本地链路有步骤失败')
assert.deepEqual(chain.steps.map((s) => s.name), [
  'memory_add', 'memory_search', 'memory_list', 'memory_export',
  'memory_import', 'panel_readonly', 'injection_buildText',
])
const panel = chain.steps.find((s) => s.name === 'panel_readonly')
assert.equal(panel.readOnly, true, 'buildData/renderHtml/dataJs 不是只读')
assert.equal(panel.containsNeedleInData, true)
assert.equal(chain.steps.find((s) => s.name === 'memory_search').foundNeedle, true)
assert.equal(chain.steps.find((s) => s.name === 'injection_buildText').containsNeedle, true)

// 4) guard：链路与服务端无非回环、无 blocked；探针确有拦
const g = c.runtime.guard
assert.equal(g.chain.guardStart, 1)
assert.equal(g.chain.guardSummary, 1)
assert.equal(g.chain.nonLoopback, 0, '本地链路出现非回环网络事件')
assert.equal(g.chain.blocked, 0)
assert.equal(g.chain.childProcessEvents.length, 0, '本地链路出现了子进程')
assert.equal(g.server.guardStart, 1)
assert.equal(g.server.nonLoopback, 0, '旧星图服务出现非回环网络事件')
assert.equal(g.server.blocked, 0)
assert.equal(g.server.childProcessEvents.length, 0)
const sum = c.summary
assert.equal(sum.guard.chain.clean, true)
assert.equal(sum.guard.server.clean, true)
assert.equal(sum.guard.probe.detected, true)
assert.equal(sum.noChildSpawnInLocalChain, true)

// 5) 负控：3/3 被拦；且没有真发包的“已验证”说法
const probe = c.runtime.negativeControl
assert.equal(probe.ok, true)
assert.deepEqual(probe.cases.fetch, { ...probe.cases.fetch, blocked: true })
assert.equal(probe.cases.fetch.blocked, true)
assert.equal(probe.cases.dnsLookup.blocked, true)
assert.equal(probe.cases.netConnect.blocked, true)
assert.equal(g.probe.blocked, 3)
assert.equal(g.probe.nonLoopback, 3)

// 6) 旧星图只读：7 个回环请求，2 个页面带探针；netstat 只出现 127.0.0.1
const srv = c.runtime.oldStarServer
assert.equal(srv.ok, true)
assert.equal(srv.health.host, '127.0.0.1')
assert.equal(srv.requests.length, 7)
assert.equal(srv.requests.filter((r) => r.status === 200).length, 7)
assert.ok(srv.netstat.length > 0 && srv.netstat.every((l) => l.includes('127.0.0.1:')))
assert.ok(srv.requests.some((r) => r.path === '/api/star?id=main' && r.containsNeedle === true))
assert.ok(srv.requests.some((r) => r.label === 'POST /api/tools memory_search' && r.ok === true && r.foundNeedle === true))

// 7) 抓包：如实标未做
const cap = c.capture
assert.equal(cap.realPacketCapture, false)
assert.equal(cap.captureStarted, false)
assert.equal(cap.netsh.startAttempted, false, '不应尝试 netsh trace start')
if (cap.admin === false) assert.equal(cap.pktmon.list.status, 5, '非管理员会话里 pktmon list 应被拒绝')
else assert.ok([0, 5].includes(cap.pktmon.list.status), 'pktmon list 退出码异常')
assert.match(cap.verdict, /未做真实抓包/)

// 8) 覆盖矩阵：本地链路全部 passed；外部四类必须 not-covered；抓包 not-done
const m = c.coverageMatrix
assert.ok(m.length >= 14)
const byPath = (re) => m.find((x) => re.test(x.path))
for (const re of [/memory_add/, /memory_search/, /memory_list/, /memory_export/, /memory_import/, /buildText/, /buildData/, /旧星图只读/]) {
  assert.equal(byPath(re).verdict, 'passed', '本地项未通过：' + re)
}
for (const re of [/宿主模型/, /反代/, /自动提取/, /更新检查/]) {
  const row = byPath(re)
  assert.equal(row.exercised, false, '外部项不应标成本次运行：' + re)
  assert.equal(row.verdict, 'not-covered-by-v1', '外部项必须标未覆盖：' + re)
}
assert.equal(byPath(/OS 级抓包/).verdict, 'not-done')

// 9) 静态扫描：默认记忆/检索路径 0 处外部网络 API；H45 QD opt-in 单列披露；默认 lib/core fetch=0
const ss = c.staticScan
assert.equal(ss.memoryPathSummary.externalFetchCount, 0, '记忆/检索路径发现外部网络 API')
assert.equal(ss.crossCheck.libFetchFindings, 0, 'lib/core 发现 fetch')
assert.ok(ss.crossCheck.libOptInQdFindings >= 1, 'H45 QD opt-in 未在交叉复核里披露')
assert.ok(ss.memoryPathSummary.optInQdExternalCount >= 1, 'H45 QD opt-in 未在静态扫描里单列')
assert.ok(ss.filesScanned >= 200, '静态扫描文件数异常：' + ss.filesScanned)
const evStatic = JSON.parse(readFileSync(join(EVID, 'static-scan.json'), 'utf8'))
assert.equal(evStatic.filesScanned, ss.filesScanned, '证书与证据里的静态扫描文件数不一致')
assert.ok(!ss.findings.some((f) => f.category === 'memory-retrieval'), 'memory-retrieval 分类不该有命中')
assert.ok(ss.findings.some((f) => f.category === 'opt-in-qd'), 'H45 QD 应单列 opt-in-qd 披露')
assert.ok(ss.byCategory['update-check'] > 0 && ss.byCategory['proxy-upstream'] > 0)

// 10) 禁止话术：结论里不能出现绝对断言；“未做抓包”必须出现
assert.ok(!/零出网已验证|一个字都不出|全链路离线不联网/.test(c.conclusion.oneLine), '一句话结论里出现禁止话术')
assert.match(c.conclusion.oneLine, /未做真实抓包|没有做真实抓包/)
assert.match(c.conclusion.oneLine, /宿主模型.*反代.*自动提取.*更新检查|未运行/)
assert.match(c.conclusion.oneLine, /H45 QD 是 opt-in/, '证书结论缺 H45 QD opt-in 披露')
for (const bad of ['零出网已验证', '一个字都不出这台机器', '全链路离线不联网', '真实抓包已完成']) {
  assert.ok(c.conclusion.prohibitedClaims.includes(bad), '禁止话术清单缺：' + bad)
}
assert.ok(c.conclusion.allowCovered !== true)
assert.ok(Array.isArray(c.claims.absoluteStrict), '缺少绝对化措辞盘点')
assert.ok(Array.isArray(c.claims.staleCertStatements), '缺少“证书未做”旧声明盘点')
const evClaims = JSON.parse(readFileSync(join(EVID, 'claims-audit.json'), 'utf8'))
assert.equal(evClaims.absoluteStrict.length, c.claims.absoluteStrict.length, '证书与证据里的文案盘点不一致')

// 11) 证据文件齐全 + 文档包含关键边界
for (const f of [
  'chain-result.json', 'chain-guard.jsonl', 'server-http.json', 'server-guard.jsonl',
  'probe-guard.jsonl', 'probe-result.json', 'static-scan.json', 'scan-egress.json',
  'claims-audit.json', 'capture-probe.json', 'run-summary.json',
]) {
  assert.ok(existsSync(join(EVID, f)), '证据文件缺：' + f)
}
const doc = readFileSync(DOC, 'utf8')
for (const needle of ['断网证书 v1', '0.8.0', '未做真实抓包', '禁止说', '不构成“全链路零出网”证明', '覆盖矩阵', '未覆盖']) {
  assert.ok(doc.includes(needle), '证书文档缺关键内容：' + needle)
}

console.log(
  'PASS 断网证书 v1 自洽：7/7 本地链路无回环外事件；负控 3/3 被拦；旧星图 7 请求只走 127.0.0.1；'
  + 'OS 抓包如实标未做；宿主/反代/自动提取/更新检查标未覆盖；记忆路径外部网络 API=0；'
  + '绝对化/旧口径文案已盘点未偷改',
)
