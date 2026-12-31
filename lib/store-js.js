/**
 * 存储 · JS 版（锁 + 原子写 + 备份）
 * ================================
 *
 * 跟 add_memory.py 的行为对齐，逐条都有出处：
 *   锁：sea 目录下 data.json.lock，内容是 {at, pid}，60 秒算过期，最多等 3 秒（2026-11-15 改：原本 120 秒，页面会白转两分钟）。
 *       ——两边必须用同一把锁，否则导入和聊天同时写照样撞。
 *   写：先写 data.json.tmp、fsync、再 rename 覆盖。直接覆盖的话，写到一半断电就是半个 JSON。
 *   备：写之前拷一份到 backups/<sea>/<时间>.json，只留最近 30 天。
 *   meta：写完更新 meta.json 的 count 与 mtime。
 */
import { replaceAll as mirrorReplaceAll } from './sqlite-mirror.js'
import { renameRetry } from './rename-retry.js'
import { mirrorSoon } from './mirror-sync.js'
import { audit } from './log.js'
import { existsSync, linkSync, mkdirSync, openSync, writeSync, closeSync, fsyncSync, readFileSync, writeFileSync, renameSync, copyFileSync, readdirSync, statSync, unlinkSync } from 'node:fs'
import { join, dirname } from 'node:path'
// 2026-11-20：这里原来直接拿系统用户目录，跟别处那套「家目录可被环境变量顶掉」不一路——
// 跑测试只改家目录时，这一版仍会写到真库。统一从 paths 拿。
// 2026-12-28：活动根统一由 paths.js 的 SEAS_DIR / BACKUP_DIR（live binding）决定；启动自迁移后自动切新根。
import { SEAS_DIR, BACKUP_DIR } from './paths.js'
import { CURRENT_SCHEMA, detectVersion } from './versioning.js'
import { rememberSeaCache, knownSeaCount, serializeSeaWrite } from './store.js'
import { lockWaitMs, lockWaitSeconds } from './lock-params.js'
import { pruneBackupDir } from './backup-retention.js'

export const LOCK_TTL_MS = 60 * 1000
// 2026-12-31（T-P2-01）：等待收口到 lib/lock-params.js——与 store.js 读同一个
// C2_LOCK_WAIT_MS、同一个默认值（8 秒）。原来这里写死 3 秒，8 并发 × 5 笔（10k 种子）
// 实测 38/40，2 笔显式 lock-busy。现在默认 8 秒够排队；等不到仍按 lock-busy 拒写，不硬写。

/**
 * 库名合法吗——和 store.js 里那份同样的规矩。
 * 为什么要在这里再放一份：写入走的是这条（store-js），它原来一点校验都没有，
 * `../evil` 这种名字能把 data.json 写到数据目录外面去。2026-12-04 实测复现过。
 * 两份重复不好，但 import store.js 会绕回来成环，先各留一份，改的时候一起改。
 */
export function isSeaNameJs(sea) {

  const s = String(sea == null ? '' : sea)
  if (!s || s.length > 64) return false
  if (/[\\/:*?"<>|\x00-\x1f]/.test(s)) return false
  if (s === '.' || s === '..') return false
  if (s.endsWith('.') || s.endsWith(' ')) return false
  return true
}

export function seaDir(sea = 'main') {
  const name = String(sea == null ? '' : sea)
  if (!isSeaNameJs(name)) {
    const e = new Error('bad sea name: ' + name.slice(0, 40))
    e.code = 'EBADSEA'
    throw e
  }
  return join(SEAS_DIR, name)
}

// 2026-11-19：原来是空转等（while + Date.now），抢不到锁时把 CPU 烧满，
// 还会把同进程里别的活一起饿着。锁必须同步，所以用 Atomics.wait 真睡——
// 语义没变（到点就返回），但不占 CPU；不支持 Atomics 的运行时退回空转。
const _sleepBuf = new Int32Array(new SharedArrayBuffer(4))
function sleep(ms) {
  const t = Math.max(0, Math.floor(ms))
  if (!t) return
  try {
    Atomics.wait(_sleepBuf, 0, 0, t)
  } catch {
    const end = Date.now() + t
    while (Date.now() < end) { /* 兜底 */ }
  }
}

/**
 * 抢锁。抢到返回 true，等超时返回 false（调用方必须当作失败处理，不能硬写）。
 * 过期判据：锁文件里的 at 超过 60 秒，或者文件本身 60 秒没动。
 */
export function lockSea(sea = 'main') {
  if (!isSeaNameJs(sea)) return { ok: false, err: '识海名字不合法' }
  const dir = seaDir(sea)
  mkdirSync(dir, { recursive: true })
  const path = join(dir, 'data.json.lock')
  const waitMs = lockWaitMs()
  const deadline = Date.now() + waitMs
  let attempt = 0
  while (Date.now() < deadline) {
    attempt++
    // 两步走：先把"谁、什么时候"写进一个唯一临时文件，再用硬链接挂到锁名上。
    // 为什么不用 open('wx') 再写内容：那中间有一瞬文件是空的，别的进程读到空文件
    // 会当成"过期锁"删掉，于是两个进程同时持锁——2026-11-12 压测就是这么丢条的。
    const tmp = join(dir, `.lock-${process.pid}-${Date.now()}-${attempt}`)

    // DSH_LOCK_MODE=create：强制走"独占创建"那条退路。
    // 给不支持硬链接的盘用，也用来量退路的代价。2026-11-12
    if (process.env.DSH_LOCK_MODE === 'create') {
      try {
        const fd = openSync(path, 'wx')
        const tok = process.pid + '-' + Date.now() + '-' + Math.random().toString(36).slice(2, 8)
        try {
          writeSync(fd, JSON.stringify({ at: Date.now(), pid: process.pid, tok }))
        } finally {
          // 2026-12-05：写锁文件本身也可能抛（盘满/被杀），原来只有成功路径 close——句柄会漏。
          try { closeSync(fd) } catch {}
        }
        return { ok: true, path, via: 'create', tok }
      } catch (e3) {
        if (!e3 || e3.code !== 'EEXIST') return { ok: false, path, err: '锁创建失败：' + String((e3 && e3.message) || e3) }
        let staleC = false
        let deadHolder = false
        try {
          const info = JSON.parse(readFileSync(path, 'utf8'))
          const at = Number(info.at || 0)
          staleC = at > 0 ? Date.now() - at > LOCK_TTL_MS : false
          // 主人已经不在（进程崩了）：立刻清锁，别让网页那边白等到超时。
          // 判据是锁里的 pid；读不出或没 pid，就按"还活着"处理，不乱动。2026-11-15
          const pid = Number(info && info.pid) || 0
          if (pid > 0) {
            let alive = true
            try { process.kill(pid, 0) } catch (e4) { if (e4 && e4.code === 'ESRCH') alive = false }
            if (!alive) { staleC = true; deadHolder = true }
          }
        } catch { try { staleC = Date.now() - statSync(path).mtimeMs > LOCK_TTL_MS } catch {} }
        // 2026-11-21 十六点十三：这一层也会把「刚立、只活了几十毫秒」的锁当陈锁拆掉——
        // 主海那条 14 毫秒就是它干的。两秒以内的锁只等不拆；只有「锁里那个进程已经死了」才立刻清。
        let _age2 = 0
        try { _age2 = Date.now() - statSync(path).mtimeMs } catch { _age2 = 0 }
        if (deadHolder || (staleC && _age2 >= 2000)) { try { unlinkSync(path) } catch {}; continue }
        sleep(20 + (attempt % 5) * 10)
        continue
      }
    }
    try {
      const tok = process.pid + '-' + Date.now() + '-' + Math.random().toString(36).slice(2, 8)
      writeFileSync(tmp, JSON.stringify({ at: Date.now(), pid: process.pid, tok }), 'utf8')
      linkSync(tmp, path)
        globalThis.__C2_WRITING__ = Number(globalThis.__C2_WRITING__ || 0) + 1          // 目标已存在会抛错，这就是原子性所在
      try { unlinkSync(tmp) } catch {}
      return { ok: true, path, tok }
    } catch (e) {
      const code = e && e.code

      // 有些盘不支持硬链接（FAT、部分网络盘、某些挂载的移动硬盘）。
      // 那种情况下 linkSync 会报 EPERM/ENOSYS/EXDEV/ENOTSUP——这时退回"独占创建"，
      // 虽有一瞬空文件的窗口，但总比写不进去强。2026-11-12：不补这条，别人装到不支持的盘上会写不进去。
      if (code === 'EPERM' || code === 'ENOSYS' || code === 'EXDEV' || code === 'ENOTSUP' || code === 'EACCES') {
        try {
          const fd = openSync(path, 'wx')
          // 2026-12-05：这条退路原来写锁不带 tok、抛了也不关句柄——跟另一条对齐。
          const tok = process.pid + '-' + Date.now() + '-' + Math.random().toString(36).slice(2, 8)
          try {
            writeSync(fd, JSON.stringify({ at: Date.now(), pid: process.pid, tok }))
          } finally {
            try { closeSync(fd) } catch {}
          }
          try { unlinkSync(tmp) } catch {}
          return { ok: true, path, via: 'create', tok }
        } catch (e2) {
          try { unlinkSync(tmp) } catch {}
          if (!e2 || e2.code !== 'EEXIST') {
            return { ok: false, path, err: '锁创建失败：' + String((e2 && e2.message) || e2) }
          }
          // 落到下面的"锁在"处理
        }
      } else if (code !== 'EEXIST') {
        try { unlinkSync(tmp) } catch {}
        return { ok: false, path, err: String((e && e.message) || e) }
      }
      try { unlinkSync(tmp) } catch {}
      // 锁在。看看是不是过期了（对方写了一半就死了）
      let stale = false
      try {
        const info = JSON.parse(readFileSync(path, 'utf8'))
        const at = Number(info.at || 0)
        stale = at > 0 ? Date.now() - at > LOCK_TTL_MS : false
        // 主人已经不在：立刻当过期处理。Windows 上目标存在时 linkSync 常抛 EPERM，
        // 会走到这条兜底分支——这里不判死主，网页那边就得白等满 60 秒。2026-11-15
        const pid = Number(info && info.pid) || 0
        if (pid > 0) {
          let alive = true
          try { process.kill(pid, 0) } catch (e5) { if (e5 && e5.code === 'ESRCH') alive = false }
          if (!alive) stale = true
        }
      } catch {
        // 读不懂就不要抢——原来是按 mtime 判过期，会把刚建好的锁误删
        try { stale = Date.now() - statSync(path).mtimeMs > LOCK_TTL_MS } catch {}
      }
      if (stale) {
        try { unlinkSync(path) } catch {}
        continue
      }
      sleep(20 + (attempt % 5) * 10)
    }
  }
  // 等人话：别让调用方拿到一个光秃秃的英文单词就往页面上摆
  return {
    ok: false,
    path,
    err: `这边正被另一个操作占着（等了 ${lockWaitSeconds()} 秒），稍等一下再点一次`,
    code: 'lock-busy',
  }
}

export function unlockSea(lock) {
  if (!lock || !lock.path) return
  // 2026-12-04：锁里带 tok（本次取锁时写的随机串）。放锁前先读一眼：
  // 盘上那把要不是自己的，绝不删——不然「双重放锁」会把别人刚拿到的锁拆掉，
  // 两个写入同时进库，条就丢了。写路径里 writeSea 拒写时已经放过一次，
  // 外层 catch 再放一次就是这种情况。
  try {
    if (lock.tok) {
      const cur = JSON.parse(readFileSync(lock.path, 'utf8'))
      if (cur && cur.tok && String(cur.tok) !== String(lock.tok)) {
        try { audit('write-lock-not-mine', { sea: String(lock.sea || ''), have: String(cur.tok), want: String(lock.tok) }) } catch {}
        return
      }
    }
  } catch { /* 读不出来：可能是空的/已被删，按原来的路走 */ }
  // 2026-11-21：这里原来是一声不吭的一次性 unlink——Windows 上删不干净就永久留锁，
  // 下一个写的人只能等过期，审计里那串「自己的锁过期」有一半是它留下的。
  // 现在重试三次，三次都不行记一笔，别再把失败吞了。
  // Windows 上杀毒/索引器会短暂占住文件，20 毫秒三次不够。改成 10 次、间隔从 20 到 200 毫秒（合计约 1 秒）。
  // 文件已经被放过一次（writeSea 拒写时自己放过）——安静退出，别记成「放锁失败」。
  if (!existsSync(lock.path)) return
  let lastErr = null
  for (let i = 0; i < 10; i++) {
    try {
      unlinkSync(lock.path)
    globalThis.__C2_WRITING__ = Math.max(0, Number(globalThis.__C2_WRITING__ || 0) - 1)
      try { audit('write-lock-released', { sea: String(lock.sea || '') }) } catch {}
      return
    } catch (e) {
      lastErr = e
      try { sleep(20 + i * 20) } catch {}
    }
  }
  try { audit('write-lock-release-failed', { sea: String(lock.sea || ''), err: String((lastErr && lastErr.message) || lastErr).slice(0, 120) }) } catch {}
}

/**
 * 全海过期备份清理：一天最多扫一次。
 * 有 C2_BACKUP_PRUNE=0 就完全不动——哪天他不想让它删，一个环境变量关掉。
 * 2026-12-31（T-P2-01）：改成对每个海跑同一套「份数/天数 + 字节上限」保留
 * （lib/backup-retention.js）。原来只看 mtime，可备份是 copyFileSync 出来的，
 * mtime 永远是「刚拷的」，那条清扫基本删不掉东西；现在不常写的海也收到 ≤4GB/海。
 */
let _lastPrune = 0
function pruneStaleBackupsOnce() {
  if (String(process.env.C2_BACKUP_PRUNE || '1') === '0') return
  const now = Date.now()
  if (now - _lastPrune < 24 * 3600 * 1000) return
  _lastPrune = now
  let removed = 0
  let overCap = 0
  try {
    for (const dir of readdirSync(BACKUP_DIR)) {
      const dpath = join(BACKUP_DIR, dir)
      try { if (!statSync(dpath).isDirectory()) continue } catch { continue }
      try {
        const pr = pruneBackupDir(dpath)
        removed += Number(pr.removedFiles) || 0
        if (pr.overCap) overCap++
      } catch {}
    }
  } catch {}
  if (removed) { try { audit('backup-pruned', { removed, scope: 'all-seas' }) } catch {} }
  if (overCap) { try { audit('backup-over-cap', { seas: overCap, scope: 'all-seas' }) } catch {} }
}

/** 写之前留一份，只留最近 30 天 */
export function backupSea(sea = 'main') {
  const src = join(seaDir(sea), 'data.json')
  if (!existsSync(src)) return null
  try {
    const d = join(BACKUP_DIR, sea)
    mkdirSync(d, { recursive: true })
    const stamp = new Date()
    const name = `${stamp.getFullYear()}${String(stamp.getMonth() + 1).padStart(2, '0')}${String(stamp.getDate()).padStart(2, '0')}`
      + `-${String(stamp.getHours()).padStart(2, '0')}${String(stamp.getMinutes()).padStart(2, '0')}${String(stamp.getSeconds()).padStart(2, '0')}.json`
    // 2026-11-20：文件名精确到秒。同一秒里写两次，第二份会把第一份盖掉——
    // 连着改两下，前一步的备份就没了，正好是回滚最需要的那一步。撞名就加序号。
    let dst = join(d, name)
    for (let i = 2; existsSync(dst) && i < 100; i++) {
      dst = join(d, name.replace(/\.json$/, '-' + i + '.json'))
    }
    copyFileSync(src, dst)
    // 2026-12-04：旧库那边备份会把向量与账本一起备（2026-11-18 夜加的），这边原来只备 data.json——
    // 两套一对照就差在这。补齐：base 用**真正落盘的文件名**，撞名带 -2 时向量也带 -2，免得互相盖。
    try {
      const base = dst.split(/[\\/]/).pop().replace(/\.json$/, '')
      for (const [suffix, tag] of [['vectors.json', '.vectors.json'], ['vectors.bin', '.vectors.bin'], ['vectors.idx.json', '.vectors.idx.json']]) {
        const p2 = join(seaDir(sea), suffix)
        if (!existsSync(p2)) continue
        // 超大向量缓存不拷（可重建）；和旧库同一个口径
        try {
          const _max = Number(process.env.C2_BACKUP_VEC_MAX || 64 * 1048576)
          if (statSync(p2).size > _max) continue
        } catch {}
        try { copyFileSync(p2, join(d, base + tag)) } catch {}
      }
    } catch {}
    // 2026-12-31（T-P2-01/R-P2-02）：保留策略与 store.js 收成一份（lib/backup-retention.js）——
    // 最新 1 份 + 近 keepDays 天每天头份 + 最后 keepRecent 份；再按字节上限 ≤4GB/海
    // （C2_BACKUP_MAX_BYTES；默认 4,000,000,000；0=关）整组回删最旧，最新一份永不删。
    // C2_BACKUP_PRUNE=0 一份都不删。
    try {
      if (String(process.env.C2_BACKUP_PRUNE || '1') !== '0') {
        const pr = pruneBackupDir(d)
        if (pr.removedFiles) {
          try { audit('backup-pruned', { sea, removed: pr.removedFiles, kept: pr.keptGroups, bytes: pr.afterBytes, maxBytes: pr.maxBytes }) } catch {}
        }
        if (pr.overCap) {
          try { audit('backup-over-cap', { sea, bytes: pr.afterBytes, maxBytes: pr.maxBytes, latest: pr.latest }) } catch {}
        }
      }
    } catch {}
    // 2026-12-04：原来只清「当前这片海」的备份。不再写的海（旧压测海、试用海）
    // 备份就永久堆着——实测他盘上 89 个目录、35912 个文件、17GB，最老的是 11-04，
    // 早过了 14 天保留期。这里改成每天顺手扫一次所有海，只删过期的。
    try { pruneStaleBackupsOnce() } catch {}
    return dst
  } catch {
    return null
  }
}

/**
 * 原子写：tmp → fsync → rename；写完更新 meta；最后放锁。
 * 任何一步抛错都会放锁，不把锁留在盘上。
 */

// 镜像（防抖）：写库很频繁（每 2 秒心跳、每次检索都可能改强度），
// 一条条镜像太碎。这里两秒内的多次写合成一次全量镜像。
// 失败只吞掉——JSON 才是权威，绝不因为镜像拖垮写入。
// 2026-11-21：同旧存储层那个毛病——去抖定时器带 unref，进程提前退出就不冲洗，
// JSON 与镜像会差一行。补一个退出前冲洗（和新层同一个口径）。
// 2026-11-21：写盘口把关——不许把「没有 id」的条目写进盘。
// 实测：往空海写一条不带 id 的，返回成功，盘上 id 落成 null；
// 之后一致性比对里 Number(null)=0，一条脏数据能把整个海判成不一致。
const _idOK = (v) => (typeof v === 'number' && Number.isFinite(v))
  || (typeof v === 'string' && v.trim() !== '' && Number.isFinite(Number(v)))

export function writeSea(sea, data, lock, opts = {}) {
  if (!isSeaNameJs(sea)) return { ok: false, err: '识海名字不合法' }
  const _pts0 = Array.isArray(data && data.points) ? data.points : []
  const _bad = _pts0.filter((p) => !p || !_idOK(p.id))
  if (_bad.length) {
    const eg = _bad.slice(0, 3).map((p) => String((p && p.title) || '(没标题)').slice(0, 16)).join('/')
    // 2026-11-21：拦下来只是止血。谁写进来的、写的是什么，得留下名字——
    // 不然下次再冒一条无 id，还是只能干瞪眼。
    try { audit('write-sea-no-id-blocked', { sea, n: _bad.length, titles: String(eg).slice(0, 120) }) } catch {}
    return { ok: false, err: `有 ${_bad.length} 条没有可用 id（如：${eg}）—— 少了名字的那些，以后翻起来会对不上，先补上再写` }
  }
  const dir = seaDir(sea)
  mkdirSync(dir, { recursive: true })
  const real = join(dir, 'data.json')
  // 缩水拦截（窄版）：只拦"读坏了当空库"那种灾难，不拦正常删条。
  // 2026-11-14 审计：readSea 读坏返回 null → 调用方以空库起手造 1 条 → 这里没闸 →
  // 两百多条直接变一条。所以只在"原来很多、这次几乎没了"时拒写。
  //
  // 2026-12-31（T-P2-01）：普通写不再为这道闸整库重解析（50k ≈ 110–230ms）。
  //   · 持锁读库后传了 prevCount（write-js），或 meta.json 的 count 不比 data.json 旧 → 信它，跳过解析；
  //   · 疑似缩水（prevN≥20 且 nowN*2<prevN）→ 读盘取准数再判，真缩水照旧拒写；
  //   · 小写入（nowN≤2）或拿不准前值 → 照旧解析，保住坏库拒写与精确判断。
  try {
    const nowN = Array.isArray(data && data.points) ? data.points.length : 0
    // 2026-12-05：从备份恢复是「明知道要换掉盘上那份」——恢复出来的条数比现在少（比如 262→5）、
    // 或者盘上那份本来就是坏的，都不该被缩水闸挡住。只在恢复时开这个口，别的写照旧拦。
    // 2026-12-05 二修：这里原来只在 `nowN <= 2` 时判缩水，对齐老库时发现 30→5 照样能写——
    // 老库是「原来 ≥20、这次不到一半」就拒。合并前必须一个尺度，否则切默认就是数据丢失口子。
    if (!(opts && (opts.restore || opts.allowShrink)) && existsSync(real)) {
      let prevN = -1
      let known = false
      if (nowN > 2) {
        prevN = knownSeaCount(sea, real, opts)
        known = prevN >= 0
      }
      if (!known || (prevN >= 20 && nowN * 2 < prevN)) {
        try {
          const prev = JSON.parse(readFileSync(real, 'utf8').replace(/^\uFEFF/, ''))
          prevN = Array.isArray(prev && prev.points) ? prev.points.length : 0
          known = true
        } catch {
          // 2026-11-21：盘上那份读不出来（被截断、写坏了）——小写入（≤2 条）直接拒写，
          // 别拿「空库」把坏库盖掉；大库照旧走原语义（不在这里拦）。
          if (nowN <= 2) {
            try { audit('write-corrupt-blocked', { sea, nowN }) } catch {}
            try { unlockSea(lock) } catch {}
            return { ok: false, err: '拒写：盘上那份读不出来（可能坏了），没动它' }
          }
        }
      }
      if (known && prevN >= 20 && nowN * 2 < prevN) {
        try { audit('write-shrink-blocked', { sea, prevN, nowN }) } catch {}
        // 2026-11-20：这条拒写是在「拿锁之后」返回的，可放锁在下面那个 finally 里——
        // 一拒写就带着锁返回，下一次写要白等满三秒才被拒。拒之前必须先把锁还回去。
        // 顺带：镜像也不该排了——数据没落盘，镜像先动就成了两份不一样的东西。
        try { unlockSea(lock) } catch {}
        return { ok: false, err: `拒写：原来 ${prevN} 条，这次只 ${nowN} 条，像是读到了坏库` }
      }
    }
  } catch {}
  const tmp = real + '.tmp'
  // 过了缩水闸才排镜像：没落盘就不该先改镜像。
  mirrorSoon(sea, data)
  try {
    backupSea(sea)
    // 2026-11-21：改名那一步失败（库文件被占、只读、杀毒软件锁着）时，
    // 这个 tmp 就留在库目录里没人管——实测 rename 报 EPERM 之后 data.json.tmp 还在。
    // 它比真库还新，谁看到都会以为「写进去了」。失败就把它撤掉。
    try {
    // 2026-12-31（T-P2-01 挤压）：与 store.js 同一套增量拼装（逐卡 Buffer 缓存；字节与
    // JSON.stringify(data) 完全相同；拼不出来就回退整库 stringify）。写盘/fsync/rename 不变。
    const _ser = serializeSeaWrite(sea, data)
    let _written = -1
    const fd = openSync(tmp, 'w')
    try {
      _written = writeSync(fd, _ser ? _ser.buf : JSON.stringify(data))
      // 真刷盘：以前这里是个空 try，注释写着"Windows 上由 close 保证落盘"——
      // 那只保证句柄关了，不保证数据离开系统缓存。断电/强杀时 rename 之后
      // 盘上可能是半截 JSON。2026-11-14 实测后补上。
      try { fsyncSync(fd) } catch { /* 少数文件系统不支持，不能因此写不进去 */ }
    } finally {
      closeSync(fd)
    }
    renameRetry(tmp, real)
    // 2026-12-31：写透共享读缓存（store.js 的 _seaCache）——写后下一次检索/注入不再重解析 40MB；
    // stat 对不上刚写字节数时退回删除，宁慢不脏。锁还在手里，别人插不进来。
    try {
      const _st = statSync(real)
      if (_st && _st.size === _written) rememberSeaCache(sea, data, { mtimeMs: _st.mtimeMs, size: _st.size }, _ser ? { cacheSafe: _ser.cacheSafe } : undefined)
    } catch {}
    try {
      const metaPath = join(dir, 'meta.json')
      let meta = {}
      if (existsSync(metaPath)) {
        try { meta = JSON.parse(readFileSync(metaPath, 'utf8').replace(/^\uFEFF/, '')) || {} } catch { meta = {} }
      }
      meta.count = (data.points || []).length
      const d = new Date()
      meta.mtime = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
        + ` ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
      writeFileSync(metaPath, JSON.stringify(meta, null, 2), 'utf8')
    } catch {}
    return { ok: true }
    } catch (e) {
      try { unlinkSync(tmp) } catch {}
      throw e
    }
  } finally {
    unlockSea(lock)
  }
}

export function readSeaRaw(sea = 'main') {
  if (!isSeaNameJs(sea)) return null
  const f = join(seaDir(sea), 'data.json')
  if (!existsSync(f)) return null
  try {
    const data = JSON.parse(readFileSync(f, 'utf8').replace(/^\uFEFF/, ''))
    if (!data || typeof data !== 'object') return null
    if (Array.isArray(data.points)) {
      for (const p of data.points) if (p && '_py' in p) delete p._py
    }
    const v = detectVersion(data)
    if (v > CURRENT_SCHEMA) return null
    return data
  } catch { return null }
}

export function readSea(sea = 'main') {
  if (!isSeaNameJs(sea)) return null
  const f = join(seaDir(sea), 'data.json')
  if (!existsSync(f)) return null
  try {
    const data = JSON.parse(readFileSync(f, 'utf8').replace(/^\uFEFF/, ''))
    // 2026-12-04 审计：这个 readSea 和 store.js 那份**读出来的东西不一样**——
    // 它不清 `_py` 坏缓存、不剔掉 style/self 两类（那两类是存错地方的历史包袱，
    // store.js 读的时候就剔，这里不剔，写入路径一读就又把它们带回库）。
    // 两份读函数各说各话，等于「同一份盘上数据，走哪条路看到的不一样」。对齐。
    try {
      if (data && Array.isArray(data.points)) {
        for (const _p of data.points) if (_p && '_py' in _p) delete _p._py
        data.points = data.points.filter((x) => x && x.kind !== 'style' && x.kind !== 'self')
      }
    } catch {}
    // 2026-12-04（合并第一步量出来的缺口）：store.js 那份读函数会拒绝「将来版本」的库
    // （`detectVersion > CURRENT_SCHEMA` 就返回 null，别拿老代码改新数据）；
    // 这份原来照读不误——开关一打开，回归里「版本太新时不当正常库读」立刻红。
    // 对齐：同样拒读，同样记一笔。
    try {
      const v = detectVersion(data)
      if (v > CURRENT_SCHEMA) {
        try { audit('read-sea-version-too-new', { sea, v, current: CURRENT_SCHEMA }) } catch {}
        return null
      }
    } catch {}
    return data
  } catch {
    return null
  }
}

/** 用一把锁做完一件事：读、改、写。改的时候抛错就不写。 */
export function withSea(sea, fn) {
  const lock = lockSea(sea)
  if (!lock.ok) throw new Error('拿不到写锁：' + (lock.err || ''))
  try {
    const data = readSea(sea) || { version: 1, points: [], edges: [] }
    const _prevN = Array.isArray(data.points) ? data.points.length : 0
    const next = fn(data)
    if (next === false) { unlockSea(lock); return { ok: false, changed: false } }
    // 2026-11-20：写海的回执原来直接被扔掉——缩水闸拒写也照样回「改了」。
    // 调用方以为写成，其实一个字没动，下次再读还是旧的。把回执传出去。
    const w = writeSea(sea, data, lock, { prevCount: _prevN })
    if (!w || w.ok === false) {
      return { ok: false, changed: false, err: (w && w.err) || '写盘被拒' }
    }
    return { ok: true, changed: true, data }
  } catch (e) {
    unlockSea(lock)
    throw e
  }
}

// 2026-12-05：同一个校验，旧库叫 `isSeaName`、这里叫 `isSeaNameJs`——名字不同，实现一样。
// 先给个别名把口子对上（旧名留着，别动现有导入方）；等两库真合了再把 Js 去掉。
export const isSeaName = isSeaNameJs

// 2026-12-05：跟老库合并的第一步——这边原来缺七个口（ensureSea / mutateSea / readMeta /
// writeMeta / seaPath / seaDataPath / readSeaCached），所以「把默认切到新实现」一直没动。
// 单向从 store.js 借（store.js 不 import 这边，不会成环），先把门面凑齐；
// 真正切默认仍要他点头。
export {
  ensureSea,
  mutateSea,
  readMeta,
  writeMeta,
  seaPath,
  seaDataPath,
  readSeaCached,
} from './store.js'
