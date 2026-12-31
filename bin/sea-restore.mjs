#!/usr/bin/env node
/**
 * bin/sea-restore.mjs —— 从导出目录的「全量 JSON」或整包导出装回一个识海
 * ============================================================
 * 为什么要它：`memory_export` 导的那批 Markdown 是给人看的，里面只有二十来个字段；
 * 真正无损的那份是导出目录里的 `_data.full.json`（整份 data.json，连沉底/归档/连线都在）。
 * 以前只有「导出去」那条路，没有「装回来」——这条补的就是那半边。
 *
 * 2026-12-28 多海：以前只装回 data.json，胎（identity/persona/self/narrative/episodes/
 * proposals）装不回来。现在源可以是：
 *   · 旧镜像 `~/.dsh/consciousness-mirror/<源>/_data.full.json`（memory_export，无损 data）
 *   · `bin/sea-export.mjs` 新版整包 JSON（data + fetus，无损 data + 可选胎）
 *   · 旧版/手机 sea-export（只有 memories；兜底，有损，会明确警告）
 * 装胎要显式加 `--with-fetus`：只补缺、**不覆盖已有**；目标海已有记忆仍然拒绝。
 *
 * 用法：
 *   node bin/sea-restore.mjs <源识海名> <新识海名>                  只恢复记忆（旧行为）
 *   node bin/sea-restore.mjs <导出.json> <新识海名> --with-fetus    连同胎一起恢复
 *   node bin/sea-restore.mjs copy restored
 *
 * 规矩（跟导入那条一样）：
 *   · 源：默认读 ~/.dsh/consciousness-mirror/<源识海名>/_data.full.json；也可以直接给文件路径
 *   · 目标必须不存在，或者是个空海；有记忆就拒绝，绝不覆盖
 *   · 写之前先给目标留一份备份（新建的海没有旧数据，备份是空操作）
 *   · 写完立刻读一遍核对条数，对不上就说出来
 */
import { existsSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { join, dirname, isAbsolute } from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = dirname(fileURLToPath(import.meta.url))
const ROOT = join(HERE, '..')

function die(msg, code = 1) {
  console.error('  ' + msg)
  process.exit(code)
}

const rawArgs = process.argv.slice(2)
const withFetus = rawArgs.includes('--with-fetus')
const noExtras = rawArgs.includes('--no-extras')
const help = rawArgs.includes('--help') || rawArgs.includes('-h')
const args = rawArgs.filter((a) => !a.startsWith('--'))
const [srcArg, dstArg] = args
if (help || !srcArg || !dstArg) {
  console.log('用法：node bin/sea-restore.mjs <源识海名或json路径> <新识海名> [--with-fetus] [--no-extras]')
  console.log('  例：node bin/sea-restore.mjs copy restored')
  console.log('  例：node bin/sea-restore.mjs 识海-alpha-2026-12-28.json restored --with-fetus')
  console.log('源可以是：导出目录的 _data.full.json 路径，或 bin/sea-export.mjs 导出的整包 JSON。')
  console.log('--with-fetus：连同胎（identity/persona/self/narrative/episodes/proposals）一起装；只补缺、不覆盖已有。')
  console.log('--no-extras：不装运行态（raw/pins/heart/audit/vectors）；默认只补缺、不覆盖已有。')
  process.exit(help ? 0 : 2)
}

// 动态 import 走 file://，Windows 上直接拼盘符会被当成协议
const u = (rel) => new URL(rel, import.meta.url).href
const store = await import(u('../lib/store.js'))
const paths = await import(u('../lib/paths.js'))
const pe = await import(u('../lib/panel-export.js'))
const { auditImportAccess } = await import(u('../lib/access-audit.js'))
const { createHash } = await import('node:crypto')
const { readFileSync: _readSrc } = await import('node:fs')

// 源：名字 or 文件路径
let srcFile = ''
if (/[\\/]/.test(srcArg) || isAbsolute(srcArg) || srcArg.endsWith('.json')) {
  srcFile = isAbsolute(srcArg) ? srcArg : join(process.cwd(), srcArg)
} else {
  srcFile = join(paths.HOME, '.dsh', 'consciousness-mirror', srcArg, '_data.full.json')
}
if (!existsSync(srcFile)) {
  die('找不到那份导出/全量 JSON：' + srcFile + '\n  先跑一次 memory_export（源识海填「' + srcArg + '」），它会把 _data.full.json 放在导出目录里；\n  或者直接给 bin/sea-export.mjs 导出的 JSON 路径。')
}

let pkg = null
try {
  pkg = JSON.parse(readFileSync(srcFile, 'utf8').replace(/^\uFEFF/, ''))
} catch (e) {
  die('这份 JSON 读不出来：' + String((e && e.message) || e))
}

// 2026-12-28：三种源统一归一化（mirror / 新版整包 / 只有 memories 的旧导出）
const parsed = pe.parseRestorePayload(pkg)
if (!parsed.ok) die('这份 JSON 里没法恢复：' + (parsed.error || '格式不认识'))
const data = parsed.data
if (!data || !Array.isArray(data.points)) die('这份 JSON 里没有 points，不像识海数据。')

// 目标：必须不存在或空
const dst = String(dstArg || '').trim()
if (!/^[\w\u4e00-\u9fa5-]{1,40}$/.test(dst)) die('新识海名不合法：' + dst)
const dstData = join(paths.SEAS_DIR, dst, 'data.json')
if (existsSync(dstData)) {
  const old = store.readSea(dst)
  const n = old && Array.isArray(old.points) ? old.points.length : 0
  if (n > 0) die('识海「' + dst + '」里已经有 ' + n + ' 条，我不覆盖。换个名字。')
}

const pts = data.points.length
// 2026-12-05：原来 live 只排除 dead，归档的也算进「活着」，于是 5 条（3 活+1 归档+1 沉底）会印
// 「活着 4、归档 1」——归档被数了两遍，沉底一个字没提。三个数分开，一共多少也写清楚。
const archived = data.points.filter((p) => p && !p.dead && p.archived).length
const dead = data.points.filter((p) => p && p.dead).length
const live = data.points.filter((p) => p && !p.dead && !p.archived).length
const edges = Array.isArray(data.edges) ? data.edges.length : 0
console.log('  源：' + srcFile + (parsed.kind === 'memories' ? '（只有 memories 的旧导出）' : parsed.kind === 'full' ? '（整包导出）' : ''))
for (const w of parsed.warnings) console.log('  提醒：' + w)
console.log('  里面有 ' + pts + ' 条（活着 ' + live + '、归档 ' + archived + '、沉底 ' + dead + '）· 连线 ' + edges + ' 根')

// 备份（新建海是空操作，但保留这条纪律）
try { store.backupSea(dst) } catch {}

const ok = store.writeSea(dst, data)
if (ok === false) die('写不进去：' + dst + '（可能是海名冲突或磁盘问题）')

// 写完核对
const back = store.readSea(dst)
const backN = back && Array.isArray(back.points) ? back.points.length : 0
console.log('  装回去了：' + backN + ' 条' + (backN === pts ? '（对得上）' : '（**对不上，源是 ' + pts + ' 条**）'))
console.log('  位置：' + join(paths.SEAS_DIR, dst, 'data.json'))
// T-P2-13：导入/恢复进访问审计（源→目标、条数、载荷 sha 前 16 位）；不记正文/内容。
try {
  let _srcSha = ''
  try { _srcSha = createHash('sha256').update(_readSrc(srcFile)).digest('hex').slice(0, 16) } catch {}
  auditImportAccess({ sea: String(parsed.from || srcArg || ''), to: dst, n: backN, target: 'sea/' + dst, sha: _srcSha, via: 'cli' })
} catch {}

// 胎：只有显式 --with-fetus 才动；只补缺、不覆盖已有（2026-12-28 多海）
const fetusFiles = parsed.fetus && parsed.fetus.files ? parsed.fetus.files : null
const fetusN = fetusFiles ? Object.keys(fetusFiles).length : 0
let fetusFail = false
if (withFetus) {
  if (!fetusN) {
    console.log('  胎：源里没有胎文件（旧版导出/仅记忆的镜像）；这次只装回了记忆，胎没动。')
  } else {
    let dir = ''
    if (paths.USING_NEW_ROOT) dir = pe.fetusDirFor(paths.ACTIVE_ROOT, dst)
    else if (dst === 'main') dir = paths.LEGACY_ID
    else dir = join(paths.SEAS_DIR, dst, 'identity')
    const wr = pe.writeFetusDir(dir, parsed.fetus, { overwrite: false })
    const skippedNames = wr.skipped.map((x) => x.file)
    console.log('  胎：写入 ' + wr.written.length + ' 个' + (wr.written.length ? '（' + wr.written.join('、') + '）' : '') + ' · 跳过已存在 ' + wr.skipped.length + ' 个' + (skippedNames.length ? '（' + skippedNames.join('、') + '）' : ''))
    console.log('  胎位置：' + dir)
    if (wr.ignored && wr.ignored.length) console.log('  提醒：fetus 里有非白名单文件已忽略：' + wr.ignored.join('、'))
    if (wr.errors && wr.errors.length) {
      console.error('  胎有文件写失败：' + wr.errors.map((e) => e.file + '(' + e.error + ')').join('；'))
      fetusFail = true
    }
  }
} else if (fetusN) {
  console.log('  提示：这份导出带胎 ' + fetusN + ' 个文件；要一起装回加 --with-fetus（只补缺、不覆盖已有）。')
}

// 2026-12-28 全修 C2：运行态 extras（raw/pins/heart/audit/vectors）只补缺、不覆盖已有；--no-extras 可关。
let extrasFail = false
const extras = pkg && pkg.extras && typeof pkg.extras === 'object' ? pkg.extras : null
if (extras && !noExtras) {
  const seaDir = join(paths.SEAS_DIR, dst)
  const dshDir = join(paths.HOME, '.dsh')
  const mainNew = dst === 'main' && paths.USING_NEW_ROOT
  let wrote = 0; let skipped = 0; const wroteNames = []; const skippedNames = []
  const put = (name, target, content, enc = 'utf8') => {
    if (content == null) return
    try {
      if (existsSync(target)) { skipped++; skippedNames.push(name); return }
      mkdirSync(dirname(target), { recursive: true })
      writeFileSync(target, content, enc)
      wrote++; wroteNames.push(name)
    } catch (e) { extrasFail = true; console.error('  运行态写失败 ' + name + '：' + String((e && e.message) || e)) }
  }
  // raw：按日期文件逐个补缺（不覆盖/不合并）
  if (extras.raw && typeof extras.raw === 'object') {
    for (const [f, text] of Object.entries(extras.raw)) {
      if (!/^\d{4}-\d{2}-\d{2}\.jsonl$/.test(f) || typeof text !== 'string') continue
      put('raw/' + f, join(seaDir, 'raw', f), text)
    }
  }
  // pins：main 新根在 root/pins.json；非 main 在本海 pins.json；旧根 main 的 pins 在 SEA_ROOT/pins.json
  const pinsTarget = mainNew ? join(paths.ACTIVE_ROOT, 'pins.json') : join(seaDir, 'pins.json')
  if (typeof extras.pins === 'string') put('pins', pinsTarget, extras.pins)
  // heart：main 全局 consciousness-heart.json；非 main 本海 heart.json
  const heartTarget = dst === 'main' ? join(dshDir, 'consciousness-heart.json') : join(seaDir, 'heart.json')
  if (typeof extras.heart === 'string') put('heart', heartTarget, extras.heart)
  // audit：main 全局 consciousness-audit.log；非 main 本海 audit.log
  const auditTarget = dst === 'main' ? join(dshDir, 'consciousness-audit.log') : join(seaDir, 'audit.log')
  if (typeof extras.audit === 'string') put('audit', auditTarget, extras.audit)
  // vectors：本海目录
  if (typeof extras.vectors === 'string') put('vectors', join(seaDir, 'vectors.json'), extras.vectors)
  if (typeof extras.vectorsIdx === 'string') put('vectorsIdx', join(seaDir, 'vectors.idx.json'), extras.vectorsIdx)
  if (typeof extras.vectorsBinB64 === 'string') put('vectorsBin', join(seaDir, 'vectors.bin'), Buffer.from(extras.vectorsBinB64, 'base64'))
  console.log('  运行态：补 ' + wrote + ' 项' + (wroteNames.length ? '（' + wroteNames.join('、') + '）' : '') + ' · 跳过已存在 ' + skipped + ' 项' + (skippedNames.length ? '（' + skippedNames.join('、') + '）' : ''))
  console.log('  运行态位置：' + seaDir + '（main 的 pins/heart/audit 仍在旧全局路径）')
} else if (extras && noExtras) {
  console.log('  运行态：--no-extras，跳过 raw/pins/heart/audit/vectors。')
} else {
  console.log('  运行态：源里没有 extras（旧版导出）；只装回记忆和胎。')
}

if (backN !== pts || fetusFail || extrasFail) process.exit(1)
