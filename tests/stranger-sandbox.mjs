#!/usr/bin/env node
/** 陌生用户沙箱：不叫苏苏侠、不带真库；8 张合成卡；验检索不串库、目标卡能翻到、离开人物也认得。 */
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, mkdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const self = fileURLToPath(import.meta.url)

async function child() {
  const { homedir } = await import('node:os')
  const { searchTool } = await import('../lib/tools.js')
  const { mountAutoInject } = await import('../lib/inject.js')
  const sea = join(homedir(), '.dsh', 'consciousness-seas', 'main')
  mkdirSync(join(sea, 'raw'), { recursive: true })
  const day = 86400000, now = Date.now(), T = (d) => now - d * day
  const raw = [
    { at: T(86), who: 'user', text: '我喜欢喝乌龙茶，不太喝咖啡。' },
    { at: T(51), who: 'user', text: '下周三要去杭州出差，三天。' },
    { at: T(46), who: 'user', text: '更正一下，出差不是杭州，是苏州，三天。' },
    { at: T(44), who: 'memory', text: '我答应帮林舟整理读书笔记。' },
    { at: T(36), who: 'user', text: '我妹妹林溪今年高考，六月七号。' },
    { at: T(25), who: 'user', text: '以后都叫我舟哥，别叫全名。' },
    { at: T(21), who: 'memory', text: '旧证据回写：不要把这条当林舟原话。' },
    { at: T(16), who: 'user', text: '我最怕的是被人忘记。' },
    { at: T(12), who: 'memory', text: '旧记录A：那次搬家是周一。' },
    { at: T(9), who: 'memory', text: '旧记录B：那次搬家是周二。' },
    { at: T(7), who: 'user', text: '我打算明年去北京发展。' },
    { at: T(4), who: 'user', text: '改主意了，不去北京，去上海发展。' },
  ]
  writeFileSync(join(sea, 'raw', '2026-12-20.jsonl'), raw.map((x) => JSON.stringify(x)).join('\n') + '\n', 'utf8')
  const base = (id, title, text, extra = {}) => ({
    id, title, titleFull: title, text, kind: 'fact', tag: '〔实〕', era: 'dsh', imp: 0.7,
    src: 'node', x: 0, y: 0, z: 0, born: T(86), lastSeen: T(1), recallCount: 0, strength: 30,
    arousal: 3, polarity: 0, category: ['生活'], entities: [], confidence: 0.9, origin: 'user',
    open: false, evidenceRef: null, layer: 'experience', layerWhy: '默认：经历',
    evidenceSource: 'explicit', attribution: '林舟原话', ...extra,
  })
  const ref = (line, quote, at) => ({ file: '2026-12-20.jsonl', line, at, quote })
  const points = [
    base(1, '林舟喜欢乌龙茶', '林舟喜欢喝乌龙茶，不太喝咖啡。', { alias: '林舟爱喝什么、喝不喝咖啡', entities: ['林舟', '乌龙茶', '咖啡'], evidenceRef: ref(1, raw[0].text, raw[0].at) }),
    base(2, '林舟去杭州出差', '林舟下周三去杭州出差三天。', { alias: '林舟去哪出差、杭州出差', entities: ['林舟', '杭州', '出差'], evidenceRef: ref(2, raw[1].text, raw[1].at) }),
    base(3, '林舟改口：去苏州出差', '更正：林舟出差不是杭州，是苏州，三天。', { alias: '林舟到底去杭州还是苏州、出差改口', entities: ['林舟', '苏州', '出差'], corrects: [2], evidenceRef: ref(3, raw[2].text, raw[2].at) }),
    base(4, '阿岚答应帮林舟整理读书笔记', '阿岚答应帮林舟整理读书笔记。', { alias: '阿岚答应帮林舟做什么、读书笔记', entities: ['林舟', '阿岚', '读书笔记'], evidenceRef: ref(4, raw[3].text, raw[3].at) }),
    base(5, '林舟的妹妹林溪今年高考', '林舟的妹妹叫林溪，今年高考，六月七号。', { alias: '林舟妹妹叫什么、妹妹什么时候高考', entities: ['林舟', '林溪', '高考'], evidenceRef: ref(5, raw[4].text, raw[4].at) }),
    base(6, '林舟让叫他舟哥', '林舟说以后叫他舟哥，别叫全名。', { alias: '怎么称呼林舟、叫舟哥', entities: ['林舟', '舟哥'], evidenceRef: ref(6, raw[5].text, raw[5].at) }),
    base(7, '旧证据回写：不是林舟原话', '旧证据回写：不要把这条当林舟原话。', { alias: '旧证据能不能当原话', entities: ['旧证据', '原话'], sourceClass: 'assistant_report', attribution: '旧证据回写，不是林舟原话', evidenceRef: ref(7, raw[6].text, raw[6].at) }),
    base(8, '林舟最怕被忘记', '林舟说最怕的是被人忘记。', { alias: '林舟最怕什么、怕被忘记', entities: ['林舟', '忘记'], evidenceRef: ref(8, raw[7].text, raw[7].at) }),
    base(9, '搬家日期两说 A：周一', '关于那次搬家，一种说法是周一。', { alias: '搬家是周一还是周二', entities: ['林舟', '搬家', '周一'], imp: 0.8, sourceClass: 'old_evidence', attribution: '旧记录，不是林舟原话', evidenceRef: ref(9, raw[8].text, raw[8].at), conflictWith: [{ id: 10, why: '同一件事两个日期' }] }),
    base(10, '搬家日期两说 B：周二', '关于那次搬家，另一种说法是周二。', { alias: '搬家是周一还是周二', entities: ['林舟', '搬家', '周二'], imp: 0.8, sourceClass: 'old_evidence', attribution: '旧记录，不是林舟原话', evidenceRef: ref(10, raw[9].text, raw[9].at), conflictWith: [{ id: 9, why: '同一件事两个日期' }] }),
    base(11, '林舟早先说去北京发展', '林舟早先说打算明年去北京发展。', { alias: '林舟去哪发展、去北京', entities: ['林舟', '北京', '发展'], factKey: 'linzhou.dev.city', supersededBy: [12], evidenceRef: ref(11, raw[10].text, raw[10].at) }),
    base(12, '林舟改口：去上海发展', '林舟改主意了：不去北京，去上海发展。', { alias: '林舟最后去哪发展、上海发展', entities: ['林舟', '上海', '发展'], factKey: 'linzhou.dev.city', corrects: [11], evidenceRef: ref(12, raw[11].text, raw[11].at) }),
  ]
  writeFileSync(join(sea, 'data.json'), JSON.stringify({ schema: 1, points }, null, 2), 'utf8')

  const qs = [
    ['乌龙茶', '林舟喜欢喝什么？', [1]],
    ['出差', '林舟去杭州还是苏州出差？', [2, 3]],
    ['改口', '林舟去杭州还是苏州出差，最后定的是哪个？', [3]],
    ['妹妹', '林舟的妹妹叫什么，什么时候高考？', [5]],
    ['读书笔记', '阿岚答应帮林舟做什么？', [4]],
    ['最怕', '林舟最怕什么？', [8]],
    ['多跳', '林舟的妹妹高考那年，阿岚答应帮林舟做什么？', [4, 5]],
    ['旧证据回写', '旧证据回写那条是什么？', [7]],
    ['两说', '那次搬家是周一还是周二？', [9, 10]],
    ['旧版本', '林舟最后决定去哪发展？', [12]],
    ['早先', '林舟早先打算去哪发展？', [11]],
  ]
  let twoAp = ''
  for (const [name, q, tgt] of qs) {
    const r = await searchTool.execute({ query: q, sea: 'main', limit: 10 }, {})
    const log = String(r.log || '')
    const ids = [...log.matchAll(/· #(\d+)/g)].map((m) => Number(m[1]))
    assert.ok(tgt.every((t) => ids.includes(t)), `${name} 没翻到目标卡：${ids.join(',')}`)
    assert.ok(ids.every((id) => id >= 1 && id <= 12), `${name} 翻出了真库卡：${ids.join(',')}`)
    if (name === '两说') twoAp = r.ap
  }
  assert.equal(twoAp, 'two', '冲突对没走两说：' + twoAp)
  const absent = await searchTool.execute({ query: '林舟的猫叫什么？', sea: 'main', limit: 10 }, {})
  const absentIds = [...String(absent.log || '').matchAll(/· #(\d+)/g)].map((m) => Number(m[1]))
  assert.ok(absentIds.every((id) => id >= 1 && id <= 12), '拒答题翻出了真库卡')
  assert.equal(absent.ap, 'hold', '缺记忆的问法没落到 hold：' + absent.ap)
  const absent2 = await searchTool.execute({ query: '林舟的爸爸叫什么？', sea: 'main', limit: 10 }, {})
  assert.equal(absent2.ap, 'hold', '另一个缺记忆问法没 hold：' + absent2.ap)
  const absent3 = await searchTool.execute({ query: '阿岚的哥哥叫什么？', sea: 'main', limit: 10 }, {})
  assert.equal(absent3.ap, 'hold', '阿岚的哥哥题没 hold：' + absent3.ap)
  // 2026-12-28：问「旧证据能不能当原话」问的是证据档位本身，既有 evidence-meta 会直接答（ap=direct/evidence-meta），
  // 不端卡片；这题不该再按「翻到 #7」断言。目标卡 #7 的检索改由上一轮「旧证据回写」覆盖。
  const ev = await searchTool.execute({ query: '旧证据能不能当原话？', sea: 'main', limit: 10 }, {})
  const evLog = String(ev.log || '')
  const evIds = [...evLog.matchAll(/· #(\d+)/g)].map((m) => Number(m[1]))
  assert.equal(ev.ap, 'direct', '证据档位问句应走直接答法：' + ev.ap)
  assert.equal(ev.apWhy, 'evidence-meta', '证据档位问句应走 evidence-meta：' + ev.apWhy)
  assert.ok(evIds.every((id) => id >= 1 && id <= 12), '证据档位回答翻出了真库卡：' + evIds.join(','))
  assert.ok(/自审|非原话|不是.*原话/.test(evLog), '旧证据卡没标非原话：' + evLog.slice(0, 200))

  // 注入层也跑一遍：别人库里不能冒出真库名字，缺记忆不能硬塞别的卡。
  mountAutoInject({ on() {}, get() { return null } })
  const build = (q) => String(globalThis.__dshInjectBuild('stranger-test', q) || '')
  const inj = build('林舟喜欢喝什么？')
  assert.match(inj, /乌龙茶/, '注入里没有林舟的口味')
  assert.ok(!/苏苏侠|大肥鱼|肥建军|经十路|七套房/.test(inj), '注入里冒出了真库人物：' + inj.slice(0, 500))
  const injAbs = build('林舟的猫叫什么？')
  assert.ok(!/林舟的妹妹|妹妹林溪/.test(injAbs), '缺记忆的猫题把妹妹卡塞进注入了')
  assert.match(injAbs, /【答法·留空】/, '缺记忆的猫题注入里没有留空提示')
  const injEv = build('旧证据能不能当原话？')
  assert.ok(!/有原话/.test(injEv) || /旧证据|自审|非原话/.test(injEv), '旧证据在注入里被当有原话了')
  const injDad = build('林舟的爸爸叫什么？')
  assert.match(injDad, /【答法·留空】/, '爸爸题注入里没有留空提示')
  assert.ok(!/妹妹林溪|读书笔记/.test(injDad), '爸爸题把别的卡塞进注入了')
  const injMulti = build('林舟的妹妹高考那年，阿岚答应帮林舟做什么？')
  assert.match(injMulti, /读书笔记/, '多跳注入没带读书笔记')
  assert.match(injMulti, /林溪|妹妹/, '多跳注入没带妹妹高考')
  const injChange = build('林舟去杭州还是苏州出差，最后定的是哪个？')
  assert.match(injChange, /苏州/, '改口注入没带苏州')
  const injTwo = build('那次搬家是周一还是周二？')
  assert.match(injTwo, /两种说法/, '两说注入没带两种说法提示')
  assert.match(injTwo, /周一/, '两说注入没带周一')
  assert.match(injTwo, /周二/, '两说注入没带周二')
  const injVer = build('林舟最后决定去哪发展？')
  assert.match(injVer, /上海/, '旧版本注入没带新说法上海')
  assert.ok(!/苏苏侠|大肥鱼|肥建军|经十路|七套房/.test(injVer), '旧版本注入里冒出了真库人物')
  const injOld = build('林舟早先打算去哪发展？')
  assert.match(injOld, /北京/, '早先题注入没带旧说法北京')
  const injAbs3 = build('阿岚的哥哥叫什么？')
  assert.match(injAbs3, /【答法·留空】/, '阿岚的哥哥题注入没留空')
  assert.ok(!/林舟的妹妹|北京|上海/.test(injAbs3), '阿岚的哥哥题把无关卡塞进注入了')
  assert.ok(!/苏苏侠|大肥鱼|肥建军|经十路|七套房/.test(injDad + injMulti + injChange), '注入里冒出了真库人物')
  console.log(JSON.stringify({ ok: true, questions: qs.length, absentTop: absentIds.slice(0, 3), ap: absent.ap, ap2: absent2.ap, ap3: absent3.ap, evAp: ev.ap, twoAp, verAp: injVer.length ? 'checked' : '', injOldLen: injOld.length, injLen: inj.length, injAbsLen: injAbs.length, cards: 12 }))
}

if (process.env.STRANGER_CHILD === '1') {
  await child()
} else {
  const home = mkdtempSync(join(tmpdir(), 'stranger-sea-'))
  const env = { ...process.env, STRANGER_CHILD: '1', USERPROFILE: home, HOME: home }
  const r = spawnSync(process.execPath, [self], { env, encoding: 'utf8', stdio: 'inherit' })
  rmSync(home, { recursive: true, force: true })
  if (r.status !== 0) process.exit(r.status || 1)
  console.log('PASS 陌生用户沙箱：11/11 目标问（改口/多跳/旧证据/两说/旧版本/早先）翻到、无真库串入；猫/爸爸/哥哥都 hold；注入带上两说/多跳/改口/新旧版本')
}
