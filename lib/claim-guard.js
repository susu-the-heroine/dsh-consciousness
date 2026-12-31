/**
 * H246（R-P1-14）· 自动写断言强度闸（CLAIM_GUARDS）
 * ================================================
 * 自动抽出来的话，最容易把「目标/口头/投了/谈了/草案」写成「已发生」。
 * 这里统一判：命中高危口径 → 不拒收，但强制 hedge（置信 0.55）+ 标 claimGuard/claimStrength；
 * 句子里已经有落地凭据（到账/已签/盖章/回执/交割/已收到…）时放行，不误伤真完成。
 *
 * 只给自动写与回填共用；人自己写（显式 memory_add）不改写、不降置信。
 */
const RULES = [
  // 钱到没到：要到钱/融资到/款到了 ≠ 到账
  { kind: 'money', strength: 'unconfirmed', re: /(要到钱|拿到钱|融到|融资到|钱到了|款到了|到账)/, ok: /(已到账|到账了|已收到|入账|回执)/ },
  // 投了 ≠ 已投资
  { kind: 'investment', strength: 'talked', re: /(投了|投资了|入股了|打款了|转了钱)/, ok: /(已投|到账|交割|签了|协议|回执)/ },
  // 谈了/见了 ≠ 已办
  { kind: 'talked', strength: 'talked', re: /(谈了|聊了|见了|对接了|约了|沟通了)/, ok: /(签了|定了|办完|落地|回执|成交)/ },
  // 目标/计划 ≠ 已发生
  { kind: 'goal', strength: 'planned', re: /(目标|计划|打算|准备|想去|想干|准备去|下一步要)/, ok: /(已完成|已经|做完了|办完了)/ },
  // 领工资/发工资 ≠ 到账
  { kind: 'salary', strength: 'unconfirmed', re: /(领工资|发工资|工资到账|工资发了)/, ok: /(已发|到账了|已收到|入账)/ },
  // 已签/已同意/答应了：口头确认，没凭据先标口头
  { kind: 'agreement', strength: 'unconfirmed', re: /(已同意|同意了|答应了|说好了|已答应)/, ok: /(签了|盖章|合同|回执|书面)/ },
  // 草案/初稿 ≠ 定稿
  { kind: 'draft', strength: 'draft', re: /(草案|草稿|初稿|方案稿|拟了|草拟)/, ok: /(定稿|签了|盖章|发布)/ },
  // 已签：没盖章/合同/回执搭配时，先按口头
  { kind: 'signed', strength: 'unconfirmed', re: /(已签|签了|签约)/, ok: /(盖章|合同|协议|回执|交割)/ },
]

/**
 * 判一句/一张卡有没有"把没落地的事写成已发生"的风险。
 * 返回 null（没风险）或 { kind, strength, hedge:true, note }。
 */
export function guardClaim(text) {
  const s = String(text || '')
  if (!s) return null
  for (const r of RULES) {
    if (r.re.test(s) && !r.ok.test(s)) {
      return { kind: r.kind, strength: r.strength, hedge: true, note: NOTE[r.kind] || '还没落地，按口头/计划记' }
    }
  }
  return null
}

const NOTE = {
  money: '只记到「要到/口头说」，别写成已到账',
  investment: '投了≠已投资；没到账/交割/协议前，别写成已投',
  talked: '谈了≠已办；没定/签/回执前，别写成办成',
  goal: '目标和计划不是已发生；写成「打算/目标」',
  salary: '工资口头说了不等于到账',
  agreement: '已同意/答应了只是口头；没书面/回执别当已签',
  draft: '草案/初稿不是定稿',
  signed: '已签没有盖章/合同/回执时，先按口头',
}

const LABEL = {
  money: '口头/未到账，别当已到账', investment: '谈过/未落地，投了≠已投资', talked: '谈过/未办成',
  goal: '目标/计划，还没发生', salary: '口头/未到账', agreement: '口头同意/没凭据', draft: '草案/未定稿',
  signed: '口头说签/没凭据',
}

/** 给注入/搜索显示用的一句话标签；没有 claimGuard 就空串。 */
export function claimLabel(p) {
  if (!p || !p.claimGuard) return ''
  return '〔' + (LABEL[p.claimGuard] || '未落地，别当已发生') + '〕'
}
