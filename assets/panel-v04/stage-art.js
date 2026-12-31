import * as THREE from 'three'
import { EffectComposer } from './vendor/three/examples/jsm/postprocessing/EffectComposer.js'
import { RenderPass } from './vendor/three/examples/jsm/postprocessing/RenderPass.js'
import { UnrealBloomPass } from './vendor/three/examples/jsm/postprocessing/UnrealBloomPass.js'
import { OutputPass } from './vendor/three/examples/jsm/postprocessing/OutputPass.js'

// 四页各自的 3D hero：识海=记忆星系，识胎=金色双螺旋，三守恒=三环，这一轮=六节点金线。
// 只做视觉层，不动任何 v04 模块、数据、交互；老版 SVG/CSS 装饰全部不用。
const params = new URLSearchParams(location.search)
const CAPTURE = params.has('capture')
const FIXED_T = params.has('t') ? Number(params.get('t')) : null
const FIXED_DPR = params.has('dpr') ? Number(params.get('dpr')) : null
const REDUCE = !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches)

const VERT = /* glsl */`
varying vec2 vUv;
void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }
`

const COMMON = /* glsl */`
precision highp float;
uniform vec2 uRes;
uniform float uTime;
uniform vec2 uCenter;
uniform vec3 uAccent;
varying vec2 vUv;
float hash21(vec2 p){ vec3 p3 = fract(vec3(p.xyx) * 0.1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
float hash31(vec3 p3){ p3 = fract(p3 * 0.1031); p3 += dot(p3, p3.zyx + 31.32); return fract((p3.x + p3.y) * p3.z); }
float vnoise(vec3 x){
  vec3 i = floor(x), f = fract(x);
  f = f * f * (3.0 - 2.0 * f);
  float n000 = hash31(i + vec3(0,0,0)); float n100 = hash31(i + vec3(1,0,0));
  float n010 = hash31(i + vec3(0,1,0)); float n110 = hash31(i + vec3(1,1,0));
  float n001 = hash31(i + vec3(0,0,1)); float n101 = hash31(i + vec3(1,0,1));
  float n011 = hash31(i + vec3(0,1,1)); float n111 = hash31(i + vec3(1,1,1));
  return mix(mix(mix(n000,n100,f.x), mix(n010,n110,f.x), f.y),
             mix(mix(n001,n101,f.x), mix(n011,n111,f.x), f.y), f.z);
}
float fbm(vec3 p){
  float s = 0.0, a = 0.5;
  mat3 m = mat3(0.00, 0.80, 0.60, -0.80, 0.36, -0.48, -0.60, -0.48, 0.64);
  for(int i = 0; i < 5; i++){ s += a * vnoise(p); p = m * p * 2.02 + 7.1; a *= 0.5; }
  return s;
}
`;

// 背景：深空 + 一团暖金云气（全屏，先画）
const BG_VERT = /* glsl */`
varying vec2 vUv;
void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }
`
const BG_FRAG = /* glsl */`
${COMMON}
void main(){
  vec2 s = vUv;
  vec2 p = (s - uCenter) * vec2(uRes.x / uRes.y, 1.0) * 2.0;
  float r = length(p);
  vec3 col = vec3(0.0013, 0.0016, 0.0022);
  float n1 = fbm(vec3(p * 1.6, uTime * 0.030));
  float n2 = fbm(vec3(p * 3.4 + 2.0, -uTime * 0.045));
  float glow = exp(-r * r * 2.0) * 0.58 + exp(-r * 2.2) * 0.14;
  vec3 warm = vec3(0.95, 0.62, 0.26);
  vec3 tone = mix(warm, uAccent, smoothstep(0.34, 0.72, n2));
  col += mix(vec3(0.24, 0.11, 0.035), tone, clamp(n1 * 1.25, 0.0, 1.0)) * glow * (0.35 + 0.85 * n1) * 0.55;
  col += tone * pow(max(n2, 0.0), 3.0) * exp(-r * 2.6) * 0.14;
  col += uAccent * exp(-r * 1.5) * 0.055;
  gl_FragColor = vec4(max(col, 0.0), 1.0);
}
`

const GOLD_VERT = /* glsl */`
varying vec3 vN;
varying vec3 vV;
void main(){
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  vN = normalize(mat3(modelMatrix) * normal);
  vV = -mv.xyz;
  gl_Position = projectionMatrix * mv;
}
`
const GOLD_FRAG = /* glsl */`
uniform float uTime;
uniform float uBright;
uniform vec3 uTint;
uniform float uTintAmt;
varying vec3 vN;
varying vec3 vV;
void main(){
  vec3 N = normalize(vN);
  vec3 V = normalize(vV);
  float ndv = max(dot(N, V), 0.0);
  vec3 L1 = normalize(vec3(-0.35, 0.75, 0.60));
  vec3 L2 = normalize(vec3(0.65, -0.25, 0.55));
  vec3 L3 = normalize(vec3(0.0, 0.35, -0.90));
  float d1 = max(dot(N, L1), 0.0);
  float d2 = max(dot(N, L2), 0.0);
  float d3 = max(dot(N, L3), 0.0);
  float spec1 = pow(max(dot(reflect(-L1, N), V), 0.0), 55.0);
  float spec2 = pow(max(dot(reflect(-L2, N), V), 0.0), 26.0);
  float fres = pow(1.0 - ndv, 3.0);
  vec3 dark = vec3(0.075, 0.038, 0.012);
  vec3 mid = vec3(0.56, 0.32, 0.10);
  vec3 hi = vec3(1.0, 0.79, 0.43);
  vec3 base = mix(dark, mid, 0.28 + 0.58 * d1 + 0.22 * d3);
  base = mix(base, hi, 0.30 * d2 + 0.26 * pow(d1, 3.0));
  base += vec3(1.0, 0.88, 0.62) * (spec1 * 1.35 + spec2 * 0.50);
  base += hi * fres * 0.55;
  base += uTint * 0.06;
  // 彩色金属：给环/链/节点换色，仍保留金属高光
  vec3 tinted = uTint * (0.20 + 0.78 * (0.55 * d1 + 0.35 * d2 + 0.35 * d3))
    + uTint * spec1 * 1.7
    + uTint * fres * 0.78
    + vec3(1.0, 0.98, 0.94) * spec2 * 0.45;
  base = mix(base, tinted, uTintAmt);
  gl_FragColor = vec4(base * uBright, 1.0);
}
`

const POINT_VERT = /* glsl */`
attribute float aSize;
attribute vec3 aColor;
attribute float aPhase;
uniform float uTime;
uniform float uDpr;
varying vec3 vColor;
varying float vTw;
void main(){
  vColor = aColor;
  vTw = 0.62 + 0.38 * sin(uTime * 1.5 + aPhase * 6.2831);
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  gl_Position = projectionMatrix * mv;
  gl_PointSize = aSize * uDpr * (0.72 + 0.28 * vTw);
}
`
const POINT_FRAG = /* glsl */`
varying vec3 vColor;
varying float vTw;
void main(){
  vec2 c = gl_PointCoord - 0.5;
  float d = length(c);
  if (d > 0.5) discard;
  float core = exp(-d * d * 26.0);
  float halo = exp(-d * 7.0) * 0.32;
  float a = clamp((core + halo) * vTw, 0.0, 1.0);
  gl_FragColor = vec4(vColor, a);
}
`

function mulberry32(seed){
  let a = seed >>> 0
  return function(){
    a |= 0; a = (a + 0x6D2B79F5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}
const lerp = (a, b, t) => a + (b - a) * t
const clamp01 = (v) => Math.min(1, Math.max(0, v))

function goldMat(tint, bright = 1.0, tintAmt = 0.0){
  return new THREE.ShaderMaterial({
    vertexShader: GOLD_VERT,
    fragmentShader: GOLD_FRAG,
    uniforms: {
      uTime: { value: 0 },
      uBright: { value: bright },
      uTint: { value: new THREE.Vector3(tint[0], tint[1], tint[2]) },
      uTintAmt: { value: tintAmt },
    },
  })
}

function pointsMesh(items, opts = {}){
  const n = items.length
  const pos = new Float32Array(n * 3)
  const col = new Float32Array(n * 3)
  const siz = new Float32Array(n)
  const pha = new Float32Array(n)
  for (let i = 0; i < n; i++) {
    const it = items[i]
    pos[i * 3] = it.p[0]; pos[i * 3 + 1] = it.p[1]; pos[i * 3 + 2] = it.p[2]
    col[i * 3] = it.c[0]; col[i * 3 + 1] = it.c[1]; col[i * 3 + 2] = it.c[2]
    siz[i] = it.s
    pha[i] = it.ph ?? Math.random()
  }
  const geo = new THREE.BufferGeometry()
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3))
  geo.setAttribute('aColor', new THREE.BufferAttribute(col, 3))
  geo.setAttribute('aSize', new THREE.BufferAttribute(siz, 1))
  geo.setAttribute('aPhase', new THREE.BufferAttribute(pha, 1))
  const mat = new THREE.ShaderMaterial({
    vertexShader: POINT_VERT,
    fragmentShader: POINT_FRAG,
    uniforms: {
      uTime: { value: 0 },
      uDpr: { value: 1.5 },
    },
    transparent: true,
    depthWrite: false,
    depthTest: true,
    blending: THREE.AdditiveBlending,
  })
  const pts = new THREE.Points(geo, mat)
  pts.frustumCulled = false
  if (opts.order != null) pts.renderOrder = opts.order
  return pts
}

function makeStars(seed, accent){
  const rnd = mulberry32(seed)
  const items = []
  for (let i = 0; i < 920; i++) {
    const x = (rnd() * 2 - 1) * 7.6
    const y = (rnd() * 2 - 1) * 1.15
    const z = -2.6 - rnd() * 1.2
    const k = 0.55 + rnd() * 0.7
    const pick = rnd()
    let c
    if (pick < 0.62) c = [1.0 * k, 0.86 * k, 0.62 * k]
    else if (pick < 0.84) c = [accent[0] * k, accent[1] * k, accent[2] * k]
    else c = [0.72 * k, 0.86 * k, 1.0 * k]
    items.push({ p: [x, y, z], c, s: 0.65 + rnd() * 1.5, ph: rnd() })
  }
  return pointsMesh(items, { order: 2 })
}

function makeDust(seed, accent, spread = 1.9){
  const rnd = mulberry32(seed)
  const items = []
  for (let i = 0; i < 520; i++) {
    const a = rnd() * Math.PI * 2
    const r = 0.14 + Math.pow(rnd(), 0.7) * spread
    const z = (rnd() * 2 - 1) * 0.7
    const k = 0.35 + rnd() * 0.75
    const useAccent = rnd() < 0.42
    const base = useAccent ? accent : [1.0, 0.76, 0.40]
    items.push({ p: [Math.cos(a) * r, Math.sin(a) * r * 0.72, z], c: [base[0] * k, base[1] * k, base[2] * k], s: 0.7 + rnd() * 1.9, ph: rnd() })
  }
  return pointsMesh(items, { order: 1 })
}

// ---------------- 四个场景：更细的层次 + 辅色（识海紫罗盘 / 识胎玫红 / 三守恒三色 / 这一轮青色） ----------------
const C = {
  gold: [1.0, 0.84, 0.54],
  warm: [1.0, 0.92, 0.74],
  violet: [0.64, 0.46, 1.0],
  lavender: [0.82, 0.72, 1.0],
  rose: [1.0, 0.42, 0.56],
  pink: [1.0, 0.68, 0.74],
  azure: [0.38, 0.72, 1.0],
  ice: [0.72, 0.88, 1.0],
  teal: [0.28, 0.86, 0.88],
  mint: [0.70, 1.0, 0.96],
}

function sceneMemory(){
  const rnd = mulberry32(1101)
  const root = new THREE.Group()
  const tilt = new THREE.Group()
  const spin = new THREE.Group()
  root.add(tilt)
  tilt.add(spin)
  tilt.rotation.x = 1.02
  tilt.rotation.z = 0.10

  // 记忆星系：金色旋臂 + 紫/蓝星尘
  const items = []
  for (let i = 0; i < 17000; i++) {
    const arm = i % 3
    const t = Math.pow(rnd(), 0.60)
    const r = 0.10 + t * 1.00
    const ang = arm * (Math.PI * 2 / 3) + r * 2.05 + (rnd() - 0.5) * 0.62
    const thick = (rnd() - 0.5) * (0.028 + 0.105 * t)
    const x = Math.cos(ang) * r + (rnd() - 0.5) * 0.055
    const z = Math.sin(ang) * r + (rnd() - 0.5) * 0.055
    const inner = 1 - t
    const k = (0.42 + rnd() * 0.58) * (0.52 + 0.68 * inner)
    const pick = rnd()
    let base
    if (pick < 0.66) base = [1.0, 0.76, 0.40]
    else if (pick < 0.86) base = C.violet
    else base = [0.62, 0.78, 1.0]
    const c = [base[0] * k, base[1] * k, base[2] * k]
    items.push({ p: [x, thick, z], c, s: 0.65 + rnd() * 1.5 + (rnd() > 0.88 ? 1.2 : 0), ph: rnd() })
  }
  spin.add(pointsMesh(items, { order: 1 }))

  // 记忆光珠：金白 + 淡紫
  const beads = []
  const halos = []
  for (let i = 0; i < 96; i++) {
    const arm = i % 3
    const r = 0.42 + rnd() * 0.70
    const ang = arm * (Math.PI * 2 / 3) + r * 2.05 + (rnd() - 0.5) * 0.58
    const p = [Math.cos(ang) * r, (rnd() - 0.5) * 0.04, Math.sin(ang) * r]
    const isViolet = rnd() < 0.42
    const k = 0.74 + rnd() * 0.26
    const c = isViolet ? [C.lavender[0] * k, C.lavender[1] * k, C.lavender[2] * k] : [1.0 * k, 0.90 * k, 0.68 * k]
    beads.push({ p, c, s: 3.0 + rnd() * 4.0, ph: rnd() })
    halos.push({ p, c: isViolet ? [0.28, 0.20, 0.48] : [0.34, 0.24, 0.12], s: 12 + rnd() * 16, ph: rnd() })
  }
  spin.add(pointsMesh(beads, { order: 2 }))
  spin.add(pointsMesh(halos, { order: 1 }))

  // 轨道（金 + 紫）
  for (const [rad, br, mat] of [
    [0.82, 0.78, goldMat(C.gold, 0.78)],
    [1.06, 0.42, goldMat(C.violet, 0.9, 0.85)],
  ]) {
    const torus = new THREE.Mesh(new THREE.TorusGeometry(rad, 0.0035, 6, 220), mat)
    torus.rotation.x = Math.PI / 2
    tilt.add(torus)
  }
  // 亮核
  spin.add(pointsMesh([
    { p: [0, 0, 0], c: [1.0, 0.94, 0.80], s: 15, ph: 0.2 },
    { p: [0, 0, 0], c: [0.34, 0.24, 0.14], s: 54, ph: 0.7 },
    { p: [0, 0, 0], c: [0.18, 0.12, 0.10], s: 128, ph: 0.1 },
  ], { order: 2 }))

  // 罗盘：外圈刻度 + 内圈 + 八向线 + 方位宝石 + 指针
  const dial = new THREE.Group()
  dial.rotation.x = 0.18
  dial.rotation.z = -0.05
  root.add(dial)
  const dialInner = new THREE.Group()
  dial.add(dialInner)
  const matGold = goldMat(C.gold, 0.95)
  const matViolet = goldMat(C.violet, 1.05, 0.92)
  const matWhite = goldMat(C.warm, 1.15)
  for (const [rad, tube, mat] of [
    [0.955, 0.0058, matGold],
    [0.905, 0.0028, matViolet],
    [0.615, 0.0038, matGold],
    [0.585, 0.0022, matViolet],
  ]) {
    const m = new THREE.Mesh(new THREE.TorusGeometry(rad, tube, 8, 260), mat)
    if (rad < 0.8) dialInner.add(m); else dial.add(m)
  }
  const tickShort = new THREE.BoxGeometry(0.0052, 0.024, 0.0052)
  const tickMid = new THREE.BoxGeometry(0.0060, 0.038, 0.0060)
  const tickLong = new THREE.BoxGeometry(0.0075, 0.052, 0.0075)
  for (let i = 0; i < 96; i++) {
    const a = (i / 96) * Math.PI * 2
    const major = i % 8 === 0
    const mid = i % 4 === 0
    const m = new THREE.Mesh(major ? tickLong : (mid ? tickMid : tickShort), major ? matViolet : matGold)
    const rr = major ? 0.926 : (mid ? 0.930 : 0.934)
    m.position.set(Math.cos(a) * rr, Math.sin(a) * rr, 0)
    m.rotation.z = a - Math.PI / 2
    dial.add(m)
  }
  for (let i = 0; i < 48; i++) {
    const a = (i / 48) * Math.PI * 2
    const m = new THREE.Mesh(i % 6 === 0 ? tickMid : tickShort, i % 6 === 0 ? matViolet : matGold)
    m.scale.setScalar(i % 6 === 0 ? 0.78 : 0.55)
    m.position.set(Math.cos(a) * 0.642, Math.sin(a) * 0.642, 0)
    m.rotation.z = a - Math.PI / 2
    dialInner.add(m)
  }
  // 八向射线
  const rays = new THREE.Group()
  for (let i = 0; i < 8; i++) {
    const a = i * Math.PI / 4
    const len = i % 2 === 0 ? 0.30 : 0.18
    const m = new THREE.Mesh(new THREE.BoxGeometry(i % 2 === 0 ? 0.0030 : 0.0020, len, 0.0018), i % 2 === 0 ? matGold : matViolet)
    m.position.set(Math.cos(a) * 0.44, Math.sin(a) * 0.44, 0)
    m.rotation.z = a - Math.PI / 2
    rays.add(m)
  }
  dialInner.add(rays)
  // 方位宝石（四正 + 四隅）
  const gemGeo = new THREE.OctahedronGeometry(0.030, 0)
  const gemSmall = new THREE.OctahedronGeometry(0.019, 0)
  const gemPts = []
  for (let i = 0; i < 4; i++) {
    const a = i * Math.PI / 2
    const p = [Math.cos(a) * 0.955, Math.sin(a) * 0.955, 0]
    const m = new THREE.Mesh(gemGeo, i % 2 === 0 ? matWhite : matViolet)
    m.position.set(p[0], p[1], p[2])
    m.rotation.z = a
    dial.add(m)
    gemPts.push({ p, c: i % 2 === 0 ? [1.0, 0.92, 0.74] : [0.74, 0.62, 1.0], s: 12, ph: rnd() })
  }
  for (let i = 0; i < 4; i++) {
    const a = Math.PI / 4 + i * Math.PI / 2
    const p = [Math.cos(a) * 0.945, Math.sin(a) * 0.945, 0]
    const m = new THREE.Mesh(gemSmall, matViolet)
    m.position.set(p[0], p[1], p[2])
    dial.add(m)
  }
  for (let i = 0; i < 4; i++) {
    const a = i * Math.PI / 2
    const p = [Math.cos(a) * 0.600, Math.sin(a) * 0.600, 0]
    const m = new THREE.Mesh(gemSmall, i % 2 === 0 ? matGold : matViolet)
    m.position.set(p[0], p[1], p[2])
    dialInner.add(m)
    gemPts.push({ p, c: i % 2 === 0 ? [1.0, 0.86, 0.58] : [0.72, 0.58, 1.0], s: 8, ph: rnd() })
  }
  dial.add(pointsMesh(gemPts, { order: 3 }))
  // 指针
  const needle = new THREE.Group()
  needle.rotation.z = -0.55
  const nMain = new THREE.Mesh(new THREE.ConeGeometry(0.0135, 0.30, 4), matWhite)
  nMain.position.y = 0.24
  const nTail = new THREE.Mesh(new THREE.ConeGeometry(0.0115, 0.16, 4), matViolet)
  nTail.rotation.z = Math.PI
  nTail.position.y = -0.10
  needle.add(nMain, nTail)
  dial.add(needle)
  const pivot = new THREE.Mesh(new THREE.SphereGeometry(0.020, 16, 16), matWhite)
  dial.add(pivot)

  // 一道斜穿的三维细环，给罗盘一点纵深
  const armillary = new THREE.Mesh(new THREE.TorusGeometry(1.02, 0.0022, 6, 220), goldMat(C.violet, 0.8, 0.85))
  armillary.rotation.set(1.15, 0.35, 0.2)
  root.add(armillary)

  return {
    root,
    update(t){
      spin.rotation.y = t * 0.16
      tilt.rotation.x = 1.02 + 0.04 * Math.sin(t * 0.13)
      tilt.rotation.z = 0.10 + 0.05 * Math.sin(t * 0.09)
      dial.rotation.z = -0.05 + t * 0.030
      dialInner.rotation.z = -t * 0.065
      rays.rotation.z = t * 0.045
      needle.rotation.z = -0.55 + Math.sin(t * 0.22) * 0.42
      armillary.rotation.y = 0.35 + t * 0.10
      armillary.rotation.x = 1.15 + 0.10 * Math.sin(t * 0.17)
      root.position.y = 0.02 * Math.sin(t * 0.30)
    },
  }
}

function sceneIdentity(){
  const rnd = mulberry32(2202)
  const root = new THREE.Group()
  const inner = new THREE.Group()
  root.add(inner)
  inner.rotation.z = 0.16
  inner.rotation.x = 0.06
  const H = 0.86
  const R = 0.29
  const turns = 5.3
  const goldTube = goldMat(C.gold, 1.34)
  const roseTube = goldMat(C.rose, 1.32, 0.9)
  const goldBead = goldMat(C.warm, 1.9)
  const roseBead = goldMat(C.pink, 1.85, 0.85)
  const rodMat = goldMat([1.0, 0.68, 0.56], 1.12, 0.55)
  const geoBead = new THREE.SphereGeometry(0.028, 16, 16)
  const geoEnd = new THREE.SphereGeometry(0.015, 12, 12)
  const geoRod = new THREE.CylinderGeometry(0.0042, 0.0042, 1, 6)

  for (let st = 0; st < 2; st++) {
    const pts = []
    for (let i = 0; i <= 100; i++) {
      const y = lerp(-H, H, i / 100)
      const ang = y * turns + st * Math.PI
      pts.push(new THREE.Vector3(Math.cos(ang) * R, y, Math.sin(ang) * R))
    }
    const curve = new THREE.CatmullRomCurve3(pts, false, 'catmullrom', 0.5)
    const tube = new THREE.Mesh(new THREE.TubeGeometry(curve, 240, 0.0105, 8, false), st === 0 ? goldTube : roseTube)
    inner.add(tube)
  }

  // 链上金尘（金 + 玫红）
  const items = []
  for (let i = 0; i < 2000; i++) {
    const st = i % 2
    const y = lerp(-H, H, rnd())
    const ang = y * turns + st * Math.PI + (rnd() - 0.5) * 0.24
    const rad = R + (rnd() - 0.5) * 0.080
    const k = 0.38 + rnd() * 0.72
    const base = st === 0 ? (rnd() < 0.8 ? C.gold : C.warm) : (rnd() < 0.8 ? C.rose : C.pink)
    items.push({ p: [Math.cos(ang) * rad, y, Math.sin(ang) * rad], c: [base[0] * k, base[1] * k, base[2] * k], s: 0.75 + rnd() * 1.7, ph: rnd() })
  }
  inner.add(pointsMesh(items, { order: 1 }))

  // 横档：细金杆 + 两端彩珠
  for (let i = 0; i < 26; i++) {
    const y = lerp(-0.78, 0.78, i / 25)
    const a0 = y * turns
    const a1 = a0 + Math.PI
    const p0 = new THREE.Vector3(Math.cos(a0) * R, y, Math.sin(a0) * R)
    const p1 = new THREE.Vector3(Math.cos(a1) * R, y, Math.sin(a1) * R)
    const dir = new THREE.Vector3().subVectors(p1, p0)
    const len = dir.length()
    const rod = new THREE.Mesh(geoRod, rodMat)
    rod.scale.y = len
    rod.position.copy(p0).add(p1).multiplyScalar(0.5)
    rod.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.clone().normalize())
    inner.add(rod)
    const e0 = new THREE.Mesh(geoEnd, goldBead); e0.position.copy(p0); inner.add(e0)
    const e1 = new THREE.Mesh(geoEnd, roseBead); e1.position.copy(p1); inner.add(e1)
  }

  // 节点大珠 + 光晕
  const beads = []
  const halos = []
  for (let i = 0; i < 14; i++) {
    const st = i % 2
    const y = -0.76 + i * 0.117
    const ang = y * turns + st * Math.PI
    const p = [Math.cos(ang) * R, y, Math.sin(ang) * R]
    const m = new THREE.Mesh(geoBead, st === 0 ? goldBead : roseBead)
    m.position.set(p[0], p[1], p[2])
    inner.add(m)
    beads.push({ p, c: st === 0 ? [1.0, 0.92, 0.74] : [1.0, 0.74, 0.80], s: 5.5, ph: rnd() })
    halos.push({ p, c: st === 0 ? [0.36, 0.26, 0.14] : [0.42, 0.20, 0.26], s: 18, ph: rnd() })
  }
  inner.add(pointsMesh(beads, { order: 2 }))
  inner.add(pointsMesh(halos, { order: 1 }))

  // 中轴上的三颗胎心
  for (const [y, mat, col] of [[-0.30, goldBead, [1.0, 0.90, 0.68]], [0.0, roseBead, [1.0, 0.76, 0.82]], [0.30, goldBead, [1.0, 0.90, 0.68]]]) {
    const m = new THREE.Mesh(new THREE.SphereGeometry(0.020, 14, 14), mat)
    m.position.set(0, y, 0)
    inner.add(m)
    inner.add(pointsMesh([{ p: [0, y, 0], c: col, s: 7, ph: rnd() }], { order: 2 }))
  }

  // 双环 + 环上刻度
  const rg1 = new THREE.Group()
  rg1.rotation.set(1.15, 0.2, 0.3)
  rg1.add(new THREE.Mesh(new THREE.TorusGeometry(0.64, 0.0052, 6, 200), goldMat(C.gold, 0.9)))
  for (let i = 0; i < 12; i++) {
    const a = i * Math.PI / 6
    const gem = new THREE.Mesh(new THREE.OctahedronGeometry(0.011, 0), i % 3 === 0 ? goldMat(C.warm, 1.5) : goldMat(C.gold, 1.1))
    gem.position.set(Math.cos(a) * 0.64, Math.sin(a) * 0.64, 0)
    rg1.add(gem)
  }
  inner.add(rg1)
  const rg2 = new THREE.Group()
  rg2.rotation.set(0.55, 0.95, 0.2)
  rg2.add(new THREE.Mesh(new THREE.TorusGeometry(0.74, 0.0040, 6, 200), goldMat(C.rose, 0.95, 0.85)))
  for (let i = 0; i < 18; i++) {
    const a = i * Math.PI / 9
    const gem = new THREE.Mesh(new THREE.OctahedronGeometry(0.0095, 0), i % 3 === 0 ? roseBead : goldMat(C.rose, 1.1, 0.85))
    gem.position.set(Math.cos(a) * 0.74, Math.sin(a) * 0.74, 0)
    rg2.add(gem)
  }
  inner.add(rg2)

  return {
    root,
    update(t){
      inner.rotation.y = 0.55 * Math.sin(t * 0.20)
      inner.rotation.z = 0.16 + 0.05 * Math.sin(t * 0.17)
      root.position.y = 0.035 * Math.sin(t * 0.45)
      rg1.rotation.z = 0.3 + t * 0.10
      rg1.rotation.x = 1.15 + 0.08 * Math.sin(t * 0.21)
      rg2.rotation.y = 0.95 - t * 0.09
      rg2.rotation.z = 0.2 + 0.12 * Math.sin(t * 0.18)
    },
  }
}

function sceneConservation(){
  const rnd = mulberry32(3303)
  const root = new THREE.Group()
  const ringCfg = [
    { tint: C.gold, amt: 0.0, bright: 1.22, bead: C.warm, halo: [0.36, 0.26, 0.14] },
    { tint: C.azure, amt: 0.92, bright: 1.36, bead: C.ice, halo: [0.16, 0.28, 0.46] },
    { tint: C.rose, amt: 0.92, bright: 1.32, bead: C.pink, halo: [0.44, 0.18, 0.26] },
  ]
  const rings = []
  for (let i = 0; i < 3; i++) {
    const cfg = ringCfg[i]
    const g = new THREE.Group()
    const mat = goldMat(cfg.tint, cfg.bright, cfg.amt)
    const matDim = goldMat(cfg.tint, cfg.bright * 0.62, cfg.amt)
    g.add(new THREE.Mesh(new THREE.TorusGeometry(0.77, 0.0185, 20, 220), mat))
    g.add(new THREE.Mesh(new THREE.TorusGeometry(0.868, 0.0048, 8, 220), matDim))
    g.add(new THREE.Mesh(new THREE.TorusGeometry(0.676, 0.0038, 8, 200), matDim))
    // 外环刻度宝石
    for (let j = 0; j < 24; j++) {
      const a = j * Math.PI * 2 / 24
      const major = j % 6 === 0
      const gem = new THREE.Mesh(new THREE.OctahedronGeometry(major ? 0.014 : 0.008, 0), major ? mat : matDim)
      gem.position.set(Math.cos(a) * 0.868, Math.sin(a) * 0.868, 0)
      gem.rotation.z = a
      g.add(gem)
    }
    // 三颗卫星
    for (let j = 0; j < 3; j++) {
      const a = j * Math.PI * 2 / 3 + i * 0.8
      const sat = new THREE.Mesh(new THREE.SphereGeometry(0.016, 12, 12), goldMat(cfg.bead, 1.9, cfg.amt * 0.5))
      sat.position.set(Math.cos(a) * 0.868, Math.sin(a) * 0.868, 0)
      g.add(sat)
    }
    // 环上金尘 + 光珠
    const items = []
    const beads = []
    const halos = []
    for (let j = 0; j < 190; j++) {
      const a = rnd() * Math.PI * 2
      const rr = 0.77 + (rnd() - 0.5) * 0.045
      const k = 0.32 + rnd() * 0.68
      items.push({ p: [Math.cos(a) * rr, Math.sin(a) * rr, (rnd() - 0.5) * 0.05], c: [cfg.tint[0] * k, cfg.tint[1] * k, cfg.tint[2] * k], s: 0.75 + rnd() * 1.7, ph: rnd() })
    }
    for (let j = 0; j < 8; j++) {
      const a = j * Math.PI / 4 + i * 0.6 + rnd() * 0.2
      const p = [Math.cos(a) * 0.77, Math.sin(a) * 0.77, 0]
      const k = 0.8 + rnd() * 0.2
      beads.push({ p, c: [cfg.bead[0] * k, cfg.bead[1] * k, cfg.bead[2] * k], s: 4.0 + rnd() * 2.6, ph: rnd() })
      halos.push({ p, c: cfg.halo, s: 15 + rnd() * 10, ph: rnd() })
    }
    g.add(pointsMesh(items, { order: 1 }))
    g.add(pointsMesh(beads, { order: 2 }))
    g.add(pointsMesh(halos, { order: 1 }))
    g.userData.base = { x: 1.02, y: i * (Math.PI * 2 / 3), z: 0.18 }
    g.rotation.set(g.userData.base.x, g.userData.base.y, g.userData.base.z)
    root.add(g)
    rings.push(g)
  }
  // 中心核 + 三色星点
  const core = new THREE.Mesh(new THREE.SphereGeometry(0.040, 20, 20), goldMat(C.warm, 2.0))
  root.add(core)
  const corePts = []
  for (let i = 0; i < 3; i++) {
    const a = i * Math.PI * 2 / 3
    corePts.push({ p: [Math.cos(a) * 0.16, Math.sin(a) * 0.16, 0], c: ringCfg[i].tint, s: 9, ph: rnd() })
  }
  corePts.push({ p: [0, 0, 0], c: [1.0, 0.94, 0.78], s: 12, ph: 0.2 })
  corePts.push({ p: [0, 0, 0], c: [0.34, 0.26, 0.20], s: 46, ph: 0.7 })
  root.add(pointsMesh(corePts, { order: 3 }))

  return {
    root,
    update(t){
      root.rotation.y = t * 0.20
      root.rotation.x = 0.10 * Math.sin(t * 0.17)
      root.position.y = 0.03 * Math.sin(t * 0.36)
      rings.forEach((g, i) => {
        g.rotation.x = g.userData.base.x + 0.07 * Math.sin(t * 0.22 + i * 1.3)
        g.rotation.y = g.userData.base.y + 0.10 * Math.sin(t * 0.19 + i * 0.8)
      })
    },
  }
}

function sceneTurn(){
  const rnd = mulberry32(4404)
  const root = new THREE.Group()
  const cy = (x) => 0.30 * Math.sin(x * 1.25 + 0.35) + 0.08 * Math.sin(x * 2.7)
  const cz = (x) => 0.22 * Math.cos(x * 1.15 + 0.2)
  const pts = []
  for (let x = -1.95; x <= 1.951; x += 0.065) pts.push(new THREE.Vector3(x, cy(x), cz(x)))
  const curve = new THREE.CatmullRomCurve3(pts, false, 'catmullrom', 0.5)
  root.add(new THREE.Mesh(new THREE.TubeGeometry(curve, 320, 0.0130, 8, false), goldMat(C.gold, 1.62)))

  // 伴线：青色细丝，与主线错开
  const pts2 = []
  for (let x = -1.95; x <= 1.951; x += 0.065) pts2.push(new THREE.Vector3(x, cy(x) + 0.055 * Math.sin(x * 4.2 + 1.0) - 0.02, cz(x) + 0.05 * Math.cos(x * 3.1)))
  const curve2 = new THREE.CatmullRomCurve3(pts2, false, 'catmullrom', 0.5)
  root.add(new THREE.Mesh(new THREE.TubeGeometry(curve2, 300, 0.0060, 6, false), goldMat(C.teal, 1.35, 0.92)))

  // 六个节点：金珠 + 金环 + 青环 + 刻度
  const beads = []
  const halos = []
  const nodeGeo = new THREE.SphereGeometry(0.050, 18, 18)
  const tickGeo = new THREE.OctahedronGeometry(0.0085, 0)
  for (let i = 0; i < 6; i++) {
    const x = -1.9 + i * 0.76
    const p = [x, cy(x), cz(x)]
    const node = new THREE.Mesh(nodeGeo, goldMat(C.warm, 2.1))
    node.position.set(p[0], p[1], p[2])
    root.add(node)
    const r1 = new THREE.Mesh(new THREE.TorusGeometry(0.105, 0.0048, 6, 78), goldMat(C.gold, 1.15))
    r1.position.set(p[0], p[1], p[2])
    root.add(r1)
    const r2 = new THREE.Mesh(new THREE.TorusGeometry(0.150, 0.0036, 6, 90), goldMat(C.teal, 1.2, 0.92))
    r2.position.set(p[0], p[1], p[2])
    root.add(r2)
    for (let j = 0; j < 8; j++) {
      const a = j * Math.PI / 4 + i * 0.35
      const tk = new THREE.Mesh(tickGeo, j % 2 === 0 ? goldMat(C.mint, 1.35) : goldMat(C.teal, 1.2, 0.9))
      tk.position.set(p[0] + Math.cos(a) * 0.150, p[1] + Math.sin(a) * 0.150, p[2])
      root.add(tk)
    }
    beads.push({ p, c: [1.0, 0.93, 0.74], s: 6.5, ph: rnd() })
    halos.push({ p, c: [0.22, 0.40, 0.40], s: 24, ph: rnd() })
  }
  root.add(pointsMesh(beads, { order: 2 }))
  root.add(pointsMesh(halos, { order: 1 }))

  // 沿线星火：金 + 青两色
  const sparks = []
  const sparkU = []
  const sparkCol = []
  for (let i = 0; i < 130; i++) {
    const u = (i / 130 + rnd() * 0.008) % 1
    sparkU.push(u)
    const p = curve.getPointAt(u)
    const isTeal = rnd() < 0.4
    const k = 0.55 + rnd() * 0.45
    const base = isTeal ? C.mint : [1.0, 0.86, 0.58]
    sparkCol.push(base)
    sparks.push({ p: [p.x, p.y, p.z], c: [base[0] * k, base[1] * k, base[2] * k], s: 1.1 + rnd() * 2.1, ph: rnd() })
  }
  const sparkMesh = pointsMesh(sparks, { order: 2 })
  root.add(sparkMesh)
  const spPos = sparkMesh.geometry.attributes.position
  const spCol = sparkMesh.geometry.attributes.aColor
  const pulseGold = new THREE.Mesh(new THREE.SphereGeometry(0.024, 12, 12), goldMat(C.warm, 2.3))
  const pulseTeal = new THREE.Mesh(new THREE.SphereGeometry(0.020, 12, 12), goldMat(C.mint, 2.2, 0.85))
  root.add(pulseGold); root.add(pulseTeal)

  return {
    root,
    update(t){
      root.rotation.y = 0.20 * Math.sin(t * 0.22)
      root.rotation.x = -0.08 + 0.04 * Math.sin(t * 0.30)
      root.rotation.z = -0.03
      root.position.y = 0.03 * Math.sin(t * 0.40)
      for (let i = 0; i < 130; i++) {
        const u = (sparkU[i] + t * 0.045) % 1
        const p = curve.getPointAt(u)
        spPos.setXYZ(i, p.x, p.y, p.z)
        const tw = 0.55 + 0.45 * Math.sin(t * 2.0 + i * 1.7)
        const c = sparkCol[i]
        spCol.setXYZ(i, c[0] * tw, c[1] * tw, c[2] * tw)
      }
      spPos.needsUpdate = true
      spCol.needsUpdate = true
      const u1 = (0.18 + t * 0.11) % 1
      const u2 = (0.62 + t * 0.09) % 1
      const a = curve.getPointAt(u1), b = curve.getPointAt(u2)
      pulseGold.position.set(a.x, a.y, a.z)
      pulseTeal.position.set(b.x, b.y, b.z)
    },
  }
}

const PAGES = [
  { view: 'memory', pageId: 'pageMemory', art: 'memory', centerX: 0.46, build: sceneMemory, seed: 1101, accent: [0.58, 0.38, 1.0] },
  { view: 'identity', pageId: 'pageIdentity', art: 'identity', centerX: 0.48, build: sceneIdentity, seed: 1202, accent: [1.0, 0.38, 0.56] },
  { view: 'conservation', pageId: 'pageConservation', art: 'conservation', centerX: 0.48, build: sceneConservation, seed: 1303, accent: [0.42, 0.62, 1.0] },
  { view: 'turn', pageId: 'pageTurn', art: 'turn', centerX: 0.47, build: sceneTurn, seed: 1404, accent: [0.22, 0.80, 0.86] },
]
const link = document.createElement('link')
link.rel = 'stylesheet'
link.href = 'stage.css'
document.head.appendChild(link)
if (CAPTURE) document.body.classList.add('capture')

const items = []
const t0 = performance.now()
let lastActive = null

function boot(cfg){
  const page = document.getElementById(cfg.pageId)
  const viewRoot = document.getElementById('v-' + cfg.view)
  const hero = page ? page.querySelector('.page-hero') : null
  if (!hero) return
  const canvas = document.createElement('canvas')
  canvas.className = 'stage-art'
  canvas.setAttribute('aria-hidden', 'true')
  hero.insertBefore(canvas, hero.firstChild)
  hero.classList.add('stage-hero', 'stage-' + cfg.art)

  const renderer = new THREE.WebGLRenderer({ canvas, antialias: false, alpha: false, powerPreference: 'high-performance', preserveDrawingBuffer: CAPTURE })
  renderer.setClearColor(0x04060a, 1)
  renderer.outputColorSpace = THREE.SRGBColorSpace
  renderer.toneMapping = THREE.ACESFilmicToneMapping
  renderer.toneMappingExposure = 0.92
  const scene = new THREE.Scene()
  const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 100)
  camera.position.set(0, 0, 10)
  camera.lookAt(0, 0, 0)
  let dpr = FIXED_DPR || Math.min(Math.max(window.devicePixelRatio || 1, 1.5), 2.0)

  const uRes = new THREE.Vector2(1, 1)
  const uTime = { value: FIXED_T ?? 0 }
  const uCenter = new THREE.Vector2(0.74, 0.5)
  const uAccent = new THREE.Vector3(cfg.accent[0], cfg.accent[1], cfg.accent[2])
  const bgMat = new THREE.ShaderMaterial({
    vertexShader: BG_VERT,
    fragmentShader: BG_FRAG,
    uniforms: { uRes: { value: uRes }, uTime, uCenter: { value: uCenter }, uAccent: { value: uAccent } },
    depthTest: false,
    depthWrite: false,
  })
  const bg = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), bgMat)
  bg.frustumCulled = false
  bg.renderOrder = -10
  scene.add(bg)

  const stars = makeStars(cfg.seed, cfg.accent)
  scene.add(stars)
  const dust = makeDust(cfg.seed + 7, cfg.accent)
  scene.add(dust)

  const art = cfg.build()
  scene.add(art.root)
  const timeMats = []
  scene.traverse((o) => {
    if (o.material && o.material.uniforms && o.material.uniforms.uTime && o.material !== bgMat) timeMats.push(o.material)
  })

  const composer = new EffectComposer(renderer)
  composer.addPass(new RenderPass(scene, camera))
  composer.addPass(new UnrealBloomPass(new THREE.Vector2(1920, 400), 0.54, 0.55, 0.25))
  composer.addPass(new OutputPass())

  const getSize = () => ({ w: Math.max(hero.clientWidth, 360), h: Math.max(hero.clientHeight, 220) })
  function layout(){
    const { w, h } = getSize()
    const aspect = w / h
    camera.left = -aspect
    camera.right = aspect
    camera.top = 1
    camera.bottom = -1
    camera.updateProjectionMatrix()
    let ax = aspect * cfg.centerX
    let scale = 1.0
    if (aspect < 2.3) {
      ax = aspect * 0.42
      scale = 0.88
    }
    if (ax + 1.15 > aspect) ax = aspect - 1.18
    art.root.position.x = ax
    art.root.scale.setScalar(scale)
    dust.position.x = ax
    uCenter.set(0.5 + ax / (2 * aspect), 0.5)
  }
  function resize(){
    const { w, h } = getSize()
    if (w >= 2400) dpr = Math.min(dpr, 1.25)
    renderer.setPixelRatio(dpr)
    renderer.setSize(w, h, false)
    composer.setPixelRatio(dpr)
    composer.setSize(w, h)
    uRes.set(w * dpr, h * dpr)
    stars.material.uniforms.uDpr.value = dpr
    dust.material.uniforms.uDpr.value = dpr
    scene.traverse((o) => { if (o.material && o.material.uniforms && o.material.uniforms.uDpr) o.material.uniforms.uDpr.value = dpr })
    layout()
  }
  // RO 回调里不直接改 canvas / 布局：合并到下一帧，避免 “ResizeObserver loop” 警告
  let rszRaf = 0
  const queueResize = () => { if (rszRaf) return; rszRaf = requestAnimationFrame(() => { rszRaf = 0; lastActive = null; resize() }) }
  window.addEventListener('resize', queueResize)
  try { new ResizeObserver(queueResize).observe(hero) } catch {}
  resize()
  requestAnimationFrame(resize)
  setTimeout(resize, 600)

  const item = { viewRoot, hero, composer, scene, timeMats, uniforms: { uTime, uDpr: { value: dpr } }, art, phase: cfg.seed * 0.01, resize, stars, dust, view: cfg.view }
  items.push(item)
  return item
}

/* 换海是整页重载：只在需要时建当前页的场景，别在加载时把四套 WebGL 全铺开（会像卡住） */
const attempted = new Set()
function ensure(viewName){
  if (!viewName || viewName === 'overview' || attempted.has(viewName)) return
  attempted.add(viewName)
  const cfg = PAGES.find((p) => p.view === viewName)
  if (!cfg) return
  try { boot(cfg) } catch (e) { console.warn('[stage-art]', viewName, e) }
}
function activeViewName(){
  const on = document.querySelector('.view.on')
  return on ? String(on.id || '').replace(/^v-/, '') : 'overview'
}
ensure(activeViewName())
for (const b of document.querySelectorAll('.mainnav button[data-view]')) {
  const v = b.getAttribute('data-view')
  const warm = () => ensure(v)
  b.addEventListener('mouseenter', warm, { passive: true })
  b.addEventListener('focus', warm, { passive: true })
  b.addEventListener('touchstart', warm, { passive: true })
}

function frame(now){
  requestAnimationFrame(frame)
  const active = document.querySelector('.view.on')
  if (!active) return
  const name = String(active.id || '').replace(/^v-/, '')
  ensure(name)
  if (REDUCE) {
    if (active === lastActive) return
    lastActive = active
    for (const it of items) {
      if (it.viewRoot !== active) continue
      const t = 2.4 + it.phase
      it.uniforms.uTime.value = t
      for (const m of it.timeMats) m.uniforms.uTime.value = t
      it.art.update(t)
      it.composer.render()
    }
    return
  }
  lastActive = active
  for (const it of items) {
    if (it.viewRoot !== active) continue
    const t = FIXED_T != null ? FIXED_T + it.phase : (now - t0) / 1000 + it.phase
    it.uniforms.uTime.value = t
    for (const m of it.timeMats) m.uniforms.uTime.value = t
    it.art.update(t)
    it.composer.render()
  }
}
requestAnimationFrame(frame)
