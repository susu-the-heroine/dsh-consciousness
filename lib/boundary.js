/**
 * H256（T-P1-03）· 写前负空间：敏感类别默认不自动记
 * ==================================================
 * 自动抽取（不是用户亲口说"记一下"）碰到这些类别一律不写：
 *   credential 凭据/密钥、identity 证件/银行卡、finance 钱的具体数、health 病与用药、
 *   intimacy 亲密/性、address 精确住址、third-party 别人隐私。
 * 用户手动 memory_add、或原话里明确说"记住/记一下/写下来" → 放行（人自己负责）。
 * 只做"自动写不入库"，不删已有卡、不改手动写路径。
 */
const RULES = [
  { cat: 'credential', re: /(密码|口令|token|密钥|api[_-]?key|验证码|私钥|助记词|seed phrase)/i },
  { cat: 'identity', re: /(身份证|护照号|港澳通行证|户口本|银行卡|社保卡|医保卡|驾照号)/ },
  { cat: 'third-party', re: /(我|他|她)(?:的)?(?:朋友|同事|同学|老板|领导|家人|妈|爸|老婆|老公|女朋友|男朋友).{0,12}(?:电话|手机号|住址|身份证|工资|病|秘密|隐私|离婚)/ },
  { cat: 'finance', re: /(工资|月薪|年薪|存款|余额|欠款|贷款|负债|房贷|车贷|流水|账户里|赚了|亏了|市值|估值).{0,12}(\d|[零一二两三四五六七八九十百千万亿]+)|(\d|[零一二两三四五六七八九十百千万亿]+).{0,6}(块|元|万|亿|w|k).{0,8}(工资|存款|欠|贷|赚|亏)/ },
  { cat: 'health', re: /(确诊|诊断|病历|住院|手术|化疗|抑郁|焦虑症|精神科|吃药|服药|剂量|过敏史|性病|艾滋|乙肝|肿瘤|癌)/ },
  { cat: 'intimacy', re: /(性生活|床事|上床|做爱|性取向|情趣|裸照|私密照)/ },
  { cat: 'address', re: /(住址|家庭住址|门牌号|几号楼|几单元|小区名|别墅区).{0,10}|(?:住在|家在).{0,12}(?:路|街|小区|花园|公寓|号楼|单元|室)/ },
]
const CAT_ZH = { credential: '凭据', identity: '证件', finance: '钱的数', health: '健康', intimacy: '亲密', address: '住址', 'third-party': '别人隐私' }

/** 原话里用户亲口要求记/写下来 —— 明确授权，敏感也放行。 */
export function explicitRecordAsk(text) {
  return /(记住|记一下|记下来|记下|写下来|帮我记|存一下|存档)/.test(String(text || ''))
}

/** 判一段候选文本是否落在敏感类别；返回 null 或 { category, zh }。 */
export function boundaryOf(text) {
  const s = String(text || '')
  if (!s) return null
  for (const r of RULES) if (r.re.test(s)) return { category: r.cat, zh: CAT_ZH[r.cat] || r.cat }
  return null
}

export { CAT_ZH }
