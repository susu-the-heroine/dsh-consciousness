/** 旧状态替换渲染层：旧卡只留指针，不把旧值喂给模型；问“当时/如果没”时才展开。 */
const HIST_QUERY = /当时|以前|原来|那会儿|当初|旧说法|旧口径|改口前|曾经|如果没|没把.{0,16}记下来|哪句在前|哪句先|先后|排序/
// 2026-12-27 QA P1-3：问“怎么叫他/称呼”时别把旧真名/旧文端出来；问署名/真名/作者行才展开。
const ADDRESS_QUERY = /怎么叫|怎么称呼|如何称呼|叫他|喊他|称呼他|叫他什么/
const SHOW_OLD_QUERY = /署名|作者行|真名|原名|全名|落款|叫什么名/
export const NAME_MASK_TITLE = '旧名/旧称呼（已遮）'
export const NAME_MASK_TEXT = '〔旧名/旧称呼已遮：问对外署名/真名/作者行再核〕'

/** 2026-12-27 QA P1-3 护栏：nameSensitive 卡在“怎么叫他/称呼”类问句下遮旧名；问署名/真名/作者行照常展开。 */
export function isNameMasked(p, query) {
  if (!p || p.nameSensitive !== true) return false
  const q = String(query || '')
  return ADDRESS_QUERY.test(q) && !SHOW_OLD_QUERY.test(q)
}

export function isHistoricalQuery(query) {
  return HIST_QUERY.test(String(query || ''))
}

/** 旧卡带 supersededBy，且问句不是问当时/反事实 → 返回新卡 id；否则 0。 */
export function oldValueSuppressedBy(p, query) {
  const by = Number(p && p.supersededBy)
  if (!Number.isFinite(by) || by <= 0) return 0
  if (isHistoricalQuery(query)) return 0
  return by
}

/**
 * 2026-12-27 圆桌 P0 #5：旧值不整卡藏。
 * 旧实现只回一句“旧说法不展开”，连 born/旧值/标题都丢了——H14d 的 A04/A06/B03/T03
 * 明明拿到了卡，却被渲染层藏成占位（3/3 superseded 全中）。
 * 现在把旧值 + born 摆出来，但明确标“旧/已接替”；当前态仍以新卡为准。
 */
export function oldValuePlaceholder(by, p, query) {
  const head = '〔旧值·已由 #' + Number(by) + ' 接替，仅作历史，不是现在'
  let tail = '；问当时再展开〕'
  const q = String(query || '')
  const hideOld = ADDRESS_QUERY.test(q) && !SHOW_OLD_QUERY.test(q)
  if (p && typeof p === 'object') {
    const t = String(p.title || '').replace(/\s+/g, ' ').trim()
    const x = String(p.text || '').replace(/\s+/g, ' ').trim()
    let born = ''
    try {
      const ms = Number(p.born) || 0
      if (ms > 0) {
        const d = new Date(ms)
        const z = (n) => String(n).padStart(2, '0')
        born = '；born ' + z(d.getMonth() + 1) + '-' + z(d.getDate()) + ' ' + z(d.getHours()) + ':' + z(d.getMinutes())
          + (p.bornEstimated ? '（估）' : '')
      }
    } catch {}
    if (hideOld) {
      tail = '；旧称呼/旧名不在这里展开，问对外署名/真名/作者行再核' + born + '〕'
      return head + tail
    }
    const oldTxt = (t + (x && x !== t ? '｜' + x : '')).slice(0, 110)
    if (oldTxt) tail = '：' + oldTxt + born + '；问当时/现在/为什么更正再核〕'
  }
  return head + tail
}

export function oldValueTitle(by) {
  return '旧说法（已由 #' + Number(by) + ' 接替）'
}
