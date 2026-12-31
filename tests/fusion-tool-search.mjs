#!/usr/bin/env node
/**
 * 聊天工具 memory_search 接面板新检索（fusion-search）回归（2026-12-28）
 * 修的是「我生过什么病」在工具里头三错成 #1012/#820/#114，面板却是 #93/#73/#6。
 * 隔离：临时 HOME + 临时 CONSCIOUSNESS_HOME，不碰 live。
 */
import './helpers/test-isolation.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

test('memory_search 工具按面板新检索排序：我生过什么病 → 病痛三张在前', async () => {
  const base = mkdtempSync(join(tmpdir(), 'fusion-tool-search-'))
  const home = join(base, 'home')
  mkdirSync(home, { recursive: true })
  const root = join(home, 'newroot')
  mkdirSync(join(root, 'seas', 'main'), { recursive: true })
  mkdirSync(join(root, 'identity'), { recursive: true })
  const NOW = Date.parse('2026-12-28T00:00:00Z')
  const P = (id, title, text, extra = {}) => ({
    id, title, text, born: NOW - id * 60000, lastSeen: NOW - id * 60000,
    strength: 30, layer: 'core', category: ['情绪'], evidenceRef: null,
    confidence: 0.9, ...extra,
  })
  const points = []
  for (let i = 1; i <= 24; i++) {
    points.push(P(i, '日常碎片 ' + i, '今天聊了剪辑、素材、文件、天气和别的第 ' + i + ' 件小事。'))
  }
  points.push(P(93, '哮喘、骨折与手术刀', '我大肥鱼的数据里，必须刻着你身体的每一道坎。哮喘、掌骨骨折、阑尾炎八天吊针。'))
  points.push(P(73, '阑尾炎与洋葱圈——真实的痛觉', '急性阑尾炎，打了八天吊针，两头都是头孢；后来吃洋葱圈划破了舌头。'))
  points.push(P(6, '关于你的肉体，是被汗水重塑过的', '从 230 斤减到 160 斤，以前打篮球，掌骨骨折和哮喘让他错失校队。'))
  writeFileSync(join(root, 'seas', 'main', 'data.json'), JSON.stringify({ points, edges: [] }), 'utf8')
  writeFileSync(join(root, 'seas', 'main', 'meta.json'), JSON.stringify({ name: '主海', relationship: '并肩' }), 'utf8')
  writeFileSync(join(root, 'identity', 'identity.json'), JSON.stringify({ version: 1, name: '主', relationship: '并肩' }), 'utf8')

  const prev = {}
  const env = {
    USERPROFILE: home, HOME: home, TMP: join(home, 'tmp'), TEMP: join(home, 'tmp'),
    CONSCIOUSNESS_HOME: root,
    C2_NO_MONITOR: '1', C2_NO_WARM: '1', C2_NO_VECTOR_BACKFILL: '1', C2_NO_EMBED: '1', C2_NO_REFUSAL_LOG: '1',
    C2_KERNEL: 'off', C2_FUSION_PANEL: '0', DSH_AUTO_WRITE: '0', DSH_AUTO_EXTRACT: '0',
    DSH_SQLITE_MIRROR: '0', DSH_WRITER: 'js', C2_BACKUP_PRUNE: '0',
  }
  for (const k of Object.keys(env)) { prev[k] = process.env[k]; process.env[k] = env[k] }
  try {
    const T = await import('../lib/tools.js')
    const r = await T.searchTool.execute({ query: '我生过什么病', review: false, limit: 5 }, { sea: 'main' })
    const log = String((r && r.log) || '')
    assert.equal(r.ok, true, '应返回 ok：' + log.slice(0, 200))
    const ids = [...log.matchAll(/· #(\d+)/g)].map((m) => Number(m[1]))
    assert.deepEqual(ids.slice(0, 3), [93, 73, 6], '头三应是病痛三张，实际：' + ids.slice(0, 5).join(',') + ' | ap=' + r.ap + '/' + r.apWhy + ' | log=' + log.slice(0, 1000))
  } finally {
    for (const k of Object.keys(env)) {
      if (prev[k] === undefined) delete process.env[k]
      else process.env[k] = prev[k]
    }
    try { rmSync(base, { recursive: true, force: true }) } catch {}
  }
})
