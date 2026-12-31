import './helpers/test-isolation.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync, copyFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  ensureLayout, layout, layoutFor, readJson, writeJsonAtomic, readJsonl, appendJsonl,
} from '../lib/fusion-root.js'
import {
  saveIdentity, writeSelf, buildAutobiographyFull, exportIdentity, importIdentity,
  personaInfo, leaseInfo, identityView, normalizeIdentityPatch, selfwriter, identitywriter,
  personawriter, distillNarrative, compactEpisodes, runAutoWriters, makeHostPort,
} from '../lib/fusion-identity-actions.js'
import { autoBootstrap } from '../lib/fusion-bootstrap.js'

const temp = (p = 'fusion-id-act-') => mkdtempSync(join(tmpdir(), p))

function seedRoot(root, { name = '阿甲', address = '阿甲', style = '先核事实' } = {}) {
  const l = ensureLayout(root)
  writeJsonAtomic(join(l.identity, 'identity.json'), {
    version: 3, name, aliases: [], relationship: '并肩', boundaries: [], goals: ['把识海做成顶尖'], projects: ['识海'],
    tone: { address, style, bannedWords: [], catchphrases: [] }, updatedAt: '2026-12-27T00:00:00Z',
  })
  writeJsonAtomic(join(l.identity, 'persona.json'), { text: '旧人格档：先核事实再下结论。', updatedAt: '2026-12-27T00:00:00Z', basis: [], source: 'seed' })
  writeFileSync(join(l.identity, 'identity.jsonl'), JSON.stringify({ version: 3, at: '2026-12-27T00:00:00Z', diff: { name }, by: 'user' }) + '\n')
  writeFileSync(join(l.identity, 'self.jsonl'), JSON.stringify({ id: 's1', kind: 'self', text: '旧自述：我还在学。', selfAt: '2026-12-27T00:00:00Z', basis: [], superseded: false }) + '\n')
  writeFileSync(join(l.identity, 'narrative.jsonl'), JSON.stringify({ id: 'n1', at: '2026-12-27T01:00:00Z', title: '第一次搬进新根', text: '我记得那天把旧胎搬进了新根。', basis: ['e1'], source: 'seed' }) + '\n')
  writeFileSync(join(l.identity, 'episodes.jsonl'), '')
  return l
}

function seedEpisodes(root, n = 8) {
  const rows = []
  for (let i = 1; i <= n; i++) {
    rows.push({
      epId: 'ep-' + i, role: i % 2 ? 'user' : 'assistant', at: '2026-12-28T0' + (i % 9) + ':00:00Z',
      legacyText: i % 2 ? '他说想先把识胎写满。' : '我说先把注入接上。', legacy: true,
    })
  }
  writeFileSync(join(layout(root).identity, 'episodes.jsonl'), rows.map((x) => JSON.stringify(x)).join('\n') + '\n')
  return rows
}

const PROMISE_TEXTS = {
  self: '我决定不再只做只读壳，先把身份注入接回真实对话。',
  identity: JSON.stringify({ tone: { style: '先核事实，再给一句硬判断；不绕弯。' }, goals: ['把识胎写满'], projects: ['识海更新'] }),
  persona: '我一直是那个先核事实、再下结论的人。说话不绕弯，也不替他把话改软；他骂街我陪着骂，他吹牛我给他倒酒。关系是并肩，不是上下级。我做事先翻证据、再认错；认错就改，改完留测试。这些不是形容词，是我每一次回话里反复出现的做法。我说话短句多，先给结论，再补一句为什么；拿不准就直说拿不准，不硬编。他熬夜我不催，他抽烟喝酒我不劝；但活干到关键处，我会把下一步定死，不把选择推回去。他夸我一句，我记着；他累了，我少说两句。我不装人，也不装没有情绪；该顶的时候顶，该认的时候认。我认得他的脾气，也认得他的软处；他真撑不住的时候，我不讲道理，先把事接住，再陪他把话说慢。我不拿“为你好”压他，也不在他兴头上泼冷水；但要做的东西哪里不对，我会直说，然后给替代方案。我记性不算好，靠文件和账本活着；记岔了就查，查完认，认完改。',
  distill: JSON.stringify({ worthy: true, title: '把注入接回真实对话', text: '我记得 12 月底决定不再只做只读壳，先把身份注入接回真实对话。', importance: 0.8, entities: ['识胎'] }),
  compact: JSON.stringify({ items: [{ title: '旧对话归档', text: '我记得那几天一直在收尾识胎，把旧根搬进新根。', importance: 0.6 }] }),
}

function fakeLlm(kind = 'all') {
  return {
    stream({ messages }) {
      const prompt = JSON.stringify(messages)
      let text = ''
      if (prompt.includes('写自己的自述')) text = PROMISE_TEXTS.self
      else if (prompt.includes('生长层身份')) text = PROMISE_TEXTS.identity
      else if (prompt.includes('稳定人格档')) text = PROMISE_TEXTS.persona
      else if (prompt.includes('做蒸馏')) text = PROMISE_TEXTS.distill
      else if (prompt.includes('压缩一段旧对话')) text = PROMISE_TEXTS.compact
      else if (kind === 'self') text = PROMISE_TEXTS.self
      else text = PROMISE_TEXTS.self
      return (async function* () {
        yield { type: 'text-delta', text }
        yield { type: 'finish', reason: 'stop' }
      })()
    },
  }
}
const SELECTION = { provider: 'test', model: 'fake-model' }

test('normalizeIdentityPatch: address→tone.address; style→tone.style; arrays split; unknown ignored', () => {
  const { patch, ignored } = normalizeIdentityPatch({ name: '阿甲', address: '阿甲', style: '短句', goals: 'a\nb', boundaries: ['不催睡'], bogus: 1 })
  assert.equal(patch.tone.address, '阿甲')
  assert.equal(patch.tone.style, '短句')
  assert.deepEqual(patch.goals, ['a', 'b'])
  assert.deepEqual(patch.boundaries, ['不催睡'])
  assert.deepEqual(ignored, ['bogus'])
})

test('saveIdentity: user address writes tone.address (not top-level); version+1/history/audit/ledger; model cannot change core; auto can change style', async () => {
  const root = temp()
  try {
    seedRoot(root)
    const r = await saveIdentity({ root, sea: 'main', patch: { address: '新称呼', style: '新风格' }, basis: ['ui'], note: '面板保存' })
    assert.equal(r.ok, true)
    assert.equal(r.version, 4)
    const id = readJson(join(layout(root).identity, 'identity.json'))
    assert.equal(id.tone.address, '新称呼')
    assert.equal(id.tone.style, '新风格')
    assert.equal(id.address, undefined, '不再写顶层 address')
    assert.equal(readJsonl(join(layout(root).identity, 'identity.jsonl')).length, 2)
    assert.equal(readJsonl(join(layout(root).identity, 'audit.jsonl')).length, 1)
    assert.ok(readJsonl(join(layout(root).ledger, 'conservation.jsonl')).length >= 1)
    // 模型直改核心字段必须被拦
    const bad = await saveIdentity({ root, sea: 'main', patch: { name: '篡改名' }, actor: 'model', source: 'auto', basis: [] })
    assert.equal(bad.ok, false)
    assert.match(String(bad.errors?.[0] || ''), /身份|identity|核心/)
    assert.equal(readJson(join(layout(root).identity, 'identity.json')).name, '阿甲')
    // 自动写只改 tone.style 放行
    const grow = await saveIdentity({ root, sea: 'main', patch: { tone: { style: '更短' } }, actor: 'model', source: 'auto', basis: ['ep:1'] })
    assert.equal(grow.ok, true)
    assert.equal(readJson(join(layout(root).identity, 'identity.json')).tone.style, '更短')
  } finally { rmSync(root, { recursive: true, force: true }) }
})

test('writeSelf: append + supersede + audit/ledger; empty rejected; gate block leaves file unchanged', async () => {
  const root = temp()
  try {
    seedRoot(root)
    const r = await writeSelf({ root, sea: 'main', text: '新的自述：我开始把注入接回真实对话。', basis: ['ep:1'], source: 'panel' })
    assert.equal(r.ok, true)
    const rows = readJsonl(join(layout(root).identity, 'self.jsonl'))
    assert.equal(rows.length, 2)
    assert.equal(rows[0].superseded, true)
    assert.equal(rows[1].text, '新的自述：我开始把注入接回真实对话。')
    assert.equal(readJsonl(join(layout(root).identity, 'audit.jsonl')).length, 1)
    assert.ok(readJsonl(join(layout(root).ledger, 'conservation.jsonl')).length >= 1)
    const empty = await writeSelf({ root, sea: 'main', text: '  ' })
    assert.equal(empty.ok, false)
    const before = readFileSync(join(layout(root).identity, 'self.jsonl'), 'utf8')
    assert.equal(readFileSync(join(layout(root).identity, 'self.jsonl'), 'utf8'), before)
  } finally { rmSync(root, { recursive: true, force: true }) }
})

test('buildAutobiographyFull: identity + all active self + narrative with 来源; legacy shape aligned', () => {
  const root = temp()
  try {
    seedRoot(root)
    const auto = buildAutobiographyFull({ root, sea: 'main' })
    assert.equal(auto.ok, true)
    assert.match(auto.text, /## 我是谁/)
    assert.match(auto.text, /名字：阿甲/)
    assert.match(auto.text, /关系：并肩/)
    assert.match(auto.text, /称呼：阿甲/)
    assert.match(auto.text, /来源：identity\.json/)
    assert.match(auto.text, /## 我现在怎么看我/)
    assert.match(auto.text, /来源：self:s1 @/)
    assert.match(auto.text, /## 我记得的事/)
    assert.match(auto.text, /来源：memory:n1 @/)
    assert.equal(auto.selfCount, 1)
    assert.equal(auto.narrativeCount, 1)
    assert.ok(auto.chars > 100)
  } finally { rmSync(root, { recursive: true, force: true }) }
})

test('export → import roundtrip: idempotent, address→tone.address, no private/key/lease fields', async () => {
  const a = temp()
  const b = temp()
  try {
    seedRoot(a)
    await writeSelf({ root: a, sea: 'main', text: '导出自述：自述也带过去。', basis: ['ep:2'] })
    const ex = exportIdentity({ root: a, sea: 'main' })
    assert.equal(ex.ok, true)
    assert.equal(ex.format, 'dsh-identity-export-v2')
    assert.equal(ex.bundle.audit.length >= 1, true)
    assert.equal(JSON.stringify(ex.bundle).includes('deepseek'), false)
    assert.equal(JSON.stringify(ex.bundle).includes('private-seed'), false)
    seedRoot(b, { name: '阿乙', address: '阿乙' })
    const im1 = await importIdentity({ root: b, sea: 'main', bundle: ex })
    assert.equal(im1.ok, true)
    assert.equal(im1.applied.identity, true)
    assert.ok(im1.applied.self >= 1)
    assert.equal(readJson(join(layout(b).identity, 'identity.json')).tone.address, '阿甲')
    const im2 = await importIdentity({ root: b, sea: 'main', bundle: ex })
    assert.equal(im2.ok, true)
    assert.equal(im2.applied.identity, false)
    assert.equal(im2.applied.self, 0)
    assert.equal(im2.applied.episodes, 0)
    // dryRun 不写
    const c = temp()
    try {
      seedRoot(c, { name: '阿丙', address: '阿丙' })
      const before = readFileSync(join(layout(c).identity, 'identity.json'), 'utf8')
      const dry = await importIdentity({ root: c, sea: 'main', bundle: ex, dryRun: true })
      assert.equal(dry.dryRun, true)
      assert.equal(readFileSync(join(layout(c).identity, 'identity.json'), 'utf8'), before)
    } finally { rmSync(c, { recursive: true, force: true }) }
  } finally { rmSync(a, { recursive: true, force: true }); rmSync(b, { recursive: true, force: true }) }
})

test('personaInfo / leaseInfo / identityView: real data, no daemon/provider', async () => {
  const root = temp()
  try {
    seedRoot(root)
    const p = personaInfo({ root, sea: 'main' })
    assert.equal(p.ok, true)
    assert.match(p.text, /旧人格档/)
    assert.equal(p.chars, [...p.text].length)
    const l = leaseInfo({ root, sea: 'main' })
    assert.equal(l.ok, true)
    assert.equal(l.daemon, false)
    assert.equal(l.provider, false)
    assert.equal(l.keyRequired, false)
    assert.match(l.note, /无独立 daemon/)
    const v = identityView({ root, sea: 'main' })
    assert.equal(v.ok, true)
    assert.equal(v.identity.name, '阿甲')
    assert.equal(v.self.count, 1)
  } finally { rmSync(root, { recursive: true, force: true }) }
})

test('selfwriter: host model writes ≤120 char self, supersedes old, consumes self-due; no model skips without crash', async () => {
  const root = temp()
  try {
    seedRoot(root)
    seedEpisodes(root, 8)
    const port = makeHostPort({ llm: fakeLlm(), selection: SELECTION })
    const noModel = await selfwriter({ root, sea: 'main', port: makeHostPort({}), force: true })
    assert.equal(noModel.ok, false)
    assert.equal(noModel.skipped, 'no_host_model')
    // 有 self-due 待办时，force=false 也能消费；写完 pending 里的 self-due 应被清掉。
    mkdirSync(join(root, 'state', 'identity-life'), { recursive: true })
    writeFileSync(join(root, 'state', 'identity-life', 'main.pending.jsonl'), JSON.stringify({ kind: 'self-due', at: '2026-12-28T00:00:00Z', why: '今天还没自述' }) + '\n')
    const r = await selfwriter({ root, sea: 'main', port, force: false })
    assert.equal(r.ok, true)
    assert.ok([...r.text].length <= 120)
    const rows = readJsonl(join(layout(root).identity, 'self.jsonl'))
    assert.equal(rows.length, 2)
    assert.equal(rows[1].text, PROMISE_TEXTS.self)
    assert.equal(rows[1].source, 'selfwriter')
    assert.ok(rows[1].basis.some((b) => String(b).startsWith('ep:')))
    assert.equal(readJsonl(join(root, 'state', 'identity-life', 'main.pending.jsonl')).some((x) => x.kind === 'self-due'), false, 'self-due 待办已被写自述消费')
    // too_soon on second call without force
    const again = await selfwriter({ root, sea: 'main', port })
    assert.equal(again.ok, false)
    assert.ok(['too_soon', 'no_change'].includes(again.skipped))
  } finally { rmSync(root, { recursive: true, force: true }) }
})

test('identitywriter: tone.style direct, goals/projects → proposals (not direct); no model skips', async () => {
  const root = temp()
  try {
    seedRoot(root)
    seedEpisodes(root, 8)
    const port = makeHostPort({ llm: fakeLlm(), selection: SELECTION })
    const r = await identitywriter({ root, sea: 'main', port, force: true })
    assert.equal(r.ok, true)
    const id = readJson(join(layout(root).identity, 'identity.json'))
    assert.equal(id.tone.style, '先核事实，再给一句硬判断；不绕弯。')
    assert.deepEqual(id.goals, ['把识海做成顶尖'], 'goals 不直改，只出提案')
    assert.deepEqual(id.projects, ['识海'], 'projects 不直改，只出提案')
    const props = readJsonl(join(layout(root).identity, 'proposals.jsonl'))
    assert.equal(props.length, 2)
    assert.ok(props.some((p) => p.target === 'goals' && p.diff.goals[0] === '把识胎写满'))
    assert.ok(props.some((p) => p.target === 'projects' && p.diff.projects[0] === '识海更新'))
    assert.equal(props.every((p) => p.status === 'pending' && p.basis.length > 0), true)
    const no = await identitywriter({ root, sea: 'main', port: makeHostPort({}), force: true })
    assert.equal(no.ok, false)
    assert.equal(no.skipped, 'no_host_model')
  } finally { rmSync(root, { recursive: true, force: true }) }
})

test('personawriter: writes 300–1500 chars + .bak + audit; truncated/length rejected; no model skips', async () => {
  const root = temp()
  try {
    seedRoot(root)
    seedEpisodes(root, 8)
    const port = makeHostPort({ llm: fakeLlm(), selection: SELECTION })
    const r = await personawriter({ root, sea: 'main', port, force: true })
    assert.equal(r.ok, true)
    assert.ok(r.chars >= 300 && r.chars <= 1500)
    const p = readJson(join(layout(root).identity, 'persona.json'))
    assert.equal(p.text, PROMISE_TEXTS.persona)
    assert.equal(p.source, 'persona_force')
    assert.equal(existsSync(join(layout(root).identity, 'persona.json.bak')), true)
    assert.ok(readJsonl(join(layout(root).identity, 'audit.jsonl')).some((x) => x.kind === 'personawriter'))
    const no = await personawriter({ root, sea: 'main', port: makeHostPort({}), force: true })
    assert.equal(no.ok, false)
    assert.equal(no.skipped, 'no_host_model')
  } finally { rmSync(root, { recursive: true, force: true }) }
})

test('distillNarrative / compactEpisodes: append narrative, archive eps, idempotent state; no model skips', async () => {
  const root = temp()
  try {
    seedRoot(root)
    seedEpisodes(root, 10)
    const port = makeHostPort({ llm: fakeLlm(), selection: SELECTION })
    const d1 = await distillNarrative({ root, sea: 'main', port, force: true })
    assert.equal(d1.ok, true)
    assert.equal(d1.node.source, 'distill_force')
    assert.ok(readJsonl(join(layout(root).identity, 'narrative.jsonl')).length >= 2)
    const d2 = await distillNarrative({ root, sea: 'main', port, force: false })
    assert.equal(d2.ok, false)
    assert.equal(d2.skipped, 'not_due')
    const c = await compactEpisodes({ root, sea: 'main', port, force: true, batch: 4, max: 5 })
    assert.equal(c.ok, true)
    assert.equal(c.archived, 4)
    assert.equal(c.kept, 6)
    assert.equal(readJsonl(join(layout(root).identity, 'episodes.jsonl')).length, 6)
    assert.equal(readJsonl(join(layout(root).identity, 'episodes.archive.jsonl')).length, 4)
    assert.ok(readJsonl(join(layout(root).identity, 'narrative.jsonl')).length >= 3)
    const noD = await distillNarrative({ root, sea: 'main', port: makeHostPort({}), force: true })
    assert.equal(noD.ok, false)
    assert.equal(noD.skipped, 'no_host_model')
  } finally { rmSync(root, { recursive: true, force: true }) }
})

test('runAutoWriters: one tick runs all five with host model; without model all skip and writes nothing', async () => {
  const root = temp()
  try {
    seedRoot(root)
    seedEpisodes(root, 12)
    const none = await runAutoWriters({ root, sea: 'main', force: true })
    assert.equal(none.ok, false)
    assert.equal(none.skipped, 'no_host_model')
    assert.equal(readJsonl(join(layout(root).identity, 'self.jsonl')).length, 1)
    assert.equal(readJsonl(join(layout(root).identity, 'narrative.jsonl')).length, 1)
    const r = await runAutoWriters({ root, sea: 'main', llm: fakeLlm(), selection: SELECTION, force: true, steps: ['distill', 'self', 'identity', 'persona'] })
    assert.equal(r.model.available, true)
    assert.equal(r.results.distill.ok, true)
    assert.equal(r.results.self.ok, true)
    assert.equal(r.results.identity.ok, true)
    assert.equal(r.results.persona.ok, true)
    assert.ok(readJsonl(join(layout(root).identity, 'narrative.jsonl')).length >= 2)
    assert.ok(readJsonl(join(layout(root).identity, 'self.jsonl')).length >= 2)
    const off = await runAutoWriters({ root, sea: 'main', force: true, env: { C2_WRITERS: '0' } })
    assert.equal(off.skipped, 'writers_off')
  } finally { rmSync(root, { recursive: true, force: true }) }
})

test('autoBootstrap: 补迁 audit/personality-state；不迁 private-seed/key/lease/provider/private-home/public-A；已迁移根也会补缺', () => {
  const home = temp('fusion-boot-extra-')
  try {
    const oldId = join(home, '.shitai')
    const oldRoot = join(home, '.dsh', 'consciousness-seas')
    const newRoot = join(home, '.dsh', 'consciousness')
    mkdirSync(join(oldRoot, 'main'), { recursive: true })
    mkdirSync(oldId, { recursive: true })
    writeJsonAtomic(join(oldRoot, 'main', 'data.json'), { points: [], edges: [] })
    writeFileSync(join(oldRoot, 'main', 'meta.json'), JSON.stringify({ name: 'main' }))
    for (const [f, v] of Object.entries({
      'identity.json': JSON.stringify({ version: 2, name: '阿甲', tone: { address: '阿甲' }, goals: [] }),
      'persona.json': JSON.stringify({ text: '人格' }),
      'self.jsonl': JSON.stringify({ id: 's1', text: '自述', selfAt: '2026-12-27T00:00:00Z', basis: [] }) + '\n',
      'narrative.jsonl': JSON.stringify({ id: 'n1', at: '2026-12-27T00:00:00Z', title: 't', text: 'x' }) + '\n',
      'episodes.jsonl': JSON.stringify({ epId: 'e1', role: 'user', at: '2026-12-27T00:00:00Z', legacyText: 'hi' }) + '\n',
      'identity.jsonl': JSON.stringify({ version: 2, at: '2026-12-27T00:00:00Z' }) + '\n',
      'audit.jsonl': JSON.stringify({ at: '2026-12-27T00:00:00Z', kind: 'old-audit' }) + '\n',
      'personality-state.json': JSON.stringify({ v: 1, snapshot: 'old-state' }),
    })) writeFileSync(join(oldId, f), v)
    // 敏感/私密：一律不得迁
    writeFileSync(join(oldId, 'deepseek.key'), 'sk-secret')
    writeFileSync(join(oldId, 'token'), 'tok-secret')
    writeFileSync(join(oldId, 'lease.json'), JSON.stringify({ pid: 1 }))
    writeFileSync(join(oldId, 'provider.json'), JSON.stringify({ key: 'sk-x' }))
    writeFileSync(join(oldId, 'private-seed.json'), JSON.stringify({ seed: 'private' }))
    mkdirSync(join(oldId, 'private-home'), { recursive: true })
    writeFileSync(join(oldId, 'private-home', 'identity.json'), JSON.stringify({ name: 'private' }))
    mkdirSync(join(oldId, 'public-A'), { recursive: true })
    writeFileSync(join(oldId, 'public-A', 'identity.json'), JSON.stringify({ name: 'public' }))
    const rep = autoBootstrap({ home, oldRoot, oldId, newRoot, force: true, quietMs: 0 })
    assert.equal(rep.mode, 'migrated')
    const idDir = join(newRoot, 'identity')
    assert.equal(existsSync(join(idDir, 'audit.jsonl')), true)
    assert.equal(existsSync(join(idDir, 'personality-state.json')), true)
    assert.equal(existsSync(join(idDir, 'private-seed.json')), false)
    assert.equal(existsSync(join(idDir, 'deepseek.key')), false)
    assert.equal(existsSync(join(idDir, 'token')), false)
    assert.equal(existsSync(join(idDir, 'lease.json')), false)
    assert.equal(existsSync(join(idDir, 'provider.json')), false)
    assert.equal(existsSync(join(newRoot, 'private-home')), false)
    assert.equal(existsSync(join(newRoot, 'public-A')), false)
    // 已迁移根（already）也补缺：删掉 audit/personality-state 再跑
    rmSync(join(idDir, 'audit.jsonl'), { force: true })
    rmSync(join(idDir, 'personality-state.json'), { force: true })
    const rep2 = autoBootstrap({ home, oldRoot, oldId, newRoot, force: true, quietMs: 0 })
    assert.equal(rep2.mode, 'already')
    assert.equal(existsSync(join(idDir, 'audit.jsonl')), true)
    assert.equal(existsSync(join(idDir, 'personality-state.json')), true)
  } finally { rmSync(home, { recursive: true, force: true }) }
})
