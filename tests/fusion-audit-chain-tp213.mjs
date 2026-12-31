/** T-P2-13：审计防篡改链——改一行/删一行/换顺序/删尾行/换密钥/整链重签；滚动与 TTL 检查点；CLI 只读核验；log-hash-old 不碰链行。 */
import './helpers/test-isolation.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { join, resolve, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { spawnSync } from 'node:child_process'
import { appendAuditRecord, verifyAuditChain, pruneAuditChainPrefix, readAuditRecords } from '../lib/audit-chain.js'
import { audit } from '../lib/log.js'
import { pruneSidecarLogs } from '../lib/log-retention.js'
import { TEST_HOME, childEnv } from './helpers/test-isolation.mjs'

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const KEY = 'k-tp213-chain-test'
const ENV = { C2_AUDIT_HMAC_KEY: KEY }
const DAY = 86400000
const mk = (tag = 'chain') => {
  const home = mkdtempSync(join(TEST_HOME, tag + '-'))
  const file = join(home, '.dsh', 'consciousness-audit.log')
  mkdirSync(join(home, '.dsh'), { recursive: true })
  return { home, file }
}
const linesOf = (file) => readFileSync(file, 'utf8').split('\n').filter(Boolean)
const writeLines = (file, lines) => writeFileSync(file, lines.join('\n') + '\n', 'utf8')
function seed(file, n = 5) {
  for (let i = 1; i <= n; i++) {
    appendAuditRecord({ file, env: ENV, anchor: true, now: 1700000000000 + i * 1000, record: { t: 1700000000000 + i * 1000, k: 'tp213', i } })
  }
  return linesOf(file)
}

test('T-P2-13 链：改一行 / 删一行 / 换顺序 / 删尾行 / 换密钥 都能发现；旧行不算篡改', () => {
  const { file } = mk('tamper')
  const lines = seed(file, 5)
  const clean = verifyAuditChain({ file, env: ENV })
  assert.equal(clean.ok, true, JSON.stringify(clean.problems))
  assert.equal(clean.chained, 5)
  assert.equal(clean.hmacChecked, 5)
  assert.equal(clean.anchor.matched, 'in-chain')
  assert.deepEqual(clean.problems, [])

  // 改一行（内容）
  const edit = lines.slice(); { const j = JSON.parse(edit[2]); j.i = 999; edit[2] = JSON.stringify(j) }
  writeLines(file, edit)
  const e = verifyAuditChain({ file, env: ENV })
  assert.equal(e.ok, false)
  assert.ok(e.problems.some((p) => p.reason === 'hash_mismatch' && p.line === 3), '改一行应报 hash_mismatch@3：' + JSON.stringify(e.problems))
  assert.ok(e.problems.some((p) => p.reason === 'hmac_mismatch' && p.line === 3), '改一行应报 hmac_mismatch@3')

  // 删一行（中间）
  const del = lines.slice(); del.splice(2, 1)
  writeLines(file, del)
  const d = verifyAuditChain({ file, env: ENV })
  assert.equal(d.ok, false)
  assert.ok(d.problems.some((p) => p.reason === 'prev_mismatch'), '删一行应报 prev_mismatch：' + JSON.stringify(d.problems))
  assert.ok(d.problems.some((p) => p.reason === 'seq_mismatch'), '删一行应报 seq_mismatch')

  // 换顺序
  const sw = lines.slice(); [sw[1], sw[2]] = [sw[2], sw[1]]
  writeLines(file, sw)
  const s = verifyAuditChain({ file, env: ENV })
  assert.equal(s.ok, false)
  assert.ok(s.problems.some((p) => ['prev_mismatch', 'fork_or_reorder', 'seq_mismatch'].includes(p.reason)), '换顺序应报断链：' + JSON.stringify(s.problems))

  // 删尾行（锚点兜底）
  writeLines(file, lines.slice(0, -1))
  const t = verifyAuditChain({ file, env: ENV })
  assert.equal(t.ok, false)
  assert.ok(t.problems.some((p) => p.reason === 'anchor_head_missing'), '删尾行应报 anchor_head_missing：' + JSON.stringify(t.problems))

  // 换密钥（没密钥签不出同一条链）
  writeLines(file, lines)
  const w = verifyAuditChain({ file, env: { C2_AUDIT_HMAC_KEY: 'wrong-key-tp213' } })
  assert.equal(w.ok, false)
  assert.ok(w.problems.every((p) => p.reason === 'hmac_mismatch' || p.reason === 'anchor_hmac_mismatch' || p.reason === 'anchor_head_missing') || w.problems.some((p) => p.reason === 'hmac_mismatch'))
  assert.ok(w.problems.filter((p) => p.reason === 'hmac_mismatch').length >= 5)

  // 旧行（无链）+ 历史坏行：不冒充被篡改
  const legacy = mk('legacy')
  writeLines(legacy.file, [
    JSON.stringify({ t: 1700000000000, k: 'old', q: '老查询' }),
    JSON.stringify({ t: 1700000001000, k: 'old', x: 1 }),
  ])
  const v1 = verifyAuditChain({ file: legacy.file, env: ENV })
  assert.equal(v1.ok, true)
  assert.equal(v1.chained, 0)
  assert.equal(v1.legacy, 2)
  assert.ok(v1.warnings.includes('anchor_missing'))
  // 旧行后接新链：从 seq=1 开链，旧坏行只算 legacyBad 不失败
  writeFileSync(legacy.file, readFileSync(legacy.file, 'utf8') + 'not-json-legacy\n', 'utf8')
  appendAuditRecord({ file: legacy.file, env: ENV, now: 1700000002000, record: { t: 1700000002000, k: 'new', i: 1 } })
  const v2 = verifyAuditChain({ file: legacy.file, env: ENV })
  assert.equal(v2.ok, true, JSON.stringify(v2.problems))
  assert.equal(v2.legacyBad, 1)
  assert.equal(v2.chained, 1)
  // 链开始后的坏行 = 问题
  writeFileSync(legacy.file, readFileSync(legacy.file, 'utf8') + 'garbage-after-chain\n', 'utf8')
  const v3 = verifyAuditChain({ file: legacy.file, env: ENV })
  assert.equal(v3.ok, false)
  assert.ok(v3.problems.some((p) => p.reason === 'bad_json'))

  // 首行链被删（无检查点）也能发现
  const head = mk('head')
  seed(head.file, 3)
  writeLines(head.file, linesOf(head.file).slice(1))
  const h = verifyAuditChain({ file: head.file, env: ENV })
  assert.equal(h.ok, false)
  assert.ok(h.problems.some((p) => ['chain_head_missing', 'prev_mismatch', 'seq_mismatch'].includes(p.reason)), JSON.stringify(h.problems))

  // 升级过渡：旧进程还在写老行，新代码中间插了带链行 → 被老行隔成两段；每段仍逐条验，默认 warning，--strict 判问题
  const mig = mk('mig')
  seed(mig.file, 2)
  writeFileSync(mig.file, readFileSync(mig.file, 'utf8') + JSON.stringify({ t: 1700000099000, k: 'legacy-between' }) + '\n', 'utf8')
  appendAuditRecord({ file: mig.file, env: ENV, now: 1700000101000, record: { t: 1700000101000, k: 'seg2', i: 1 } })
  appendAuditRecord({ file: mig.file, env: ENV, now: 1700000102000, record: { t: 1700000102000, k: 'seg2', i: 2 } })
  const mv = verifyAuditChain({ file: mig.file, env: ENV })
  assert.equal(mv.ok, true, JSON.stringify(mv.problems))
  assert.equal(mv.segments, 2)
  assert.equal(mv.legacyAfterChain, 1)
  assert.equal(mv.chained, 4)
  assert.equal(mv.hmacChecked, 4)
  assert.equal(mv.anchor.matched, 'in-chain')
  assert.ok(mv.warnings.some((w) => w.startsWith('legacy_after_chain:')), JSON.stringify(mv.warnings))
  const ms = verifyAuditChain({ file: mig.file, env: ENV, strict: true })
  assert.equal(ms.ok, false)
  assert.ok(ms.problems.some((p) => p.reason === 'chain_then_legacy'))
  // 段内改一行 / 删段首：即使有段间隔也能抓到
  const mlines = linesOf(mig.file)
  { const j = JSON.parse(mlines[0]); j.i = 77; mlines[0] = JSON.stringify(j) }
  writeLines(mig.file, mlines)
  const me = verifyAuditChain({ file: mig.file, env: ENV })
  assert.equal(me.ok, false)
  assert.ok(me.problems.some((p) => p.reason === 'hash_mismatch'))
  // 删第二段段首（第 4 行）：段首不是 seq=1/空 prev + 锚点对不上
  const sd = mk('segdel2')
  seed(sd.file, 2)
  writeFileSync(sd.file, readFileSync(sd.file, 'utf8') + JSON.stringify({ t: 1700000098000, k: 'legacy-between' }) + '\n', 'utf8')
  appendAuditRecord({ file: sd.file, env: ENV, now: 1700000111000, record: { t: 1700000111000, k: 'seg2', i: 1 } })
  appendAuditRecord({ file: sd.file, env: ENV, now: 1700000112000, record: { t: 1700000112000, k: 'seg2', i: 2 } })
  const sdLines = linesOf(sd.file)
  writeLines(sd.file, sdLines.slice(0, 3).concat(sdLines.slice(4)))
  const sdv = verifyAuditChain({ file: sd.file, env: ENV })
  assert.equal(sdv.ok, false)
  assert.ok(sdv.problems.some((p) => p.reason === 'chain_segment_head_missing' || p.reason === 'anchor_head_missing'), JSON.stringify(sdv.problems))
})

test('T-P2-13 链：2MB 滚动后跨文件连续；TTL 前缀裁剪写检查点，链不断；全裁空后再写接得上', () => {
  const { home, file } = mk('roll')
  // 这一条走「自动生成 key 文件」的常规路径（不靠 env 密钥）
  const ENVF = {}
  for (let i = 1; i <= 7; i++) {
    appendAuditRecord({ file, env: ENVF, maxBytes: 700, now: 1700000000000 + i, record: { t: 1700000000000 + i, k: 'roll', i, pad: 'x'.repeat(80) } })
  }
  const v = verifyAuditChain({ file, env: ENVF })
  assert.equal(v.ok, true, JSON.stringify(v.problems))
  assert.ok(v.files >= 2, '应滚动出至少 2 个文件：' + v.files)
  assert.equal(v.chained, 7)
  assert.equal(v.anchor.matched, 'in-chain')

  // TTL：前 2 行 40 天前、后 3 行刚写；只删最老前缀 + 写检查点
  const home2 = mkdtempSync(join(TEST_HOME, 'ttl-'))
  const file2 = join(home2, '.dsh', 'consciousness-audit.log')
  const old = Date.now() - 40 * DAY
  for (let i = 1; i <= 2; i++) appendAuditRecord({ file: file2, env: ENVF, now: old + i, record: { t: old + i, k: 'old', i } })
  for (let i = 1; i <= 3; i++) appendAuditRecord({ file: file2, env: ENVF, now: Date.now() - 1000 + i, record: { t: Date.now() - 1000 + i, k: 'new', i } })
  const pr = pruneSidecarLogs({ home: home2, days: 14, now: Date.now(), env: ENVF })
  assert.equal(pr.removed, 2, JSON.stringify(pr))
  assert.equal(pr.auditChainedRemoved, 2)
  assert.equal(pr.auditCheckpoint, true)
  const a = verifyAuditChain({ file: file2, env: ENVF })
  assert.equal(a.ok, true, JSON.stringify(a.problems))
  assert.equal(a.chained, 3)
  assert.equal(a.checkpoint.matched, 'boundary')
  assert.equal(a.anchor.matched, 'in-chain')

  // 裁剪后再写：seq 接着 6 往上走
  appendAuditRecord({ file: file2, env: ENVF, now: Date.now(), record: { t: Date.now(), k: 'after', i: 4 } })
  const b = verifyAuditChain({ file: file2, env: ENVF })
  assert.equal(b.ok, true, JSON.stringify(b.problems))
  assert.equal(b.lastSeq, 6)
  assert.equal(b.checkpoint.matched, 'boundary')

  // 全部裁空 → 再写一行仍接检查点，不从 1 重开
  const pr2 = pruneAuditChainPrefix({ file: file2, cutoff: Date.now() + DAY, now: Date.now(), env: ENVF })
  assert.ok(pr2.removed >= 4)
  const c = verifyAuditChain({ file: file2, env: ENVF })
  assert.equal(c.ok, true, JSON.stringify(c.problems))
  assert.equal(c.chained, 0)
  assert.equal(c.checkpoint.matched, 'all-pruned')
  appendAuditRecord({ file: file2, env: ENVF, now: Date.now() + 5000, record: { t: Date.now() + 5000, k: 'after-all' } })
  const d = verifyAuditChain({ file: file2, env: ENVF })
  assert.equal(d.ok, true, JSON.stringify(d.problems))
  assert.equal(d.checkpoint.matched, 'boundary')
  assert.ok(d.lastSeq >= 7, '全裁空后应从检查点 seq 续写：' + d.lastSeq)
})

test('T-P2-13：lib/log.js 默认落链+HMAC，查询/预览最小化，密钥 0600（POSIX）；CLI 只读核验不吐正文', () => {
  const q = '秘密查询词-紫薯团子-TP213'
  const raw = '原话预览片段-TP213'
  audit('tp213-log-test', { q, rawPreview: raw, n: 1 })
  audit('tp213-log-test-2', { q: '第二次查询', n: 2 })
  const file = join(TEST_HOME, '.dsh', 'consciousness-audit.log')
  assert.ok(existsSync(file), 'audit 没落盘')
  const txt = readFileSync(file, 'utf8')
  assert.ok(!txt.includes(q) && !txt.includes(raw), '审计里有明文查询/预览')
  const rows = readAuditRecords({ file }).filter((r) => r.k === 'tp213-log-test' || r.k === 'tp213-log-test-2')
  assert.equal(rows.length, 2)
  for (const r of rows) {
    assert.ok(r._hash && r._hmac && r._v === 1 && Number(r._seq) > 0, '缺链字段：' + JSON.stringify(r).slice(0, 120))
    assert.ok(!('q' in r) && !('rawPreview' in r))
    assert.ok(r.qh && r.qLen)
  }
  const keyFile = join(TEST_HOME, '.dsh', 'consciousness-audit.key')
  assert.ok(existsSync(keyFile), 'HMAC 密钥文件没生成')
  if (process.platform !== 'win32') assert.equal(statSync(keyFile).mode & 0o077, 0, '审计密钥应 0600')
  const v = verifyAuditChain({ file, env: process.env })
  assert.equal(v.ok, true, JSON.stringify(v.problems))

  // CLI：只读核验（临时 home，不碰 live）
  const cliHome = mkdtempSync(join(TEST_HOME, 'cli-'))
  const cliFile = join(cliHome, '.dsh', 'consciousness-audit.log')
  mkdirSync(join(cliHome, '.dsh'), { recursive: true })
  appendAuditRecord({ file: cliFile, env: ENV, now: Date.now(), record: { t: Date.now(), k: 'cli', q: '不该出现的明文' } })
  // 注意：直接 append 的 q 是违规的；用手工抄一条带 q 的链行不合适——这里只测 CLI 输出不含正文
  const r = spawnSync(process.execPath, ['scripts/audit-chain-verify.mjs', '--home', cliHome, '--json'], { cwd: REPO, encoding: 'utf8', env: childEnv({ home: cliHome, extra: { C2_AUDIT_HMAC_KEY: KEY } }) })
  assert.equal(r.status, 0, r.stdout + r.stderr)
  const j = JSON.parse(r.stdout)
  assert.equal(j.chain.ok, true)
  assert.equal(j.chain.chained, 1)
  assert.equal(j.chain.hmacChecked, 1)
  assert.ok(!r.stdout.includes('不该出现的明文'), 'CLI 输出泄了正文')
  assert.equal(j.privacy.plainQChained, 1, 'CLI 应如实数出链行里的明文 q')
  // 篡改后 exit 1
  const lines = linesOf(cliFile); { const x = JSON.parse(lines[0]); x.k = 'tampered'; lines[0] = JSON.stringify(x) }
  writeLines(cliFile, lines)
  const bad = spawnSync(process.execPath, ['scripts/audit-chain-verify.mjs', '--home', cliHome, '--json'], { cwd: REPO, encoding: 'utf8', env: childEnv({ home: cliHome, extra: { C2_AUDIT_HMAC_KEY: KEY } }) })
  assert.equal(bad.status, 1)
  assert.equal(JSON.parse(bad.stdout).chain.ok, false)

  // log-hash-old：只洗旧行，不碰链行（碰了链就断）
  const lh = mkdtempSync(join(TEST_HOME, 'lhash-'))
  mkdirSync(join(lh, '.dsh'), { recursive: true })
  const auditF = join(lh, '.dsh', 'consciousness-audit.log')
  writeFileSync(auditF, JSON.stringify({ t: 1700000000000, k: 'old', q: '旧明文查询' }) + '\n', 'utf8')
  appendAuditRecord({ file: auditF, env: ENV, now: 1700000001000, record: { t: 1700000001000, k: 'chained-q', q: '链行里的明文' } })
  const lr = spawnSync(process.execPath, ['scripts/log-hash-old.mjs', '--home', lh, '--apply', '--json'], { cwd: REPO, encoding: 'utf8', env: childEnv({ home: lh, extra: { C2_AUDIT_HMAC_KEY: KEY } }) })
  assert.equal(lr.status, 0, lr.stderr)
  const lj = JSON.parse(lr.stdout)
  assert.equal(lj.chainedSkipped, 1, 'log-hash-old 应跳过链行：' + JSON.stringify(lj))
  const after = readAuditRecords({ file: auditF })
  const oldRow = after.find((r) => r.k === 'old')
  const chainRow = after.find((r) => r.k === 'chained-q')
  assert.ok(oldRow && !oldRow.q && oldRow.qh, '旧行应被洗成 qh')
  assert.equal(chainRow.q, '链行里的明文', '链行不该被改写')
  const lv = verifyAuditChain({ file: auditF, env: ENV })
  assert.equal(lv.ok, true, JSON.stringify(lv.problems))
})
