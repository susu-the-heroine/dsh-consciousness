/**
 * 识海清单
 * ========
 *
 * 有哪些识海、各自多少条、绑定到哪个窗口/工作区。
 * 页面左边的列表、每次切识海都靠这几个。
 */
// 2026-11-14 审计：这里少了三个 import，用到的地方全抛 ReferenceError 又被空 catch 吞掉——
// 结果是「窗口标题永远是空」「示例识海永远装不进去」。补上。
import { existsSync, readFileSync, readdirSync, mkdirSync, writeFileSync, statSync, copyFileSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { HTML, SEAS_DIR, HOME, ASSETS } from './paths.js'

const HERE = dirname(fileURLToPath(import.meta.url))
import { readMeta } from './store.js'

/** 主识海有多少条：从页面里那个 stats 里抠 */
export function currentCount() {
  try {
    const m = readFileSync(HTML, 'utf8').match(/"stats":\s*\{\s*"points":\s*(\d+)/)
    return m ? Number(m[1]) : 0
  } catch {
    return 0
  }
}

export function listSeas() {  const items = []
  try {
    if (existsSync(SEAS_DIR)) {
      for (const name of readdirSync(SEAS_DIR)) {
        const metaPath = join(SEAS_DIR, name, 'meta.json')
        // 只有 data.json、没有 meta 的海也要列出来：有人直接拷目录过来，
        // 看不见等于"我的记忆没了"，这种惊吓不必要。（2026-11-15）
        if (!existsSync(metaPath) && !existsSync(join(SEAS_DIR, name, 'data.json'))) continue
        let meta = {}
        try {
          meta = JSON.parse(readFileSync(metaPath, 'utf8').replace(/^\uFEFF/, ''))
        } catch {
          meta = {}
        }
        let count = Number(meta.count) || 0
        // 2026-12-04 审计：这一段原来**每片海都把整个 data.json 解析一遍**，只为数一个长度。
        // 23 片海、6706 条，量出来 91ms——而且每次开页面/切识海都跑。
        // meta.json 是写完库之后立刻更新的（count 就是条数），只要它比 data.json 新，就直接信它；
        // 只有 meta 缺失、或比库旧（有人手动拷了 data 过来），才回去解析整份库。
        try {
          const dataPath = join(SEAS_DIR, name, 'data.json')
          if (existsSync(dataPath)) {
            let trustMeta = false
            try {
              trustMeta = existsSync(metaPath) && statSync(metaPath).mtimeMs >= statSync(dataPath).mtimeMs && count > 0
            } catch { trustMeta = false }
            if (!trustMeta) {
              const dd = JSON.parse(readFileSync(dataPath, 'utf8').replace(/^\uFEFF/, ''))
              if (Array.isArray(dd.points)) count = dd.points.length
            }
          }
        } catch {
          /* 读不出来就用 meta 里的 */
        }
        items.push({
          id: name,
          name: meta.name || name,
          count,
          mtime: meta.mtime || '',
          workspace: meta.workspace || '',
          session: meta.session || '',
        })
      }
    }
  } catch {
    /* 目录读不了就当没有 */
  }
  if (!items.length) {
    // 2026-11-20：一条都没有的时候，这里塞了一条「主识海」——可它是一个不存在的目录，
    // 名字和真实的没区别，点进去才知道没有。改成明说是「还没建」，别拿假条目充数。
    items.push({ id: 'main', name: '主识海（还没建）', count: 0, mtime: '', placeholder: true })
  }
  return items
}

/** 从 DSH 的工作区登记处拿列表，给「新建识海」当选项 */

export function listWorkspaces(ctx) {
  try {
    const reg = ctx.workspaceRegistry || (typeof ctx.get === 'function' ? ctx.get('workspaceRegistry') : undefined)
    if (!reg || typeof reg.list !== 'function') return []
    return reg.list().map((w) => {
      const path = String((w && w.path) || '')
      const name = String((w && w.name) || path.split(/[\\/]/).filter(Boolean).pop() || (w && w.id) || '')
      return { id: String((w && w.id) || path), name, path }
    })
  } catch {
    return []
  }
}

/** 写之前留一份，保留 14 天 */



/** 窗口（会话）列表：登记处的历史窗口 + 内存里活着的，标题优先 */

export function listWindows(ctx) {
  try {
    const reg = ctx.get('workspaceRegistry') || ctx.workspaceRegistry
    const ss = ctx.get('sessions') || ctx.sessions
    const st = ctx.get('sessionTitle') || ctx.sessionTitle
    const seen = new Map()
    // 归档的会话不列：它们只是藏起来，不该出现在「绑给谁」里
    const archived = new Set()
    try {
      for (const x of (reg && reg.archivedSessionIds) || []) archived.add(String(x))
    } catch {
      /* 忽略 */
    }

    // 一、登记处里每个工作区名下的会话（历史窗口都在这儿）
    try {
      for (const w of reg && typeof reg.list === 'function' ? reg.list() : []) {
        const wname = String(
          (w && w.title) ||
            (w && w.name) ||
            String((w && w.path) || '').split(/[\\/]/).filter(Boolean).pop() ||
            '',
        )
        const label =
          wname === 'default-workspace'
            ? '默认工作区'
            : String((w && w.path) || '').split(/[\\/]/).filter(Boolean).pop() || wname
        for (const sid of (w && w.sessionIds) || []) {
          const id = String(sid)
          if (!id || archived.has(id)) continue
          if (!seen.has(id)) seen.set(id, { id, workspace: label })
        }
      }
    } catch {
      /* 忽略 */
    }

    // 二、内存里活着的会话（登记处没登记的也补上）
    try {
      for (const s of ss && typeof ss.list === 'function' ? ss.list() : []) {
        const id = String((s && s.id) || '')
        if (!id || archived.has(id) || seen.has(id)) continue
        seen.set(id, { id, workspace: '' })
      }
    } catch {
      /* 忽略 */
    }

    const out = []
    for (const item of seen.values()) {
      let title = ''
      let live = false
      try {
        const sess = ss && typeof ss.get === 'function' ? ss.get(item.id) : undefined
        if (sess) {
          live = true
          if (st && typeof st.get === 'function') {
            const snap = st.get(sess)
            title = String((snap && snap.title) || '')
          }
        }
      } catch {
        title = ''
      }
      // 没标题就别露一长串 id，取 session- 后面那 4 位当记号
      const shortId = item.id.replace(/^session-/, '').slice(0, 4) || item.id.slice(0, 4)
      const info = cachedInfo(item.id)
      const rawTitle = title || info.title
      const short = rawTitle ? String(rawTitle).replace(/\s+/g, ' ').slice(0, 10) : ''
      out.push({
        id: item.id,
        name: short || shortId,
        title: rawTitle,
        workspace: item.workspace,
        live,
        mtime: live ? Number.MAX_SAFE_INTEGER : info.mtime,
      })
    }
    // 登记处里躺着的历史记录不算「窗口」：活着的全留，历史的只留最近 8 个
    out.sort((a, b) => (b.mtime || 0) - (a.mtime || 0))
    const live = out.filter((x) => x.live)
    const hist = out.filter((x) => !x.live).slice(0, 8)
    return live.concat(hist)
  } catch {
    return []
  }
}

/** 标题 + 最近活跃时间的后备来源：DSH 的会话投影缓存 */

export function cachedInfo(id) {
  try {
    const dir = join(HOME, '.dsh', 'storages', 'session_projcache', 'sessions')
    const bare = String(id).replace(/^session-/, '')
    const cands = [id + '.json', bare + '.json', 'session-' + bare + '.json']
    for (const c of cands) {
      const p = join(dir, c)
      if (!existsSync(p)) continue
      let mtime = 0
      try {
        mtime = statSync(p).mtimeMs
      } catch {
        mtime = 0
      }
      try {
        const j = JSON.parse(readFileSync(p, 'utf8').replace(/^\uFEFF/, ''))
        const t = j && j.record && j.record.rows && j.record.rows.title && j.record.rows.title.val
        return { title: t ? String(t) : '', mtime }
      } catch {
        return { title: '', mtime }
      }
    }
  } catch {
    /* 忽略 */
  }
  return { title: '', mtime: 0 }
}

/** 首次安装时把两个示例识海放进去（已存在就跳过，不覆盖用户数据） */

export function ensureSamples() {
  try {
    // 2026-11-25：用户删过示例，就别每次启动又塞回来。
    // 原来只判「目标目录在不在」，用户删掉示例 → 目录没了 → 下次启动又复制一份。
    // 群里有人第二天开机，自己的鱼的海里又冒出一堆示例。
    // 现在装过一次就留个戳，之后不再动。
    const stamp = join(SEAS_DIR, '.samples-installed')
    if (existsSync(stamp)) return
    // 2026-11-20：这里原来找的是「本文件旁边的 assets/samples」——也就是 lib/assets/samples，
    // 那个目录根本不存在；示例都在插件根下的 assets/samples。于是这个函数每次都安静地返回，
    // 示例永远装不进去，外面还以为装过了。改成用统一的资源目录。
    const src = join(ASSETS, 'samples')
    if (!existsSync(src)) return
    if (!existsSync(SEAS_DIR)) mkdirSync(SEAS_DIR, { recursive: true })
    for (const name of readdirSync(src)) {
      const from = join(src, name)
      const to = join(SEAS_DIR, name)
      if (existsSync(to)) continue
      mkdirSync(to, { recursive: true })
      for (const f of readdirSync(from)) {
        const fp = join(from, f)
        if (statSync(fp).isFile()) copyFileSync(fp, join(to, f))
      }
    }
    writeFileSync(stamp, String(Date.now()), 'utf8')
  } catch {
    /* 放不进去就算了，不影响主流程 */
  }
}





// 2026-12-04 审计：从这里到文件尾，原来堆着五段**没有代码的注释**——
// 分词、图游走、多角色、识海之间的关系、向量服务自启。这些功能各自在
// text.js / vectors.js / roles.js 里，在这里只剩一张「说我们有这个」的纸。
// 而且最后那句「顺手把 embed_server.py 拉起来」是早就删掉的 Python 服务——
// 留着它，读的人会以为还有一条 Python 启动路。整段删掉，`let _embedProc` 也一起删（零引用）。
