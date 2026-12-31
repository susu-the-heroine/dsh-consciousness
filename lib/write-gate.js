// 写入闸：这句话值不值得记。
//
// 训练数据全是公开语料（`pub/write_gate.json` 那版）：
//   正 = 微博里带第一人称、讲具体事的句子 5942 条
//   负 = 微博通稿/广告/通知体 2441 条
// 留出 1676 条准确率 89.5%（该记的认成该记 93.2%、通稿认成通稿 80.6%）。
//
// **标签是规则造的，不是人工标注**——所以这个数只说明「模型学会了那条规则」，
// 不等于它真懂什么叫值得记。别当金标准用。
//
// 分越大越值得记，0 是分界。
//
// 2026-12-04：实现搬去 `lib/linear-head.js`（和 human-score 共用一份），这里只留名字和两个词。
import { makeHead } from './linear-head.js'

const H = makeHead('write_gate.json', '写入闸', 'keep', 'skip')

export const getHead = H.getHead
export const isAvailable = H.isAvailable
export const scoreVec = H.scoreVec
export const score = H.score

/** 判这条值不值得记。threshold 默认 0，低于它算「不值得」。 */
export const verdict = H.verdict
