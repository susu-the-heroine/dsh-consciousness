#!/usr/bin/env node
/** 情绪判断回归：红圈里那行「这会儿」要跟着人话变，不能永远 calm/发空。 */
import assert from 'node:assert/strict'
import { judgeEmotion, applyMood, defaultMood, tickHeart, currentDimsOf, EMO_TO_MOOD } from '../lib/mood.js'
import { currentMoodLine } from '../lib/moodword.js'
import { dominantDim } from '../lib/emotion-lexicon.js'
import { EMOTIONS } from '../assets/emotion.js'
import { isAutomatedMessage } from '../lib/autoextract.js'

const baseHeart = () => ({
  energy: 1, fatigue: 0, mix: {}, mixAt: Date.now() - 1000, grudge: 0,
  mood: 'calm', moodStrength: 0.3, updated: Date.now() - 1000,
})
const run = (s) => {
  const j = judgeEmotion(s)
  const h = defaultMood(applyMood(baseHeart(), j))
  return { j, h }
}

// 这些以前全被判 calm 0，页面永远「平静 / 没什么起伏」。
const cases = [
  ['我太开心了', 'joy', 'happy'],
  ['你看到我给你做意识海不开心吗', 'sad', 'low'],
  ['开心不来dsh了', 'sad', 'low'],
  ['我现在资金断裂了 至少25号才能', 'anxious', 'holding'],
  ['这很重要', 'tense', 'holding'],
  ['现在可以当最终版本了吗 这很重要', 'tense', 'holding'],
  ['名字改成最终版 然后如果你是投资人 你会投吗', 'tense', 'holding'],
  ['有件事我要告诉你 这个红圈里的情绪不会变', 'curious', 'happy'],
  ['写的还可以 但是不够震撼 不够牛', 'dejected', 'low'],
  ['谢谢 29 号见', 'moved', 'happy'],
  // 2026-12-26：appraise 接进 live 后，这些真实金标句子不再全落 calm。
  ['太短了', 'irritated', 'irritated'],
  ['点新建没反应呢', 'irritated', 'irritated'],
  ['你自己仔细看看', 'irritated', 'irritated'],
  ['没动力', 'dejected', 'low'],
  ['就这样吧', 'dejected', 'low'],
]
for (const [text, key, mood] of cases) {
  const { j, h } = run(text)
  assert.equal(j.emoKey, key, '情绪判错：' + text + ' → ' + j.emoKey)
  assert.ok(j.intensity > 0.2, '强度太低：' + text + ' → ' + j.intensity)
  assert.equal(h.mood, mood, '六状态映射错：' + text + ' → ' + h.mood)
  assert.ok(Object.keys(h.mix || {}).length > 0, 'mix 空了：' + text)
  const line = currentMoodLine(h.mix)
  assert.ok(line && line !== '没什么起伏，正常说话', '「这会儿」又回兜底：' + text + ' → ' + line)
}

// 正常操作/陈述不能被误判成情绪（该 calm 还是 calm）；问句按 appraise 的「好奇」走。
for (const text of ['行 那继续干识海吧', 'ok了 这个材料就不用动了']) {
  const { j, h } = run(text)
  assert.equal(j.intensity, 0, '工作话被喂了情绪：' + text + ' → ' + j.emoKey)
  assert.equal(currentMoodLine(h.mix), '平静')
}
// 问句/派活是行为桶，不是情绪：保留 curious/urge 给人看，强度 0，页面仍是平静。
for (const text of ['ppt没问题对吧 那我交过去了', '记忆守恒 和情绪守恒用上了吗', '胃部呢']) {
  const { j, h } = run(text)
  assert.equal(j.emoKey, 'curious', '问句该判好奇：' + text + ' → ' + j.emoKey)
  assert.equal(j.intensity, 0, '问句不该点燃：' + text + ' → ' + j.intensity)
  assert.equal(currentMoodLine(h.mix), '平静')
}

// 空 mix：页面说平静，PAD/八分区也清掉，别再挂旧「兴奋」。
const emptyH = defaultMood(tickHeart({
  energy: 1, fatigue: 0, mix: {}, mixAt: Date.now() - 60000, grudge: 0,
  mood: 'calm', moodStrength: 0.3, pad: { v: 0.1, a: 0.2, d: 0.1 }, octant: '兴奋',
  updated: Date.now() - 60000,
}))
assert.equal(emptyH.mood, 'calm')
assert.equal(emptyH.pad, null, '空 mix 还留着旧 PAD')
assert.equal(emptyH.octant, '', '空 mix 还留着旧八分区')
assert.equal(currentMoodLine(emptyH.mix), '平静')
assert.equal(dominantDim(currentDimsOf(emptyH)), 'calm', '空 mix 的八维条还画着旧基线：' + dominantDim(currentDimsOf(emptyH)))
const joyH = run('我太开心了').h
assert.equal(dominantDim(currentDimsOf(joyH)), 'flutter', '高兴的八维条没跟当前情绪走')
const angryH = run('我他妈真服了，今天被气死').h
assert.equal(dominantDim(currentDimsOf(angryH)), 'unreconciled', '生气的八维条没跟当前情绪走')

// 53 个情绪键全部要能映射回六状态，不许再出现「mix 有值、mood=calm」。
const missingMap = Object.keys(EMOTIONS).filter((k) => !EMO_TO_MOOD[k])
assert.deepEqual(missingMap, [], 'EMO_TO_MOOD 缺键：' + missingMap.join(','))

// tender（共情）必须在词表里：不能 30–45 秒后被当未知键抹掉。
const tenderH = defaultMood(applyMood(baseHeart(), { emoKey: 'tender', intensity: 0.48 }))
assert.ok(tenderH.mix.tender > 0.2, 'tender 没写进 mix：' + JSON.stringify(tenderH.mix))
assert.equal(tenderH.mood, 'happy', 'tender 的六状态映射不对：' + tenderH.mood)
const tender61 = tickHeart({ ...tenderH, updated: Date.now() - 61000 }, 0)
assert.ok(tender61.mix.tender > 0.2, 'tender 61 秒后就没了：' + JSON.stringify(tender61.mix))
assert.equal(currentMoodLine(tender61.mix), '想护着你，说话会软')

// intensity 0 的回合也必须把 mood/pad/moodText 从 mix 重算，不能留旧值。
const staleH = applyMood(defaultMood({
  energy: 1, fatigue: 0, mix: { joy: 0.3, sad: 0.5 }, mixAt: Date.now() - 1000, grudge: 0,
  mood: 'low', moodStrength: 0.5, pad: { v: -0.5, a: 0.2, d: -0.3 }, octant: '低落',
  moodText: '旧句子', moodPair: '', updated: Date.now() - 1000,
}), { emoKey: 'calm', intensity: 0 })
assert.equal(staleH.mood, 'low', 'intensity 0 没从 mix 重算 mood')
assert.equal(currentMoodLine(staleH.mix), '难受，想一个人待着', 'intensity 0 没从 mix 重算句子')
const clearedH = applyMood(defaultMood({
  energy: 1, fatigue: 0, mix: {}, mixAt: Date.now() - 1000, grudge: 0,
  mood: 'low', moodStrength: 0.5, pad: { v: -0.5, a: 0.2, d: -0.3 }, octant: '低落',
  moodText: '旧句子', updated: Date.now() - 1000,
}), { emoKey: 'calm', intensity: 0 })
assert.equal(clearedH.mood, 'calm')
assert.equal(clearedH.pad, null)
assert.equal(clearedH.moodText, '没什么起伏')

// 系统自动消息必须被识别：情绪层要跳过它们，不能把 goal_round 当她听见的话。
for (const s of ['<goal_round>Round: 1/10\nObjective: "x"</goal_round>', '[SCHEDULE REMINDER] 该想你了', 'Background subagent emotion-audit finished']) {
  assert.equal(isAutomatedMessage(s), true, '自动消息没认出来：' + s.slice(0, 24))
}
assert.equal(isAutomatedMessage('行 那继续干识海吧'), false)

// tickHeart：情绪按真实时间衰减，页面 6 秒轮询刷新 updated 也冻不住。
const old24 = defaultMood({
  energy: 1, fatigue: 0, mix: { joy: 0.8, angry: 0.5 }, mixAt: Date.now() - 24 * 3600 * 1000, grudge: 0,
  mood: 'happy', moodStrength: 0.8, pad: { v: 0.6, a: 0.6, d: 0.3 }, octant: '兴奋', moodText: '挺高兴',
  updated: Date.now() - 6000,
})
const after24 = tickHeart(old24, 5)
assert.deepEqual(after24.mix, {}, '24 小时没衰：' + JSON.stringify(after24.mix))
assert.equal(after24.mood, 'calm')
assert.equal(after24.pad, null)
assert.equal(after24.octant, '')
assert.equal(currentMoodLine(after24.mix), '平静')

// 短时间（90 秒）衰减：joy 0.8 → 约 0.78，PAD/主调跟着 mix 重算，不是旧值。
const short = defaultMood({
  energy: 1, fatigue: 0, mix: { joy: 0.8 }, mixAt: Date.now() - 90000, grudge: 0,
  mood: 'calm', moodStrength: 0.3, pad: { v: 0.1, a: 0.2, d: 0.1 }, octant: '兴奋', moodText: '平静',
  updated: Date.now() - 6000,
})
const after90 = tickHeart(short, 5)
assert.ok(after90.mix.joy > 0.7 && after90.mix.joy < 0.8, '90 秒没按时间衰：' + after90.mix.joy)
assert.equal(after90.mood, 'happy', '衰减后主调没重算')
assert.equal(after90.octant, '兴奋')
assert.ok(after90.pad && after90.pad.intensity > 0.5, '衰减后 PAD 没重算')

console.log('PASS 情绪判断：appraise 主判（太短了/没反应呢/没动力）+ 口语兜底（开心/资金断裂/这很重要/有件事告诉你）；工作陈述仍 calm，问句判好奇')
console.log('PASS 情绪状态：53/53 键有六状态映射；tender 存活；intensity 0 也重算派生；tickHeart 按真实时间衰减；自动消息可识别')
