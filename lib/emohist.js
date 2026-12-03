/**
 * emohist.js —— 最近几轮的窗口。
 *
 * 为什么：判定要「最近 5 轮」，可注入那层只拿到当前这一句，
 * 拿不到上几句，也拿不到我自己上一句说过什么。
 *
 * 现在能自动拿到的只有他发的每一条（注入时顺手记一格）。
 * 我自己说过的话拿不到——DSH 的会话是 zstd 压缩的 jsonl，
 * Node 22 的 zlib 解不了。所以「我上一句」这一路先留空，
 * 结构路退回到用他自己的走势判断（从长句掉成两个字、连着三句都短）。
 *
 * 别把这里写成「猜」：拿不到就是拿不到，宁可少一路信号。
 */

import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { HOME } from './paths.js'

const FILE = join(HOME, '.dsh', 'consciousness-emohist.json')
const CAP = 12

function readAll() {
  try {
    const j = JSON.parse(readFileSync(FILE, 'utf8').replace(/^\uFEFF/, ''))
    return j && typeof j === 'object' ? j : {}
  } catch { return {} }
}

function writeAll(o) {
  try {
    if (!existsSync(dirname(FILE))) mkdirSync(dirname(FILE), { recursive: true })
    writeFileSync(FILE, JSON.stringify(o))
  } catch {}
}

/** 读某个会话的窗口（旧的在前） */
export function readWindow(sid = 'default') {
  const all = readAll()
  const arr = all[sid]
  return Array.isArray(arr) ? arr.slice(-CAP) : []
}

/** 记一格。who: 'him' | 'me' */
export function recordTurn(sid = 'default', who = 'him', text = '', at = Date.now()) {
  const t = String(text || '').slice(0, 200)
  if (!t) return
  const all = readAll()
  const arr = Array.isArray(all[sid]) ? all[sid] : []
  const last = arr[arr.length - 1]
  // 同一句连发就别重复记，免得「重复」被误判成情绪
  if (last && last.who === who && last.text === t) return
  arr.push({ who, text: t, at })
  all[sid] = arr.slice(-CAP)
  writeAll(all)
}

/** 他最近这几轮的长度走势，给结构路用 */
export function lengthTrend(sid = 'default') {
  const w = readWindow(sid).filter((x) => x.who === 'him')
  if (w.length < 2) return null
  const lens = w.map((x) => [...String(x.text)].length)
  return { lens, shrinking: lens[lens.length - 1] < lens[lens.length - 2] / 2 }
}

/**
 * 基线：这个人平时怎么说话。
 * 只看他自己发过的句子，算平均长度与脏话频率——用偏离度，不用绝对值。
 * 少于 6 句就不给基线：样本太小，宁可不判，别拿三句话当性格。
 */
export function baselineOf(sid = 'default') {
  const w = readWindow(sid).filter((x) => x.who === 'him')
  if (w.length < 6) return null
  const lens = w.map((x) => [...String(x.text)].length)
  const avgLen = lens.reduce((a, b) => a + b, 0) / lens.length
  const swear = w.filter((x) => /(他吗|他妈|操|傻逼|滚|闭嘴|妈的|艹)/.test(String(x.text))).length
  return { n: w.length, avgLen: Math.round(avgLen * 10) / 10, swearRate: Math.round((swear / w.length) * 100) / 100 }
}

/**
 * 事由路的事实：我答应了、到现在还没交的事。
 * 只读记忆库里的承诺条（kind=promise，promiseStatus=open），不看文字猜。
 * 返回 { open, overdue, items }
 */
export function openPromises(sea = 'main', now = Date.now()) {
  try {
    const p = join(HOME, '.dsh', 'consciousness-seas', sea, 'data.json')
    const j = JSON.parse(readFileSync(p, 'utf8').replace(/^\uFEFF/, ''))
    const pts = Array.isArray(j.points) ? j.points : []
    const items = pts.filter((x) => x && !x.dead && !x.merged_into && String(x.kind || '') === 'promise' && String(x.promiseStatus || 'open') !== 'done')
    const overdue = items.filter((x) => Number(x.promiseDue) > 0 && Number(x.promiseDue) < now)
    return { open: items.length, overdue: overdue.length, items: items.slice(0, 5).map((x) => ({ id: x.id, title: x.title, due: x.promiseDue || 0 })) }
  } catch { return { open: 0, overdue: 0, items: [] } }
}
