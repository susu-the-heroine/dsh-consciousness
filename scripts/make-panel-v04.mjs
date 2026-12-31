#!/usr/bin/env node
/** 把已认可的 v0.4 原型变成“真数据版”：保留外观/结构，去掉写死数据与私有卡，数据由 real-v04-data.js 注入。 */
import { mkdirSync, readFileSync, writeFileSync, copyFileSync, existsSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const PREVIEW = join(ROOT, 'experiments', 'panel-preview')
const SRC = join(PREVIEW, 'index.html')
const OUTDIR = join(ROOT, 'experiments', 'panel-v04-real')
mkdirSync(OUTDIR, { recursive: true })
let h = readFileSync(SRC, 'utf8')
const cut = (s, from, to, repl) => {
  const a = s.indexOf(from); if (a < 0) throw new Error('missing start ' + from)
  const b = s.indexOf(to, a + from.length); if (b < 0) throw new Error('missing end ' + to)
  return s.slice(0, a) + repl + s.slice(b)
}
// 1) 数据源
h = h.replace('<script src="snapshot.js"></script>', '<script src="real-v04-data.js"></script>')
h = h.replace('<script src="real-v04-data.js"></script>', '<script src="real-v04-data.js?sea={{SEA}}"></script>')
h = h.replace("const SNAPSHOT = '2026-12-27 21:59';", "const SNAPSHOT = '{{ASOF}}';")
// 2) CARDS..TITLES → 动态
h = cut(h, 'const CARDS = [', 'const $=(s,r=document)=>', `const __V=window.__V04||{};
const CARDS=__V.CARDS||[], RULES=__V.RULES||[], PROMISES=__V.PROMISES||[], REVIEWS=__V.REVIEWS||[], OLDS=__V.OLDS||[], TURN=__V.TURN||[], TITLES=__V.TITLES||{}, TURN_META=__V.TURN_META||{}, PROPOSALS=__V.PROPOSALS||{pending:[],recent:[]};
`)
// 3) IDENT / CONS / TRACE → 动态
h = cut(h, 'const IDENT = {', 'function viewHero(', `const IDENT=__V.IDENT||{version:'v1',name:'未写',role:'关系未写',updated:'',aliases:0,boundaries:0,relationshipNote:'',goals:[],projects:[],episodes:0,lease:'无独立租约',provider:'宿主模型开口',selfKB:0,personaKB:0,narrativeKB:0};
const CONS=__V.CONS||[], TRACE=__V.TRACE||[];
`)
// 4) 顶部静态身份/数字：原型里已经是中性占位（hdName/hdRole），这里只补真数据回填脚本
h = h.replace('const ALL_CARDS = [...CARDS,...RULES,...PROMISES,...REVIEWS,...OLDS];', 'const ALL_CARDS = [...CARDS,...RULES,...PROMISES,...REVIEWS,...OLDS];\ntry{const H=__V.header||{}; const set=(id,v)=>{const e=document.getElementById(id); if(e)e.textContent=v}; set("hdName",H.name||"未写"); set("hdRole",H.roleLine||"关系未写 · 本机身份档"); set("hdName2",H.name||"未写"); set("hdRole2",H.roleLine||"关系未写 · 本机身份档")}catch{}')
// 5) 身份页：去除“长篇自传未生成/0 字/零密钥/不读模型”假话；称呼/关系默认值原型里已是中立占位
h = h.replace('长篇自传未生成 · 等叙事齐全', '自动拼接 ${((__V.AUTO)||{}).chars||0} 字 · 人工精选未写')
h = h.replace('<div><b>0</b>长篇自传</div>', '<div><b>${((__V.AUTO)||{}).chars||0}</b>自动拼接字数</div>')
h = h.replace('原型：看长篇自传；当前返回 0 字，不伪造', '原型：看长篇自传；自动拼接 ${((__V.AUTO)||{}).chars||0} 字，人工精选未写')
h = h.replace('现在能说的是叙事 ${C.narrative||narr.length||0} 条、人格档 ${C.personaChars||0} 字；长篇自传未生成，不拿旧版充数。', '现在能说的是叙事 ${C.narrative||narr.length||0} 条、人格档 ${C.personaChars||0} 字；自动拼接版 ${((__V.AUTO)||{}).chars||0} 字、人工精选版未写。')
// 6) 文案口径：融合后说“宿主模型开口”，不再说零密钥/不读模型/租约空闲
h = h.replaceAll('租约空闲', '无独立租约').replaceAll('租约 <b>空闲</b>', '宿主模型 <b>开口</b>')
h = h.replaceAll('零密钥 · 不读模型 · 不写 live', '宿主模型开口 · 只读真数据 · 不写 live')
h = h.replaceAll('零密钥 · 不读模型', '宿主模型开口')
h = h.replaceAll('不读模型，不要 key，不另开一个账号', '宿主模型开口，不另配 provider；身份档本机守着')
h = h.replaceAll('不读模型', '宿主模型开口')
h = h.replaceAll('只读快照', '只读真数据').replaceAll('本机只读快照', '本机只读真数据').replaceAll('只读快照 · 不写 live', '只读真数据 · 不写 live')
// 7) 数字/文案 token（服务端按真值替换）
const reps = [
  ['1,082','{{TOTAL}}'],['1,055','{{ALIVE}}'],['4,440','{{EDGES}}'],['4,156','{{EPISODES}}'],['4,169','{{EPISODES}}'],['28.1%','{{COV}}'],['296','{{EVID}}'],
  ['待复核 8','待复核 {{REVIEW}}'],['旧值 3','旧值 {{OLD}}'],['待复核 <b>8</b>','待复核 <b>{{REVIEW}}</b>'],['旧值 <b>3</b>','旧值 <b>{{OLD}}</b>'],
  ['<b>8</b><span>待确认</span>','<b>{{REVIEW}}</b><span>待确认</span>'],
  ['<small>规矩 / 承诺</small><b>10</b><span>/ 5</span>','<small>规矩 / 承诺</small><b>{{RULES}}</b><span>/ {{PROMISES}}</span>'],
  ['事实<b>6</b>','事实<b>{{FACT_N}}</b>'],['规矩<b>10</b>','规矩<b>{{RULES}}</b>'],['承诺<b>5</b>','承诺<b>{{PROMISES}}</b>'],['待复核<b>8</b>','待复核<b>{{REVIEW}}</b>'],['旧值<b>3</b>','旧值<b>{{OLD}}</b>'],
  ['目标 5','目标 {{GOALS_N}}'],['项目 4','项目 {{PROJECTS_N}}'],
  ['10 条规矩 · 5 条钉住','{{RULES}} 条规矩 · {{PINS}} 条钉住'],
  ['<b>10</b>条规矩','<b>{{RULES}}</b>条规矩'],
  ['预览 6 条 · 完整 {{ALIVE}} 条接真接口','真数据 {{ALIVE}} 条 · 全库 {{TOTAL}} 条'],
  ['预览 6 条 · 完整 1,055 条接真接口','真数据 {{ALIVE}} 条 · 全库 {{TOTAL}} 条'],
  ['本页示例 ${ALL_CARDS.length} 条 · 真接口翻全部 1,055 条','本页真数据 ${ALL_CARDS.length} 条 · 全库 {{TOTAL}} 条'],
  ['完整 1,055 条接真接口','全库 {{TOTAL}} 条'],
  ['真接口翻全部 1,055 条','真数据全库 {{TOTAL}} 条'],
  ['真接口会翻全部 1,055 条','真数据会翻全库 {{TOTAL}} 条'],
  ['预览 6 条 · 完整列表接真接口','真数据 {{ALIVE}} 条 · 全库 {{TOTAL}} 条'],
  ['21:59 · SNAPSHOT','{{ASOF}} · LIVE'],
  ['身份档 v1','身份档 {{IDVER}}'],
  ['21:59 · 最近一轮注入','{{TURN_AT}} · 最近一次注入'],
  ['你可先做 我先看效果','{{TURN_QUERY}}'],
  ['direct · 直答','{{TURN_AP}}'],
  ['<span class="chip">direct</span><span class="chip">{{TURN_N}} 条入上下文</span><span class="chip">策略：直答</span>','<span class="chip">答法未记</span><span class="chip">{{TURN_N}} 条入上下文</span><span class="chip">策略：未记</span>'],
  ['5 条进上下文','{{TURN_N}} 条进上下文'],['5 条入上下文','{{TURN_N}} 条入上下文'],
  ['源：inject.log / pick-log','源：inject.log（turn 账未接）'],
  ['源：inject.log（turn 账未接）','源：{{TURN_SOURCE}}'],
  ['从本机 inject.log 读回（turn 账未接）','{{TURN_SOURCE_LONG}}'],
  ['从本机 21:59 日志读回','从本机 inject.log 读回（turn 账未接）'],
  ['21:59','{{SHORT_ASOF}}'],
  ['2026-12-11','{{ID_UPDATED}}'],
  ['2026-12-27 21:59','{{ASOF}}'],
]
for (const [a,b] of reps) h = h.replaceAll(a,b)
h = h.replace(/长篇自传未生成[^<]*/g, '自动拼接 ${((__V.AUTO)||{}).chars||0} 字 · 人工精选未写')
h = h.replace(/<b>0<\/b>长篇自传/g, '<b>${((__V.AUTO)||{}).chars||0}</b>自动拼接字数')
h = h.replace(/长篇自传还没生成，不拿旧版充数。/g, '自动拼接版 ${((__V.AUTO)||{}).chars||0} 字；人工精选版未写。')
h = h.replace(/当前 \/autobiography 返回 0 字，不伪造/g, '当前自动拼接版 ${((__V.AUTO)||{}).chars||0} 字；人工精选未写')
h = h.replace(/<button class="tab on" data-tab="all">全部<b>1055<\/b><\/button>/g, '<button class="tab on" data-tab="all">全部<b>{{ALL_N}}</b></button>')
h = h.replace('<div class="id-row"><span>租约 / 实例</span><b>空闲 · 单实例</b></div>', '<div class="id-row"><span>开口 / 实例</span><b>宿主模型 · 无独立租约</b></div>')
h = h.replace('<div class="id-row"><span>租约</span><b class="mono">${IDENT.lease} · 单实例</b></div>', '<div class="id-row"><span>开口</span><b class="mono">${IDENT.provider} · 无独立租约</b></div>')
h = h.replaceAll('条示例', '条真数据').replaceAll('本页示例', '本页真数据')
h = h.replaceAll('策略：直答', '策略：未记').replaceAll('<span class="chip">direct</span>', '<span class="chip">答法未记</span>')
h = h.replaceAll('源：inject.log（turn 账未接）', '源：{{TURN_SOURCE}}').replaceAll('从本机 inject.log 读回（turn 账未接）', '{{TURN_SOURCE_LONG}}')
// 8) 身份提案箱：独立 proposals.js（沙箱动作；批准才改身份档 v+1；模型只能出提案）
h = h.replace('</body>', '<script src="proposals.js"></script>\n</body>');
h = h.replace('</body>', '<script src="sea-ui.js"></script>\n</body>');
// v04-old-links.js 放最后：只把「进入星图 / 旧入口」占位按钮接成真跳转（旧星图 /consciousness、/consciousness/star），不做新星图 UI。
for (const f of ['v04-hero.js','v04-shell.js','v04-overview.js','v04-memory.js','v04-identity.js','v04-finish.js','v04-old-links.js','v04-search.js','v04-finale.js','v04-turn.js']) { if (existsSync(join(OUTDIR, f))) h = h.replace('</body>', '<script src="' + f + '"></script>\n</body>') }
h = h.replaceAll('{{ALIVE}} 条活着的记忆','{{ALIVE}} 条活着的记忆')
// 2026-12-28 门面收尾：首屏不重复念总卡数；对话流水过滤 agent/系统内部消息；补 favicon 免 404。
h = h.replace('不是“存了 <b>{{TOTAL}}</b> 条数据”', '不是“存了一堆数据”')
h = h.replaceAll('const eps=S.episodes||[];', "const eps=(S.episodes||[]).filter(e=>!/^(Agent\\s+|Background subagent|background job|<goal_round>|\\[SCHEDULE REMINDER|This is an automatically generated checkpoint|Continue working toward the objective|\\[?system-reminder|【识胎 ·|【识海 ·|【写记忆|【她这会儿|【咱们】|【规矩|【还没兑现|已完成[:：]|审计已完成|进度（|status（|收到。方案|干得漂亮|报告已写入|任务完成|收工|ui-starmap|ui-polish)/i.test(String(e.text||'').trim()));")
h = h.replace('const E=eps;', 'const E=eps;')
h = h.replace('</head>', '<link rel="icon" href="data:,">\n</head>')
// 2026-12-28：旧内联 hero 球太糙，整段换成外部 v04-hero.js（星核/浑天仪/轨道三节点）。
h = cut(h, '/* hero canvas */', '/* open a card from URL', '/* hero canvas moved to v04-hero.js */\n')
writeFileSync(join(OUTDIR, 'index.html'), h, 'utf8')
for (const f of ['hero-loop.mp4','hero-frame.png']) { const s = join(PREVIEW, f); if (existsSync(s)) copyFileSync(s, join(OUTDIR, f)) }
console.log(JSON.stringify({ out: join(OUTDIR,'index.html'), bytes: Buffer.byteLength(h), tokens: (h.match(/\{\{[A-Z0-9_]+\}\}/g)||[]).length }))
