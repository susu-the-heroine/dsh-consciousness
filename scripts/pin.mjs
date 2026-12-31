#!/usr/bin/env node
/**
 * T-P2-06 · 钉住（pins）运维脚本：列 / 到期 / 加 / 续 / 拔。
 * 只改 pins 文件（原子写）；不改 data.json；不碰 live 卡。
 *
 * 用法（沙箱/运维）：
 *   node scripts/pin.mjs --sea=main --list
 *   node scripts/pin.mjs --sea=main --due
 *   node scripts/pin.mjs --sea=main --add --id=4 --why="碰线就伤人，他明令不许劝" --review-in=90
 *   node scripts/pin.mjs --sea=main --add --id=123 --why="..." --review-at=2027-03-31
 *   node scripts/pin.mjs --sea=main --remove --id=4
 *   可选：--root=<CONSCIOUSNESS_HOME> --pins-file=<直接指定 pins 文件> --data=<卡片库，只读>
 * 约定：第 16 条直接拒（PIN_LIMIT）；必须 why + reviewAt；只钉规矩/身份/承诺/边界；高情绪事件默认不钉。
 */
import { readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  addPin, removePin, readPinsFile, writePinsFile, pinSummary, pinsReviewDue, legacyPins, pinReviewLine,
} from '../lib/pins.js'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const args = Object.fromEntries(process.argv.slice(2).map((a) => {
  const m = a.match(/^--([^=]+)=(.*)$/)
  return m ? [m[1], m[2]] : [a.replace(/^--/, ''), true]
}))
const sea = String(args.sea || 'main')
const opts = {}
if (args.root) opts.root = resolve(String(args.root))
if (args['pins-file']) opts.pinsFile = resolve(String(args['pins-file']))
const loc = args['pins-file'] ? { pinsFile: resolve(String(args['pins-file'])) } : (args.root ? { sea, root: resolve(String(args.root)) } : sea)

function cardFor(id) {
  try {
    const root = args.root ? resolve(String(args.root)) : join(process.env.CONSCIOUSNESS_HOME || join(process.env.USERPROFILE || process.env.HOME || '', '.dsh', 'consciousness'))
    const p = args.data ? resolve(String(args.data)) : (sea === 'main' ? join(root, 'seas', 'main', 'data.json') : join(root, 'seas', sea, 'data.json'))
    const d = JSON.parse(readFileSync(p, 'utf8'))
    return { card: (d.points || []).find((x) => Number(x.id) === Number(id)) || null, file: p }
  } catch { return { card: null, file: '' } }
}

function main() {
  const cur = readPinsFile(loc)
  const out = { ok: true, action: '', file: cur.file, sea }
  if (args.add) {
    const id = Number(args.id)
    const { card, file } = cardFor(id)
    const r = addPin(cur.pins, {
      id, why: args.why, reviewAt: args['review-at'], reviewInDays: args['review-in'], until: args.until, card,
    })
    if (!r.ok) { console.log(JSON.stringify({ ...out, ok: false, action: 'add', code: r.code, error: r.error, count: cur.pins.length, limit: 15, cardFile: file }, null, 1)); process.exitCode = 1; return }
    const w = writePinsFile(loc, r.pins)
    out.action = r.updated ? 'renew' : 'add'
    Object.assign(out, { written: w.ok, updated: r.updated, id, why: r.pin.why, reviewAt: r.pin.reviewAt, pinReview: new Date(r.pin.reviewAt).toISOString().slice(0, 10), count: r.pins.length, limit: 15, cardFound: !!card, file: w.file || cur.file })
    console.log(JSON.stringify(out, null, 1)); return
  }
  if (args.remove) {
    const r = removePin(cur.pins, args.id)
    if (!r.ok) { console.log(JSON.stringify({ ...out, ok: false, action: 'remove', error: '没有这条 pin：#' + args.id }, null, 1)); process.exitCode = 1; return }
    const w = writePinsFile(loc, r.pins)
    console.log(JSON.stringify({ ...out, action: 'remove', removed: r.removed, id: Number(args.id), written: w.ok, count: r.pins.length }, null, 1)); return
  }
  if (args.due || args.list) {
    const sum = pinSummary(cur.pins)
    const row = {
      ...out, action: args.due ? 'due' : 'list', count: sum.count, limit: sum.limit, full: sum.full,
      due: pinsReviewDue(cur.pins), dueN: sum.dueN, legacy: legacyPins(cur.pins), legacyN: sum.legacyN,
      line: pinReviewLine(cur.pins, { now: Date.now() }),
      pins: sum.rows.map((p) => ({ id: p.id, why: p.why, reviewAt: p.reviewAt, reviewDate: p.reviewAt ? new Date(p.reviewAt).toISOString().slice(0, 10) : null, legacy: p.legacy, until: p.until })),
    }
    console.log(JSON.stringify(row, null, 1)); return
  }
  console.log(JSON.stringify({ usage: 'node scripts/pin.mjs --sea=main --list|--due|--add --id=N --why=... --review-in=90|--review-at=YYYY-MM-DD|--remove --id=N', limit: 15 }, null, 1))
}
main()
