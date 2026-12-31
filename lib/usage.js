/**
 * 记忆用法标签
 * ============
 * 进上下文前，给每条记忆贴一句「这条该怎么用」：
 *   旧说法 / 有冲突 / 规矩 / 约定 / 偏好 / 当时情绪 / 原话证据 / 摘要 / 未说完。
 *
 * 只做判断和贴标签，不改正文、不改字段、不新增页面。
 * 原则：标签宁可少说，不能把摘要说成原话、把旧说法说成现在。
 */

const hasQuote = (p) => !!(p && p.evidenceRef && p.evidenceRef.file)

/**
 * 证据指针指向的 raw 行是谁写的：
 *   'user'    = 真人原话（可打「有原话」）
 *   'missing' = 指针在但 raw 没读到
 *   'memory' / 'me' / ... = 旧证据或她的话，不是用户原话
 * 没传时按「不明」处理，宁可说成旧证据，也不冒充原话。
 */
function quoteKind(has, opts) {
  if (!has) return 'none'
  const who = opts && opts.evidenceWho
  if (who === 'user') return 'user'
  if (who === 'missing') return 'missing'
  return 'other'
}

function doubtSuffix(p) {
  const c = Number(p && p.confidence)
  return Number.isFinite(c) && c > 0 && c < 0.5 ? '·存疑' : ''
}

function withDoubt(base, p) {
  const d = doubtSuffix(p)
  return d ? base.slice(0, -1) + d + '〕' : base
}

function usageBaseOf(p, opts) {
  if (!p || typeof p !== 'object') return { key: 'none', tag: '', why: '' }
  const cats = Array.isArray(p.category) ? p.category.map((x) => String(x)) : []
  const kind = String(p.kind || '')
  const qk = quoteKind(hasQuote(p), opts)
  // 2026-12-27：无用户原话的规矩/设定，不能再和「本人钉住的」混成一个口气；
  // 仍旧是规矩/设定，但标明是旧记录，别让模型把它当成刚核实过的指令。
  const _old = qk === 'user' ? '' : '·旧记录'

  // 归属优先于“raw 里是不是 user”：转贴/别的 AI/材料/助手整理/文件即使贴在他的消息里，
  // 也不能算“你说的”。回填 E01（路演邀约）和以后的主模型转贴卡走这里。
  const _sc = String(p.sourceClass || '')
  if (/^(external_event|relay|other_ai|assistant_report|material|file)$/i.test(_sc)) {
    const _tag = _sc === 'external_event' ? '〔外部事件·非原话〕'
      : _sc === 'other_ai' ? '〔外部建议·非原话〕'
      : _sc === 'assistant_report' ? '〔助手整理·非原话〕'
      : _sc === 'material' ? '〔材料·非原话〕'
      : _sc === 'file' ? '〔文件·非原话〕'
      : '〔转贴·非原话〕'
    return { key: 'external', tag: _tag, why: '来源是 ' + _sc + '，不是本人原话' }
  }
  // H225（R-P1-10）：认识层不是原话、不是事实——一律标「我推的」，写清是推出来的
  if (kind === 'insight') {
    const _st = String(p.status || 'proposed')
    return { key: 'insight', tag: _st === 'retired' ? '〔认识·已收回〕' : '〔认识·我推的·非原话〕', why: '沉淀出来的认识（' + _st + '），不是用户原话' }
  }

  if (p.validUntil || p.supersededBy) {
    return { key: 'stale', tag: '〔旧说法·别当现在〕', why: '已有新事实接替' }
  }
  if (Array.isArray(p.conflictWith) && p.conflictWith.length) {
    // H406（R-P0-02）：来源/结论更正但旧数字仍真（#970）——标「来源更正」，不要笼统说“打架”
    const _cw = p.conflictWith.map((x) => String((x && x.why) || '')).join(' ')
    if (p.partialStaleBy || /来源|更正|数字仍真|结论更正/.test(_cw)) {
      return { key: 'conflict', tag: withDoubt('〔来源更正·数字仍真〕', p), why: '来源/结论被更正，原数字仍成立' }
    }
    return { key: 'conflict', tag: '〔有冲突·别当定论〕', why: '和别的记忆在打架' }
  }
  if (p.rule === true || kind === 'taboo') {
    return { key: 'rule', tag: withDoubt('〔规矩·必须守' + _old + '〕', p), why: '规矩/禁区' + (_old ? '（旧记录未绑原话）' : '') }
  }
  if (kind === 'promise' || p.promiseStatus || p.promiseWhat) {
    const st = String(p.promiseStatus || (p.open === false ? 'done' : 'open'))
    if (st === 'done') return { key: 'promise', tag: '〔约定·已兑现〕', why: '约定已兑现' }
    if (st === 'forget') return { key: 'promise', tag: '〔约定·已作罢〕', why: '约定已作罢' }
    return { key: 'promise', tag: '〔约定·还没兑现〕', why: '约定还欠着' }
  }
  if (p.open === true) {
    // H202（T-P0-06）：旧 open 不再冒充"可反问"——只有真有缺槽（loop/gaps/missingAsk）才可反问；裸 open 只作线索。
    const _askable = !!(p.loop || p.missingAsk || (Array.isArray(p.gaps) && p.gaps.length))
    return { key: 'open', tag: _askable ? '〔还没说清·可反问〕' : '〔还没说清·只作线索〕', why: _askable ? '有缺槽/loop，才可反问' : '只标了没完、没有缺槽 → 别当可反问' }
  }
  if (kind === 'self') return { key: 'self', tag: '〔自述·可参考〕', why: '她自己的自述' }
  if (kind === 'setting' || kind === 'profile') {
    return { key: 'setting', tag: withDoubt('〔设定·一直有效' + _old + '〕', p), why: '设定型记忆' + (_old ? '（旧记录未绑原话）' : '') }
  }
  if (kind === 'feeling' || cats.includes('情绪')) {
    return { key: 'emotion', tag: '〔当时情绪·只作背景〕', why: '当时的感受，不是现在的事实' }
  }
  if (cats.includes('偏好')) {
    return { key: 'preference', tag: withDoubt('〔偏好·可参考〕', p), why: '可参考的偏好' }
  }
  if (p.factKey) {
    return qk === 'user'
      ? { key: 'factKey', tag: withDoubt('〔定下的·有原话〕', p), why: '带事实键，且挂到原话' }
      : qk === 'other'
        ? { key: 'factKey', tag: withDoubt('〔定下的·旧证据·非原话〕', p), why: '带事实键，但挂的是旧证据（不是用户原话）' }
        : qk === 'missing'
          ? { key: 'factKey', tag: withDoubt('〔定下的·旧证据·没读到〕', p), why: '带事实键，证据指针在但没读到原话行' }
          : { key: 'factKey', tag: withDoubt('〔定下的·摘要〕', p), why: '带事实键，但只有摘要' }
  }
  if (qk === 'user') {
    return { key: 'factQuote', tag: withDoubt('〔事实·有原话〕', p), why: '挂到 raw 里的原话' }
  }
  if (qk === 'other') {
    return { key: 'factOldEvidence', tag: withDoubt('〔摘要·旧证据·非原话〕', p), why: '有证据指针，但 raw 行不是你的原话（旧记忆回写/她的话）' }
  }
  if (qk === 'missing') {
    return { key: 'factOldEvidenceMissing', tag: withDoubt('〔摘要·旧证据·没读到〕', p), why: '证据指针在，但 raw 里没读到' }
  }
  return { key: 'summary', tag: withDoubt('〔摘要·未绑原话〕', p), why: '只有记忆正文，没绑到原话' }
}

// H209（R-P0-10）：读侧按来源打标——自动抽的卡在标签尾巴标「·自动抽」，导入的标「·导入」，和主模型卡分得开。
export function usageOf(p, opts) {
  const r = usageBaseOf(p, opts)
  try {
    if (p && r && r.tag) {
      const w = String(p.writer || '')
      if (w === 'auto-extract' && !r.tag.includes('自动抽')) {
        return { ...r, tag: r.tag.replace(/〕$/, '·自动抽〕'), why: (r.why || '') + '；自动抽取', auto: true }
      }
      if (w === 'import' && !r.tag.includes('导入')) {
        return { ...r, tag: r.tag.replace(/〕$/, '·导入〕'), why: (r.why || '') + '；导入', imported: true }
      }
    }
  } catch {}
  return r
}

export function usageTag(p, opts) {
  const base = usageOf(p, opts).tag
  if (p && p.needsReview && base && !base.includes('待复核')) {
    return base.slice(0, -1) + '·待复核〕'
  }
  return base
}
