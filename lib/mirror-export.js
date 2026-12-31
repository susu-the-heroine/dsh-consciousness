/**
 * 把记忆导出成 Markdown（纯文本镜像）
 * ==================================
 *
 * 2026-11-12：给用户一个"记忆能拿在手里"的出口。默认只读，不反向写。
 * 这里只负责导出，路径和格式固定：
 *   ~/.dsh/consciousness-mirror/<识海名>/<编号>-<标题>.md
 *
 * 一条记忆一个文件，front-matter 里带编号、别名、类型、重要度、情绪、分类、实体。
 */
import { readFileSync, writeFileSync, mkdirSync, readdirSync, rmSync, existsSync, statSync, copyFileSync } from 'node:fs'
import { join } from 'node:path'
import { homedir } from 'node:os'
import { edgeEnds } from './edges.js'
import { isSeaNameJs } from './store-js.js'
import { FETUS_FILES } from './panel-export.js'
import { layoutFor, resolveRoot } from './fusion-root.js'
// 2026-12-04 审计：第三十三、三十四处绕过 paths.HOME。
import { HOME, LEGACY_ID, SEAS_DIR } from './paths.js'
// 2026-12-05：textHash 原来在这跟 vectors.js 各抄一份，收成一处的
import { textHash } from './hash.js'
import { mask, maskStrong, MASK_NOTE, MASK_NOTE_STRONG } from './privacy.js'
import { auditExportAccess } from './access-audit.js'
import { createHash } from 'node:crypto'

// 活动根会变（启动自迁移后 refreshActiveRoot()）：SEAS_DIR 是 live binding，调用时现读，别在顶层抄进 const。
const MIRROR = join(HOME, '.dsh', 'consciousness-mirror')

function safeName(s) {
  return String(s || '').replace(/[\\/:*?"<>|\n\r]/g, '_').replace(/\s+/g, ' ').trim().slice(0, 60) || 'untitled'
}

/** 导出；返回 { ok, n, dir } */
export function exportMirror(sea = 'main', opts = {}) {
  const strong = !!(opts && opts.strong === true)
  // 2026-12-04：名字直接拼路径，`../evil` 能把整片海导到数据目录外面去。先验。
  if (!isSeaNameJs(sea)) return { ok: false, err: '识海名字不合法：' + String(sea).slice(0, 40) }
  const src = join(SEAS_DIR, sea, 'data.json')
  if (!existsSync(src)) return { ok: false, err: '这个识海还没有数据' }
  // 坏库要报出来，不能抛到调用层——这个函数的约定一直是 {ok,err}。（2026-11-14 审计）
  let data
  try {
    data = JSON.parse(readFileSync(src, 'utf8').replace(/^\uFEFF/, ''))
  } catch (e) {
    // 2026-12-05：别把 JSON 解析器的原话（Expected property name…）甩给用户
    return { ok: false, err: 'data.json 读不出来（可能坏了），没导出任何东西' }
  }
  // H232（T-P1-15）：导出默认脱敏——凭据/手机/证件/邮箱/QQ 换 token，隔离卡不导；_data.full.json 也过同一道
  const maskDeep = (x) => {
    if (typeof x === 'string') return strong ? maskStrong(x) : mask(x)
    if (Array.isArray(x)) return x.map(maskDeep)
    if (x && typeof x === 'object') {
      const o = {}
      for (const [k, v] of Object.entries(x)) o[k] = maskDeep(v)
      return o
    }
    return x
  }
  const safeData = maskDeep(data)
  const pts = (safeData.points || []).filter((p) => !p.dead && !p.quarantined)
  const outDir = join(MIRROR, sea)
  if (strong) { try { rmSync(join(outDir, '_fetus'), { recursive: true, force: true }) } catch {} }

  if (existsSync(outDir)) {
    // 2026-12-05：同名位置被一个**文件**占住时，下面 readdirSync 抛 ENOTDIR，回话是
    // 「导出出错：ENOTDIR: not a directory, scandir …」——用户看不懂。先说人话。
    try {
      if (!statSync(outDir).isDirectory()) {
        return { ok: false, err: '导出目录被一个同名文件占了：' + outDir + '\n挪开它（改名或删掉）再导。', n: 0 }
      }
    } catch {}
    // 只清自己生成的 .md，别动用户往这个目录里放的东西
    // 2026-11-20：清理也可能抛——同名位置被占成目录时 rm 会 EISDIR，
    // 一并按约定回 {ok,err}，别让导出在半路炸出去。
    // 2026-11-20 再收一层：同名位置是目录（不是文件）时，跳过它，别为它中断整次导出。
    // 上一次是按错误码判断的——Node 删目录抛的码不一定叫 EISDIR，判断没兜住。
    for (const f of readdirSync(outDir)) {
      if (!f.endsWith('.md')) continue
      // 2026-12-05：注释写的是「只清自己生成的 .md」，代码却是**所有 .md 全删**——
      // 实测用户放一份 `手工.md` 进去，导出一次就没了。只认 `0001-标题.md` 这种自己的命名。
      if (!/^\d{4}-.+\.md$/.test(f)) continue
      const fp = join(outDir, f)
      try {
        if (!statSync(fp).isFile()) continue
        rmSync(fp, { force: true })
      } catch { /* 单个文件清不掉就留着，下一步写会覆盖它 */ }
    }
  } else mkdirSync(outDir, { recursive: true })

  // 2026-12-04：md 只是给人看的，不是备份。真库每条有几十个字段（validUntil、evidence、
  // triggers、promise*、dead/archived 标记……），md 头里只写那二十来个，装回去就丢一半。
  // 所以顺手放一份完整 JSON 在旁边，名字带下划线，跟 .md 分开，导入逻辑不碰它。
  let _fullSha = ''
  try {
    const _fullJson = JSON.stringify(safeData, null, 0)
    _fullSha = createHash('sha256').update(_fullJson).digest('hex').slice(0, 16)
    writeFileSync(join(outDir, '_data.full.json'), _fullJson, 'utf8')
  } catch {}

  let n = 0
  for (const p of pts) {
    const body = [
      '---',
      `id: ${p.id}`,
      `title: ${JSON.stringify(String(p.title || ''))}`,
      `alias: ${JSON.stringify(String(p.alias || ''))}`,
      `kind: ${p.kind || 'feeling'}`,
      `imp: ${p.imp ?? 0.6}`,
      `arousal: ${p.arousal ?? 0}`,
      `polarity: ${p.polarity ?? 0}`,
      `born: ${p.born || ''}`,
      `strength: ${p.strength ?? ''}`,
      // 2026-12-05：`confidence` 导出时没写，md 装回来就一律变回「按文本猜」——
      // 他明说「这句是气话，给 0.4」的那层意思就没了。跟 herSide 同一个道理，补上。
      `confidence: ${p.confidence ?? 0.85}`,
      `layer: ${p.layer || ''}`,
      `era: ${p.era || ''}`,
      `category: ${JSON.stringify(Array.isArray(p.category) ? p.category.join('、') : String(p.category || ''))}`,
      `entities: ${JSON.stringify(Array.isArray(p.entities) ? p.entities.join('、') : String(p.entities || ''))}`,
      `text_hash: ${textHash(p.text)}`,
      `open: ${p.open === true ? 'true' : 'false'}`,
      // 2026-12-05：归档的不写标记，md 装回来就成了「活着」——实测他库 248 活 + 5 归档，
      // 导出再导回变 253 条全是活的。归档是「收起来」，不是「放出来」。
      `archived: ${p.archived === true ? 'true' : 'false'}`,
      // 2026-12-05：「现在的看法」也是人写的，md 里原来没有——装回来就只剩最初那条。
      // 放一行 JSON，带时间戳，导入那头原样收。
      `retakes: ${JSON.stringify(Array.isArray(p.retakes) ? p.retakes : [])}`,
      // 2026-12-05：约定卡（kind=promise）的 who/what/status/due 原来一个都没导出——
      // md 装回来就成了一条普通记忆，`memory_promise list` 再也看不见它。
      `promise: ${JSON.stringify({
        who: String(p.promiseWho || ''),
        what: String(p.promiseWhat || ''),
        status: String(p.promiseStatus || ''),
        due: Number(p.promiseDue) || 0,
        madeAt: Number(p.promiseMadeAt) || 0,
        doneAt: Number(p.promiseDoneAt) || 0,
      })}`,
      `rule: ${p.rule === true ? 'true' : 'false'}`,
      // H249（T-P1-15 尾）：隐私/断言/原话句标记也随 md 带走——装回来不能把 sensitive/claimGuard/quotes 丢了
      `sensitive: ${p.sensitive === true ? 'true' : 'false'}`,
      `sensitiveTags: ${JSON.stringify(Array.isArray(p.sensitiveTags) ? p.sensitiveTags : [])}`,
      `claimGuard: ${JSON.stringify(String(p.claimGuard || ''))}`,
      `claimStrength: ${JSON.stringify(String(p.claimStrength || ''))}`,
      `hedge: ${p.hedge === true ? 'true' : 'false'}`,
      `quotes: ${JSON.stringify(Array.isArray(p.quotes) ? p.quotes : [])}`,
      `quotesAt: ${Number(p.quotesAt) || 0}`,
      // 2026-12-04：导出原来只带「事实」，她那一侧、指向、事实键全丢了——
      // 用 md 备份再装回来，等于把「我当时怎么想」和「这条说的是谁」一起丢了。
      // 2026-12-05：三段（他说的原话/她怎么回的/后来怎样）导出时也没写——md 装回来就只剩正文。
      // 这跟 herSide 是同一条记忆的两面，缺一面就只剩半件事。
      `said: ${JSON.stringify(String(p.said || ''))}`,
      `replied: ${JSON.stringify(String(p.replied || ''))}`,
      `after: ${JSON.stringify(String(p.after || ''))}`,
      `target: ${JSON.stringify(String(p.target || ''))}`,
      `factKey: ${JSON.stringify(String(p.factKey || ''))}`,
      `her_felt: ${JSON.stringify(String((p.herSide && p.herSide.felt) || ''))}`,
      `her_wanted: ${JSON.stringify(String((p.herSide && p.herSide.wanted) || ''))}`,
      `her_did: ${JSON.stringify(String((p.herSide && p.herSide.did) || ''))}`,
      `her_regret: ${JSON.stringify(String((p.herSide && p.herSide.regret) || ''))}`,
      '---',
      '',
      ...(p.alias ? [`> 别人可能这样问：${p.alias}`, ''] : []),
      String(p.text || ''),
      '',
    ].join('\n')
    // 2026-11-20：单条写失败原来是直接抛到调用层——这函数对外约定是 {ok,err}。
    // 目标被占成目录、权限不够，都该回一句人话，不是抛。
    try {
      writeFileSync(join(outDir, `${String(p.id).padStart(4, '0')}-${safeName(p.title)}.md`), body, 'utf8')
    } catch (e) {
      return { ok: false, err: '第 ' + p.id + ' 条写不出去：' + String((e && e.message) || e).slice(0, 60), n }
    }
    n++
  }
  // 关系带不走就白导了：md 里只有记忆自己，没有"谁连着谁"。
  // 单独写一份，两边 id 都在的才写。
  let edges = 0
  let _edgeWarn = ''
  try {
    const ids = new Set(pts.map((p) => p.id))
    // 2026-12-04 审计：原来按 `e.a` / `e.b` 过滤——库里边存的是 `from` / `to`，
    // 于是一条边都留不下：导出文件里 `_edges.json` 是空数组，导回来的时候图全没了。
    const keep = (data.edges || []).filter((e) => {
      const en = edgeEnds(e)
      return !!en && ids.has(en.a) && ids.has(en.b)
    })
    writeFileSync(join(outDir, '_edges.json'), JSON.stringify(keep), 'utf8')
    edges = keep.length
  } catch (e) {
    // 2026-11-21：边表写失败原来整段吞掉，导出照样报「成功 2 条、边 0」——
    // 上面每一条 md 写失败都会如实报错，偏偏关系这块不出声。实测：把 _edges.json 的位置占成目录，
    // 返回 ok 且 edges 为 0，那条关系就这么没了。现在把失败说出来。
    _edgeWarn = '关系表没写出去（这条海的连线会丢）：' + String((e && e.message) || e).slice(0, 80)
  }

  // 2026-12-28 全修 C：mirror 也带胎（identity/persona/self/narrative/episodes/proposals 七件）。
  // 只复制白名单文件到 <mirror>/<sea>/_fetus/；不复制 key/token/lease/私钥/seed。读不到就如实记 fetus 0。
  let fetus = 0
  let _fetusWarn = ''
  try {
    const root = resolveRoot()
    let idDir = layoutFor(root, sea).identity
    if (!existsSync(join(idDir, 'identity.json'))) {
      const alt = sea === 'main' ? LEGACY_ID : join(SEAS_DIR, sea, 'identity')
      if (existsSync(alt)) idDir = alt
    }
    if (existsSync(idDir) && !strong) {
      const fd = join(outDir, '_fetus')
      mkdirSync(fd, { recursive: true })
      const present = []
      for (const f of FETUS_FILES) {
        const srcF = join(idDir, f)
        if (!existsSync(srcF)) continue
        try { copyFileSync(srcF, join(fd, f)); present.push(f); fetus++ } catch {}
      }
      writeFileSync(join(outDir, '_fetus.json'), JSON.stringify({ source: sea === 'main' ? 'identity' : 'seas/' + sea + '/identity', present, missing: FETUS_FILES.filter((f) => !present.includes(f)), at: new Date().toISOString() }, null, 1), 'utf8')
    }
  } catch (e) { _fetusWarn = '胎没带出去（换机会丢 identity/self/episodes）：' + String((e && e.message) || e).slice(0, 80) }

  // 2026-12-05：导出的 N 条里含归档的，回话得说一声——不然用户以为「活着」的都在这 N 条里。
  const _archN = pts.filter((p) => p && p.archived).length
  const _quarN = ((data.points || []).filter((p) => p && !p.dead && p.quarantined)).length
  if (strong) _fetusWarn = (_fetusWarn ? _fetusWarn + '；' : '') + '强隐私档不带 _fetus（identity 原样文件可能含敏感）'
  const _out = { ok: true, n, edges, dir: outDir, archived: _archN, quarantined: _quarN, fetus, masked: true, strong, maskNote: strong ? MASK_NOTE_STRONG : MASK_NOTE }
  // T-P2-13：导出进访问审计——哪片海、多少条、脱敏档、哪次导出（载荷 sha 前 16 位）；不记正文/标题/路径。
  try { auditExportAccess({ sea, n, archived: _archN, strong, target: 'mirror/' + sea, sha: _fullSha, via: (opts && opts.via) || 'tool' }) } catch {}
  if (_edgeWarn) _out.warn = _edgeWarn
  if (_fetusWarn) _out.warn = (_out.warn ? _out.warn + '；' : '') + _fetusWarn
  return _out
}
