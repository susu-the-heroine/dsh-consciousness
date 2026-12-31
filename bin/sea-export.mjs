#!/usr/bin/env node
/**
 * sea-export —— 把识海库倒成一份 JSON，给手机端 / 别的工具用
 * ============================================================
 *
 *   sea-export                   把 main 识海导到桌面
 *   sea-export --sea real3000    指定别的识海
 *   sea-export --out D:/x.json   指定输出位置
 *   sea-export --all             所有识海各导一份
 *   sea-export --no-fetus        只导记忆卡（不导胎，文件小；旧行为）
 *
 * 干什么用的：识海在电脑上攒的那些记忆，手机 app 要吃的时候得有个文件。
 * 这条命令就是那个文件的生产者——读完直接给 app「导入识海备份」。
 *
 * 2026-12-28 多海：原来只导记忆卡，换机会丢胎（identity/persona/self/narrative/
 * episodes/proposals）。现在同一个 JSON 里**在原字段之外**多带两块，旧读端忽略即可：
 *   · data   整份 data.json（有就无损恢复；memory.db 源时是 null）
 *   · fetus  胎白名单文件原文 { files, present, missing, source }（--no-fetus 可关）
 * 恢复走 bin/sea-restore.mjs <导出.json> <新海名> --with-fetus（只补缺、不覆盖已有）。
 *
 * 三条硬规矩：
 *  1. 只读。绝不写库、不改任何一条记忆。
 *  2. 零依赖。用 Node 自带的 node:sqlite，不装 Python、不装第三方包。
 *  3. 字段原样。title/alias/text/kind/imp/arousal/polarity/born/strength/
 *     layer/era/category/entities 全带过去，别在导出这一步丢细节。
 */

import { mkdirSync, writeFileSync, existsSync, readdirSync, readFileSync } from 'node:fs'
import { basename, dirname, join, resolve } from 'node:path'
import { createHash } from 'node:crypto'
import { HOME, SEAS_DIR, USING_NEW_ROOT, ACTIVE_ROOT, LEGACY_ID } from '../lib/paths.js'
import { FETUS_FILES, fetusForExport, inspectFetusDir } from '../lib/panel-export.js'
import { auditExportAccess } from '../lib/access-audit.js'

const SEA_ROOT = SEAS_DIR
const args = process.argv.slice(2)
const pick = (name, def) => {
  const i = args.indexOf('--' + name)
  return i >= 0 && args[i + 1] ? args[i + 1] : def
}
const all = args.includes('--all')
const sea = pick('sea', 'main')
const noFetus = args.includes('--no-fetus')
const noExtras = args.includes('--no-extras')

function stamp(v) {
  if (typeof v !== 'number' || !v) return ''
  const d = new Date(v > 1e11 ? v : v * 1000)
  const p = (n) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`
}

function desktopPath(name) {
  const desk = join(HOME, 'Desktop')
  return join(existsSync(desk) ? desk : HOME, name)
}

/**
 * 2026-12-04 审计：原来只从 `memory.db`（SQLite 镜像）导。可 JSON 才是权威——镜像会落后
 * （他库实测镜像活 253、JSON 活 248，五条已归档的还在镜像里；反过来新写的也可能还没镜像）。
 * 而且镜像里的 `entities` 是「、」拼起来的字符串，不是 JSON，解析必然失败 → 导出成单个字符串。
 * 现在：有 data.json 就以它为准（字段本来就是原样的），没有才退回 sqlite。
 */
function dataFromJson(id) {
  const p = join(SEA_ROOT, id, 'data.json')
  if (!existsSync(p)) return null
  try {
    const d = JSON.parse(readFileSync(p, 'utf8').replace(/^\uFEFF/, ''))
    return d && Array.isArray(d.points) ? d : null
  } catch { return null }
}

/**
 * 读本海的胎（只读）。新根按 layoutFor 的每海 identity；旧根只有旧全局胎（~/.shitai）属于 main，
 * 非 main 旧海没有每海胎，如实返回空清单，不拿 main 的胎充数。
 */
function fetusForSea(id) {
  if (noFetus) return null
  try {
    if (USING_NEW_ROOT) return fetusForExport(ACTIVE_ROOT, id)
    if (id === 'main') {
      const r = inspectFetusDir(LEGACY_ID)
      const out = { source: 'legacy-identity', present: r.present, missing: r.missing, bytes: r.bytes, files: r.files }
      if (Object.keys(r.lines || {}).length) out.lines = r.lines
      return out
    }
    const dir = join(SEA_ROOT, id, 'identity')
    if (existsSync(dir)) {
      const r = inspectFetusDir(dir)
      const out = { source: 'seas/' + id + '/identity', present: r.present, missing: r.missing, bytes: r.bytes, files: r.files }
      if (Object.keys(r.lines || {}).length) out.lines = r.lines
      return out
    }
    return { source: '', present: [], missing: [...FETUS_FILES], bytes: {}, files: {} }
  } catch { return null }
}

/**
 * 2026-12-28 全修 C：导出补 raw / pins / heart / audit / vectors（原来只有 memory 卡 + 胎）。
 * 只读本海文件；main 的 pins/heart/audit 仍按旧全局口径读（与面板一致）；不写本机绝对路径。
 * --no-extras 可退回旧小包。
 */
function extrasForSea(id) {
  if (noExtras) return null
  try {
    const root = USING_NEW_ROOT ? ACTIVE_ROOT : dirname(SEA_ROOT)
    const seaDir = USING_NEW_ROOT ? join(root, 'seas', id) : join(SEA_ROOT, id)
    const legacyDsh = join(HOME, '.dsh')
    const out = { source: id === 'main' ? 'main' : 'seas/' + id, present: [], missing: [] }
    const put = (name, path, enc = 'utf8') => {
      try { if (!existsSync(path)) { out.missing.push(name); return } ; out.present.push(name); out[name] = readFileSync(path, enc) } catch { out.missing.push(name) }
    }
    // pins：main 新根 root/pins.json（旧根 fallback 旧全局 pins）；非 main 本海 pins.json
    put('pins', id === 'main' ? (existsSync(join(root, 'pins.json')) ? join(root, 'pins.json') : join(legacyDsh, 'consciousness-pins.json')) : join(seaDir, 'pins.json'))
    // heart：main 旧全局 consciousness-heart.json；非 main 本海 heart.json
    put('heart', id === 'main' ? join(legacyDsh, 'consciousness-heart.json') : join(seaDir, 'heart.json'))
    // audit：main 旧全局 consciousness-audit.log；非 main 本海 audit.log（没有就看旧全局里带本海的行？不，导出只读本海文件）
    put('audit', id === 'main' ? join(legacyDsh, 'consciousness-audit.log') : join(seaDir, 'audit.log'))
    // vectors：本海目录（main 在新根 seas/main，旧根 main 也在 SEA_ROOT/main）
    put('vectors', join(seaDir, 'vectors.json'))
    put('vectorsIdx', join(seaDir, 'vectors.idx.json'))
    const bin = join(seaDir, 'vectors.bin')
    if (existsSync(bin)) { try { out.vectorsBinB64 = readFileSync(bin).toString('base64'); out.present.push('vectorsBin') } catch { out.missing.push('vectorsBin') } } else out.missing.push('vectorsBin')
    // raw：按日期文件原样带（*.jsonl）；只读本海 raw/
    try {
      const rawDir = join(seaDir, 'raw')
      if (existsSync(rawDir)) {
        const files = {}
        for (const f of readdirSync(rawDir).filter((x) => /^\d{4}-\d{2}-\d{2}\.jsonl$/.test(x)).sort()) {
          try { files[f] = readFileSync(join(rawDir, f), 'utf8') } catch {}
        }
        if (Object.keys(files).length) { out.raw = files; out.present.push('raw') } else out.missing.push('raw')
      } else out.missing.push('raw')
    } catch { out.missing.push('raw') }
    return out
  } catch { return null }
}

async function rowsFromSqlite(id) {
  const dbPath = join(SEA_ROOT, id, 'memory.db')
  if (!existsSync(dbPath)) return null
  let DatabaseSync = null
  try { ({ DatabaseSync } = await import('node:sqlite')) } catch { return null }
  const db = new DatabaseSync(dbPath, { readOnly: true })
  try {
    return db.prepare('select * from points where coalesce(dead, 0) = 0').all()
  } finally {
    db.close()
  }
}

async function exportOne(id, outArg) {
  const fullData = dataFromJson(id)
  let rows = fullData ? fullData.points.filter((x) => x && !x.dead) : null
  let source = 'data.json'
  if (!rows) {
    rows = await rowsFromSqlite(id)
    source = 'memory.db'
  }
  if (!rows) {
    console.log(`跳过 ${id}：既没有 data.json 也没有 memory.db`)
    return 0
  }
  const mems = rows.map((r) => {
    const o = {}
    for (const [k, v] of Object.entries(r)) {
      if (v === null || v === undefined || v === '') continue
      o[k] = v
    }
    if (typeof o.born === 'number') o.born = stamp(o.born)
    // 镜像里 entities/category 是「、」拼的字符串；JSON 里本来就是数组。两种都兜。
    if (typeof o.entities === 'string') {
      try { o.entity = JSON.parse(o.entities) } catch { o.entity = o.entities ? o.entities.split('、') : [] }
    }
    if (typeof o.category === 'string') {
      try { o.category = JSON.parse(o.category) } catch { o.category = o.category ? o.category.split('、') : [] }
    }
    // 手机端读的是 `entity`（单数），JSON 这边字段叫 `entities`——两个都给上，省得它读不到。
    if (!o.entity && Array.isArray(o.entities)) o.entity = o.entities
    return o
  })
  const now = new Date()
  const p = (n) => String(n).padStart(2, '0')
  const at = `${now.getFullYear()}-${p(now.getMonth() + 1)}-${p(now.getDate())} ${p(now.getHours())}:${p(now.getMinutes())}:${p(now.getSeconds())}`
  const out = resolve(outArg || desktopPath(`识海-${id}-${at.slice(0, 10)}.json`))
  mkdirSync(dirname(out), { recursive: true })
  const fetus = fetusForSea(id)
  const extras = extrasForSea(id)
  const pkg = {
    app: 'shihai-mobile',
    ver: 1,
    at,
    from: id,
    sessions: [],
    messages: [],
    memories: mems,
    // 2026-12-28 多海：原字段一字不动；下面两块是新增（旧读端忽略即可）。
    data: fullData || null,
    dataSource: source,
  }
  if (fetus) pkg.fetus = fetus
  if (extras) pkg.extras = extras
  const _pkgJson = JSON.stringify(pkg)
  writeFileSync(out, _pkgJson, 'utf8')
  // T-P2-13：导出进访问审计（哪片海、多少条、目标文件名、载荷 sha 前 16 位）；不记正文/绝对路径。
  try {
    auditExportAccess({
      sea: id, n: mems.length, target: 'file:' + basename(out),
      sha: createHash('sha256').update(_pkgJson).digest('hex').slice(0, 16), via: 'cli',
    })
  } catch {}
  const fetusN = fetus ? fetus.present.length : 0
  console.log(`${id}：${mems.length} 条（源：${source}）` + (fetus ? ` · 胎 ${fetusN}/${FETUS_FILES.length}` : ' · 不含胎') + (fullData ? ' · 带整份 data.json' : '') + (extras ? ` · 补 ${extras.present.length} 项运行态` : ' · 不含运行态') + ` -> ${out}`)
  return mems.length
}

if (!existsSync(SEA_ROOT)) {
  console.log('没找到识海目录：', SEA_ROOT)
  console.log('先在 DSH 里用一次识海插件，库会自动建在 ~/.dsh/consciousness-seas/<识海名>/memory.db')
  process.exit(1)
}

if (all) {
  const names = readdirSync(SEA_ROOT).filter((n) => existsSync(join(SEA_ROOT, n, 'memory.db')) || existsSync(join(SEA_ROOT, n, 'data.json')))
  if (!names.length) {
    console.log('一个识海都没有。')
    process.exit(1)
  }
  let total = 0
  for (const n of names) total += await exportOne(n)
  console.log(`共导出 ${total} 条。`)
} else {
  const n = await exportOne(sea, pick('out', ''))
  if (!n) console.log('（0 条，可能这个识海还是空的）')
}
