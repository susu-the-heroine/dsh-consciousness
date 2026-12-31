/** H425（T-P2-09）：开关健康页——组合红灯、影子清单、24h 计数，只读。 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const SCRIPT = join(REPO, 'scripts', 'flags-health.mjs')
test('H425：EVENT_DATE=on + ANSWER_V2=shadow → 红灯；真海缺项红灯；计数只读', () => {
  const home = mkdtempSync(join(tmpdir(), 'h425-'))
  try {
    mkdirSync(join(home, '.dsh'), { recursive: true })
    writeFileSync(join(home, '.dsh', 'consciousness-live.json'), '{}', 'utf8')
    writeFileSync(join(home, '.dsh', 'consciousness-audit.log'), [
      JSON.stringify({ t: Date.now(), k: 'inject', chars: 100 }),
      JSON.stringify({ t: Date.now(), k: 'promise-trigger', mode: 'on' }),
      JSON.stringify({ t: Date.now() - 2 * 86400000, k: 'inject', chars: 1 }),
    ].join('\n') + '\n', 'utf8')
    const r = spawnSync(process.execPath, [SCRIPT, '--home', home, '--json'], {
      env: { ...process.env, C2_EVENT_DATE: 'on', C2_ANSWER_V2: 'shadow', C2_DIALOG: 'on', C2_AUTO_PROBES: 'on', C2_PROMISE: 'on', C2_WE: 'on', C2_QUOTE_SIDECAR: 'on', C2_ANSWER_UTILITY: 'on', C2_KERNEL: 'on' },
      encoding: 'utf8', timeout: 30000,
    })
    assert.equal(r.status, 1, '有红灯应 exit 1：' + r.stdout)
    const j = JSON.parse(r.stdout)
    assert.ok(j.red.some((x) => x.code === 'event-date-without-answer-v2'), '没报 event-date × shadow 红灯')
    assert.equal(j.counts.inject, 1, '24h 计数不对：' + JSON.stringify(j.counts))
    assert.equal(j.counts.promiseTrigger, 1)
    assert.ok(!('text' in j), '不应带正文')
  } finally { rmSync(home, { recursive: true, force: true }) }
})
