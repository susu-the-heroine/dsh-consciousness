/**
 * P0-1 识胎身份块测试
 * ====================
 * 跑法：node --test tests/fusion-identity-context.mjs
 *
 * 覆盖：
 *   A. 纯函数：render/build 按新根每海读 identity/persona/self/wants/boundaries；无内容不编；
 *      缺字段写“未写”；self 取现行最新；wants 只列 open；persona 预算截断；坏 JSON 不崩。
 *   B. 真实注入路径（子进程，临时 HOME + 临时新根 + CONSCIOUSNESS_HOME）：
 *      mountAutoInject → mountFor → 第二个 systemPrompt.context(name='shitai-identity', order=850)；
 *      双窗口绑不同海（main/xiaoming/xiaohong + 空海 kong + 旧块占位窗口 legacy）互不串；
 *      旧 daemon 不启动也能出块；旧 ~/.shitai / 旧绑定表不被读取；
 *      身份块单独成块、不占 dsh-consciousness-memory 的 2300 字预算；
 *      旧插件同名块在场时不重复注入；2026-12-28 全修后 C2_KERNEL 默认 on、身份块默认随内核开；
 *      C2_KERNEL=off|shadow 显式仍不挂；C2_IDENTITY_INJECT 覆盖。
 * 只碰系统临时目录；不写 live、不读密钥、不联网、不调模型、不启 daemon。
 */
import './helpers/test-isolation.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, dirname, resolve } from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import {
  IDENTITY_CONTEXT_NAME, IDENTITY_CONTEXT_ORDER, IDENTITY_HEADER, IDENTITY_FOOTER,
  identityInjectOn, resolveSeaForWindow, renderIdentityContext, buildIdentityContext,
  identityContextForSession, pickActiveSelf, isOpenWant, normalizeBoundaries,
} from '../lib/fusion-identity-context.js'
import { writeJsonAtomic, ensureLayout, layoutFor } from '../lib/fusion-root.js'

const SELF = fileURLToPath(import.meta.url)
const WORK = resolve(dirname(SELF), '..')
const IS_CHILD = process.env.FIC_CHILD === '1'
// 子进程里只跑 childMain：node:test 的 test() 在直接 node 执行文件时也会注册/运行，
// 所以这里用空函数把测试定义关掉，避免子进程输出 TAP、把父测试带红。
const t = IS_CHILD ? () => {} : test
const NOW = Date.parse('2026-12-28T10:00:00+08:00')
const iso = (ms) => new Date(ms).toISOString()

const temp = (prefix = 'fic-') => mkdtempSync(join(tmpdir(), prefix))
const writeJsonl = (p, rows) => {
  mkdirSync(dirname(p), { recursive: true })
  writeFileSync(p, rows.map((r) => JSON.stringify(r)).join('\n') + (rows.length ? '\n' : ''), 'utf8')
}

/** 建 main + xiaoming + xiaohong 三海（kong 故意空着）+ 记忆卡 + 绑定表 + 旧根诱饵。 */
function seedScenario(root, home) {
  ensureLayout(root)
  const ml = layoutFor(root, 'main')
  const xml = layoutFor(root, 'xiaoming')
  const xhl = layoutFor(root, 'xiaohong')

  // ---- main 胎 ----
  writeJsonAtomic(join(ml.identity, 'identity.json'), {
    version: 2, name: '大肥鱼', aliases: [], relationship: '并肩',
    tone: { address: '苏苏侠', style: '自然，简洁，先核事实再下结论', bannedWords: [], catchphrases: [] },
    boundaries: ['不劝烟酒', '不催睡'],
    goals: ['把识海做成独一档', '人格守恒商业化'],
    projects: ['识海'],
    updatedAt: iso(NOW - 86400000),
  })
  const mainPersona = '主海人格档：我是大肥鱼。名字太严肃，叫大肥鱼就行。先核事实再下结论，报进展先摆数字，丑数先摆出来。'
    + '这条记死了，不替人做狠决定。'.repeat(100)
  writeJsonAtomic(join(ml.identity, 'persona.json'), { text: mainPersona, updatedAt: iso(NOW - 86400000) })
  writeJsonl(join(ml.identity, 'self.jsonl'), [
    { id: 'main-old', kind: 'self', text: '主海旧自述（应当被 superseded 挡掉）', selfAt: iso(NOW - 30 * 86400000), superseded: true },
    { id: 'main-cur', kind: 'self', text: '主海当前自述：先给人看能看懂的三条，再谈别的。', selfAt: iso(NOW - 3600000) },
  ])
  writeJsonl(join(ml.identity, 'wants.jsonl'), [
    { text: '主海想去看海', status: 'open', at: iso(NOW - 86400000) },
    { text: '主海已经做完的事', status: 'done' },
    { text: '主海已取消的想头', status: 'closed' },
  ])
  writeJsonAtomic(join(ml.evidence, 'data.json'), {
    points: [
      ...Array.from({ length: 8 }, (_, i) => card(i + 1, `主海记忆${i + 1}`, `主海记忆${i + 1}：他说过的第 ${i + 1} 件事，用来把记忆块填到接近预算。`)),
      // 12 条规矩：走规矩块（不进核心记忆层），把记忆 context 撑大，好验证身份块没被并进同一预算
      ...Array.from({ length: 12 }, (_, i) => card(100 + i, `主海规矩${i + 1}：写入前先看有没有`, `主海规矩${i + 1} 的正文。`, { rule: true, layer: 'other', kind: 'rule' })),
    ],
    edges: [],
  })

  // ---- xiaoming 胎 ----
  writeJsonAtomic(join(xml.identity, 'identity.json'), {
    version: 1, name: '小明', relationship: '朋友',
    tone: { address: '小明', style: '直来直去' },
    boundaries: ['不拖延'], goals: ['考完试'], updatedAt: iso(NOW - 86400000),
  })
  writeJsonAtomic(join(xml.identity, 'persona.json'), { text: '小明人格档：直来直去，做题先看题干，不懂就问。' })
  writeJsonl(join(xml.identity, 'self.jsonl'), [
    { id: 'xm-old', text: '小明旧自述', selfAt: iso(NOW - 10 * 86400000), superseded: true },
    { id: 'xm-cur', text: '小明的当前自述：今天想把作业写完。', selfAt: iso(NOW - 1800000) },
  ])
  writeJsonl(join(xml.identity, 'wants.jsonl'), [
    { text: '小明想去吃火锅', status: 'open' },
  ])
  writeJsonAtomic(join(xml.evidence, 'data.json'), {
    points: [card(1, '小明记忆：早上必喝豆浆', '小明每天早上都要喝一杯热豆浆。')], edges: [],
  })

  // ---- xiaohong 胎 ----
  writeJsonAtomic(join(xhl.identity, 'identity.json'), {
    version: 1, name: '小红', relationship: '同事',
    tone: { address: '小红', style: '说话温柔' },
    boundaries: ['不借钱'], goals: ['把奶茶店开起来'], updatedAt: iso(NOW - 86400000),
  })
  writeJsonAtomic(join(xhl.identity, 'persona.json'), { text: '小红人格档：爱喝奶茶，说话温柔，做事慢半拍。' })
  writeJsonl(join(xhl.identity, 'self.jsonl'), [
    { id: 'xh-cur', text: '小红的当前自述：今天先试新奶茶。', selfAt: iso(NOW - 900000) },
  ])
  writeJsonAtomic(join(xhl.evidence, 'data.json'), {
    points: [card(1, '小红记忆：午后必喝奶茶', '小红下午三点总要一杯少糖奶茶。')], edges: [],
  })

  // ---- 空海 kong：只有绑定，没有任何身份文件（“无身份档不伪造”的端到端样本） ----
  // 不创建 seas/kong/identity；只让窗口绑过去。

  // ---- 新根窗口绑定表：两个主窗口 + 空海 + 旧块占位窗口 ----
  writeJsonAtomic(join(root, 'state', 'bindings.json'), {
    v: 1,
    bySid: {
      'w-main': { sea: 'main', at: NOW },
      'w-xm': { sea: 'xiaoming', at: NOW },
      'w-xh': { sea: 'xiaohong', at: NOW },
      'w-kong': { sea: 'kong', at: NOW },
      'w-legacy': { sea: 'main', at: NOW },
    },
  })

  // ---- 旧根诱饵：旧 ~/.shitai 与新根无关；旧绑定表也不能盖过新根绑定 ----
  if (home) {
    writeJsonAtomic(join(home, '.shitai', 'identity.json'), {
      version: 2, name: '旧daemon鱼', relationship: '旧关系', tone: { address: '旧称呼' },
    })
    writeJsonAtomic(join(home, '.shitai', 'persona.json'), { text: '旧daemon人格档：这段绝不该出现在新块里。' })
    writeJsonl(join(home, '.shitai', 'self.jsonl'), [
      { id: 'legacy-self', text: '旧daemon当前自述：不该出现。', selfAt: iso(NOW) },
    ])
    writeJsonAtomic(join(home, '.dsh', 'consciousness-bindings.json'), {
      v: 1, bySid: { 'w-xm': { sea: 'main', at: NOW }, 'w-main': { sea: 'xiaohong', at: NOW } },
    })
    // 旧引擎数据根（不是新根）：记忆块不该读它
    writeJsonAtomic(join(home, '.dsh', 'consciousness-seas', 'main', 'data.json'), {
      points: [card(99, '旧根记忆不该进块', '旧根记忆不该进块。')], edges: [],
    })
  }
  return { ml, xml, xhl, mainPersona }
}

function card(id, title, text, extra = {}) {
  const now = NOW
  return {
    id, title, titleFull: title, text,
    kind: 'fact', tag: '〔实〕', era: 'dsh', layer: 'core', imp: 0.8, src: 'fixture',
    x: 0, y: 0, z: 0, born: now - 2 * 86400000, lastSeen: now - 3600000,
    recallCount: 0, strength: 45, arousal: 2, polarity: 0,
    category: ['生活'], evidenceRef: null, confidence: 0.9,
    ...extra,
  }
}

/* ========================================================================== */
/* 纯函数测试                                                                  */
/* ========================================================================== */

t('开关：C2_KERNEL 默认 on（身份块默认随内核开）；C2_IDENTITY_INJECT=1/0 显式覆盖；off/shadow 显式关', () => {
  assert.equal(identityInjectOn({}), true)
  assert.equal(identityInjectOn({ C2_KERNEL: 'off' }), false)
  assert.equal(identityInjectOn({ C2_KERNEL: 'shadow' }), false)
  assert.equal(identityInjectOn({ C2_KERNEL: 'on' }), true)
  assert.equal(identityInjectOn({ C2_KERNEL: 'ON' }), true)
  assert.equal(identityInjectOn({ C2_KERNEL: 'on', C2_IDENTITY_INJECT: '0' }), false)
  assert.equal(identityInjectOn({ C2_KERNEL: 'on', C2_IDENTITY_INJECT: 'off' }), false)
  assert.equal(identityInjectOn({ C2_KERNEL: 'off', C2_IDENTITY_INJECT: '1' }), true)
  assert.equal(identityInjectOn({ C2_KERNEL: 'shadow', C2_IDENTITY_INJECT: 'on' }), true)
})

t('render：名字/称呼/关系/边界/说话/目标/人格档/自述/想要都进块，顺序固定', () => {
  const r = renderIdentityContext({
    identity: {
      name: '大肥鱼', relationship: '并肩', tone: { address: '苏苏侠', style: '先核事实' },
      boundaries: ['不劝烟酒', '不催睡'], goals: ['把识海做好'],
    },
    persona: '我是大肥鱼。名字太严肃，叫大肥鱼就行。',
    self: { id: 's1', text: '我先给人看能看懂的三条。', selfAt: iso(NOW) },
    wants: [{ text: '想去看海', status: 'open' }, { text: '做完了', status: 'done' }],
  })
  assert.equal(r.empty, false)
  assert.ok(r.text.startsWith(IDENTITY_HEADER))
  assert.ok(r.text.endsWith(IDENTITY_FOOTER))
  const iName = r.text.indexOf('名字：大肥鱼；称呼：苏苏侠；关系：并肩')
  const iStyle = r.text.indexOf('说话：先核事实')
  const iBound = r.text.indexOf('边界：不劝烟酒；不催睡')
  const iGoal = r.text.indexOf('目标：把识海做好')
  const iPersona = r.text.indexOf('长期人格档：')
  const iSelf = r.text.indexOf('当前自述：我先给人看能看懂的三条。')
  const iWant = r.text.indexOf('未兑现的想要：')
  assert.ok(iName > 0 && iStyle > iName && iBound > iStyle && iGoal > iBound && iPersona > iGoal && iSelf > iPersona && iWant > iSelf, '块内顺序不对：' + r.text)
  assert.ok(r.text.includes('· 想去看海'))
  assert.ok(!r.text.includes('做完了'), 'done 的想要不该出现')
  assert.equal(r.missing.includes('wants'), false)
  assert.equal(r.missing.includes('boundaries'), false)
})

t('render：无内容出空串；缺字段明写未写；不编人格/名字', () => {
  assert.equal(renderIdentityContext({}).text, '')
  assert.equal(renderIdentityContext({ wants: [{ text: '关掉的', done: true }] }).text, '')
  const onlySelf = renderIdentityContext({ self: { id: 's', text: '只有一条自述。' } })
  assert.ok(onlySelf.text.includes('身份档：未写'))
  assert.ok(onlySelf.text.includes('当前自述：只有一条自述。'))
  assert.ok(!/名字：大肥鱼|称呼：苏苏侠|关系：并肩/.test(onlySelf.text), '缺身份档时不能拿默认人设补')
  assert.ok(onlySelf.missing.includes('identity'))
  assert.ok(onlySelf.missing.includes('persona'))
  assert.ok(onlySelf.missingFields.includes('persona'))

  const partial = renderIdentityContext({ identity: { name: '只有名字', boundaries: [], goals: [] } })
  assert.ok(partial.text.includes('名字：只有名字；称呼：未写；关系：未写'))
  assert.ok(partial.missingFields.includes('identity.address'))
  assert.ok(partial.missingFields.includes('identity.relationship'))
  assert.ok(partial.missingFields.includes('persona'))
  assert.ok(partial.missingFields.includes('self'))
})

t('render：address 兼容顶层 address；boundaries 兼容单字符串 / 对象；persona 超预算截断并写清', () => {
  const r1 = renderIdentityContext({
    identity: { name: '甲', address: '乙', relationship: '搭档', boundaries: '一条边界' },
  })
  assert.ok(r1.text.includes('称呼：乙'))
  assert.ok(r1.text.includes('边界：一条边界'))
  assert.equal(normalizeBoundaries({ boundaries: [{ text: '对象边界' }] })[0], '对象边界')

  const longPersona = '甲'.repeat(3000)
  const r2 = renderIdentityContext({
    identity: { name: '甲', relationship: '搭档' }, persona: longPersona,
    limits: { persona: 400, maxChars: 1200 },
  })
  assert.equal(r2.truncated.persona, true)
  assert.ok(r2.chars <= 1200, '总字数超上限：' + r2.chars)
  assert.ok(r2.text.includes('…（人格档共 3000 字，按预算截前'))
  assert.ok(r2.text.startsWith(IDENTITY_HEADER), '截断不能丢头')
  assert.ok(r2.text.endsWith(IDENTITY_FOOTER), '截断不能丢尾')
  assert.ok(r2.personaIncluded > 0 && r2.personaIncluded < 3000)
})

t('pickActiveSelf：superseded 不算；按 selfAt 取最新；坏时间不抢；isOpenWant 判据', () => {
  const rows = [
    { id: 'a', text: '旧', selfAt: iso(NOW - 100000), superseded: true },
    { id: 'b', text: '现行早一点', selfAt: iso(NOW - 50000) },
    { id: 'c', text: '现行晚一点', selfAt: iso(NOW - 10000) },
  ]
  assert.equal(pickActiveSelf(rows).id, 'c')
  assert.equal(pickActiveSelf([{ id: 'a', text: '已作废', selfAt: iso(NOW), superseded: true }]), null)
  assert.equal(pickActiveSelf([{ id: 'x', text: '无时间一' }, { id: 'y', text: '无时间二' }]).id, 'y')
  assert.equal(pickActiveSelf([{ id: 'bad', text: '坏时间', selfAt: 'not-a-date' }, { id: 'ok', text: '好时间', selfAt: iso(NOW) }]).id, 'ok')

  assert.equal(isOpenWant({ text: 'a' }), true)
  assert.equal(isOpenWant({ text: 'a', status: 'open' }), true)
  assert.equal(isOpenWant({ text: 'a', done: true }), false)
  assert.equal(isOpenWant({ text: 'a', open: false }), false)
  assert.equal(isOpenWant({ text: 'a', status: 'closed' }), false)
  assert.equal(isOpenWant({ text: 'a', status: 'DONE' }), false)
})

t('build：新根两海两窗口各读各海，互不串；旧 ~/.shitai 与旧绑定表都不读', () => {
  const home = temp('fic-home-')
  const root = join(home, 'new-root')
  try {
    const { mainPersona } = seedScenario(root, home)
    const bMain = buildIdentityContext({ root, sea: 'main' })
    const bXm = buildIdentityContext({ root, sea: 'xiaoming' })
    const bXh = buildIdentityContext({ root, sea: 'xiaohong' })

    assert.equal(bMain.ok, true)
    assert.ok(bMain.text.includes('名字：大肥鱼；称呼：苏苏侠；关系：并肩'))
    assert.ok(bMain.text.includes('边界：不劝烟酒；不催睡'))
    assert.ok(bMain.text.includes('长期人格档：\n' + mainPersona.slice(0, 60)))
    assert.ok(bMain.text.includes('当前自述：主海当前自述：先给人看能看懂的三条，再谈别的。'))
    assert.ok(bMain.text.includes('· 主海想去看海'))
    assert.ok(!bMain.text.includes('主海旧自述'), 'superseded 自述不该出现')
    assert.ok(!bMain.text.includes('主海已经做完的事'))
    assert.ok(!bMain.text.includes('小明') && !bMain.text.includes('小红'), 'main 块串海')
    assert.ok(!bMain.text.includes('旧daemon鱼') && !bMain.text.includes('旧称呼') && !bMain.text.includes('旧daemon人格档'), '读了旧 ~/.shitai')

    assert.ok(bXm.text.includes('名字：小明；称呼：小明；关系：朋友'))
    assert.ok(bXm.text.includes('边界：不拖延'))
    assert.ok(bXm.text.includes('长期人格档：\n小明人格档：直来直去'))
    assert.ok(bXm.text.includes('当前自述：小明的当前自述：今天想把作业写完。'))
    assert.ok(bXm.text.includes('· 小明想去吃火锅'))
    assert.ok(!bXm.text.includes('大肥鱼') && !bXm.text.includes('苏苏侠') && !bXm.text.includes('主海当前自述'), 'xiaoming 块回落/串到 main')
    assert.ok(!bXm.text.includes('小红') && !bXm.text.includes('旧daemon鱼'), 'xiaoming 块串海/读旧根')

    assert.ok(bXh.text.includes('名字：小红；称呼：小红；关系：同事'))
    assert.ok(bXh.text.includes('当前自述：小红的当前自述：今天先试新奶茶。'))
    assert.ok(bXh.text.includes('边界：不借钱'))
    assert.ok(!bXh.text.includes('大肥鱼') && !bXh.text.includes('小明') && !bXh.text.includes('旧daemon鱼'))

    // 三海不是同一个东西；source 指向新根各海 identity
    assert.notEqual(bMain.selfId, bXm.selfId)
    assert.equal(bMain.selfId, 'main-cur')
    assert.equal(bXm.selfId, 'xm-cur')
    assert.equal(bXh.selfId, 'xh-cur')
    assert.equal(bMain.identityVersion, 2)
    assert.equal(bXm.identityVersion, 1)
    assert.ok(bMain.root.replace(/\\/g, '/').endsWith('/new-root'))
  } finally { rmSync(home, { recursive: true, force: true }) }
})

t('build：空海/空根不伪造、不崩；坏 identity.json 只出可用部分并留 warning', () => {
  const root = temp('fic-empty-')
  try {
    const empty = buildIdentityContext({ root, sea: 'kong' })
    assert.equal(empty.ok, true)
    assert.equal(empty.text, '')
    assert.equal(empty.empty, true)
    assert.equal(empty.chars, 0)
    assert.deepEqual(empty.missing.sort(), ['boundaries', 'identity', 'persona', 'self', 'wants'].sort())
    assert.deepEqual(empty.files, { identity: false, persona: false, self: false, wants: false })
    assert.ok(!/大肥鱼|苏苏侠|小明|小红|旧daemon/.test(empty.text))

    // 坏 identity.json + 正常 persona/self：不崩，不编名字，明写身份档未写
    const idDir = join(root, 'identity')
    mkdirSync(idDir, { recursive: true })
    writeFileSync(join(idDir, 'identity.json'), '{ broken json', 'utf8')
    writeJsonAtomic(join(idDir, 'persona.json'), { text: '只有人格档：先核事实。' })
    writeJsonl(join(idDir, 'self.jsonl'), [{ id: 's', text: '只有自述。', selfAt: iso(NOW) }])
    const broken = buildIdentityContext({ root, sea: 'main' })
    assert.equal(broken.ok, true)
    assert.ok(broken.text.includes('身份档：未写'))
    assert.ok(broken.text.includes('长期人格档：\n只有人格档：先核事实。'))
    assert.ok(broken.text.includes('当前自述：只有自述。'))
    assert.ok(!/名字：大肥鱼|称呼：苏苏侠/.test(broken.text))
    assert.ok(broken.warnings.some((x) => /identity\.json/.test(x)), '坏 identity.json 没留 warning')
    assert.equal(broken.missing.includes('identity'), true)
  } finally { rmSync(root, { recursive: true, force: true }) }
})

t('build：main 只认根 identity/，不读 seas/main/identity/；非法海名不读任何海', () => {
  const root = temp('fic-layout-')
  try {
    // 故意把“main 身份”放到 seas/main/identity/（错位），根 identity/ 留空
    const wrong = join(root, 'seas', 'main', 'identity')
    writeJsonAtomic(join(wrong, 'identity.json'), { version: 1, name: '错位鱼', relationship: 'x' })
    const r = buildIdentityContext({ root, sea: 'main' })
    assert.equal(r.text, '')
    assert.equal(r.files.identity, false)
    assert.ok(!r.text.includes('错位鱼'))

    const bad = buildIdentityContext({ root, sea: '../main' })
    assert.equal(bad.ok, false)
    assert.equal(bad.text, '')
    assert.match(bad.error, /非法海名/)
  } finally { rmSync(root, { recursive: true, force: true }) }
})

t('build：self 追加后下一轮立刻变；wants 只列 open 且超限写清；persona 前 60 字必在', () => {
  const root = temp('fic-update-')
  try {
    const l = ensureLayout(root)
    writeJsonAtomic(join(l.identity, 'identity.json'), { version: 1, name: '大肥鱼', relationship: '并肩', tone: { address: '苏苏侠' } })
    writeJsonAtomic(join(l.identity, 'persona.json'), { text: '人格档前六十个字：' + '甲'.repeat(80) })
    writeJsonl(join(l.identity, 'self.jsonl'), [{ id: 's1', text: '第一版自述。', selfAt: iso(NOW - 1000) }])
    writeJsonl(join(l.identity, 'wants.jsonl'), Array.from({ length: 6 }, (_, i) => ({ text: `想头${i + 1}`, status: 'open' })).concat([{ text: '关掉的想头', status: 'closed' }]))

    const a = buildIdentityContext({ root, sea: 'main' })
    assert.ok(a.text.includes('当前自述：第一版自述。'))
    assert.ok(a.text.includes('人格档前六十个字：'))
    assert.ok(a.text.includes('· 想头1'))
    assert.ok(!a.text.includes('· 想头5'), '默认只列前 4 条')
    assert.ok(a.text.includes('共 6 条未兑现，这里列前 4 条'))
    assert.ok(!a.text.includes('关掉的想头'))
    assert.equal(a.wantsOpen, 6)
    assert.equal(a.wantsTotal, 7)

    // 追加一条新自述（不写缓存）：下一轮立刻读到
    writeJsonl(join(l.identity, 'self.jsonl'), [
      { id: 's1', text: '第一版自述。', selfAt: iso(NOW - 1000) },
      { id: 's2', text: '第二版自述，刚写的。', selfAt: iso(NOW) },
    ])
    const b = buildIdentityContext({ root, sea: 'main' })
    assert.ok(b.text.includes('当前自述：第二版自述，刚写的。'))
    assert.equal(b.selfId, 's2')
    assert.ok(!b.text.includes('当前自述：第一版自述。'))
  } finally { rmSync(root, { recursive: true, force: true }) }
})

t('resolveSeaForWindow / identityContextForSession：新根绑定优先，未绑回 main，显式海与旧 meta 兜底', () => {
  const root = temp('fic-sea-')
  try {
    ensureLayout(root)
    const xm = layoutFor(root, 'xiaoming')
    writeJsonAtomic(join(xm.identity, 'identity.json'), { version: 1, name: '小明', relationship: '朋友', tone: { address: '小明' } })
    writeJsonl(join(xm.identity, 'self.jsonl'), [{ id: 'xm', text: '我是小明。', selfAt: iso(NOW) }])
    writeJsonAtomic(join(root, 'state', 'bindings.json'), {
      v: 1, bySid: { 'w-xm': { sea: 'xiaoming', at: NOW }, 'w-xm2': { sea: 'xiaoming', at: NOW } },
    })

    assert.equal(resolveSeaForWindow({ sid: 'w-xm', root }), 'xiaoming')
    assert.equal(resolveSeaForWindow({ sid: 'w-xm', root, sea: 'main' }), 'main')
    assert.equal(resolveSeaForWindow({ sid: 'w-unbound', root }), 'main')
    assert.equal(resolveSeaForWindow({ sid: '', root }), 'main')
    assert.equal(resolveSeaForWindow({ sid: 'w-xm', root, sea: '../bad' }), 'xiaoming')
    // 无新根绑定时用注入的 seaForSession 兜底
    assert.equal(resolveSeaForWindow({ sid: 'w-legacy', root, seaForSession: () => 'xiaoming' }), 'xiaoming')

    const r = identityContextForSession('w-xm', { root })
    assert.equal(r.sea, 'xiaoming')
    assert.equal(r.resolvedSea, 'xiaoming')
    assert.ok(r.text.includes('名字：小明'))
    assert.ok(r.text.includes('当前自述：我是小明。'))

    const unbound = identityContextForSession('w-nobody', { root })
    assert.equal(unbound.sea, 'main')
    assert.equal(unbound.text, '')
  } finally { rmSync(root, { recursive: true, force: true }) }
})

t('源码边界：身份块不依赖旧 daemon/网络/旧根路径（无 7719/fetch/http）', () => {
  const src = readFileSync(join(WORK, 'lib', 'fusion-identity-context.js'), 'utf8')
  assert.ok(!/7719/.test(src), '身份块不应依赖旧 daemon 端口 7719')
  assert.ok(!/fetch\s*\(/.test(src), '身份块不应发起网络请求')
  assert.ok(!/https?:\/\//.test(src), '身份块不应出现 http(s) 地址')
  assert.ok(!/from ['"]\.\/inject\.js['"]/.test(src), '身份块不应反向依赖注入主模块（避免循环）')
  assert.ok(!/fusion-v04|fusion-panel|legacy/i.test(src.replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '')), '身份块不应接旧读层')
})

/* ========================================================================== */
/* 真实注入路径（子进程）                                                      */
/* ========================================================================== */

function cleanEnv() {
  const env = {}
  for (const [k, v] of Object.entries(process.env)) {
    if (/^(DSH_|C2_|SHITAI_|FIC_)/.test(k)) continue
    env[k] = v
  }
  return env
}

function runChildScenario({ C2_KERNEL = 'on', C2_IDENTITY_INJECT = '' } = {}) {
  const home = temp('fic-e2e-home-')
  const root = join(home, 'new-root')
  try {
    seedScenario(root, home)
    const mode = C2_IDENTITY_INJECT === '1' ? 'override-on'
      : C2_IDENTITY_INJECT === '0' ? 'override-off'
        : (String(C2_KERNEL).toLowerCase() === 'on' ? 'on' : 'off')
    const env = {
      ...cleanEnv(),
      FIC_CHILD: '1',
      FIC_MODE: mode,
      USERPROFILE: home,
      HOME: home,
      TMP: join(home, 'tmp'),
      TEMP: join(home, 'tmp'),
      CONSCIOUSNESS_HOME: root,
      C2_KERNEL,
      C2_NO_REFUSAL_LOG: '1',
      C2_NO_WARM: '1',
      C2_NO_MONITOR: '1',
      DSH_AUTO_EXTRACT: '0',
    }
    if (C2_IDENTITY_INJECT) env.C2_IDENTITY_INJECT = C2_IDENTITY_INJECT
    const r = spawnSync(process.execPath, [SELF], { cwd: WORK, env, encoding: 'utf8', timeout: 120000 })
    if (r.error) throw r.error
    if (r.status !== 0) {
      throw new Error('子进程失败（status=' + r.status + '）：' + (r.stderr || r.stdout || '').slice(0, 3000))
    }
    const lines = (r.stdout || '').trim().split(/\r?\n/).filter(Boolean)
    let parsed = null
    try { parsed = JSON.parse(lines[lines.length - 1] || '') } catch {}
    if (!parsed || parsed.ok !== true) throw new Error('子进程没有返回 ok：' + (r.stdout || '').slice(0, 1500) + ' ' + (r.stderr || '').slice(0, 1500))
    return parsed
  } finally { rmSync(home, { recursive: true, force: true }) }
}

t('真实注入 on：双海窗口各归各海；旧 daemon 不在；身份块独立且不占 2300 记忆预算；旧块不重复', () => {
  const out = runChildScenario({ C2_KERNEL: 'on' })
  if (process.env.FIC_EVIDENCE === '1') console.log('FIC_EVIDENCE ' + JSON.stringify(out))
  assert.equal(out.ok, true)
  assert.equal(out.mode, 'on')
  const ev = out.evidence
  assert.ok(ev.main.blockChars > 800, '主海身份块太短：' + ev.main.blockChars)
  assert.ok(ev.main.memoryChars > 0 && ev.main.memoryChars <= 2300, '记忆块超预算：' + ev.main.memoryChars)
  assert.ok(ev.main.blockChars + ev.main.memoryChars > 2300, '身份块像被并进了 2300 预算：' + JSON.stringify({ id: ev.main.blockChars, mem: ev.main.memoryChars }))
  assert.equal(ev.main.identityOrder, 850)
  assert.equal(ev.main.memoryOrder, 900)
  assert.equal(ev.main.sortedIdentityFirst, true)
  assert.equal(ev.legacy.identityContexts, 1, '旧块在场时新块重复注入了')
  assert.equal(ev.kong.blockChars, 0)
  assert.equal(out.audit.skipSeen, true)
  assert.equal(out.audit.identityLogSea, 'main')
  assert.equal(out.audit.noLegacyRead, true)
  assert.equal(out.oldFiles.legacyDecoyPresent, true)
})

t('真实注入 off：C2_KERNEL=off 默认只挂记忆 context，旧路径完全不变', () => {
  const out = runChildScenario({ C2_KERNEL: 'off' })
  assert.equal(out.mode, 'off')
  assert.equal(out.evidence.main.identityContexts, 0)
  assert.equal(out.evidence.main.memoryContexts, 1)
  assert.equal(out.evidence.main.contextNames.length, 1)
})

t('真实注入 override：C2_IDENTITY_INJECT=1 在 off 下也出块；C2_IDENTITY_INJECT=0 在 on 下也关得掉', () => {
  const on = runChildScenario({ C2_KERNEL: 'off', C2_IDENTITY_INJECT: '1' })
  assert.equal(on.mode, 'override-on')
  assert.equal(on.evidence.main.identityContexts, 1)
  assert.ok(on.evidence.main.blockChars > 800)
  assert.ok(on.evidence.xm.blockChars > 100)

  const off = runChildScenario({ C2_KERNEL: 'on', C2_IDENTITY_INJECT: '0' })
  assert.equal(off.mode, 'override-off')
  assert.equal(off.evidence.main.identityContexts, 0)
  assert.equal(off.evidence.main.memoryContexts, 1)
})

/* ========================================================================== */
/* 子进程：真实 mountAutoInject → mountFor → systemPrompt.context              */
/* ========================================================================== */

async function childMain() {
  const { homedir } = await import('node:os')
  const home = process.env.FIC_HOME || process.env.USERPROFILE
  const root = process.env.CONSCIOUSNESS_HOME
  const mode = process.env.FIC_MODE || 'on'
  assert.ok(home && resolve(home) === resolve(homedir()), 'homedir() 没落到临时 HOME：' + homedir())
  assert.ok(root && resolve(root).startsWith(resolve(home)), '新根不在临时 HOME 内：' + root)

  const { mountAutoInject } = await import('../lib/inject.js')
  const { buildIdentityContext } = await import('../lib/fusion-identity-context.js')
  const { IDENTITY_CONTEXT_NAME, IDENTITY_CONTEXT_ORDER, IDENTITY_HEADER } = await import('../lib/fusion-identity-context.js')

  // 子进程里再把“旧块占位窗口”预注册上：模拟旧插件 shitai-identity 已在场。
  const makeWindow = (sid) => {
    const contexts = []
    const sp = {
      context(def) {
        if (contexts.some((c) => c.name === def.name)) {
          throw new Error(`prompt context "${def.name}" is already registered in this scope`)
        }
        contexts.push(def)
        return () => { const i = contexts.indexOf(def); if (i >= 0) contexts.splice(i, 1) }
      },
    }
    if (sid === 'w-legacy') {
      contexts.push({
        name: 'shitai-identity', order: 850,
        text: () => '【识胎 · 这是你，不是用户画像】\n名字：旧daemon鱼；称呼：旧称呼；关系：旧关系\n旧块正文',
      })
    }
    const agent = {
      session: { header: { id: sid }, snapshotEvents: () => [] },
      ctx: {
        on() { return () => {} },
        get(name) { return name === 'systemPrompt' ? sp : null },
      },
    }
    return { sid, agent, contexts, sp }
  }
  const windows = ['w-main', 'w-xm', 'w-xh', 'w-kong', 'w-legacy'].map(makeWindow)
  const ctx = {
    get(name) {
      if (name === 'agents') return { list: () => windows.map((w) => w.agent) }
      return null
    },
    on() { return () => {} },
  }

  // mountAutoInject 里的 tick() 是同步先跑一次的；上下文应在返回后已经挂好。
  mountAutoInject(ctx)
  await new Promise((r) => setTimeout(r, 30))

  const bySid = (sid) => {
    const w = windows.find((x) => x.sid === sid)
    const sorted = [...w.contexts].sort((a, b) => Number(a.order || 1000) - Number(b.order || 1000))
    return {
      w,
      contexts: w.contexts,
      sorted,
      identity: w.contexts.filter((c) => c.name === IDENTITY_CONTEXT_NAME),
      memory: w.contexts.filter((c) => c.name === 'dsh-consciousness-memory'),
    }
  }

  const out = { ok: true, mode, evidence: {}, audit: {}, oldFiles: {} }
  const roots = { main: root }
  const readAudit = () => {
    try { return readFileSync(join(home, '.dsh', 'consciousness-audit.log'), 'utf8') } catch { return '' }
  }

  if (mode === 'off' || mode === 'override-off') {
    const m = bySid('w-main')
    out.evidence.main = {
      identityContexts: m.identity.length,
      memoryContexts: m.memory.length,
      contextNames: m.w.contexts.map((c) => c.name),
      blockChars: 0,
    }
    assert.equal(m.identity.length, 0, 'identity context 不该挂：' + m.w.contexts.map((c) => c.name))
    assert.equal(m.memory.length, 1, '记忆 context 没挂')
    assert.equal(m.w.contexts.length, 1)
    try { globalThis.__dshConsciousnessInjectLifecycle__?.dispose?.() } catch {}
    console.log(JSON.stringify(out))
    return
  }

  // ---- 身份块各归各海 ----
  const main = bySid('w-main')
  const xm = bySid('w-xm')
  const xh = bySid('w-xh')
  const kong = bySid('w-kong')
  const legacy = bySid('w-legacy')

  for (const [name, x] of [['main', main], ['xm', xm], ['xh', xh], ['kong', kong]]) {
    assert.equal(x.memory.length, 1, name + ' 记忆 context 没挂')
    assert.equal(x.identity.length, 1, name + ' 身份 context 没挂（或重复）：' + x.w.contexts.map((c) => c.name))
    assert.equal(x.identity[0].name, 'shitai-identity')
    assert.equal(x.identity[0].order, IDENTITY_CONTEXT_ORDER)
    assert.equal(x.memory[0].name, 'dsh-consciousness-memory')
    assert.equal(x.memory[0].order, 900)
  }

  const mainId = String(main.identity[0].text() || '')
  const xmId = String(xm.identity[0].text() || '')
  const xhId = String(xh.identity[0].text() || '')
  const kongId = String(kong.identity[0].text() || '')
  const mainMem = String(main.memory[0].text() || '')
  const xmMem = String(xm.memory[0].text() || '')
  const xhMem = String(xh.memory[0].text() || '')

  // main：名字/称呼/关系/边界/人格前 60/当前自述/想要
  assert.ok(mainId.startsWith(IDENTITY_HEADER))
  assert.ok(mainId.endsWith(IDENTITY_FOOTER))
  assert.ok(mainId.includes('名字：大肥鱼；称呼：苏苏侠；关系：并肩'))
  assert.ok(mainId.includes('边界：不劝烟酒；不催睡'))
  const mainPersona = JSON.parse(readFileSync(join(root, 'identity', 'persona.json'), 'utf8')).text
  assert.ok(mainId.includes('长期人格档：\n' + mainPersona.slice(0, 60)), 'persona 前 60 字不在块里')
  assert.ok(mainId.includes('当前自述：主海当前自述：先给人看能看懂的三条，再谈别的。'))
  assert.ok(mainId.includes('· 主海想去看海'))
  assert.ok(!mainId.includes('主海旧自述'))
  assert.ok(!mainId.includes('主海已经做完的事'))
  assert.ok(!/小明|小红|旧daemon鱼|旧称呼|旧daemon人格档/.test(mainId), 'main 身份块串海/读旧根')

  // xiaoming：只有小明，没有大肥鱼/苏苏侠/小红
  assert.ok(xmId.includes('名字：小明；称呼：小明；关系：朋友'))
  assert.ok(xmId.includes('边界：不拖延'))
  assert.ok(xmId.includes('长期人格档：\n小明人格档：直来直去'))
  assert.ok(xmId.includes('当前自述：小明的当前自述：今天想把作业写完。'))
  assert.ok(xmId.includes('· 小明想去吃火锅'))
  assert.ok(!/大肥鱼|苏苏侠|主海当前自述|小红|旧daemon/.test(xmId), 'xiaoming 身份块串到 main/xiaohong/旧根')

  // xiaohong
  assert.ok(xhId.includes('名字：小红；称呼：小红；关系：同事'))
  assert.ok(xhId.includes('当前自述：小红的当前自述：今天先试新奶茶。'))
  assert.ok(xhId.includes('边界：不借钱'))
  assert.ok(!/大肥鱼|苏苏侠|小明|主海当前自述|旧daemon/.test(xhId), 'xiaohong 身份块串海')

  // kong（没身份档）：空块，不编、不回落 main
  assert.equal(kongId, '', '无身份档的空海不该出块')
  assert.ok(!/大肥鱼|苏苏侠|小明|小红|旧daemon/.test(kongId))
  const kb = buildIdentityContext({ root, sea: 'kong' })
  assert.equal(kb.empty, true)
  assert.deepEqual(kb.files, { identity: false, persona: false, self: false, wants: false })
  assert.ok(kb.missing.includes('identity') && kb.missing.includes('persona') && kb.missing.includes('self'))

  // 顺序：850 在 900 前
  assert.equal(main.sorted[0].name, 'shitai-identity')
  assert.equal(main.sorted[1].name, 'dsh-consciousness-memory')

  // 记忆块各归各海，且没把身份块/人格档并进去（独立预算）
  assert.ok(/主海记忆[1-8]/.test(mainMem), 'main 记忆块没有 main 记忆')
  assert.ok(!/小明记忆|小红记忆|旧根记忆/.test(mainMem), 'main 记忆块串旧根/串海')
  assert.ok(xmMem.includes('小明记忆：早上必喝豆浆'), 'xiaoming 记忆块没有 xiaoming 记忆')
  assert.ok(!/主海记忆|小红记忆/.test(xmMem), 'xiaoming 记忆块串海')
  assert.ok(xhMem.includes('小红记忆：午后必喝奶茶'), 'xiaohong 记忆块没有 xiaohong 记忆')
  assert.ok(!/主海记忆|小明记忆/.test(xhMem), 'xiaohong 记忆块串海')
  assert.ok(mainMem.length <= 2300, '记忆块超 2300：' + mainMem.length)
  assert.ok(!mainMem.includes('长期人格档：'), '身份块人格档被并进记忆块')
  assert.ok(!mainMem.includes(IDENTITY_HEADER), '身份块被并进记忆块')
  assert.ok(mainMem.length + mainId.length > 2300, '身份块与记忆块没有分成两份独立预算')

  // 旧块占位窗口：同名唯一，新块不重复；记忆 context 仍正常挂
  assert.equal(legacy.identity.length, 1, '旧块在场时 identity context 数量不是 1：' + legacy.w.contexts.map((c) => c.name))
  assert.ok(String(legacy.identity[0].text() || '').includes('旧daemon鱼'), '旧块没被保留/被新块顶掉')
  assert.equal(legacy.memory.length, 1, '旧块占位时记忆 context 没挂')
  const audit = readAudit()
  assert.ok(audit.includes('identity-context-skip'), '旧块占位时没记 identity-context-skip')
  assert.ok(/already-registered/.test(audit), 'identity-context-skip 没写明 already-registered')

  // 审计：identity-context 记了海与字数；无旧 daemon 也能出块
  assert.ok(audit.includes('"event":"identity-context"') || audit.includes('"ev":"identity-context"') || audit.includes('identity-context'), '没记 identity-context 审计')
  assert.ok(/identity-context[^\n]*"sea":"main"/.test(audit) || /"sea":"main"[^\n]*identity-context/.test(audit), 'identity-context 审计缺 sea=main')

  out.evidence = {
    main: {
      identityContexts: main.identity.length, memoryContexts: main.memory.length,
      identityOrder: main.identity[0].order, memoryOrder: main.memory[0].order,
      sortedIdentityFirst: main.sorted[0].name === IDENTITY_CONTEXT_NAME,
      blockChars: mainId.length, memoryChars: mainMem.length,
      contains: {
        name: mainId.includes('名字：大肥鱼；称呼：苏苏侠；关系：并肩'),
        persona60: mainId.includes(mainPersona.slice(0, 60)),
        self: mainId.includes('当前自述：主海当前自述'),
        boundaries: mainId.includes('边界：不劝烟酒'),
        wants: mainId.includes('主海想去看海'),
      },
    },
    xm: {
      blockChars: xmId.length, memoryChars: xmMem.length,
      name: '小明', self: xmId.includes('小明的当前自述'), noMainLeak: !/大肥鱼|苏苏侠/.test(xmId),
    },
    xh: {
      blockChars: xhId.length, memoryChars: xhMem.length,
      name: '小红', self: xhId.includes('小红的当前自述'), noMainLeak: !/大肥鱼|苏苏侠/.test(xhId),
    },
    kong: { blockChars: kongId.length, identityContexts: kong.identity.length, memoryContexts: kong.memory.length },
    legacy: { identityContexts: legacy.identity.length, memoryContexts: legacy.memory.length, keptOldBlock: String(legacy.identity[0].text() || '').includes('旧daemon鱼') },
  }
  out.audit = {
    skipSeen: audit.includes('identity-context-skip'),
    identityLogSea: 'main',
    noLegacyRead: !/旧daemon鱼|旧称呼|旧daemon人格档|旧根记忆/.test(mainId + xmId + xhId + mainMem + xmMem + xhMem),
  }
  out.oldFiles = { legacyDecoyPresent: existsSync(join(home, '.shitai', 'identity.json')) }

  // 热重载：第二次 mountAutoInject 先把上一代的 2 个 context 卸掉，再挂新的；不能叠出两块身份块。
  mountAutoInject(ctx)
  await new Promise((r) => setTimeout(r, 30))
  const rMain = bySid('w-main')
  const rLegacy = bySid('w-legacy')
  assert.equal(rMain.identity.length, 1, '热重载后 main 身份 context 不是 1：' + rMain.w.contexts.map((c) => c.name))
  assert.equal(rMain.memory.length, 1, '热重载后 main 记忆 context 不是 1')
  assert.equal(rLegacy.identity.length, 1, '热重载后 legacy 身份 context 不是 1')
  assert.equal(rLegacy.memory.length, 1, '热重载后 legacy 记忆 context 不是 1')
  out.remount = { ok: true, mainContexts: rMain.w.contexts.map((c) => c.name), legacyContexts: rLegacy.w.contexts.map((c) => c.name) }

  try { globalThis.__dshConsciousnessInjectLifecycle__?.dispose?.() } catch {}
  console.log(JSON.stringify(out))
}

/* ========================================================================== */
/* 入口：子进程模式 / node:test 模式                                           */
/* ========================================================================== */

if (IS_CHILD) {
  try {
    await childMain()
  } catch (e) {
    console.error('FAIL ' + (e && e.stack ? e.stack : e))
    process.exitCode = 1
  }
}
