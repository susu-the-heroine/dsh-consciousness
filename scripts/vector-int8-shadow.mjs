#!/usr/bin/env node
/**
 * int8 影子构建（T-P2-02，2026-12-31）
 * ====================================
 * 从现有 float32 向量（vectors.bin + vectors.idx.json）生成 int8 影子：
 *   vectors.i8.bin / vectors.i8.idx.json（每条 516B = float32 scale + 512×int8）。
 * 只写影子文件，不切默认读路；默认检索仍读 float32。A/B 时显式 C2_VEC_INT8=1。
 *
 * 用法：
 *   node scripts/vector-int8-shadow.mjs --sea=bench50000 [--root=<沙箱 root>] [--json] [--asym]
 *   --asym：另建一套非对称影子 vectors.i8a.*（per-vector min/max，520B/条），不动对称影子。
 * 安全：只读本海 bin+idx、只写本海影子文件；不写 vectors.json、不碰 live（无 --root 时按当前环境）。
 */
import { existsSync } from 'node:fs'
import { join } from 'node:path'

const argv = process.argv.slice(2)
const argOf = (k, d) => { const p = argv.find((a) => a.startsWith('--' + k + '=')); return p ? p.slice(k.length + 3) : d }
const hasFlag = (k) => argv.includes('--' + k)
const sea = argOf('sea', 'main')
const rootArg = argOf('root', '')
if (rootArg) {
  process.env.USERPROFILE = rootArg
  process.env.HOME = rootArg
  process.env.CONSCIOUSNESS_HOME = rootArg
}
const { SEAS_DIR } = await import('../lib/paths.js')
const VX = await import('../lib/vecidx.js')

const seaDir = join(SEAS_DIR, sea)
if (!existsSync(join(seaDir, 'vectors.bin')) || !existsSync(join(seaDir, 'vectors.idx.json'))) {
  console.error('[int8-shadow] 本海还没有 bin+idx：' + seaDir)
  process.exit(2)
}
const t0 = Date.now()
const asym = hasFlag('asym')
const r = asym ? VX.buildInt8AsymShadow(sea) : VX.buildInt8Shadow(sea)
if (!r) {
  console.error('[int8-shadow] 构建失败（bin 为空或不可读）：' + seaDir)
  process.exit(1)
}
const st = asym ? VX.int8AsymStats(sea) : VX.int8ShadowStats(sea)
const out = {
  sea, ms: Date.now() - t0, ...r, asym,
  floatBinBytes: VX.binBytes(sea),
  ratio: st.ratio,
  files: asym ? ['vectors.i8a.bin', 'vectors.i8a.idx.json'] : ['vectors.i8.bin', 'vectors.i8.idx.json'],
  note: asym ? '非对称影子；默认不读。A/B 设 C2_VEC_INT8=1;C2_VEC_INT8_ASYM=1。' : '影子文件；默认检索不读。A/B 时设 C2_VEC_INT8=1。',
}
console.log(hasFlag('json') ? JSON.stringify(out, null, 2) : `[int8-shadow] sea=${sea} entries=${out.entries} i8=${out.bytes}B float=${out.floatBinBytes}B ratio=${out.ratio} ms=${out.ms}`)
