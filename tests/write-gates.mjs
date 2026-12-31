#!/usr/bin/env node
/** 归属/敏感闸：转贴、别的AI、材料、附件、循环、邀请、凭证、PII 不进自动提取；真人正常话不误杀。 */
import assert from 'node:assert/strict'
import { classifyUserMessage, assistantEchoCoverage, isAssistantEcho, attributionOf } from '../lib/writegate.js'
import { shouldAutoExtractText } from '../lib/autoextract.js'
import { stripSignedUrls, mask } from '../lib/privacy.js'

const cat = (s) => classifyUserMessage(s).kind

assert.equal(cat('You are repeating the exact same tool call with identical arguments. Carefully analyze...'), 'automated')
assert.equal(cat('Time sampled while preparing turn 1, step 2: 2026-12-26T16:00:00+08:00'), 'automated')
assert.equal(cat('是这个吗 Current working directory: C:\\x Current DSH file policy: danger-full-access sandbox:policy Current runtime context ' + '文件树 '.repeat(150)), 'host-context')
assert.equal(cat('夜雨北归客(北夜归客): 12-16 15:05:06\n好卡\n\n苏苏侠: 12-16 15:05:12\n有多卡'), 'relay')
assert.equal(cat('别的ai说我的演讲稿 ' + '建议 '.repeat(80)), 'other-ai')
assert.equal(cat('项目名称：识海\n项目所属领域：企业服务\n项目阶段：PMF\n办公城市：济南\n联系电话：13800000000\n' + '内容'.repeat(700)), 'material')
assert.equal(cat('@C:\\Users\\Administrator\\Downloads\\ds全破.md'), 'file')
assert.equal(cat('Need "No "phone".\n'.repeat(30)), 'loop')
assert.equal(cat('回这个@苏苏侠 苏总你好，路演邀约请查收，12 月 29 日 17:00-17:15，具体细则见图。'), 'external-event')
assert.equal(cat('别写进识海，这事不用记。'), 'optout')
// 2026-12-26 N02：签名 URL 剥参，决定留下；只带链接没有决定内容仍拒收。
const signedDecision = '加一个能读取ds或者其它ai导出记忆的功能 比如 https://x.example/a?Expires=1&AccessKeyId=abc&Signature=xyz'
assert.equal(cat(signedDecision), 'self')
assert.equal(cat('https://x.example/a?Expires=1&AccessKeyId=abc&Signature=xyz'), 'credential')
assert.equal(cat('密码是 abcd1234，链接 https://x.example/a?Signature=xyz'), 'credential')
assert.ok(!/AccessKeyId|Signature|Expires/.test(stripSignedUrls(signedDecision)), '签名参数没剥干净')
assert.ok(stripSignedUrls(signedDecision).includes('加一个能读取'), '决定被一起剥掉了')
assert.ok(!/AccessKeyId|Signature|Expires/.test(mask(signedDecision)), 'mask 没剥签名 URL')
// 2026-12-26：PII token 从 6 位加长到 12 位；同一个号稳定、不同号不撞。
const maskedPhone = mask('手机号 13800000000，备用 13900000000')
assert.match(maskedPhone, /<phone:[0-9a-f]{12}>/, 'PII token 没加长到 12 位')
assert.equal(mask('13800000000'), mask('13800000000'), '同一个号 token 不稳定')
assert.notEqual(mask('13800000000'), mask('13900000000'), '不同号撞了 token')
assert.equal(cat('注册好了 账号：abc@example.com 密码：abcd1234'), 'credential')
assert.equal(cat('我的邮箱是 abc@example.com，QQ 123456789'), 'pii')
assert.equal(cat('密码是 abcd1234'), 'credential')

// 正常真人：不能误杀
assert.equal(cat('我决定以后每天六点起床跑步。'), 'self')
assert.equal(cat('我真怕不投我'), 'self')
assert.equal(cat('我家里应该有一个特别老特别老的安卓。'), 'self')
assert.equal(cat('聊到豆包和通义千问，我觉得它们不稳定。'), 'self')
assert.equal(cat('你再审审材料，路演的事我晚点说。'), 'self')
assert.equal(shouldAutoExtractText('我决定以后每天六点起床跑步。'), true)
assert.equal(shouldAutoExtractText('我真怕不投我'), true)
assert.equal(shouldAutoExtractText('夜雨北归客(北夜归客): 12-16 15:05:06\n好卡'), false)
assert.equal(shouldAutoExtractText('@C:\\Users\\Administrator\\Downloads\\ds全破.md'), false)
// R-P1-13 续（2026-12-31）：别的 AI 建议开“外部建议轨”白名单——可进抽取，但只能落外部建议卡（E4/0.55），不写成他的事实。
// 转贴（N03）仍不进自动写；relay 仍 false。
assert.equal(shouldAutoExtractText('别的ai说我的演讲稿 ' + '建议 '.repeat(80)), true)
assert.equal(shouldAutoExtractText('夜雨北归客(北夜归客): 好卡，后台不清，整个手机都卡了'), false)
assert.equal(shouldAutoExtractText('密码是 abcd1234'), false)
assert.equal(shouldAutoExtractText(signedDecision), true, '签名 URL + 决定被整条挡了')
assert.equal(shouldAutoExtractText('https://x.example/a?Expires=1&AccessKeyId=abc&Signature=xyz'), false, '纯签名链接不该写')
// 2026-12-26：raw attribution 标签（本人/转贴/别的AI/材料）。
assert.equal(attributionOf('我决定以后每天六点起床跑步。'), 'self')
assert.equal(attributionOf('夜雨北归客(北夜归客): 12-16 15:05:06\n好卡'), 'relay')
assert.equal(attributionOf('别的ai说我的演讲稿 ' + '建议 '.repeat(80)), 'other-ai')
assert.equal(attributionOf('@C:\\Users\\Administrator\\Downloads\\ds全破.md'), 'file')

// 2026-12-26：把助手整段回复贴回来，不能当他的原话。≥600 字、5-gram 覆盖 ≥0.60 才拦。
const asst = Array.from({ length: 22 }, (_, i) => `第${i + 1}段，我把这件事拆成三步说清楚：先确认事实，再给出方案，最后说明边界。`).join('')
const own = Array.from({ length: 22 }, (_, i) => `我自己的记录${i + 1}：今天把院子里的旧木桌修好了，刷了两遍清漆，等明天干透再搬进屋里。`).join('')
const echo = asst.slice(0, 650)
assert.ok(echo.length >= 600, '回声样例不够长')
assert.ok(assistantEchoCoverage(echo, [asst]) >= 0.95, '整段复述的 5-gram 覆盖不该低')
assert.equal(isAssistantEcho(echo, [asst]), true)
assert.equal(classifyUserMessage(echo, { assistantTexts: [asst] }).kind, 'assistant', '贴回助手整段话被当成真人原话')
assert.equal(classifyUserMessage(own, { assistantTexts: [asst] }).kind, 'self', '自己写的长话被 5-gram 误杀')
assert.equal(isAssistantEcho(asst.slice(0, 500), [asst]), false, '不足 600 字不走 5-gram 闸')
assert.equal(classifyUserMessage(asst.slice(0, 500), { assistantTexts: [asst] }).kind, 'self')
console.log('PASS 归属/敏感闸：转贴/别的AI/材料/附件/循环/邀请/凭证/PII 拦下，真人正常话不误杀')
