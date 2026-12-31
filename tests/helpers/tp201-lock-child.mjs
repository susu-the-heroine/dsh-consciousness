#!/usr/bin/env node
/** T-P2-01 锁等待子进程：父进程持锁期间等锁，完成后打印 {ok,ms,err}。由 tp201-lock-wait.mjs 调用。 */
const SJ = await import('../../lib/store-js.js')
const sea = process.env.TP201_SEA || 'lockwait'
const t0 = performance.now()
const lock = SJ.lockSea(sea)
const ms = Number((performance.now() - t0).toFixed(1))
if (lock && lock.ok) { try { SJ.unlockSea(lock) } catch {} }
console.log(JSON.stringify({ ok: !!(lock && lock.ok), ms, code: (lock && lock.code) || '', err: (lock && lock.err) || '' }))
process.exit(0)
