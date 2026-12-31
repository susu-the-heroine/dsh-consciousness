/**
 * 把导出的 Markdown 读回来
 * ========================
 *
 * exportMirror 把识海写成一批 .md，这里是它的反向：
 * 读 ~/.dsh/consciousness-mirror/<源识海>/*.md，解析回条目，写成一个新的识海。
 *
 * 三条硬规矩：
 * 1. 只往**不存在或空**的识海写。目标里已经有记忆，直接拒绝，绝不覆盖。
 * 2. 别名提示行（正文开头那条 >）跳过——别名已经在 front-matter 里。
 * 3. 时间、置信度、别名这些字段一个个搬，不重新生成。搬不动的记下来，不编。
 */
import { readFileSync, readdirSync, writeFileSync, mkdirSync, existsSync, statSync, renameSync, copyFileSync } from 'node:fs'
import { join } from 'node:path'
import { isSeaNameJs } from './store-js.js'
import { HOME, SEAS_DIR } from './paths.js'
import { edgeEnds } from './edges.js'

// 2026-12-04 审计：这两行原来自己拼 homedir()（第十五、十六处绕过 paths）——测试换家目录时它照样读写真目录。
// 活动根会变（启动自迁移后 refreshActiveRoot()）：SEAS_DIR 是 live binding，调用时现读，别在顶层抄进 const。
const MIRROR = join(HOME, '.dsh', 'consciousness-mirror')

// 2026-12-04：from / to 是外面传进来的名字，原来直接拼路径——`to: '../../evil'`
// 就能把文件写到数据目录外面。和 store-js 用同一套规矩。
function safeName(name, label) {
  const s = String(name == null ? '' : name).trim()
  if (!isSeaNameJs(s)) {
    const e = new Error(label + ' 名字不合法：' + s.slice(0, 40))
    e.code = 'EBADSEA'
    throw e
  }
  return s
}

/** 解析一份导出的 md */
export function parseMirrorFile(raw) {
  const t = String(raw || '').replace(/^\uFEFF/, '').replace(/\r\n/g, '\n')
  const m = t.match(/^---\n([\s\S]*?)\n---\n?/)
  if (!m) return null
  const meta = {}
  for (const line of m[1].split('\n')) {
    const i = line.indexOf(':')
    if (i < 0) continue
    const k = line.slice(0, i).trim()
    let v = line.slice(i + 1).trim()
    // 2026-12-04：导出那边写的是 `JSON.stringify(title)`——标题里带引号时是 `"他说\"算得上…\""`。
    // 这里原来只把最外层引号剥掉，**反斜杠转义留在字符串里**，装回去标题就带 `\"` 了。
    // 实测他库里 253 条有 4 条中招（标题里带英文引号的）。现在先按 JSON 解，解不了再退回剥引号。
    if (v.startsWith('"')) {
      try { v = JSON.parse(v) } catch { v = v.slice(1, -1) }
    } else if (v.startsWith("'") && v.endsWith("'")) {
      v = v.slice(1, -1)
    }
    meta[k] = v
  }
  if (!meta.title) return null

  const lines = t.slice(m[0].length).split('\n')
  while (lines.length && lines[0].trim() === '') lines.shift()
  if (lines[0] && lines[0].startsWith('>')) lines.shift()
  const body = lines.join('\n').trim()

  const num = (v, d) => { const n = Number(v); return Number.isFinite(n) ? n : d }
  const list = (v) => (v ? v.split(/[、,]/).map((s) => s.trim()).filter(Boolean) : [])

  return {
    id: num(meta.id, 0),
    title: meta.title,
    alias: meta.alias || '',
    kind: meta.kind || 'fact',
    imp: num(meta.imp, 0.6),
    arousal: meta.arousal === undefined ? undefined : num(meta.arousal, 0),
    polarity: meta.polarity === undefined ? undefined : num(meta.polarity, 0),
    // 导出文件里没写时间，就别编一个"现在"冒充这事发生的时间；
    // 留 0 并标成估的，让人一眼看出这条不知道哪年哪月。2026-11-14 审计。
    born: num(meta.born, 0) || 0,
    bornEstimated: !(num(meta.born, 0) > 0),
    strength: num(meta.strength, 0),
    // 2026-12-05：导出那头补了 confidence，这头也得收——缺了就别传，让写库按文本猜。
    confidence: meta.confidence === undefined ? undefined : num(meta.confidence, undefined),
    layer: meta.layer || 'core',
    era: meta.era || '',
    category: list(meta.category),
    entities: list(meta.entities),
    text_hash: meta.text_hash || '',
    // 2026-12-05：导出那头补了三段，这头也收
    said: meta.said || '',
    replied: meta.replied || '',
    after: meta.after || '',
    target: meta.target || '',
    factKey: meta.factKey || '',
    herSide: (meta.her_felt || meta.her_wanted || meta.her_did || meta.her_regret)
      ? { felt: meta.her_felt || '', wanted: meta.her_wanted || '', did: meta.her_did || '', regret: meta.her_regret || '' }
      : null,
    open: meta.open === 'true',
    // 2026-12-05：导出那头补了 archived，这头收
    archived: meta.archived === 'true',
    // 2026-12-05：导出那头补了 retakes，这头原样收
    retakes: (() => {
      try {
        const a = JSON.parse(meta.retakes || '[]')
        return Array.isArray(a) && a.length ? a : undefined
      } catch { return undefined }
    })(),
    // 2026-12-05：约定字段（导出那头补的），这头认回来
    ...(() => {
      try {
        const q = JSON.parse(meta.promise || '{}')
        if (!q || !q.what) return {}
        return {
          promiseWho: q.who || '',
          promiseWhat: q.what,
          promiseStatus: q.status || 'open',
          promiseDue: Number(q.due) || 0,
          promiseMadeAt: Number(q.madeAt) || 0,
          promiseDoneAt: Number(q.doneAt) || 0,
        }
      } catch { return {} }
    })(),
    rule: meta.rule === 'true',
    // H249：导出那头补的隐私/断言/原话句标记，装回来原样收
    sensitive: meta.sensitive === 'true',
    sensitiveTags: (() => {
      try { const a = JSON.parse(meta.sensitiveTags || '[]'); return Array.isArray(a) && a.length ? a : undefined } catch { return undefined }
    })(),
    claimGuard: meta.claimGuard ? String(meta.claimGuard) : '',
    claimStrength: meta.claimStrength ? String(meta.claimStrength) : '',
    hedge: meta.hedge === 'true',
    quotes: (() => {
      try { const a = JSON.parse(meta.quotes || '[]'); return Array.isArray(a) && a.length ? a : undefined } catch { return undefined }
    })(),
    quotesAt: num(meta.quotesAt, 0) || undefined,
    text: body,
  }
}

/**
 * 导入。
 * @param {string} from 源：导出的目录名，默认 main
 * @param {string} to   目标识海名。必须不存在或为空。
 */
export function importMirror(from = 'main', to) {
  if (!to) return { ok: false, err: '要说清楚导进哪个识海' }
  if (to === from) return { ok: false, err: '不能导入到源识海自己身上' }
  // 两个名字都得先验：`to: '../../evil'` 这种能把 data.json 写到数据目录外
  try {
    safeName(from, '源识海')
    safeName(to, '目标识海')
  } catch (e) {
    return { ok: false, err: String(e.message || e) }
  }

  const srcDir = join(MIRROR, from)
  if (!existsSync(srcDir)) return { ok: false, err: `找不到导出的目录：${srcDir}（先导出一次）` }
  // 2026-12-05：同名位置被一个普通文件占住时，下面读目录抛 ENOTDIR，工具层回「导入出错：ENOTDIR…」。
  // 跟导出那边一个口径：先说人话。
  try {
    if (!statSync(srcDir).isDirectory()) {
      return { ok: false, err: `导出的目录被一个同名文件占了：${srcDir}\n挪开它（改名或删掉），或者先重新导出一份。` }
    }
  } catch {}

  const targetDir = join(SEAS_DIR, to)
  const targetFile = join(targetDir, 'data.json')
  if (existsSync(targetFile)) {
    try {
      const old = JSON.parse(readFileSync(targetFile, 'utf8'))
      const n = Array.isArray(old && old.points) ? old.points.length : 0
      if (n > 0) return { ok: false, err: `识海「${to}」里已经有 ${n} 条，我不覆盖。换个名字` }
    } catch (e) {
      // 2026-11-20：读不出来的目标文件不许当空——原来这里会往下走、整份重写，
      // 一个坏掉但还能救的 data.json 就被盖没了。跟「只在空海里写」这条规矩对齐。
      return { ok: false, err: `识海「${to}」里有个读不出来的 data.json，我不覆盖：` + String((e && e.message) || e).slice(0, 60) }
    }
  }

  const files = readdirSync(srcDir).filter((f) => f.endsWith('.md')).sort()
  // 2026-12-05：空海导出后目录里只有 `_data.full.json`，没有 .md，于是回「没有 .md」——
  // 用户会以为导出坏了。其实是这条路只认 md；原样还原要走 shihai restore。说清楚。
  if (!files.length) {
    if (existsSync(join(srcDir, '_data.full.json'))) {
      return { ok: false, err: '那个目录里没有 .md（只有 _data.full.json）。空海没什么可装的；要原样还原用：shihai restore ' + from + ' <新识海名>' }
    }
    return { ok: false, err: '那个目录里没有 .md' }
  }

  const points = []
  const skipped = []
  for (const f of files) {
    try {
      const p = parseMirrorFile(readFileSync(join(srcDir, f), 'utf8'))
      if (p) points.push(p)
      else skipped.push(f)
    } catch (e) {
      skipped.push(f + '：' + ((e && e.message) || e))
    }
  }
  if (!points.length) return { ok: false, err: '一条都没读出来，不写' }

  // 编号重新排：导出的文件名带序号，但 id 可能重复
  points.sort((a, b) => (a.id || 0) - (b.id || 0))
  const idMap = new Map()
  points.forEach((p, i) => { idMap.set(p.id, i + 1); p.id = i + 1 })

  // 关系：有 _edges.json 就跟着搬，两边都还在的才留
  let edges = []
  const edgesFile = join(srcDir, '_edges.json')
  if (existsSync(edgesFile)) {
    try {
      const raw = JSON.parse(readFileSync(edgesFile, 'utf8'))
      if (Array.isArray(raw)) {
        for (const e of raw) {
          // 2026-12-04 审计：同导出端——`_edges.json` 里可能是 from/to，只认 a/b 会一条都读不进来。
          const en = edgeEnds(e)
          if (!en) continue
          const a = idMap.get(en.a)
          const b = idMap.get(en.b)
          if (!a || !b || a === b) continue
          // 库里统一用 from/to，别把 a/b 也塞回去，两边各一套字段最容易出事
          const { a: _dropA, b: _dropB, ...rest } = e
          edges.push({ ...rest, from: a, to: b })
        }
      }
    } catch {}
  }

  mkdirSync(targetDir, { recursive: true })
  // 2026-11-14 审计：这里原来直接覆盖 data.json，没原子写、没备份，
  // 写一半断电就是半个 JSON。改成 tmp+rename，并先把旧文件留一份。
  try {
    if (existsSync(targetFile)) {
      const bak = targetFile + '.before-import-' + Date.now()
      copyFileSync(targetFile, bak)
    }
  } catch {}
  try {
    const tmp = targetFile + '.tmp'
    writeFileSync(tmp, JSON.stringify({ version: 1, points, edges }), 'utf8')
    renameSync(tmp, targetFile)
  } catch (e) {
    // 2026-11-20：原来这里退回「直接覆盖写」——那正好把上面改成 tmp+rename 的理由作废了：
    // 写一半断电还是半个 JSON。改成不碰目标文件，留着 tmp，如实报错。
    return { ok: false, err: '写不进去（已留 '.concat(points.length, ' 条的临时文件）：') + String((e && e.message) || e).slice(0, 60) }
  }

  // 顺手写一份 meta，面板才认得这个识海
  // 2026-11-21：这一步失败原来整段吞掉，导入照样报「成功」——
  // 实测：把目标海的 meta.json 占成一个目录，data.json 写进去了、返回 ok，可面板压根认不出这个海。
  // 现在把失败说出来，别让人以为导完就能用。
  let _metaWarn = ''
  try {
    writeFileSync(join(targetDir, 'meta.json'), JSON.stringify({
      count: points.length,
      mtime: new Date().toISOString().slice(0, 16).replace('T', ' '),
    }, null, 2), 'utf8')
  } catch (e) {
    _metaWarn = 'meta 没写成（面板可能认不出这个海）：' + String((e && e.message) || e).slice(0, 80)
  }

  // 2026-12-05：N 里混着归档的，回话要说一声（跟导出一个口径）
  const _archN = points.filter((p) => p && p.archived).length
  const _out = { ok: true, archived: _archN, n: points.length, edges: edges.length, files: files.length, skipped: skipped.length, dir: targetDir, skippedList: skipped.slice(0, 10) }
  if (_metaWarn) _out.warn = _metaWarn
  return _out
}
