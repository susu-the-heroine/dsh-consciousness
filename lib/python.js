/**
 * 跑 Python
 * =========
 *
 * 写入、重排、迁移这些活儿都在 add_memory.py 里做。
 * 这里是唯一的调用口：找 Python，跑脚本，把 stdout 原样带回来。
 *
 * 找不到 Python 的时候要说人话——不是抛 ENONET，
 * 是「装个 Python 再重启 DSH，页面能看但写不了记忆」。
 */
import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { PY_CANDIDATES, SCRIPT } from './paths.js'

/** 找一个能用的 Python。都找不到就返回 'python'，让系统 PATH 去试 */
export function pickPython() {
  for (const p of PY_CANDIDATES) {
    // 2026-11-20：原来只放行字面量 'python'。可候选表里还有 'python3'——
    // 它是个命令名、不是路径，existsSync 永远 false，于是一路掉到 'python'。
    // mac/Linux 上常常只有 python3，没有 python，结果就是「明明装了也报没装」。
    // 凡是不带路径分隔符的，都当命令名直接交给 PATH。
    if (!/[\\/]/.test(p)) return p
    try {
      if (existsSync(p)) return p
    } catch {
      /* 忽略 */
    }
  }
  return 'python'
}

/** 跑一次 add_memory.py，把 stdout 原样带回来 */
export function run(args, timeoutMs = 90000) {
  return new Promise((done, fail) => {
    execFile(
      pickPython(),
      [SCRIPT, ...args],
      {
        timeout: timeoutMs,
        windowsHide: true,
        maxBuffer: 8 * 1024 * 1024,
        env: { ...process.env, PYTHONIOENCODING: 'utf-8', PYTHONUTF8: '1' },
      },
      (err, stdout, stderr) => {
        const out = String(stdout || '').trim()
        const errText = String(stderr || '').trim()
        if (err && !out) {
          const raw = errText || err.message || '执行失败'
          if (/ENOENT|not recognized|不是内部或外部命令|No such file/i.test(raw)) {
            // 2026-12-04：这句人话_原来_是准的（写入靠 add_memory.py），现在不准了——
            // 写入默认走 Node（`DSH_WRITER=py` 才回 Python），没 Python 照样记得住。
            // 说错话比报错更坏：用户会以为记忆没写上。
            return fail(
              new Error('没找到 Python。写入默认走 Node，不受影响；查词典/分词这类资产才需要 Python 3.9+，装好再重启 DSH。'),
            )
          }
          return fail(new Error(raw.slice(-600)))
        }
        done(out || errText)
      },
    )
  })
}
