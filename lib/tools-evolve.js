/**
 * memory_annotate —— 给旧记忆批一句"现在看是另一回事"
 * ==================================================
 *
 * 为什么要有（2026-11-14，读了 A-MEM 之后）：记忆不该只越攒越多，
 * 新事进来会改变旧事的意思。但**不改原文**——只改两处：
 *
 *   一、别名（别人会怎么问它）：以后换个说法也问得到
 *   二、一条批注：带日期，一句人话，像书页边的笔记
 *
 * 正文一个字不碰。旧的批注也不删，一层层往上长。
 * 这样"原来的话"永远在，新的理解在旁边。
 */
import { readSea, writeSea, lockSea, unlockSea } from './store-js.js'
import { dbBroken, BROKEN_DB_HINT } from './broken-db.js'
import { clearNeedsReview } from './review.js'
import { resolveToolSea } from './tools.js'

function text(v) {
  return [{ type: 'text', text: String(v == null ? '' : v) }]
}

export const annotateTool = {
  name: 'memory_annotate',
  description:
    '给一条旧记忆补两样东西：一句批注（现在看这件事更清楚了什么），以及可选的别名更新。'
    + '不改正文。用在：新发生的事让旧的那条意思变了——别新写一条，来这儿批一句。'
    + '已复核但结论不变：带 reviewed:true，只清“待复核”牌，不动置信度和正文。',
  parameters: {
    type: 'object',
    properties: {
      id: { type: 'number', description: '要批注的记忆编号' },
      note: {
        type: 'string',
        // 2026-12-04：这里原写「不超过 60 字」，可代码拦的是 120——按代码改准，别让模型猜。
        description: '一句人话，不超过 120 字（越短越好）。第一人称，别写成总结或报告。',
      },
      alias: {
        type: 'string',
        description: '可选。原来那句问法盖不住了，换成什么问法（别人口语里会怎么问）',
      },
      sea: { type: 'string', description: '哪个识海，不填就按当前窗口绑定的海（没绑过就是 main）' },
      reviewed: { type: 'boolean', description: '已复核、维持原样，只清 needsReview 牌；可只带 id+reviewed（note 可省）' },
    },
    required: ['id'],
    additionalProperties: false,
  },
  output: {
    schema: {
      type: 'object',
      properties: { ok: { type: 'boolean' }, log: { type: 'string' } },
    },
    render: (_a, v) => text(v && v.log),
  },
  async execute(args, exec) {
    const id = Number(args && args.id)
    const note = String((args && args.note) || '').trim()
    const alias = String((args && args.alias) || '').trim()
    const reviewed = args && args.reviewed === true
    const sea = resolveToolSea(args, exec)
    if (!Number.isFinite(id) || id <= 0) return { ok: false, log: '得给我记忆编号。' }
    if (!note && !reviewed) return { ok: false, log: '批注不能是空的；只清“待复核”就带 reviewed:true。' }
    if (note.length > 120) return { ok: false, log: '批注太长了，压到 120 字以内。' }

    const lock = lockSea(sea)
    if (!lock.ok) return { ok: false, log: '拿不到锁：' + String(lock.err || '') }
    // 2026-12-04 审计（真 bug）：这个 try 里有三条**提前返回**（没有这个海 / 这个编号不存在 / 这条已经沉底了），
    // 三条都没放锁——用户手滑给个不存在的编号，整片海就被自己的锁堵住 60 秒。
    // 实测：annotate(99) 之后锁文件还在，紧接着 confirm(1) 回「这个识海正在被别的窗口写」。
    // 改成 finally 统一放锁（下面那两处手动 unlock 保留也无害，unlockSea 幂等）。
    let _released = false
    const _release = () => { if (_released) return; _released = true; try { unlockSea(lock) } catch {} }
    try {
      const data = readSea(sea)
      if (!data || !Array.isArray(data.points)) {
    if (dbBroken(sea)) return { ok: false, log: BROKEN_DB_HINT }
    return { ok: false, log: '没有这个海。' }
  }
      const p = data.points.find((x) => Number(x.id) === id)
      if (!p) return { ok: false, log: '这个编号不存在。' }
      if (p.dead) return { ok: false, log: '这条已经沉底了，批注没意义。' }
      // 2026-12-28 全修：批注写闸（不改正文、只追加批注/别名；落 ledger；每海）。
      try {
        const { gateMemoryWrite } = await import('./fusion-writegate.js')
        const _g = gateMemoryWrite({
          op: 'memory-annotate', actor: 'model', sea, args: { id, note, alias, reviewed },
          receipt: { annotate: { id, note: !!note, alias: !!alias, reviewed: !!reviewed } }, evidenceRefs: [id],
        })
        if (!_g.ok) return { ok: false, log: '批注被守恒闸拦下：' + _g.code + '（' + String(_g.detail || '') + '）' }
      } catch {}

      const now = Date.now()
      const hadReview = !!(p.needsReview)
      // E2：批注不动旧文，只补时态缺省（旧卡没回填过 validFrom/recordedAt 时补上，已有不覆盖）。
      try {
        if (!(Number(p.validFrom) > 0) && (Number(p.born) > 0 || p.validFrom == null)) {
          if (Number(p.born) > 0) {
            p.validFrom = Number(p.born)
            if (p.bornEstimated) p.validFromEstimated = true
          }
        }
        if (!(Number(p.recordedAt) > 0)) {
          const _rec = Number(p.learnedAt) || Number(p.evidenceRef && p.evidenceRef.at) || 0
          if (_rec > 0) p.recordedAt = _rec
        }
      } catch {}
      if (reviewed) clearNeedsReview(p, now)
      if (note) {
      if (!Array.isArray(p.notes)) p.notes = []
      // 同一天同一条只留一条批注，别叠
      const today = new Date(now).toDateString()
      const dup = p.notes.find((x) => x && new Date(Number(x.t) || 0).toDateString() === today)
      if (dup) {
        dup.text = note
        dup.t = now
      } else {
        p.notes.push({ t: now, text: note })
        if (p.notes.length > 12) p.notes = p.notes.slice(-12)
      }
      }

      // 2026-12-04 审计：别名超过 60 字时原来是**悄悄丢掉**——日志里也不提，用户以为改了。
      let _aliasSkipped = ''
      if (alias) {
        if (alias.length <= 60) p.alias = alias
        else _aliasSkipped = '别名太长（' + alias.length + ' 字），没改，压到 60 字以内再来。'
      }
      p.evolvedAt = now

      // 2026-11-20：写海的回执原来不看——写不进去也照样回「旁边加了一句」。
      // 这正是这个插件反复栽的那类：失败当成功，用户以为记上了，其实没落盘。
      const w = writeSea(sea, data, lock)
      if (!w || w.ok === false) {
        _release()
        return { ok: false, log: '写不进去：' + String((w && w.err) || '写盘被拒') }
      }
      const d = new Date(now)
      const day = `${d.getMonth() + 1}月${d.getDate()}日`
      return {
        ok: true,
        log:
          (note ? `#${id} 旁边加了一句（${day}）：${note}\n` : '')
          + (reviewed ? `#${id} 已复核、维持原样${hadReview ? '，待复核牌已摘' : '（本来没挂牌）'}。\n` : '')
          + (alias && !_aliasSkipped ? `别名也改成：${alias}\n` : '')
          + (_aliasSkipped ? _aliasSkipped + '\n' : '')
          + '正文没动，原来的话还在。',
      }
    } catch (e) {
      _release()
      return { ok: false, log: '写不进去：' + String((e && e.message) || e).slice(0, 80) }
    } finally {
      _release()
    }
  },
}

export default annotateTool
