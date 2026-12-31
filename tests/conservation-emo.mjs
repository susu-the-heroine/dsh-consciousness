#!/usr/bin/env node
/**
 * 识海 · 情绪守恒自检（P0）
 * =============================
 * 对应三守恒里的「情绪守恒」（EmotionLaw）：
 *   - 衰减不膨胀：|a(t)| ≤ |a0|；保号；非负；不凭空造出新情绪
 *   - 回落到阈值内：长时间后 mix 清空，「这会儿」回平静
 *   - 可观测秩：obsRank 在时间重参数化/等距载体变换下不变，且 ≤ 样本数
 * 固定沙箱 fixture，不读真实识海、不联网；判据箱来自 judge-box --emo。
 */
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { decayMix } from '../assets/emotion.js'
import { currentMoodLine } from '../lib/moodword.js'
import { buildPoint } from '../lib/writer-js.js'
import { rawDecayOf } from '../lib/decay.js'

const MIN = 60000
const now = Date.now()
const judgeBox = fileURLToPath(new URL('../tools/judge-box.mjs', import.meta.url))
const tmp = mkdtempSync(join(tmpdir(), 'sea-emo-'))
const round3 = (n) => Math.round(Number(n) * 1000) / 1000
const clone = (x) => JSON.parse(JSON.stringify(x))
const state = () => ({ mix: { joy: 0.8, angry: 0.5, sad: 0.7 }, grudge: 0.2, at: now })
const sumMix = (m) => Object.values(m).reduce((a, b) => a + b, 0)

try {
  // 1) 衰减不膨胀、保号、不造新情绪、怨气不增。
  const base = state()
  const keys0 = Object.keys(base.mix).sort()
  let prev = clone(base)
  let prevSum = sumMix(prev.mix)
  for (const dt of [1, 3, 10, 30, 90, 240, 1440]) {
    const s = decayMix(clone(base), now + dt * MIN)
    assert.deepEqual(Object.keys(s.mix).sort(), keys0.filter((k) => k in s.mix), '衰减造出了新情绪：' + dt)
    for (const k of keys0) {
      const v0 = base.mix[k]
      const v = Number(s.mix[k] ?? 0)
      assert.ok(v >= 0, '情绪变负：' + k + ' ' + v)
      assert.ok(v <= v0 + 1e-9, '衰减膨胀：' + k + ' ' + v0 + '→' + v)
    }
    // 同半衰期内逐段更小；误差容 1e-9
    for (const k of Object.keys(s.mix)) {
      assert.ok((s.mix[k] ?? 0) <= (prev.mix[k] ?? 0) + 1e-9, '衰减不单调：' + k + ' dt=' + dt)
    }
    assert.ok(sumMix(s.mix) <= prevSum + 1e-9, '总强度上升：dt=' + dt)
    assert.ok(Number(s.grudge) <= Number(base.grudge) + 1e-9, '怨气上升')
    prev = s
    prevSum = sumMix(s.mix)
  }
  // 24 小时后跌破在场阈值 → 清空；页面回平静，不拿「发空」顶。
  const gone = decayMix(clone(base), now + 24 * 60 * MIN)
  assert.equal(Object.keys(gone.mix).length, 0, '24 小时还没回落：' + JSON.stringify(gone.mix))
  assert.equal(currentMoodLine(gone.mix), '平静', '回落后「这会儿」不是平静')

  // 2) 可观测秩：时间重参数化、等距载体（平移）不变；有界。
  // 轨迹取自 joy 的真实衰减：t=0,1,2,3,4,5 分钟
  const traj = [0, 1, 2, 3, 4, 5].map((t) => round3(decayMix(clone(base), now + t * MIN).mix.joy ?? 0))
  const rankOf = (xs) => new Set(xs.map((x) => round3(x))).size
  const r0 = rankOf(traj)
  assert.ok(r0 >= 2 && r0 <= traj.length, 'obsRank 越界：' + r0)

  const cases = [
    ['重参数化', traj.flatMap((x) => [x, x, x]), r0],           // 重复采样（同一段时间，更密）
    ['倒放', [...traj].reverse(), r0],                           // 时间轴倒放
    ['等距载体', traj.map((x) => round3(x + 0.5)), r0],          // 平移载体
    ['合并收敛', [traj[0], traj[1], traj[1], traj[2]], 3],       // 相邻合并 → 秩下降/不增
  ]
  const runBox = (b, a) => {
    const bf = join(tmp, 'b.json'); const af = join(tmp, 'a.json')
    writeFileSync(bf, JSON.stringify(b)); writeFileSync(af, JSON.stringify(a))
    const out = execFileSync(process.execPath, [judgeBox, '--emo', bf, af], { encoding: 'utf8' })
    const m = out.match(/obsRank\s+(\d+)\s*→\s*(\d+)/)
    assert.ok(m, '判据箱没报 obsRank：' + out.slice(0, 120))
    return { before: Number(m[1]), after: Number(m[2]), out }
  }
  for (const [name, after, wantRank] of cases) {
    const r = runBox(traj, after)
    assert.equal(r.before, r0, name + '：before 秩不该变')
    assert.equal(r.after, wantRank, name + '：after 秩不对')
    if (name === '合并收敛') assert.ok(r.after <= r.before, name + '：合并后秩该不增')
    else assert.equal(r.after, r.before, name + '：秩该不变')
  }
  // 判据箱自测路径也得能跑（EmotionLaw 挂钩）
  const selfOut = execFileSync(process.execPath, [judgeBox, '--selftest'], { encoding: 'utf8' })
  assert.ok(/Φ_emo/.test(selfOut), '判据箱 selftest 没跑 Φ_emo')

  // 3) 情绪-记忆耦合（写入侧打钉）：arousal 越高，初始强度越高、一年后留得越多。
  const pinned = [2, 5, 9].map((ar) => {
    const p = buildPoint({
      title: '高唤醒打钉测试' + ar,
      text: '这是一条用来验情绪打钉的沙箱记忆，内容足够长，不会被过滤。',
      kind: 'event', imp: 0.6, arousal: ar,
    }, [])
    return { ar, strength: Number(p.strength), ret: rawDecayOf(p, now + 335 * 86400000) }
  })
  assert.ok(pinned[0].strength < pinned[1].strength && pinned[1].strength < pinned[2].strength,
    '高 arousal 没把记忆打得更牢：' + JSON.stringify(pinned.map((x) => x.strength)))
  assert.ok(pinned[0].ret < pinned[1].ret && pinned[1].ret < pinned[2].ret,
    '高 arousal 没让一年后留得更多：' + JSON.stringify(pinned.map((x) => x.ret.toFixed(4))))

  console.log(`PASS 衰减不膨胀 · 保号 · 总强度不增 · 24h 回平静`)
  console.log(`PASS 可观测秩 · 轨迹秩 ${r0}；重参数化/倒放/平移/合并后不变或收敛`)
  console.log(`PASS 写入侧情绪打钉 · arousal 2/5/9 → 强度 ${pinned.map((x) => x.strength).join('/')}，一年后留存 ${pinned.map((x) => (x.ret * 100).toFixed(0) + '%').join('/')}`)
  console.log(`PASS 判据箱 Φ_emo 路径可跑（judge-box --emo / --selftest）`)
  console.log('未覆盖：运行中动态调制 λ_mem（衰减过程中改半衰期）和 MiddleBridge 中段碰撞；归下一层。')
} finally {
  try { rmSync(tmp, { recursive: true, force: true }) } catch {}
}
