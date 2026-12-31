#!/usr/bin/env node
/** 读路径：转贴/外部事件/别的 AI 即使 evidenceRef 指向 who=user，也不能打「有原话」。 */
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { usageOf } from '../lib/usage.js'

const self = fileURLToPath(import.meta.url)

const uExt = usageOf({ evidenceRef: { file: 'x', line: 1 }, sourceClass: 'external_event' }, { evidenceWho: 'user' })
assert.ok(uExt.tag.includes('外部事件'), '外部事件被当成原话了：' + uExt.tag)
assert.ok(!uExt.tag.includes('有原话'), '外部事件被打了有原话')
const uRelay = usageOf({ evidenceRef: { file: 'x', line: 1 }, sourceClass: 'relay' }, { evidenceWho: 'user' })
assert.ok(uRelay.tag.includes('转贴'), '转贴标签不对：' + uRelay.tag)

async function child() {
  const { mkdirSync, writeFileSync } = await import('node:fs')
  const { homedir } = await import('node:os')
  const { mountAutoInject } = await import('../lib/inject.js')
  const seaDir = join(homedir(), '.dsh', 'consciousness-seas', 'main')
  mkdirSync(join(seaDir, 'raw'), { recursive: true })
  writeFileSync(join(seaDir, 'raw', '2026-12-24.jsonl'), JSON.stringify({ at: Date.now() - 3600000, who: 'user', text: '回这个@苏苏侠 苏总你好，路演邀约请查收，12 月 29 日 17:00-17:15。' }) + '\n', 'utf8')
  const now = Date.now()
  const p = (id, title, text, extra = {}) => ({
    id, title, titleFull: title, text, kind: 'fact', tag: '〔实〕', era: 'dsh', imp: 0.6,
    src: 'node' + id, x: 0, y: 0, z: 0, born: now - 86400000, lastSeen: now - 3600000,
    recallCount: 0, strength: 30, arousal: 3, polarity: 0, category: ['事件'], evidenceRef: null, ...extra,
  })
  const points = [
    p(1, '核心一', '这是核心一。', { imp: 0.99, strength: 100, era: 'core', recallCount: 20 }),
    p(2, '核心二', '这是核心二。', { imp: 0.98, strength: 100, era: 'core', recallCount: 20 }),
    p(3, '核心三', '这是核心三。', { imp: 0.97, strength: 100, era: 'core', recallCount: 20 }),
    p(10, '路演邀约', '组织方邀约：12 月 29 日路演，不是他说的。', {
      sourceClass: 'external_event', evidenceSource: 'explicit', evidenceRef: { file: '2026-12-24.jsonl', line: 1, quote: '路演邀约请查收' }, imp: 0.8,
    }),
    p(11, 'QQ 转贴', 'QQ 里转的群聊记录。', {
      sourceClass: 'relay', evidenceSource: 'explicit', evidenceRef: { file: '2026-12-24.jsonl', line: 1, quote: '转贴' }, imp: 0.8,
    }),
  ]
  writeFileSync(join(seaDir, 'data.json'), JSON.stringify({ points, edges: [], stats: { points: points.length, edges: 0, kinds: {} } }), 'utf8')
  mountAutoInject({ on() {}, get() { return null } })
  const out = globalThis.__dshInjectBuild('test', '路演邀约 QQ 转贴')
  assert.match(out, /〔外部事件·非原话〕/, '注入没给外部事件标非原话')
  assert.match(out, /〔转贴·非原话〕/, '注入没给转贴标非原话')
  assert.ok(!/路演邀约[^\n]*有原话/.test(out), '外部事件被标了有原话')
  console.log(JSON.stringify({ ok: true }))
}

function parent() {
  const home = mkdtempSync(join(tmpdir(), 'shihai-sourceclass-'))
  try {
    const r = spawnSync(process.execPath, [self], {
      env: { ...process.env, SHIHAI_SOURCECLASS_CHILD: '1', USERPROFILE: home, HOME: home, C2_NO_REFUSAL_LOG: '1' },
      encoding: 'utf8', timeout: 120000,
    })
    if (r.status !== 0) throw new Error('子进程失败：' + (r.stderr || r.stdout || '').slice(0, 1600))
    const last = (r.stdout || '').trim().split(/\r?\n/).filter(Boolean).pop()
    assert.equal(JSON.parse(last).ok, true)
    console.log('PASS 读路径来源：外部事件/转贴即便指针指 user，也不打有原话')
  } finally {
    rmSync(home, { recursive: true, force: true })
  }
}

try {
  if (process.env.SHIHAI_SOURCECLASS_CHILD === '1') await child()
  else parent()
} catch (e) {
  console.error('FAIL ' + (e && e.stack ? e.stack : e))
  process.exitCode = 1
}
