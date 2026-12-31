/** 证据档位问句：问的是「旧证据/原话/证据覆盖」本身，不是某条旧事。
 *  2026-12-27：Q297「把旧证据 who=memory 当成他的原话，会错在哪」以前会去捞一张
 *  毫不相干的 #1025；改成按当前库现算一份证据体检回答，不端无关卡片。 */
import { rawTrustOf } from './raw-trust.js'

export function isEvidenceMetaQuery(query) {
  const q = String(query || '')
  return /(旧证据|who\s*=\s*memory|who\s*是\s*memory|二手转写|摘要.{0,4}未绑|没绑原话|旧记录).{0,32}(会错|错在|区别|算不算|能当|当成|当原话|可信|准不准|覆盖|多少条|统计|体检)|(当原话|当成原话|算原话).{0,20}(会错|错在|区别|能当|可信)|(证据|原话).{0,8}(覆盖|多少条|统计|体检)/.test(q)
}

export function evidenceMetaReply(query, data, rawOf) {
  if (!isEvidenceMetaQuery(query)) return ''
  const pts = (data && Array.isArray(data.points) ? data.points : []).filter((p) => p && !p.dead && !p.archived)
  const high = { active: 0, user: 0, other: 0, missing: 0, none: 0 }
  let withRef = 0, user = 0, other = 0, missing = 0, noRef = 0
  for (const p of pts) {
    const imp = Number(p.imp) >= 0.7
    if (imp) high.active++
    const ref = (p.evidenceRef && p.evidenceRef.file ? p.evidenceRef
      : (Array.isArray(p.evidenceRefs) ? p.evidenceRefs.find((x) => x && x.file) : null))
    if (!ref) {
      noRef++; if (imp) high.none++
      continue
    }
    withRef++
    let raw = null
    try { raw = typeof rawOf === 'function' ? rawOf(ref) : null } catch {}
    if (!raw) {
      missing++; if (imp) high.missing++ // 指针失效：不算原话，也别冒充旧证据
      continue
    }
    if (rawTrustOf(raw) === 'user') {
      user++; if (imp) high.user++
    } else {
      other++; if (imp) high.other++
    }
  }
  const tail = []
  if (missing) tail.push('指针读不到 ' + missing + ' 条')
  const hTail = ['你原话 ' + high.user, '旧证据/二手 ' + high.other]
  if (high.missing) hTail.push('指针读不到 ' + high.missing)
  hTail.push('没绑 ' + high.none)
  return '你问的是证据档位本身，不是某一条旧事。\n'
    + '先说结论：旧证据（who=memory）是我当时从对话里转写、总结的二手记录，**不是你的原话**；把它当成原话，等于把我的转述冒充成你说过的话——追细节、追口气、追“我到底怎么说”的时候会露底。摘要没绑原话的，连“当时说过”都只能当线索。\n'
    + '按当前库现算：活卡 ' + pts.length + ' 条；有证据指针 ' + withRef + ' 条（你原话 ' + user + '、旧证据/二手 ' + other + (missing ? '、' + tail.join('、') : '') + '）；没绑原话 ' + noRef + ' 条。\n'
    + '高重要（≥0.7）' + high.active + ' 条：' + hTail.join('、') + '。\n'
    + '用法照旧：有原话的可当证据；〔旧证据·非原话〕和〔摘要·未绑原话〕只能当线索，硬事实要软说；〔旧记录〕规矩照守，但别当“他刚说的”。'
}
