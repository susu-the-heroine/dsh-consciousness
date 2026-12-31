/**
 * 识海更新 · 识胎 8 工具（并入识海后保留旧名/旧参数）
 * 2026-12-28 G8 口径：这些工具**注册即可见**；DSH 0.8.0 没有 hidden 机制，别在描述里宣称隐藏。
 * 要隐藏请用 preset 的 toolFilter.deny（宿主侧配置），不是本文件能做的。
 * 兼容/轻量语义的见 FUSION_SHELLS（attach/detach/chat）；memory 是真写路径，不再算壳。
 * 不读旧 provider/key、不启 daemon、不开独立模型。
 */
import { resolveRoot, isSafeSeaName } from './fusion-root.js'
import { createFusionKernel } from './fusion-kernel.js'
import { readBindings } from './fusion-bindings.js'
import { addTool, resolveToolSeaInfo, text } from './tools.js'
import {
  identityChannel, identityScore, identityVerdict, memoryDecay, SAME_THRESHOLD, HUMAN_MACHINE_THRESHOLD,
} from './fusion-pure.js'
import { buildIdentityContext } from './fusion-identity-context.js'

// 2026-12-28 P0-1：内核按「根 + 海」缓存；窗口绑到哪个海，shitai_* 就读/写哪个海。
const _kernels = new Map()
function kernel(sea = 'main') {
  const root = resolveRoot()
  const s = String(sea || 'main')
  const key = root + '|' + s
  if (!_kernels.has(key)) _kernels.set(key, createFusionKernel({ root, sea: s }))
  return _kernels.get(key)
}

/**
 * 兼容旧调用（2026-12-28 P0-1）：
 * 老接口调 shitai_memory / shitai_status 时可能根本不传 exec/sid，也没有 sea。
 * 这时如果绑定表里**恰好只有一个窗口**，就按那个窗口绑的海走（单窗口 app 没有歧义）；
 * 多窗口不猜，回 main。只要给了 exec/sid/sea，一律按 resolveToolSea 的优先级来。
 */
function singleBoundSea() {
  try {
    const rows = Object.entries(readBindings(resolveRoot()).bySid || {})
    if (rows.length !== 1) return ''
    const sea = String((rows[0][1] && rows[0][1].sea) || '').trim()
    return isSafeSeaName(sea) ? sea : ''
  } catch { return '' }
}
function resolveShitaiSea(args = {}, exec = {}) {
  const info = resolveToolSeaInfo(args, exec)
  if (info.source === 'none') {
    const sole = singleBoundSea()
    if (sole) return sole
  }
  return info.sea
}
const logObj = (ok, obj) => ({ ok, log: JSON.stringify(obj, null, 1) })
const shell = (name, ok, msg) => ({ ok, log: `[${name}] ${msg}` })

export function mapShitaiMemoryArgs(args = {}) {
  const text = String(args.text || '').trim()
  if (!text) return null
  const aliases = Array.isArray(args.aliases)
    ? args.aliases.map((x) => String(x || '').trim()).filter(Boolean)
    : (args.alias ? [String(args.alias).trim()].filter(Boolean) : [])
  const mapped = {
    title: String(args.title || text.replace(/\s+/g, ' ').slice(0, 24)),
    text,
    alias: aliases[0] || undefined,
  }
  // 旧 shitai_memory 的实体/多别名：addTool 认 entity（数组）与 alias（单条）
  if (Array.isArray(args.entities) && args.entities.length) mapped.entity = args.entities.map((x) => String(x || '').trim()).filter(Boolean)
  else if (Array.isArray(args.entity) && args.entity.length) mapped.entity = args.entity
  if (args.importance != null) mapped.imp = args.importance
  if (args.sea) mapped.sea = args.sea
  if (Array.isArray(args.supersedes) && args.supersedes.length) mapped.supersedes = args.supersedes
  // 额外别名/沉底参数不在 addTool 的 schema 里：透传会被忽略，返回给调用方明确说明
  mapped.__extraAliases = aliases.slice(1)
  mapped.__archivedRequested = args.archived === true
  return mapped
}

export function listFusionTools() {
  const statusTool = {
    name: 'shitai_status',
    description: '查融合后的身份内核状态：数据根、写锁、身份档版本/条数、三守恒账本、挂起提案数。不查 daemon、不读 key。',
    parameters: {
      type: 'object',
      properties: {
        sea: { type: 'string', description: '查哪个识海；不填按当前窗口绑定的海（没绑过就是 main）' },
        sid: { type: 'string', description: '窗口/会话 id（宿主通常通过 exec 传；显式给也能定位绑定）' },
        session: { type: 'string', description: '同 sid（兼容旧调用）' },
      },
      additionalProperties: false,
    },
    async execute(args = {}, exec = {}) {
      const sea = resolveShitaiSea(args, exec)
      const s = kernel(sea).status()
      return logObj(true, {
        ...s,
        note: '融合后无独立 daemon/provider/key；生成由宿主模型开口；无人跑时请查 DSH 会话模型。'
          + '（当前按窗口海读：' + sea + '；写锁是整个数据根一把。）',
      })
    },
  }
  const attachTool = {
    name: 'shitai_attach',
    description: '拿数据根写锁（in-process，无 daemon/网络租约）。旧名保留；已有别的进程持锁时返回只读与 holder，force=true 才接管。',
    parameters: { type: 'object', properties: { clientId: { type: 'string' }, force: { type: 'boolean' } } },
    async execute(args = {}, exec = {}) {
      const sea = resolveShitaiSea(args, exec)
      try {
        const k = kernel(sea)
        const r = k.lock(!!args.force)
        if (!r || !r.ok) {
          return logObj(false, {
            ok: false, sea, reason: (r && r.reason) || 'lock-failed', holder: (r && r.holder) || null,
            note: '数据根写锁被别人拿着（不是 daemon 租约）；force=true 可接管，或先用 shitai_status 看 holder。',
          })
        }
        return logObj(true, { ok: true, sea, lock: r.lock || r, mode: 'active', note: '已拿到数据根写锁（in-process）。不联网、不起 daemon、不写 lease。' })
      } catch (e) { return { ok: false, log: String((e && e.message) || e) } }
    },
  }
  const detachTool = {
    name: 'shitai_detach',
    description: '释放数据根写锁（只释放自己 pid 持有的锁；不是 daemon 租约）。',
    parameters: { type: 'object', properties: {}, additionalProperties: false },
    async execute(args = {}, exec = {}) {
      const sea = resolveShitaiSea(args, exec)
      try {
        const r = kernel(sea).unlock()
        return logObj(!!(r && r.ok), { ok: !!(r && r.ok), sea, result: r || null, note: r && r.ok ? '写锁已释放；内核仍可用、只读照常。' : '当前 pid 没持有写锁，或锁已过期。' })
      } catch (e) { return { ok: false, log: String((e && e.message) || e) } }
    },
  }
  const chatTool = {
    name: 'shitai_chat',
    description: '兼容旧名：融合版由宿主模型直接开口，本工具不另起模型（0 模型调用）；返回当前海的真实身份块/自述摘要供调用方/宿主使用。',
    parameters: { type: 'object', properties: { message: { type: 'string' }, session: { type: 'string' } } },
    async execute(args = {}, exec = {}) {
      const sea = resolveShitaiSea(args, exec)
      try {
        const r = buildIdentityContext({ root: resolveRoot(), sea })
        const msgLen = String(args.message || '').length
        return logObj(true, {
          ok: true, sea, mode: 'host-model', modelCalls: 0, messageChars: msgLen,
          identityVersion: r.identityVersion, name: r.name, address: r.address, relationship: r.relationship,
          chars: r.chars, empty: r.empty,
          log: r.empty
            ? `融合版不另起模型（收到 ${msgLen} 字）；当前海「${sea}」没有可读身份档；请由宿主模型直接回。`
            : `融合版不另起模型（收到 ${msgLen} 字）；当前海「${sea}」身份块 ${r.chars} 字（${r.name || '未写'} / ${r.address || '未写'} / ${r.relationship || '未写'}）。把下面这段交给宿主模型，由它直接开口：\n${r.text}`,
        })
      } catch (e) { return { ok: false, log: String((e && e.message) || e) } }
    },
  }
  const memoryTool = {
    name: 'shitai_memory',
    description: '兼容映射（注册可见）：旧识胎写记忆入口，融合后映射到识海 memory_add，不写第二套记忆。要隐藏用 preset toolFilter.deny。',
    parameters: {
      type: 'object',
      properties: {
        title: { type: 'string' }, text: { type: 'string' },
        aliases: { type: 'array', items: { type: 'string' } }, entities: { type: 'array', items: { type: 'string' } },
        supersedes: { type: 'array', items: { type: 'string' } }, importance: { type: 'number' }, archived: { type: 'boolean' },
        sea: { type: 'string', description: '写进哪个识海；不填按当前窗口绑定的海（没绑过就是 main）' },
        sid: { type: 'string', description: '窗口/会话 id（宿主通常通过 exec 传；显式给也能定位绑定）' },
        session: { type: 'string', description: '同 sid（兼容旧调用）' },
      },
    },
    async execute(args = {}, exec = {}) {
      const mapped = mapShitaiMemoryArgs(args)
      if (!mapped) return { ok: false, log: 'shitai_memory：缺 text；兼容壳不写空记忆。' }
      const { __extraAliases, __archivedRequested, ...mappedArgs } = mapped
      // 2026-12-28 P0-1：先按窗口绑定解析海，再显式落进 mapped.sea；exec 也一并传下去（sid/证据指针要用）。
      mappedArgs.sea = resolveShitaiSea(args, exec)
      const r = await addTool.execute(mappedArgs, exec)
      const notes = []
      if (__extraAliases && __extraAliases.length) notes.push(`另有 ${__extraAliases.length} 个别名未写入（当前 memory_add 只收单 alias；可写进 text/另加卡）`)
      if (__archivedRequested) notes.push('archived=true 已改为正常写入：当前 memory_add 不直接沉底，请用 memory_archive sweep 或按 id 归档')
      return { ok: !!r?.ok, log: '[shitai_memory→memory_add] ' + String(r?.log || '') + (notes.length ? '\n（兼容说明：' + notes.join('；') + '）' : '') }
    },
  }
  const channelTool = {
    name: 'shitai_identity_channel',
    description: '人格守恒信道账（纯函数）：给 (m,p0,p1) 算守恒缺陷 ΔC、λ（nats）、每轮残余比、认证价码。单底座 ΔC 只内部记账，不对外称已验证。',
    parameters: {
      type: 'object',
      properties: {
        m: { type: 'number', description: '先验 P(H=1)，默认 0.5' }, p0: { type: 'number', description: '信道 0 的 P(y=1)，默认 0.9' },
        p1: { type: 'number', description: '信道 1 的 P(y=1)，默认 0.7' }, gamma: { type: 'number', description: '认证折扣 γ，默认 0.5' }, horizon: { type: 'number', description: '认证视野 H，默认 10' },
      },
    },
    async execute(args = {}, exec = {}) {
      void exec
      try {
        const r = identityChannel(args.m ?? 0.5, args.p0 ?? 0.9, args.p1 ?? 0.7, { gamma: args.gamma ?? 0.5, horizon: args.horizon ?? 10 })
        return logObj(true, { ...r, note: '单底座未证：只内部记账，不对外称运行态身份守恒。' })
      } catch (e) { return { ok: false, log: String((e && e.message) || e) } }
    },
  }
  const scoreTool = {
    name: 'shitai_identity_score',
    description: '声音指纹判分（纯函数，10 维）：给两段文本算同人分 0–1；≥0.36 判同人，≥0.60 判强同人。旧 6 维/0.44/0.6 口径作废。单底座时只作同人判据，不当身份守恒证明。',
    parameters: { type: 'object', properties: { a: { type: 'string' }, b: { type: 'string' } } },
    async execute(args = {}, exec = {}) {
      void exec
      const s = identityScore(args.a || '', args.b || '')
      return logObj(true, { score: Number(s.toFixed(4)), verdict: identityVerdict(s), sameThreshold: SAME_THRESHOLD, humanMachineThreshold: HUMAN_MACHINE_THRESHOLD, model: 'identity-score v2 (10-dim)', note: '单底座/旧盲测口径；0.36–0.60 只作同人弱判，不冒充身份守恒。' })
    },
  }
  const decayTool = {
    name: 'shitai_memory_decay',
    description: '记忆-情绪守恒账（纯函数）：给 s0/decay/H/c/arousal 算 H 步后强度、总损失上界、打钉后强度（arousal 越高衰减越慢）。',
    parameters: {
      type: 'object',
      properties: {
        s0: { type: 'number', description: '初始强度，默认 10' }, decay: { type: 'number', description: '衰减率 ∈[0,1]，默认 0.5' },
        horizon: { type: 'number', description: '视野 H，默认 10' }, c: { type: 'number', description: '耦合 c≥0，默认 1' }, arousal: { type: 'number', description: '写入 arousal ≥0，默认 4' },
      },
    },
    async execute(args = {}, exec = {}) {
      void exec
      try {
        const r = memoryDecay({ s0: args.s0 ?? 10, decay: args.decay ?? 0.5, horizon: args.horizon ?? 10, c: args.c ?? 1, arousal: args.arousal ?? 4 })
        return logObj(true, r)
      } catch (e) { return { ok: false, log: String((e && e.message) || e) } }
    },
  }
  // 2026-12-28 全修 live 修复：DSH 0.8.0 的工具契约要求每个工具声明 output
  // { schema, render }；旧 8 个 shitai_* 没声明，启动时被 DSH 拒绝注册
  // （boot-tool-fail: must declare output { schema, render, presentationMeta? }）。
  // 统一补上 { ok, log } 输出契约；execute 的返回形状本来就是 { ok, log }。
  const output = {
    schema: { type: 'object', properties: { ok: { type: 'boolean' }, log: { type: 'string' } } },
    render: (_a, v) => text(v && v.log),
  }
  return [statusTool, attachTool, detachTool, chatTool, memoryTool, channelTool, scoreTool, decayTool]
    .map((t) => ({ ...t, output: t.output || output }))
}

export const FUSION_TOOL_NAMES = ['shitai_status', 'shitai_attach', 'shitai_detach', 'shitai_chat', 'shitai_memory', 'shitai_identity_channel', 'shitai_identity_score', 'shitai_memory_decay']
// 真正只剩兼容语义的：attach/detach（本地写锁）+ chat（0 模型，返回身份块）。memory 是真写路径，不再算壳。
// 注意：壳/非壳都注册可见；DSH 0.8.0 无 hidden，要隐藏只能在 preset toolFilter.deny 里列名。
export const FUSION_SHELLS = ['shitai_attach', 'shitai_detach', 'shitai_chat']
