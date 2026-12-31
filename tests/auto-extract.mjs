#!/usr/bin/env node
/**
 * 自动写第二层：主模型漏写时，独立问一次模型，只从用户原话抽候选，再走 memory_add。
 */
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { parseCandidates, extractMemories, isAutomatedMessage, shouldAutoExtractText, nearDupOf, threadDupOf, groundQuote } from '../lib/autoextract.js'

const self = fileURLToPath(import.meta.url)

const fakeLlm = (text, capture) => ({
  stream(opts) {
    if (capture) capture.opts = opts
    return (async function* () {
      yield { type: 'text-delta', text }
      yield { type: 'finish', reason: { kind: 'stop' } }
    })()
  },
})

async function unit() {
  assert.equal(parseCandidates('not json').length, 0)
  const good = parseCandidates('```json\n[{"title":"晨跑","text":"他决定以后每天六点起床跑步。","kind":"fact","category":["偏好"],"imp":0.8,"alias":"他几点起床"}]\n```')
  assert.equal(good.length, 1)
  assert.equal(good[0].kind, 'fact')
  assert.equal(good[0].category[0], '偏好')
  const two = parseCandidates(JSON.stringify([
    { title: 'a', text: '第一件事发生了', kind: 'banana', category: ['乱写'], imp: 5 },
    { title: 'b', text: '第二件事发生了', kind: 'feeling', category: ['情绪'], imp: 0.6 },
    { title: 'c', text: '第三件事发生了', kind: 'fact' },
  ]), 2)
  assert.equal(two.length, 2)
  assert.equal(two[0].kind, 'fact', '非法 kind 应退回 fact')
  assert.deepEqual(two[0].category, [], '非法 category 应丢掉')
  assert.equal(two[0].imp, 0.95, 'imp 应被夹到范围')
  // 模型回对象 / 单条对象 / 英文 kind 也能接
  const asObj = parseCandidates('{"memories":[{"title":"决定","text":"他决定下周去北京。","kind":"decision","category":["决定"]}]}')
  assert.equal(asObj.length, 1, '{"memories":[...]} 没解析')
  assert.equal(asObj[0].kind, 'fact')
  assert.equal(asObj[0].category[0], '决定')
  const single = parseCandidates('{"title":"单条","text":"他今天特别开心。","kind":"emotion"}')
  assert.equal(single.length, 1, '单条对象没解析')
  assert.equal(single[0].kind, 'feeling')
  assert.equal(isAutomatedMessage('<goal_complete>'), true)
  assert.equal(shouldAutoExtractText('我真怕不投我'), true, '短情绪句被长度门槛挡了')
  assert.equal(shouldAutoExtractText('还是得自动才好'), true, '短偏好句被长度门槛挡了')
  assert.equal(shouldAutoExtractText('手动太麻烦'), true, '短态度句被长度门槛挡了')
  assert.equal(shouldAutoExtractText('好'), false)
  // 2026-12-26：候选 quote/hedge；quote 必须逐字来自原话，编的引文清掉。
  const q1 = parseCandidates('[{"title":"换城市","text":"他可能想换城市住。","kind":"fact","quote":"可能想换个城市住","hedge":true}]')
  assert.equal(q1[0].quote, '可能想换个城市住')
  assert.equal(q1[0].hedge, true)
  assert.equal(groundQuote('可能想换个城市住', '他说可能想换个城市住。'), '可能想换个城市住')
  assert.equal(groundQuote('他决定明天就搬走', '他说可能想换个城市住。'), '', '编的引文没清掉')
  assert.equal(groundQuote('可能想换个城市住。', '他说：可能想换个城市住！'), '可能想换个城市住。', '标点和空白不该挡 quote')
  assert.equal(shouldAutoExtractText('密码是 abcd1234'), false, '含密码还去抽')
  // 2026-12-26：短偏好改写去重——「还是得自动才好」应命中 #1005；新事实不误伤；人名泛词不算
  const dupPref = nearDupOf(
    { title: '还是得自动才好', text: '2026-12-26，苏苏侠谈自动写时说「还是得自动才好」，明确偏好自动化、不愿靠手动。', category: ['偏好'] },
    [
      { id: 1005, title: '自动化是硬要求：手动太麻烦，他不会用', text: '12-26：他说还是自动化最好；手动太麻烦，反正他不会用。', cat: ['偏好'] },
      { id: 116, title: '我的“终极极限”', text: '苏苏侠不愿骗人，苏苏侠说了算。', cat: ['关系'] },
    ],
  )
  assert.equal(dupPref && dupPref.id, 1005, '短偏好改写没命中 #1005')
  const fresh = nearDupOf(
    { title: '旧自行车送给了小林', text: '2026-12-26，他把楼下那辆旧自行车送给了小林。', category: ['事件'] },
    [
      { id: 1005, title: '自动化是硬要求', text: '他说还是自动化最好；手动太麻烦。', cat: ['偏好'] },
      { id: 1048, title: '别的事', text: '他今天心情不错。', cat: ['情绪'] },
    ],
  )
  assert.equal(fresh, null, '新事实被近重闸误伤')
  // 2026-12-26 live 误挡：长卡词多，短事实撞几个常见二元组就被当成重复；
  // #956（258 字）挡掉「抖音主页留QQ但评论区不能宣传」，#155（767 字）挡掉「用户认定自己的项目不算开源」。
  // 现在只比 ≤200 字的短卡，且「共享 2」还要求标题也撞上；长卡不再参与近重闸。
  const longOther = {
    id: 956,
    title: '80/80 踩的是输入痕迹，难的那题谁都没过',
    text: '2026-12-09 深夜，两套题都是她的回复对苏苏侠手打；抖音主页和评论区都不能写联系方式，能写也不写。'.padEnd(240, '这是长卡里的其它内容。'),
    cat: ['工作', '事实'],
  }
  const longRelease = {
    id: 155,
    title: '识海 0.3.0 发布与推广这一晚（2026-11-08）',
    text: '2026-11-08 晚上把识海 0.3.0 推出去，开源项目、代码公开、只允许非商业使用，一路踩坑。'.padEnd(600, '这是长卡里的其它内容。'),
    cat: ['工作', '事实'],
  }
  const qqDup = nearDupOf(
    { title: '抖音主页留QQ但评论区不能宣传', text: '苏苏侠的主页有 QQ，但抖音不允许宣传，所以评论区不能写 QQ 号。', category: ['工作'] },
    [longOther, longRelease],
  )
  assert.equal(qqDup, null, '长卡把「抖音主页留QQ」误判成重复')
  const ossDup = nearDupOf(
    { title: '用户认定自己的项目不算开源', text: '苏苏侠认为自己的项目不算开源，代码公开但只允许非商业使用。', category: ['工作', '事实'] },
    [longOther, longRelease],
  )
  assert.equal(ossDup, null, '长卡把「项目不算开源」误判成重复')
  const shortNoTitle = nearDupOf(
    { title: '抖音主页留QQ但评论区不能宣传', text: '苏苏侠的主页有 QQ，但抖音不允许宣传，所以评论区不能写 QQ 号。', category: ['工作'] },
    [{ id: 900, title: '另一件事', text: '他说不能写太长，能写就写。', cat: ['工作'] }],
  )
  assert.equal(shortNoTitle, null, '短卡只共享 2 个词、标题也不沾，不该算近重')
  // 真库短卡上仍会误命中：qq 候选撞 #254「识海宣传三处已发」（评论/宣传），
  // oss 候选撞 #478「点开源还是私有」（开源/公开）；各只有 2 个实词共享，不能算同一件事。
  const shortPromo = { id: 254, title: '识海宣传三处已发，我每小时盯一次', text: '识海宣传三处已发，评论里有人问，我每小时盯一次宣传数据。', cat: ['工作'] }
  const shortPrivate = { id: 478, title: '点开源还是私有', text: '点开源还是私有，公开讲清楚，开源和私有各有利弊。', cat: ['工作', '事实'] }
  assert.equal(
    nearDupOf({ title: '抖音主页留QQ但评论区不能宣传', text: '苏苏侠的主页有 QQ，但抖音不允许宣传，所以评论区不能写 QQ 号。', category: ['工作'] }, [shortPromo]),
    null,
    '共享 2 个实词 + 一个标题实词不算近重（#254 类）',
  )
  assert.equal(
    nearDupOf({ title: '用户认定自己的项目不算开源', text: '苏苏侠认为自己的项目不算开源，代码公开但只允许非商业使用。', category: ['工作', '事实'] }, [shortPrivate]),
    null,
    '共享 2 个实词 + 一个标题实词不算近重（#478 类）',
  )
  // 2026-12-26 live：#982 旧条款（15%/5%/80%）挡住新条款（10%+5%/85%）。
  // 数字变了是更新，不是近重；同一套数字仍要挡。
  const oldTerms = {
    id: 982,
    title: '融资条款口径：100 万 / 15%，期权池 5%，创始人 80%',
    text: '2026-12-16，苏苏侠确认融资条款：100 万、15% 以内能接受；期权池 5%、创始人 80%。',
    cat: ['事实'],
  }
  const newTerms = nearDupOf(
    { title: '融资条款定为10%股权+5%期权池', text: '苏苏侠确认本轮融资：出让约 10% 股权 + 5% 期权池，投后创始人 85%、投后估值约 1000 万。', category: ['事实', '决定'] },
    [oldTerms],
  )
  assert.equal(newTerms, null, '条款数字改了却被旧卡当近重挡掉')
  const upHits = []
  nearDupOf(
    { title: '融资条款定为10%股权+5%期权池', text: '苏苏侠确认本轮融资：出让约 10% 股权 + 5% 期权池，投后创始人 85%、投后估值约 1000 万。', category: ['事实', '决定'] },
    [oldTerms], { updates: upHits },
  )
  assert.equal(upHits.length, 1, '数字更新没记下被取代的旧卡')
  assert.equal(upHits[0].id, 982)
  const sameTerms = nearDupOf(
    { title: '融资条款定为15%股权+5%期权池', text: '苏苏侠确认融资：15% 以内、期权池 5%、创始人 80%。', category: ['事实'] },
    [oldTerms],
  )
  assert.equal(sameTerms && sameTerms.id, 982, '同一套条款数字仍应判近重')
  // 同段去重从「进模型前整轮跳过」改成「抽完候选逐条比」：
  // 同段长卡 #1004（三条线先不动）挡重复的「三条线没顶级」，但不挡同段新事实。
  const dirCard = {
    id: 1004,
    title: '方向：商业化先放放，先搞东西；三条线先不动，回识海；挖深不是拓展',
    text: '12-26 下午方向定调：商业化先放放、先搞东西；三条线先不动；回识海，去研究顶级记忆插件的代码/逻辑/生态。',
    cat: ['工作'],
  }
  const threadDup1 = threadDupOf(
    { title: '三条线没顶级', text: '苏苏侠觉得现在三条线都谈不上顶级。', category: ['工作'] },
    [dirCard],
  )
  assert.equal(threadDup1 && threadDup1.id, 1004, '同段重复候选没被拦住')
  const threadNew = threadDupOf(
    { title: '旧自行车送给小林', text: '苏苏侠把楼下旧自行车送给小林了。', category: ['事件'] },
    [dirCard],
  )
  assert.equal(threadNew, null, '同段新事实被旧卡误挡')

  const cap = {}
  const out = await extractMemories({
    llm: fakeLlm('[{"title":"晨跑","text":"他决定以后每天六点起床跑步。","kind":"fact","category":["偏好"]}]', cap),
    selection: { provider: 'fake', model: 'fake' },
    userText: '我决定以后每天六点起床跑步。',
    reply: '好，我记着。',
  })
  assert.equal(out.length, 1)
  assert.match(cap.opts.messages[0].content[0].text, /我决定以后每天六点起床跑步/)
  assert.match(cap.opts.messages[0].content[0].text, /只输出 JSON/)
  assert.equal(cap.opts.provider, 'fake')
  const none = await extractMemories({
    llm: fakeLlm('[]'),
    selection: { provider: 'fake', model: 'fake' },
    userText: '我决定以后每天六点起床跑步。',
    reply: '好。',
  })
  assert.equal(none.length, 0)
  // 第一次空输出，第二次给有效数组：应补问一次
  let retryCalls = 0
  const retryLlm = {
    stream() {
      retryCalls++
      const text = retryCalls === 1 ? '' : '[{"title":"补问","text":"他决定以后每天六点起床跑步。","kind":"fact"}]'
      return (async function* () {
        if (text) yield { type: 'text-delta', text }
        yield { type: 'finish', reason: { kind: 'stop' } }
      })()
    },
  }
  const retried = await extractMemories({
    llm: retryLlm, selection: { provider: 'fake', model: 'fake' },
    userText: '我决定以后每天六点起床跑步。', reply: '好。',
  })
  assert.equal(retryCalls, 2, '空输出没补问')
  assert.equal(retried.length, 1, '补问后没解析出来')
  // H206（R-P0-08）：调用参数、失败原因码、msgId/ref/userHash
  {
    const { AUDIT_FILE } = await import('../lib/paths.js')
    const audits = (kind) => {
      try {
        return readFileSync(AUDIT_FILE, 'utf8').split(/\r?\n/).filter(Boolean).map((l) => { try { return JSON.parse(l) } catch { return null } }).filter((x) => x && x.k === kind)
      } catch { return [] }
    }
    const one = (msgId) => audits('auto-extract').filter((x) => x.msgId === msgId).pop()
    const finishLlm = (reason) => ({
      stream() {
        return (async function* () {
          yield { type: 'text-delta', text: '半截' }
          yield { type: 'finish', reason: { kind: reason } }
        })()
      },
    })
    const errLlm = finishLlm('error')
    const rErr = await extractMemories({ llm: errLlm, selection: { provider: 'fake', model: 'fake' }, userText: '我决定以后每天六点起床跑步。', reply: '好。', msgId: 'm-finish-error', ref: '2026-12-30.jsonl:9' })
    assert.equal(rErr.length, 0)
    const aErr = one('m-finish-error')
    assert.equal(aErr.reason, 'finish-error', 'finish=error 原因码不对：' + JSON.stringify(aErr))
    assert.equal(aErr.ok, false)
    assert.equal(aErr.attempts, 2, 'finish=error 应重试 1 次')
    assert.equal(aErr.ref, '2026-12-30.jsonl:9')
    assert.equal(aErr.userHash.length, 12, 'audit 缺 userHash')
    const mtLlm = finishLlm('max-tokens')
    const rMt = await extractMemories({ llm: mtLlm, selection: { provider: 'fake', model: 'fake' }, userText: '我决定以后每天六点起床跑步。', reply: '好。', msgId: 'm-finish-mt' })
    assert.equal(rMt.length, 0)
    assert.equal(one('m-finish-mt').reason, 'finish-max-tokens')
    assert.equal(one('m-finish-mt').attempts, 2, 'finish=max-tokens 应重试 1 次')
    const badLlm = fakeLlm('not json')
    const rBad = await extractMemories({ llm: badLlm, selection: { provider: 'fake', model: 'fake' }, userText: '我决定以后每天六点起床跑步。', reply: '好。', msgId: 'm-parse' })
    assert.equal(rBad.length, 0)
    assert.equal(one('m-parse').reason, 'parse-fail')
    assert.equal(one('m-parse').attempts, 2)
    const emptyLlm = fakeLlm('')
    const rEmpty = await extractMemories({ llm: emptyLlm, selection: { provider: 'fake', model: 'fake' }, userText: '我决定以后每天六点起床跑步。', reply: '好。', msgId: 'm-empty' })
    assert.equal(rEmpty.length, 0)
    assert.equal(one('m-empty').reason, 'empty')
    assert.equal(one('m-empty').attempts, 2)
    const hangLlm = { stream() { return { [Symbol.asyncIterator]() { return { next: () => new Promise(() => {}) } } } } }
    const rTo = await extractMemories({ llm: hangLlm, selection: { provider: 'fake', model: 'fake' }, userText: '我决定以后每天六点起床跑步。', reply: '好。', msgId: 'm-timeout', timeoutMs: 60 })
    assert.equal(rTo.length, 0)
    assert.equal(one('m-timeout').reason, 'timeout', '超时原因码不对：' + JSON.stringify(one('m-timeout')))
    assert.equal(one('m-timeout').attempts, 1, '超时不该再重试')
    const rNoSel = await extractMemories({ llm: fakeLlm('[]'), selection: null, userText: '我决定以后每天六点起床跑步。', reply: '好。', msgId: 'm-nosel' })
    assert.equal(rNoSel.length, 0)
    assert.equal(one('m-nosel').reason, 'no-selection')
    const rEmptyList = await extractMemories({ llm: fakeLlm('[]'), selection: { provider: 'fake', model: 'fake' }, userText: '我决定以后每天六点起床跑步。', reply: '好。', msgId: 'm-emptylist' })
    assert.equal(rEmptyList.length, 0)
    assert.equal(one('m-emptylist').reason, 'empty-list')
    assert.equal(one('m-emptylist').attempts, 1, '合法 [] 不该重试')
    assert.equal(one('m-emptylist').ok, true)
    // 调用参数：reasoningEffort 显式 low、maxTokens 900、timeout 默认 25s（由 cap 看前一次成功调用）
    const cap2 = {}
    await extractMemories({ llm: fakeLlm('[{"title":"晨跑","text":"他决定以后每天六点起床跑步。","kind":"fact"}]', cap2), selection: { provider: 'fake', model: 'fake' }, userText: '我决定以后每天六点起床跑步。', reply: '好。', msgId: 'm-ok', ref: '2026-12-30.jsonl:7' })
    assert.equal(cap2.opts.reasoningEffort, 'low', '没显式传 reasoningEffort=low')
    assert.equal(cap2.opts.maxTokens, 900)
    const aOk = one('m-ok')
    assert.equal(aOk.reason, 'ok')
    assert.equal(aOk.ok, true)
    assert.equal(aOk.msgId, 'm-ok')
    assert.equal(aOk.ref, '2026-12-30.jsonl:7')
    assert.equal(aOk.userHash.length, 12)
  }
  assert.equal(isAutomatedMessage('<goal_round>\nObjective: "把识海做成..."'), true)
  assert.equal(isAutomatedMessage('<system-reminder>...'), true)
  assert.equal(isAutomatedMessage('[SCHEDULE REMINDER BATCH] This is a scheduled message...'), true)
  assert.equal(isAutomatedMessage('Agent delete sent a message: 研究完成'), true)
  assert.equal(isAutomatedMessage('background job pwsh-123 finished'), true)
  assert.equal(isAutomatedMessage('Current runtime context. This snapshot supersedes earlier runtime-context snapshots.'), true)
  assert.equal(isAutomatedMessage('Updated instructions from: AGENTS.md'), true)
  assert.equal(isAutomatedMessage('The available skill catalog changed. This complete catalog replaces...'), true)
  assert.equal(isAutomatedMessage('我决定以后每天六点起床跑步。'), false)
  console.log('PASS 自动提取单测：解析围栏 JSON/限 2 条/非法 kind 回退/空结果/提示词带原话')
}

async function child() {
  const { readSea } = await import('../lib/store.js')
  const { runAutoExtract, writeCandidates } = await import('../lib/autoextract.js')
  const { rememberUserRawRef } = await import('../lib/rawref.js')
  const json = '[{"title":"晨跑","text":"他决定以后每天六点起床跑步。","kind":"fact","category":["偏好"],"imp":0.8,"alias":"他几点起床"}]'
  const ctx = {
    get(name) {
      if (name === 'llm') return fakeLlm(json)
      if (name === 'agentDefaultModel') return { currentSelection: () => ({ provider: 'fake', model: 'fake' }) }
      return null
    },
  }
  const agent = { session: { header: { id: 'sid-ae' } } }
  rememberUserRawRef('sid-ae', { file: '2026-12-26.jsonl', line: 5, quote: '我决定以后每天六点起床跑步。' }, 'main')
  const r = await runAutoExtract({
    ctx, agent, sid: 'sid-ae', sea: 'main',
    userText: '我决定以后每天六点起床跑步。', reply: '好，我记着。',
  })
  assert.ok(r.written >= 1, '自动提取没写进去：' + JSON.stringify(r))
  const d = readSea('main')
  const wrotePt = (d.points || []).find((p) => String(p.text || '').includes('每天六点起床跑步'))
  assert.ok(wrotePt, '库里没找到自动写的那条')
  assert.equal(Number(wrotePt.evidenceRef && wrotePt.evidenceRef.line), 5, '自动写没挂当轮原话指针')
  assert.equal(Number(wrotePt.confidence), 0.65, '自动提取默认置信应 0.65')
  // H396（R-P0-03）：自动写的无日期经过/决定要落 gaps，反问闭环才有输入（旧版这里恒 0）
  assert.ok(Array.isArray(wrotePt.gaps) && wrotePt.gaps.some((g) => g && g.slot === 'when'), '自动写缺槽没落盘：' + JSON.stringify(wrotePt.gaps))
  // 2026-12-26：同段新事实不该再被 thread-covered 整轮跳过（旧实现会）。
  const json2 = '[{"title":"旧自行车送给小林","text":"2026-12-26，苏苏侠把楼下旧自行车送给小林了。","kind":"fact","category":["事件"],"quote":"我决定把楼下那辆旧自行车送给小林了。"}]'
  const ctx2 = {
    get(name) {
      if (name === 'llm') return fakeLlm(json2)
      if (name === 'agentDefaultModel') return { currentSelection: () => ({ provider: 'fake', model: 'fake' }) }
      return null
    },
  }
  rememberUserRawRef('sid-ae', { file: '2026-12-26.jsonl', line: 6, quote: '我决定把楼下那辆旧自行车送给小林了。' }, 'main')
  const r2 = await runAutoExtract({
    ctx: ctx2, agent, sid: 'sid-ae', sea: 'main',
    userText: '我决定把楼下那辆旧自行车送给小林了。', reply: '好。',
  })
  assert.ok(r2.written >= 1, '同段新事实被 thread-covered 挡了：' + JSON.stringify(r2))
  const oldBikePt = (readSea('main').points || []).find((p) => /旧自行车送给小林/.test(String(p.title || '')))
  assert.ok(oldBikePt, '同段新事实卡不在')
  assert.equal(String(oldBikePt.evidenceRef && oldBikePt.evidenceRef.quote), '我决定把楼下那辆旧自行车送给小林了。', '候选 quote 没进证据指针')
  // hedge=true：置信度降一档到 0.55。
  const hedged = await writeCandidates(
    [{ title: '可能想换城市', text: '苏苏侠说可能想换个城市住。', kind: 'fact', category: ['偏好'], hedge: true }],
    { agent, sea: 'main', evidenceRef: { file: '2026-12-26.jsonl', line: 10, quote: '可能想换个城市住' } },
  )
  assert.ok(hedged[0] && hedged[0].ok, 'hedge 候选没写进去')
  const hedgePt = (readSea('main').points || []).find((p) => /可能想换城市/.test(String(p.title || '')))
  assert.equal(Number(hedgePt && hedgePt.confidence), 0.55, 'hedge 候选没降置信')
  // 同段条款数字更新：旧条款先落卡，新条款 10%+5%/85% 不能被 #982 类旧卡或同段去重挡掉。
  const oldTermsJson = '[{"title":"融资条款定为15%股权+5%期权池","text":"苏苏侠确认融资：100 万、15% 以内、期权池 5%、创始人 80%。","kind":"fact","category":["事实"]}]'
  const newTermsJson = '[{"title":"融资条款定为10%股权+5%期权池","text":"苏苏侠确认融资：100 万、10% 股权 + 5% 期权池，投后创始人 85%、投后估值约 1000 万。","kind":"fact","category":["事实","决定"]}]'
  const mkCtx = (json) => ({
    get(name) {
      if (name === 'llm') return fakeLlm(json)
      if (name === 'agentDefaultModel') return { currentSelection: () => ({ provider: 'fake', model: 'fake' }) }
      return null
    },
  })
  // H256：融资数字属 finance 敏感类别，默认不自动记；这里用户明说“记一下”，按授权放行，继续测同段/旧卡去重
  rememberUserRawRef('sid-ae', { file: '2026-12-26.jsonl', line: 7, quote: '记一下，融资条款就按 100 万、15% 以内、期权池 5%、创始人 80% 来。' }, 'main')
  const r3 = await runAutoExtract({
    ctx: mkCtx(oldTermsJson), agent, sid: 'sid-ae', sea: 'main',
    userText: '记一下，融资条款就按 100 万、15% 以内、期权池 5%、创始人 80% 来。', reply: '好。',
  })
  assert.ok(r3.written >= 1, '旧条款没落卡：' + JSON.stringify(r3))
  rememberUserRawRef('sid-ae', { file: '2026-12-26.jsonl', line: 8, quote: '记一下，融资条款定稿：10% 股权 + 5% 期权池，投后创始人 85%，估值约 1000 万。' }, 'main')
  const r4 = await runAutoExtract({
    ctx: mkCtx(newTermsJson), agent, sid: 'sid-ae', sea: 'main',
    userText: '记一下，融资条款定稿：10% 股权 + 5% 期权池，投后创始人 85%，估值约 1000 万。', reply: '好。',
  })
  assert.ok(r4.written >= 1, '条款数字更新被旧卡/同段去重挡了：' + JSON.stringify(r4))
  const d4 = readSea('main')
  const pts4 = d4.points || []
  const oldTermPt = pts4.find((p) => /融资/.test(String(p.title || '')) && /15%/.test(String(p.title || '')))
  assert.ok(oldTermPt, '旧条款卡不在库里')
  assert.ok((oldTermPt.notes || []).some((n) => /作废|新口径/.test(String(n && n.text || ''))), '旧条款卡没被自动批作废')
  assert.ok(r4.superseded && r4.superseded.length >= 1, '新条款落卡后没做旧卡批注')
  // N02：带签名链接的决定——决定要落卡，AccessKey/Signature/Expires 不能进提示词，也不能进卡。
  const signedCap = {}
  const signedJson = '[{"title":"加导入导出记忆功能","text":"苏苏侠决定加一个能读取 DS 或其他 AI 导出记忆的功能，通用，不只他的账号。","kind":"fact","category":["决定"]}]'
  const signedCtx = {
    get(name) {
      if (name === 'llm') return fakeLlm(signedJson, signedCap)
      if (name === 'agentDefaultModel') return { currentSelection: () => ({ provider: 'fake', model: 'fake' }) }
      return null
    },
  }
  const signedText = '加一个能读取ds或者其它ai导出记忆的功能 比如 https://x.example/a?Expires=1&AccessKeyId=abc&Signature=xyz'
  const r5 = await runAutoExtract({
    ctx: signedCtx, agent, sid: 'sid-ae', sea: 'main', userText: signedText, reply: '好，记这个功能。',
    evidenceRef: { file: '2026-12-26.jsonl', line: 9, quote: '加一个能读取ds' },
  })
  assert.ok(r5.written >= 1, '签名链接后的决定没落卡：' + JSON.stringify(r5))
  const promptText = JSON.stringify(signedCap.opts || {})
  assert.ok(!/AccessKeyId|Signature|Expires/.test(promptText), '签名参数进了提示词')
  assert.ok(promptText.includes('加一个能读取ds'), '决定没进提示词')
  const signedPt = (readSea('main').points || []).find((p) => /导入导出记忆功能/.test(String(p.title || '')))
  assert.ok(signedPt, 'N02 决定卡没写进库')
  assert.ok(!/AccessKeyId|Signature|Expires/.test(String(signedPt.text || '')), '签名参数写进了卡')
  const dup = await runAutoExtract({
    ctx, agent, sid: 'sid-ae', sea: 'main',
    userText: '我决定以后每天六点起床跑步。', reply: '好，我记着。',
  })
  assert.equal(dup.skipped, 'dup')
  let called = 0
  const autoCtx = {
    get(name) {
      if (name === 'llm') return { stream() { called++; return (async function* () { yield { type: 'text-delta', text: '[]' } })() } }
      if (name === 'agentDefaultModel') return { currentSelection: () => ({ provider: 'fake', model: 'fake' }) }
      return null
    },
  }
  const auto = await runAutoExtract({
    ctx: autoCtx, agent, sid: 'sid-auto-goal', sea: 'main',
    userText: '<goal_round>\nObjective: "把识海做成..."', reply: '继续。',
  })
  assert.equal(auto.skipped, 'automated')
  assert.equal(called, 0, '自动消息还去调了模型')
  const secret = await runAutoExtract({
    ctx: autoCtx, agent, sid: 'sid-auto-secret', sea: 'main',
    userText: '密码是 abcd1234，我决定以后每天跑步。', reply: '好。',
  })
  assert.equal(secret.skipped, 'secret')
  assert.equal(called, 0, '含密码的消息还去调了模型')
  console.log(JSON.stringify({ ok: true, written: r.written }))
}

function parent() {
  const home = mkdtempSync(join(tmpdir(), 'shihai-autoextract-'))
  try {
    const u = spawnSync(process.execPath, [self, '--unit'], {
      env: { ...process.env, SHIHAI_AUTOEXTRACT_UNIT: '1', USERPROFILE: home, HOME: home, C2_NO_REFUSAL_LOG: '1' },
      encoding: 'utf8', timeout: 60000,
    })
    if (u.status !== 0) throw new Error('单测子进程失败：' + (u.stderr || u.stdout || '').slice(0, 1600))
    const e = spawnSync(process.execPath, [self], {
      env: { ...process.env, SHIHAI_AUTOEXTRACT_CHILD: '1', USERPROFILE: home, HOME: home, C2_NO_REFUSAL_LOG: '1' },
      encoding: 'utf8', timeout: 120000,
    })
    if (e.status !== 0) throw new Error('端到端失败：' + (e.stderr || e.stdout || '').slice(0, 2000))
    const last = (e.stdout || '').trim().split(/\r?\n/).filter(Boolean).pop()
    assert.equal(JSON.parse(last).ok, true)
    console.log('PASS 自动提取端到端：假 LLM → 解析 → memory_add 入账 → 同轮不重复跑')
  } finally {
    rmSync(home, { recursive: true, force: true })
  }
}

try {
  if (process.env.SHIHAI_AUTOEXTRACT_UNIT === '1') await unit()
  else if (process.env.SHIHAI_AUTOEXTRACT_CHILD === '1') await child()
  else parent()
} catch (e) {
  console.error('FAIL ' + (e && e.stack ? e.stack : e))
  process.exitCode = 1
}
