#!/usr/bin/env node
/**
 * 旧引擎写入按海落新根（实跑）
 * ==============================
 *
 * 2026-12-28：设 CONSCIOUSNESS_HOME=新根时，旧引擎的 memory_add 走窗口绑定
 * （w-xm → xiaoming）写一条卡，必须：
 *   · data.json 只落新根 seas/xiaoming/（+1），新根 main / xiaohong 一字不动；
 *   · 旧根 $HOME/.dsh/consciousness-seas 三片海一字不动；
 *   · 向量与 data 同根（都只在新根）；
 *   · 写前备份只落新根 backups/，旧根不出现备份目录。
 *
 * 子进程里 USERPROFILE / HOME 也指到临时目录——真 HOME / live 一律不碰。
 * 跑法：node --test tests/engine-write-sea.mjs
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, readdirSync, rmSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const self = fileURLToPath(import.meta.url)
const CHILD_ENV = 'ENGINE_WRITE_SEA_CHILD'
const FALLBACK_ENV = 'ENGINE_WRITE_SEA_FALLBACK'
const SEAS = ['main', 'xiaoming', 'xiaohong']
const TITLE = '写闸按海落新根测试卡'
const TEXT = '测试卡：只该落进新根的小明海；旧根、主海、小红都不动。'
const BINDINGS = {
  'w-xm': { sea: 'xiaoming', at: 0 },
  'w-xh': { sea: 'xiaohong', at: 0 },
}

function baseline(id, title, text) {
  const now = Date.now()
  return {
    id, title, titleFull: title, text, kind: 'fact', tag: '〔实〕', era: 'dsh',
    imp: 0.7, src: 'node', x: 0, y: 0, z: 0,
    born: now - 86400000, lastSeen: now - 3600000, recallCount: 0, strength: 30,
    arousal: 3, polarity: 0, category: ['事件'], evidenceRef: null, entities: [],
    conflictWith: [], confidence: 0.9, schemaVersion: 3,
  }
}

/** 一片海最小基线：1 条卡、无旧向量、无旧备份 */
function seaJson(title) {
  return JSON.stringify({
    version: 3, schemaVersion: 3,
    points: [baseline(1, title, title + '。')],
    edges: [],
    stats: { points: 1, edges: 0, kinds: { fact: 1, taboo: 0, feeling: 0 } },
  })
}

function seed(home, root) {
  const newTitles = { main: '新根主海基线', xiaoming: '新根小明基线', xiaohong: '新根小红基线' }
  const oldTitles = { main: '旧根主海基线', xiaoming: '旧根小明基线', xiaohong: '旧根小红基线' }
  const before = { new: {}, old: {} }
  for (const sea of SEAS) {
    const nd = join(root, 'seas', sea)
    mkdirSync(nd, { recursive: true })
    before.new[sea] = seaJson(newTitles[sea])
    writeFileSync(join(nd, 'data.json'), before.new[sea], 'utf8')

    const od = join(home, '.dsh', 'consciousness-seas', sea)
    mkdirSync(od, { recursive: true })
    before.old[sea] = seaJson(oldTitles[sea])
    writeFileSync(join(od, 'data.json'), before.old[sea], 'utf8')
  }
  mkdirSync(join(root, 'state'), { recursive: true })
  before.bindings = JSON.stringify({ v: 1, bySid: BINDINGS })
  writeFileSync(join(root, 'state', 'bindings.json'), before.bindings, 'utf8')
  return before
}

const readText = (p) => readFileSync(p, 'utf8')
const readJson = (p) => JSON.parse(readFileSync(p, 'utf8'))

async function runChild() {
  // 环境在建进程时就设好了：paths.js / session.js 在 import 时即读新根
  const paths = await import('../lib/paths.js')
  const { seaOfSession } = await import('../lib/session.js')
  const { addTool } = await import('../lib/tools.js')

  const r = await addTool.execute(
    { title: TITLE, text: TEXT, kind: 'fact', force: true, category: ['事件'] },
    { agent: { session: { header: { id: 'w-xm' } } } },
  )
  const out = {
    home: homedir(),
    seasDir: paths.SEAS_DIR,
    backupDir: paths.BACKUP_DIR,
    usingNewRoot: paths.USING_NEW_ROOT,
    boundXm: seaOfSession('w-xm'),
    boundXh: seaOfSession('w-xh'),
    result: { ok: !!(r && r.ok), log: String((r && r.log) || '').slice(0, 600) },
  }
  process.stdout.write('__RESULT__' + JSON.stringify(out) + '\n')
}

async function runFallbackChild() {
  // 不设 CONSCIOUSNESS_HOME：路径应仍回旧根，旧行为一字不变
  const paths = await import('../lib/paths.js')
  const { seaDir } = await import('../lib/store-js.js')
  const out = {
    home: homedir(),
    usingNewRoot: paths.USING_NEW_ROOT,
    seasDir: paths.SEAS_DIR,
    backupDir: paths.BACKUP_DIR,
    seaDirMain: seaDir('main'),
  }
  process.stdout.write('__RESULT__' + JSON.stringify(out) + '\n')
}

if (process.env[CHILD_ENV] === '1') {
  await runChild()
} else if (process.env[FALLBACK_ENV] === '1') {
  await runFallbackChild()
} else {
  test('memory_add 按窗口海落新根：data/向量/备份同一新根，旧根与 main/xiaohong 不动', { timeout: 180000 }, () => {
    const base = mkdtempSync(join(tmpdir(), 'engine-write-sea-'))
    const home = join(base, 'home')
    const root = join(base, 'newroot')
    try {
      const before = seed(home, root)
      const env = {
        ...process.env,
        [CHILD_ENV]: '1',
        USERPROFILE: home,
        HOME: home,
        CONSCIOUSNESS_HOME: root,
        DSH_WRITER: 'js',          // 默认就是 JS；显式钉住，防外面环境干扰
        C2_KERNEL: 'off',          // 不挂影子写闸，聚焦数据落点
        C2_BACKUP_PRUNE: '0',      // 不清理备份（沙箱里更干净）
        DSH_SQLITE_MIRROR: '0',    // 镜像不是本测试对象
        C2_NO_REFUSAL_LOG: '1',
      }
      const r = spawnSync(process.execPath, [self], { env, encoding: 'utf8', timeout: 150000, windowsHide: true })
      assert.equal(r.status, 0, '子进程失败：' + String(r.stderr || r.stdout || '').slice(-2000))
      const line = String(r.stdout || '').split(/\r?\n/).filter((x) => x.startsWith('__RESULT__')).pop()
      assert.ok(line, '子进程没吐结果行；stdout=' + String(r.stdout || '').slice(-1200))
      const child = JSON.parse(line.slice('__RESULT__'.length))

      // 1) 沙箱自证：HOME / 新根 / 备份目录都指向临时目录
      assert.equal(child.home.toLowerCase(), home.toLowerCase(), '子进程 HOME 不是临时目录（可能碰真 HOME）')
      assert.equal(child.usingNewRoot, true, 'paths.USING_NEW_ROOT 没生效')
      assert.equal(child.seasDir, join(root, 'seas'), 'SEAS_DIR 没指到新根')
      assert.equal(child.backupDir, join(root, 'backups'), 'BACKUP_DIR 没指到新根')
      assert.equal(child.boundXm, 'xiaoming', 'w-xm 没按新根绑定表解析到 xiaoming')
      assert.equal(child.boundXh, 'xiaohong', 'w-xh 没按新根绑定表解析到 xiaohong')

      // 2) memory_add 回执：ok，且自报写进 xiaoming
      assert.equal(child.result.ok, true, 'memory_add 失败：' + child.result.log)
      assert.match(child.result.log, /xiaoming/, '回执没写进 xiaoming：' + child.result.log)

      // 3) 新根 xiaoming：data.json 恰好 +1，新卡正文在，基线卡还在
      const newXmData = readJson(join(root, 'seas', 'xiaoming', 'data.json'))
      assert.equal((newXmData.points || []).length, 2, '新根 xiaoming data.json 没 +1')
      const added = (newXmData.points || []).find((p) => p.title === TITLE)
      assert.ok(added, '新卡没写进新根 xiaoming')
      assert.equal(added.text, TEXT, '新卡正文不对')
      assert.notEqual(Number(added.id), 1, '新卡 id 跟基线撞了')
      assert.ok((newXmData.points || []).some((p) => p.title === '新根小明基线'), '基线卡被顶掉了')

      // 4) 新根 main / xiaohong：data.json 一字不动
      assert.equal(readText(join(root, 'seas', 'main', 'data.json')), before.new.main, '新根 main data.json 被改了')
      assert.equal(readText(join(root, 'seas', 'xiaohong', 'data.json')), before.new.xiaohong, '新根 xiaohong data.json 被改了')

      // 5) 旧根三片海：data.json 全部一字不动
      for (const sea of SEAS) {
        assert.equal(readText(join(home, '.dsh', 'consciousness-seas', sea, 'data.json')), before.old[sea], `旧根 ${sea} data.json 被改了`)
      }

      // 6) 向量与 data 同根：T-P2-02 起 bin+idx+tag 权威、vectors.json 退场；旧根一点向量都没有
      const newVecDir = join(root, 'seas', 'xiaoming')
      assert.equal(existsSync(join(newVecDir, 'vectors.bin')), true, '新根缺 vectors.bin（向量与 data 不同根）')
      assert.equal(existsSync(join(newVecDir, 'vectors.idx.json')), true, '新根缺 vectors.idx.json')
      assert.equal(existsSync(join(newVecDir, 'vectors.tag.json')), true, '新根缺 vectors.tag.json')
      assert.equal(existsSync(join(newVecDir, 'vectors.json')), false, 'vectors.json 已退场，不该再写')
      const newVecIdx = readJson(join(newVecDir, 'vectors.idx.json'))
      assert.ok(newVecIdx.ids && newVecIdx.ids[String(added.id)], '新根 vectors.idx.json 里没有新卡 #' + added.id)
      const oldXmDir = join(home, '.dsh', 'consciousness-seas', 'xiaoming')
      assert.equal(existsSync(join(oldXmDir, 'vectors.json')), false, '旧根被写了 vectors.json')
      assert.deepEqual(readdirSync(oldXmDir).filter((f) => f.startsWith('vectors')), [], '旧根出现向量文件')

      // 7) 备份落新根：新根 backups/xiaoming 有写前快照（1 条基线）；旧根备份目录不存在
      const newBkDir = join(root, 'backups', 'xiaoming')
      assert.equal(existsSync(newBkDir), true, '新根没有 backups/xiaoming')
      const bks = readdirSync(newBkDir).filter((f) => /^\d{8}-\d{6}(-\d+)?\.json$/.test(f)).sort()
      assert.ok(bks.length >= 1, '新根 backups/xiaoming 里没有备份文件')
      // memory_add 写完发现这条偏「泛」会再补写一次 flat 标记，所以至少有 1 份写前基线备份；
      // 只要能在新根 backups 里找到「1 条基线」的那份，就证明写前快照来自新根、没落旧根。
      const bkSnapshots = bks.map((f) => readJson(join(newBkDir, f)))
      assert.ok(
        bkSnapshots.some((d) => (d.points || []).length === 1 && d.points[0].title === '新根小明基线'),
        '新根 backups 里找不到写前 1 条基线的快照（备份时机/来源不对）',
      )
      const oldBkRoot = join(home, '.dsh', 'consciousness-backups')
      assert.equal(existsSync(join(oldBkRoot, 'xiaoming')), false, '备份落到了旧根')
      if (existsSync(oldBkRoot)) {
        assert.deepEqual(readdirSync(oldBkRoot), [], '旧根 backups 目录不该有任何内容')
      }

      // 8) 绑定表一字不动（绑定的窗口走绑定路径，不该被重新写一遍）
      assert.equal(readText(join(root, 'state', 'bindings.json')), before.bindings, 'state/bindings.json 被改了')
    } finally {
      rmSync(base, { recursive: true, force: true })
    }
  })

  test('不设 CONSCIOUSNESS_HOME：SEAS_DIR / BACKUP_DIR / store-js 仍回旧根（旧行为不变）', { timeout: 60000 }, () => {
    const home = mkdtempSync(join(tmpdir(), 'engine-write-sea-legacy-'))
    try {
      const env = { ...process.env, [FALLBACK_ENV]: '1', USERPROFILE: home, HOME: home }
      delete env.CONSCIOUSNESS_HOME
      const r = spawnSync(process.execPath, [self], { env, encoding: 'utf8', timeout: 45000, windowsHide: true })
      assert.equal(r.status, 0, '子进程失败：' + String(r.stderr || r.stdout || '').slice(-2000))
      const line = String(r.stdout || '').split(/\r?\n/).filter((x) => x.startsWith('__RESULT__')).pop()
      assert.ok(line, '子进程没吐结果行；stdout=' + String(r.stdout || '').slice(-1200))
      const child = JSON.parse(line.slice('__RESULT__'.length))

      assert.equal(child.home.toLowerCase(), home.toLowerCase(), '子进程 HOME 不是临时目录')
      assert.equal(child.usingNewRoot, false, '没设 env 却走了新根')
      assert.equal(child.seasDir, join(home, '.dsh', 'consciousness-seas'), '不设 env 时 SEAS_DIR 变了')
      assert.equal(child.backupDir, join(home, '.dsh', 'consciousness-backups'), '不设 env 时 BACKUP_DIR 变了')
      assert.equal(child.seaDirMain, join(home, '.dsh', 'consciousness-seas', 'main'), '不设 env 时 store-js 落点变了')
    } finally {
      rmSync(home, { recursive: true, force: true })
    }
  })
}
