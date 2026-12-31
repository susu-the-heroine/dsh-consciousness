// 人话打分器：判一段字像不像人写的，还是报告体。
//
// 训练数据全是公开语料（微博口语 6000 条当正、技术文档 3000 条当负），
// 留出 1800 条准确率 97.2%，人话召回 99.2%、报告体召回 93.3%。
// 一条他的话都没进训练。
//
// 分越大越像人话，0 是分界。实测他的记忆库均值 -0.22，微博口语均值 +3.24。
//
// 2026-12-04：实现搬去 `lib/linear-head.js`（和 write-gate 共用一份），这里只留名字和两个词。
import { makeHead } from './linear-head.js'

const H = makeHead('human_score.json', '人话分', 'human', 'report')

export const getHead = H.getHead
export const isAvailable = H.isAvailable
export const scoreVec = H.scoreVec
export const score = H.score

/** 判它是不是报告体。threshold 默认 0，低于它算报告体。 */
export const verdict = H.verdict
