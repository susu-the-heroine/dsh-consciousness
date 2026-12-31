/* v0.4 主页星核（2026-12-28 重写）：星核 / 浑天仪 / 倾斜轨道三节点（身份·记忆·情绪）。
 * 形状：体积球（顶光/晨昏线/边缘光/高光/内部等离子）+ 细浑天仪弧 + 清晰的倾斜轨道 + 刻度环 + 少而准的星尘。
 * 动效：呼吸（非对称）、分速旋转、前后遮挡、鼠标视差、入场落位；只读 --sea-accent 主题色；still/减少动效下静态一帧。
 * 不依赖库；只画 #heroCanvas；不改任何数据/交互。
 */
(() => {
  if (window.__v04HeroLoaded) return
  window.__v04HeroLoaded = true
  const cv = document.getElementById('heroCanvas')
  if (!cv) return
  const ctx = cv.getContext('2d', { alpha: true })
  if (!ctx) return
  const P2 = Math.PI * 2
  const qs = new URLSearchParams(location.search)
  const STILL = qs.has('still') || qs.has('capture') || (window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches)
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v))
  const lerp = (a, b, t) => a + (b - a) * t
  const easeOut = (t) => 1 - Math.pow(1 - clamp(t, 0, 1), 3)
  const easeInOut = (t) => { t = clamp(t, 0, 1); return t < .5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2 }
  const rgba = (c, a) => `rgba(${c[0]},${c[1]},${c[2]},${a})`
  const hexRgb = (hex) => {
    let h = String(hex || '').trim().replace('#', '')
    if (h.length === 3) h = h.split('').map((x) => x + x).join('')
    const n = parseInt(h, 16)
    if (!/^[0-9a-fA-F]{6}$/.test(h) || Number.isNaN(n)) return [230, 199, 138]
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255]
  }
  const rgbHex = (c) => '#' + c.map((x) => clamp(Math.round(x), 0, 255).toString(16).padStart(2, '0')).join('')
  const mix = (c, target, t) => [0, 1, 2].map((i) => c[i] + (target[i] - c[i]) * t)
  const WHITE = [255, 250, 238], BLACK = [3, 6, 10]
  const rgbHsl = (c) => {
    const r = c[0] / 255, g = c[1] / 255, b = c[2] / 255
    const mx = Math.max(r, g, b), mn = Math.min(r, g, b), l = (mx + mn) / 2
    if (mx === mn) return [0, 0, l]
    const d = mx - mn, s = l > .5 ? d / (2 - mx - mn) : d / (mx + mn)
    let h = mx === r ? (g - b) / d + (g < b ? 6 : 0) : mx === g ? (b - r) / d + 2 : (r - g) / d + 4
    return [h * 60, s, l]
  }
  const hslCss = (h, s, l, a = 1) => `hsla(${((h % 360) + 360) % 360},${clamp(s, 0, 1) * 100}%,${clamp(l, 0, 1) * 100}%,${a})`
  function palette(hex) {
    const A = hexRgb(hex)
    const [h, s, l] = rgbHsl(A)
    const hi = mix(A, WHITE, .62), deep = mix(A, BLACK, .58), ink = mix(A, BLACK, .8)
    const sec = [h + 168, Math.max(s, .38), clamp(l + .05, .5, .68)]
    const ter = [h - 40, Math.max(s, .42), clamp(l + .02, .48, .66)]
    return {
      A, hex: rgbHex(A), hi: rgbHex(hi), deep: rgbHex(deep), ink: rgbHex(ink),
      hiRgb: hi, A2: A, secRgb: hexRgb(hslCss(...sec)), terRgb: hexRgb(hslCss(...ter)),
      secCss: hslCss(...sec), terCss: hslCss(...ter),
      a09: rgba(A, .09), a14: rgba(A, .14), a22: rgba(A, .22), a38: rgba(A, .38), a62: rgba(A, .62),
    }
  }
  function readAccent() {
    const v = getComputedStyle(document.documentElement).getPropertyValue('--sea-accent').trim()
    return /^#[0-9a-fA-F]{3,6}$/.test(v) ? v : '#e6c78a'
  }
  let accentHex = readAccent()
  let P = palette(accentHex)
  let W = 0, H = 0, DPR = 1, cx = 0, cy = 0, base = 0, R = 0, orbitR = 0
  let t0 = performance.now(), raf = 0, visible = true, lastNow = 0, frame = 0
  let mx = 0, my = 0, tmx = 0, tmy = 0
  // 背景星点：固定种子，三层视差
  const mul = (seed) => () => { seed |= 0; seed = seed + 0x6D2B79F5 | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296 }
  const rnd = mul(20261228)
  const stars = Array.from({ length: 138 }, (_, i) => {
    const layer = i % 3
    return { x: rnd(), y: rnd(), r: .45 + rnd() * (layer === 2 ? 1.15 : .75), a: .16 + rnd() * .38, sp: .25 + rnd() * .55, ph: rnd() * P2, layer, warm: rnd() > .72 }
  }).filter((s) => {
    // 避开星核正中心太密
    const dx = s.x - .68, dy = s.y - .5
    return dx * dx + dy * dy > .012 || s.layer === 2
  })
  const dust = Array.from({ length: 30 }, (_, i) => ({ a0: rnd() * P2, r: .72 + rnd() * 1.95, sp: (rnd() > .5 ? 1 : -1) * (.018 + rnd() * .045), tilt: .34 + rnd() * .12, s: .5 + rnd() * 1.15, ph: rnd() * P2, tint: i % 4 === 0 ? 'hi' : (i % 7 === 0 ? 'sec' : 'A') }))
  const NODES = [
    { key: 'identity', label: '身份', color: 'A', a0: -0.55 },
    { key: 'memory', label: '记忆', color: 'sec', a0: -0.55 + P2 / 3 },
    { key: 'mood', label: '情绪', color: 'ter', a0: -0.55 + P2 * 2 / 3 },
  ]
  // 星核贴图（离屏缓存）：球体 + 晨昏线 + 边缘光 + 高光 + 玻璃薄壳
  let orb = document.createElement('canvas'); let orbKey = '', orbS = 0, orbCss = 0
  function buildOrb() {
    const key = P.hex + '|' + Math.round(R * DPR)
    if (key === orbKey && orb.width) return
    orbKey = key
    const r = R, pad = r * 3.1, S = Math.ceil(pad * 2 * DPR)
    orb.width = S; orb.height = S; orbCss = pad * 2
    const o = orb.getContext('2d')
    o.scale(DPR, DPR)
    const c = pad
    // 大光晕
    let g = o.createRadialGradient(c, c, r * .1, c, c, r * 2.5)
    g.addColorStop(0, rgba(P.A, .20)); g.addColorStop(.28, rgba(P.A, .10)); g.addColorStop(.55, rgba(P.A, .042)); g.addColorStop(.8, rgba(mix(P.A, [70, 96, 122], .65), .016)); g.addColorStop(1, rgba(P.A, 0))
    o.fillStyle = g; o.beginPath(); o.arc(c, c, r * 2.5, 0, P2); o.fill()
    // 球体
    o.save(); o.beginPath(); o.arc(c, c, r, 0, P2); o.clip()
    let bg = o.createRadialGradient(c - r * .40, c - r * .44, r * .04, c, c, r * 1.04)
    bg.addColorStop(0, rgba(mix(P.A, WHITE, .90), 1))
    bg.addColorStop(.12, rgba(mix(P.A, WHITE, .56), 1))
    bg.addColorStop(.32, rgba(mix(P.A, WHITE, .10), 1))
    bg.addColorStop(.56, rgba(P.A, 1))
    bg.addColorStop(.80, rgba(mix(P.A, BLACK, .60), 1))
    bg.addColorStop(1, rgba(mix(P.A, BLACK, .86), 1))
    o.fillStyle = bg; o.fillRect(c - r, c - r, r * 2, r * 2)
    // 内部等离子：几团缓变的柔光云
    const clouds = [[-.28, .16, .62, .20, .25], [.26, -.18, .48, .15, -.2], [.08, .36, .52, .13, .5], [-.1, -.34, .40, .10, -.4]]
    for (const [px, py, rw, rh, rot] of clouds) {
      o.save(); o.translate(c + px * r, c + py * r); o.rotate(rot)
      const cg = o.createRadialGradient(0, 0, 0, 0, 0, rw * r)
      cg.addColorStop(0, rgba(mix(P.A, WHITE, .58), .16)); cg.addColorStop(.55, rgba(P.A, .065)); cg.addColorStop(1, rgba(P.A, 0))
      o.scale(1, rh / rw); o.fillStyle = cg; o.beginPath(); o.arc(0, 0, rw * r, 0, P2); o.fill(); o.restore()
    }
    // 细颗粒质感（不抢）
    const pr = mul(9127)
    for (let i = 0; i < 90; i++) {
      const a = pr() * P2, rr = Math.sqrt(pr()) * r * .95
      o.fillStyle = rgba(i % 3 ? WHITE : P.A, .025 + pr() * .05)
      o.beginPath(); o.arc(c + Math.cos(a) * rr, c + Math.sin(a) * rr, .35 + pr() * .75, 0, P2); o.fill()
    }
    // 表面云带：两道极淡的纬向弧 + 一道暗带，让球不是一颗纯渐变球
    o.save()
    o.translate(c, c); o.rotate(-.32)
    for (const [rx, ry, a] of [[r * .86, r * .30, .055], [r * .64, r * .21, .07], [r * .46, r * .13, .09]]) {
      o.strokeStyle = rgba(WHITE, a); o.lineWidth = r * .055
      o.beginPath(); o.ellipse(-r * .06, r * .10, rx, ry, 0, .35, 2.85); o.stroke()
    }
    o.fillStyle = 'rgba(0,0,0,.16)'; o.beginPath(); o.ellipse(r * .08, r * .34, r * .72, r * .16, -.2, 0, P2); o.fill()
    o.restore()
    // 晨昏线（右下压暗）
    let term = o.createRadialGradient(c - r * .36, c - r * .4, r * .25, c - r * .1, c - r * .12, r * 1.55)
    term.addColorStop(0, 'rgba(0,0,0,0)'); term.addColorStop(.48, 'rgba(0,0,0,.04)'); term.addColorStop(.72, 'rgba(0,0,0,.46)'); term.addColorStop(1, 'rgba(0,0,0,.86)')
    o.fillStyle = term; o.fillRect(c - r, c - r, r * 2, r * 2)
    // 边缘光（左上亮、右下暖）
    o.lineCap = 'round'
    for (const [w, a] of [[r * .05, .08], [r * .022, .20], [r * .009, .62]]) {
      o.strokeStyle = rgba(mix(P.A, WHITE, .72), a); o.lineWidth = w
      o.beginPath(); o.arc(c, c, r - w * .4, -2.62, -1.18); o.stroke()
    }
    o.strokeStyle = rgba(mix(P.A, WHITE, .3), .24); o.lineWidth = 1.1
    o.beginPath(); o.arc(c, c, r - 1.2, .25, 1.02); o.stroke()
    // 高光
    let sp = o.createRadialGradient(c - r * .38, c - r * .44, 0, c - r * .38, c - r * .44, r * .46)
    sp.addColorStop(0, 'rgba(255,253,246,.72)'); sp.addColorStop(.22, 'rgba(255,247,226,.28)'); sp.addColorStop(.56, 'rgba(255,240,208,.05)'); sp.addColorStop(1, 'rgba(255,240,208,0)')
    o.fillStyle = sp; o.fillRect(c - r, c - r, r * 2, r * 2)
    o.restore()
    // 玻璃薄壳 + 高光弧
    let sh = o.createLinearGradient(c - r * 1.16, c - r * 1.16, c + r * 1.16, c + r * 1.16)
    sh.addColorStop(0, rgba(mix(P.A, WHITE, .6), .42)); sh.addColorStop(.38, rgba(P.A, .12)); sh.addColorStop(.72, rgba(P.A, .06)); sh.addColorStop(1, rgba(mix(P.A, WHITE, .35), .26))
    o.strokeStyle = sh; o.lineWidth = 1.1; o.beginPath(); o.arc(c, c, r * 1.145, 0, P2); o.stroke()
    for (const [w, a] of [[2.4, .16], [1.2, .62]]) {
      o.strokeStyle = rgba(mix(P.A, WHITE, .8), a); o.lineWidth = w; o.beginPath(); o.arc(c, c, r * 1.145, -2.5, -1.22); o.stroke()
    }
    orbS = S
  }
  function resize() {
    const r = cv.getBoundingClientRect()
    if (!r.width || !r.height) return
    W = r.width; H = r.height; DPR = Math.min(2, window.devicePixelRatio || 1)
    cv.width = Math.round(W * DPR); cv.height = Math.round(H * DPR)
    ctx.setTransform(DPR, 0, 0, DPR, 0, 0)
    cx = W * (W > 760 ? .66 : .5); cy = H * .51
    base = Math.min(W * .96, H * 1.02)
    R = clamp(base * .122, 42, 82)
    orbitR = R * 2.86
    orbKey = ''
  }
  // 倾斜椭圆投影
  const proj = (rx, ry, tilt, a) => {
    const x = Math.cos(a) * rx, y = Math.sin(a) * ry
    return [Math.cos(tilt) * x - Math.sin(tilt) * y, Math.sin(tilt) * x + Math.cos(tilt) * y]
  }
  function ellipsePath(rx, ry, tilt, a0, a1) {
    const n = Math.max(8, Math.ceil(Math.abs(a1 - a0) / .16))
    ctx.beginPath()
    for (let i = 0; i <= n; i++) { const [x, y] = proj(rx, ry, tilt, lerp(a0, a1, i / n)); i ? ctx.lineTo(x, y) : ctx.moveTo(x, y) }
  }
  function drawStars(t, e) {
    for (const s of stars) {
      const tw = .55 + .45 * Math.sin(t * s.sp + s.ph)
      const a = s.a * (.62 + .38 * tw) * (s.layer === 0 ? .55 : s.layer === 1 ? .8 : 1)
      ctx.fillStyle = s.warm ? rgba(mix(P.A, WHITE, .75), a * .75) : `rgba(232,236,240,${a})`
      ctx.beginPath(); ctx.arc(s.x * W + (s.layer - 1) * mx * 2.2, s.y * H + (s.layer - 1) * my * 1.8, s.r * (s.layer === 0 ? .7 : 1), 0, P2); ctx.fill()
    }
    // 极轻的星尘带（斜向，融入背景，不抢星核）
    ctx.save(); ctx.globalCompositeOperation = 'lighter'
    const g = ctx.createLinearGradient(0, H * .2, W, H * .8)
    g.addColorStop(0, rgba(P.A, 0)); g.addColorStop(.45, rgba(P.A, .035 * e)); g.addColorStop(.55, rgba(mix(P.A, [110, 150, 170], .6), .035 * e)); g.addColorStop(1, rgba(P.A, 0))
    ctx.fillStyle = g; ctx.beginPath(); ctx.ellipse(W * .62, H * .52, W * .42, H * .2, -.22, 0, P2); ctx.fill(); ctx.restore()
  }
  function drawTicks(ox, oy, tilt, t, e) {
    const rx = orbitR * 1.12, ry = orbitR * 1.12 * .40
    ctx.save(); ctx.translate(ox, oy)
    for (let i = 0; i < 72; i++) {
      const a = i / 72 * P2 + t * .012
      const major = i % 6 === 0
      const [x0, y0] = proj(rx, ry, tilt, a)
      const rr = 1 + (major ? .028 : .012)
      const [x1, y1] = proj(rx * rr, ry * rr, tilt, a)
      ctx.strokeStyle = rgba(mix(P.A, WHITE, .5), (major ? .16 : .07) * e)
      ctx.lineWidth = major ? .8 : .55
      ctx.beginPath(); ctx.moveTo(x0, y0); ctx.lineTo(x1, y1); ctx.stroke()
    }
    ctx.restore()
  }
  function drawArmillary(ox, oy, t, e, back) {
    // 2026-12-28：去掉原来两段乱飘的亮弧；只留两圈很细的仪器环，做前后遮挡，不再抢主轨。
    const specs = [
      { r: R * 1.30, tilt: -.34, ky: .30, sp: .10, col: mix(P.A, WHITE, .35), alpha: .9 },
      { r: R * 1.72, tilt: .42, ky: .26, sp: -.055, col: P.secCss, alpha: .62 },
    ]
    const a0 = back ? Math.PI : 0, a1 = back ? P2 : Math.PI
    for (const s of specs) {
      const rot = t * s.sp + (s.dir > 0 ? .4 : 2.1) + mx * .05 * s.dir
      const rx = s.r, ry = s.r * s.ky
      ctx.save(); ctx.translate(ox, oy)
      ctx.globalAlpha = (back ? .10 : .20) * s.alpha * e
      ctx.strokeStyle = s.col; ctx.lineWidth = back ? .65 : .8
      ellipsePath(rx, ry, s.tilt + rot, a0, a1); ctx.stroke()
      ctx.restore()
    }
  }
  function nodeAlpha(a) { return .38 + .62 * (.5 + .5 * Math.sin(a + .35)) }
  function drawOrbit(ox, oy, tilt, t, e, back) {
    const rx = orbitR, ry = orbitR * .40
    const a0 = back ? Math.PI : 0, a1 = back ? P2 : Math.PI
    ctx.save(); ctx.translate(ox, oy)
    // 整圈细轨
    ctx.globalAlpha = (back ? .16 : .24) * e
    ctx.strokeStyle = rgba(mix(P.A, WHITE, .42), 1); ctx.lineWidth = back ? .75 : .9
    ellipsePath(rx, ry, tilt, 0, P2); ctx.stroke()
    // 亮弧只画在节点所在的那一半：原来前后两遍都画整弧，会多出悬空的彩线。
    for (const nd of NODES) {
      const a = nd.a0 + t * .118
      const front = Math.sin(a) > 0
      if (front !== !back) continue
      const col = nd.color === 'A' ? P.hex : nd.color === 'sec' ? P.secCss : P.terCss
      const fade = back ? .55 : 1
      ctx.globalAlpha = e * fade * (.55 + .45 * nodeAlpha(a))
      ctx.strokeStyle = rgba(mix(nd.color === 'A' ? P.A : nd.color === 'sec' ? P.secRgb : P.terRgb, WHITE, .18), 1)
      ctx.lineWidth = back ? 1.15 : 1.65
      ctx.shadowColor = col; ctx.shadowBlur = back ? 4 : 7
      ellipsePath(rx, ry, tilt, a - .21, a + .21); ctx.stroke()
      ctx.shadowBlur = 0
    }
    ctx.restore()
  }
  function drawNodes(ox, oy, tilt, t, e, back) {
    const rx = orbitR, ry = orbitR * .40
    for (const nd of NODES) {
      const a = nd.a0 + t * .118
      const front = Math.sin(a) > 0
      if (front !== !back) continue
      const [lx, ly] = proj(rx, ry, tilt, a)
      const x = ox + lx, y = oy + ly
      const depth = .5 + .5 * Math.sin(a)
      const col = nd.color === 'A' ? P.hex : nd.color === 'sec' ? P.secCss : P.terCss
      const rgb = nd.color === 'A' ? P.A : nd.color === 'sec' ? P.secRgb : P.terRgb
      const alpha = nodeAlpha(a) * e
      // 节点光晕 + 核
      ctx.save()
      const hg = ctx.createRadialGradient(x, y, 0, x, y, 17 + depth * 7)
      hg.addColorStop(0, rgba(rgb, .42 * alpha)); hg.addColorStop(.45, rgba(rgb, .14 * alpha)); hg.addColorStop(1, rgba(rgb, 0))
      ctx.fillStyle = hg; ctx.beginPath(); ctx.arc(x, y, 24, 0, P2); ctx.fill()
      ctx.fillStyle = rgba(mix(rgb, WHITE, .62), Math.min(1, alpha * 1.15)); ctx.beginPath(); ctx.arc(x, y, 2.2 + depth * 1.5, 0, P2); ctx.fill()
      ctx.strokeStyle = rgba(mix(rgb, WHITE, .35), .34 * alpha); ctx.lineWidth = .8; ctx.beginPath(); ctx.arc(x, y, 6.5 + depth * 1.8, 0, P2); ctx.stroke()
      // 标签：只有靠前的节点出字，避免全屏都挂字
      if (alpha > .2 && !(back && Math.abs(lx) < R * 1.08 && ly < 0)) {
        const la = clamp((alpha - .1) / .5, 0, 1) * e
        const label = nd.label
        ctx.font = '500 12px "Songti SC","STSong","SimSun",serif'
        ctx.textBaseline = 'middle'; ctx.textAlign = 'left'
        const dir = lx >= 0 ? 1 : -1
        const tx = x + dir * 15, ty = y + (ly > 12 ? 13 : -14)
        ctx.strokeStyle = rgba(rgb, (front ? .38 : .22) * la); ctx.lineWidth = .7
        ctx.beginPath(); ctx.moveTo(x + dir * 7, y + (ly > 12 ? 5 : -6)); ctx.lineTo(tx - dir * 3, ty); ctx.stroke()
        ctx.fillStyle = rgba(mix(rgb, WHITE, .64), (front ? .92 : .58) * la)
        ctx.fillText(label, tx, ty)
        // 小字注：身份/记忆/情绪 对应的三守恒，不抢
      }
      ctx.restore()
    }
  }
  function drawDust(ox, oy, t, e, front) {
    for (const d of dust) {
      const a = d.a0 + t * d.sp
      const frontSide = Math.sin(a) > 0
      if (frontSide !== front) continue
      const rr = R * d.r, x = ox + Math.cos(a) * rr * 1.25, y = oy + Math.sin(a) * rr * d.tilt
      const depth = .5 + .5 * Math.sin(a)
      const col = d.tint === 'A' ? P.A : d.tint === 'hi' ? mix(P.A, WHITE, .55) : P.secRgb
      const tw = .6 + .4 * Math.sin(t * .9 + d.ph)
      const alpha = (.10 + .26 * depth) * tw * e
      const rad = d.s * (.6 + depth * .9)
      const g = ctx.createRadialGradient(x, y, 0, x, y, rad * 4.5)
      g.addColorStop(0, rgba(col, alpha)); g.addColorStop(.35, rgba(col, alpha * .4)); g.addColorStop(1, rgba(col, 0))
      ctx.fillStyle = g; ctx.beginPath(); ctx.arc(x, y, rad * 4.5, 0, P2); ctx.fill()
      ctx.fillStyle = rgba(mix(col, WHITE, .55), Math.min(1, alpha * 2.1)); ctx.beginPath(); ctx.arc(x, y, rad * .72, 0, P2); ctx.fill()
    }
  }
  function draw(now) {
    if (!W || !H) return
    if (!STILL && !visible) { raf = 0; return }
    frame++
    if (frame % 30 === 1) {
      const hx = readAccent()
      if (hx !== accentHex) { accentHex = hx; P = palette(accentHex); orbKey = ''; cv.dataset.accent = accentHex }
    }
    const tt = STILL ? 3.4 : (now - t0) / 1000
    const e = STILL ? 1 : easeOut((now - t0) / 1300)
    mx = lerp(mx, tmx, .045); my = lerp(my, tmy, .045)
    ctx.clearRect(0, 0, W, H)
    const ox = cx + mx * 9, oy = cy + my * 6
    // 呼吸：吸气短、呼气长（非对称）
    const cyc = ((tt % 7.4) + 7.4) % 7.4
    const breath = cyc < 2.4 ? easeInOut(cyc / 2.4) : 1 - easeInOut((cyc - 2.4) / 5.0)
    const scale = .945 + .055 * e
    const tilt = -.34 + mx * .10
    drawStars(tt, e)
    // 刻度
    ctx.save(); ctx.globalAlpha = e; ctx.translate(ox, oy); ctx.scale(scale, scale); ctx.translate(-ox, -oy)
    drawTicks(ox, oy, tilt, tt, e)
    // 后半：浑天仪 + 轨道 + 后节点 + 后星尘
    drawArmillary(ox, oy, tt, e, true)
    drawOrbit(ox, oy, tilt, tt, e, true)
    drawNodes(ox, oy, tilt, tt, e, true)
    drawDust(ox, oy, tt, e, false)
    ctx.restore()
    // 星核
    buildOrb()
    ctx.save(); ctx.globalAlpha = .96 + .04 * breath; ctx.translate(ox, oy); ctx.scale(scale * (1 + .011 * breath), scale * (1 + .011 * breath)); ctx.translate(-ox, -oy)
    ctx.drawImage(orb, ox - orbCss / 2, oy - orbCss / 2, orbCss, orbCss)
    // 内部缓转的两道柔光（只裁在球内，保持形状稳定）
    ctx.save(); ctx.beginPath(); ctx.arc(ox, oy, R * .985, 0, P2); ctx.clip()
    for (let i = 0; i < 2; i++) {
      const a = tt * (.10 + i * .05) + i * 2.2
      const gx = ox + Math.cos(a) * R * .24, gy = oy + Math.sin(a) * R * .18
      const wg = ctx.createRadialGradient(gx, gy, 0, gx, gy, R * (.62 - i * .1))
      wg.addColorStop(0, rgba(mix(P.A, WHITE, .68), .13 - i * .035)); wg.addColorStop(.55, rgba(P.A, .045)); wg.addColorStop(1, rgba(P.A, 0))
      ctx.fillStyle = wg; ctx.beginPath(); ctx.ellipse(gx, gy, R * .68, R * (.26 + i * .06), a * 1.2, 0, P2); ctx.fill()
    }
    // 中心微光点（呼吸）
    const lp = ctx.createRadialGradient(ox - R * .16, oy - R * .20, 0, ox - R * .16, oy - R * .20, R * .5)
    lp.addColorStop(0, `rgba(255,252,240,${.18 + .12 * breath})`); lp.addColorStop(.4, rgba(mix(P.A, WHITE, .7), .10 + .06 * breath)); lp.addColorStop(1, rgba(P.A, 0))
    ctx.fillStyle = lp; ctx.beginPath(); ctx.arc(ox - R * .16, oy - R * .20, R * .5, 0, P2); ctx.fill()
    ctx.restore()
    ctx.restore()
    // 前半：浑天仪 + 轨道 + 前节点 + 前星尘
    ctx.save(); ctx.globalAlpha = e; ctx.translate(ox, oy); ctx.scale(scale, scale); ctx.translate(-ox, -oy)
    drawArmillary(ox, oy, tt, e, false)
    drawOrbit(ox, oy, tilt, tt, e, false)
    drawNodes(ox, oy, tilt, tt, e, false)
    drawDust(ox, oy, tt, e, true)
    ctx.restore()
    // 极淡的顶光落点
    const shaft = ctx.createLinearGradient(0, oy - R * 3.2, 0, oy + R * 3.2)
    shaft.addColorStop(0, rgba(P.A, 0)); shaft.addColorStop(.5, rgba(mix(P.A, WHITE, .6), .045 * breath * e)); shaft.addColorStop(1, rgba(P.A, 0))
    ctx.fillStyle = shaft; ctx.fillRect(ox - .6, oy - R * 3.2, 1.2, R * 6.4)
    if (!STILL) raf = requestAnimationFrame(draw)
  }
  function kick() { if (STILL) { draw(performance.now()) } else if (visible && !raf) { lastNow = performance.now(); raf = requestAnimationFrame(draw) } }
  window.addEventListener('resize', () => { resize(); orbKey = ''; kick() })
  window.addEventListener('mousemove', (ev) => { tmx = clamp((ev.clientX / innerWidth - .5) * 2, -1, 1); tmy = clamp((ev.clientY / innerHeight - .5) * 2, -1, 1) })
  document.addEventListener('visibilitychange', () => { visible = !document.hidden; if (visible) { t0 = performance.now() - 3000; kick() } else if (raf) { cancelAnimationFrame(raf); raf = 0 } })
  window.__heroDrawAt = (sec) => { const sv = STILL; draw(performance.now()) }
  cv.dataset.accent = accentHex
  resize(); kick()
})()
