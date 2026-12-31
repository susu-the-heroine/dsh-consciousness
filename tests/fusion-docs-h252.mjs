/** H252（T-P1-17 尾）：README/INSTALL 链接 0 404；首装体检 doctor 写进文档；版本口径不自相矛盾。 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const read = (f) => readFileSync(join(REPO, f), 'utf8')

test('H252：README/INSTALL 相对链接都落地；doctor 写进文档；版本状态同一口径', () => {
  const docs = ['README.md', 'README.en.md', 'INSTALL.md']
  const broken = []
  for (const f of docs) {
    const t = read(f)
    for (const m of t.matchAll(/\]\(([^)]+)\)/g)) {
      let href = m[1].trim()
      if (!href || /^(https?:|mailto:|#)/.test(href)) continue
      href = href.split('#')[0].split('?')[0]
      if (!href || /^[a-z]+:/i.test(href)) continue
      const p = join(REPO, decodeURIComponent(href))
      if (!existsSync(p)) broken.push(f + ' → ' + href)
    }
  }
  assert.deepEqual(broken, [], '文档里有 404 相对链接：' + JSON.stringify(broken))
  const rd = read('README.md'), ins = read('INSTALL.md')
  assert.match(rd, /scripts\/doctor\.mjs/, 'README 没写 doctor 体检')
  assert.match(ins, /scripts\/doctor\.mjs/, 'INSTALL 没写 doctor 体检')
  assert.ok(existsSync(join(REPO, 'scripts', 'doctor.mjs')), 'doctor.mjs 不在')
  assert.match(rd, /0\.8\.0 仍是收口候选/, 'README 版本状态口径丢了')
  assert.ok(!/版本状态（2026-12-29 02:55）/.test(rd), 'README 版本状态还是旧的 02:55 那版')
})
