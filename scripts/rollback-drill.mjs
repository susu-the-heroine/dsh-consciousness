#!/usr/bin/env node
/** 回滚演练：只把 live 备份复制到临时目录并校验，不碰 live；验证备份可读、sha 对得上、卡数对得上。 */
import { createHash } from 'node:crypto'
import { copyFileSync, mkdtempSync, readFileSync, rmSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const REP = 'C:/Users/Administrator/Desktop/dsh-consciousness2-work/experiments/fusion-sandbox/change-ledger-apply-live.json'
const rep = JSON.parse(readFileSync(REP, 'utf8'))
const bak = rep.backup
const sha = (b) => createHash('sha256').update(b).digest('hex')
const dir = mkdtempSync(join(tmpdir(), 'shihai-rollback-drill-'))
try {
  if (!existsSync(bak)) throw new Error('备份不存在：' + bak)
  const target = join(dir, 'data.json')
  copyFileSync(bak, target)
  const b = readFileSync(target)
  const got = sha(b)
  const d = JSON.parse(b.toString('utf8'))
  const before = { cards: rep.checks.beforeCount, edges: null }
  const ok = {
    backup: bak,
    exists: true,
    shaMatchesApplyBefore: got === rep.dataShaBefore,
    sha: got,
    cards: Array.isArray(d.points) ? d.points.length : -1,
    expectedCards: rep.checks.beforeCount,
    cardsMatch: (d.points || []).length === rep.checks.beforeCount,
    hasEdges: Array.isArray(d.edges),
    edges: (d.edges || []).length,
  }
  ok.pass = ok.shaMatchesApplyBefore && ok.cardsMatch && ok.hasEdges
  console.log(JSON.stringify(ok, null, 1))
  process.exit(ok.pass ? 0 : 1)
} finally { rmSync(dir, { recursive: true, force: true }) }
