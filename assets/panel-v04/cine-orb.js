/* 总览大球 · 主线程壳：只建 canvas、起 worker、转发尺寸/鼠标/显隐。
   真正的大球（Three + bloom + GLSL）在 cine-orb-worker.js 里，编译卡不到主线程。
   球的样子、shader、配色、capture 参数都没动。 */
const params = new URLSearchParams(location.search)
const CAPTURE = params.has('capture')
const FIXED_T = params.has('t') ? Number(params.get('t')) : null
const FIXED_DPR = params.has('dpr') ? Number(params.get('dpr')) : null
const hero = document.querySelector('#v-overview .hero')
if (CAPTURE) document.body.classList.add('capture')

const style = document.createElement('style')
style.textContent = '#cineStage{opacity:0;transition:opacity .6s ease}#cineStage.orb-ready{opacity:1}'
document.head.appendChild(style)

function staticFallback(canvas, w, h){
  try {
    const r = Math.min(w, h) * 0.27
    const g = canvas.getContext('2d')
    const cx = w * 0.68, cy = h * 0.46
    const grd = g.createRadialGradient(cx, cy, 0, cx, cy, r * 1.9)
    grd.addColorStop(0, 'rgba(255,236,190,.95)'); grd.addColorStop(.28, 'rgba(233,190,110,.8)')
    grd.addColorStop(.55, 'rgba(150,95,38,.35)'); grd.addColorStop(1, 'rgba(0,0,0,0)')
    g.fillStyle = grd; g.fillRect(0, 0, w, h)
    g.strokeStyle = 'rgba(230,199,138,.55)'; g.lineWidth = Math.max(1, h / 420)
    for (const k of [1, .76, .52]) { g.beginPath(); g.ellipse(cx, cy, r * k, r * k * .92, -.32, 0, Math.PI * 2); g.stroke() }
    canvas.classList.add('orb-ready')
    window.__orbReady = true
  } catch {}
}

if (hero) {
  const canvas = document.createElement('canvas')
  canvas.id = 'cineStage'; canvas.className = 'cine-stage'; canvas.setAttribute('aria-hidden', 'true')
  hero.insertBefore(canvas, hero.firstChild)
  window.__orbReady = false
  const getSize = () => ({ w: Math.max(hero.clientWidth || 1920, 360), h: Math.max(hero.clientHeight || 820, 420) })
  let dpr = FIXED_DPR || Math.min(Math.max(window.devicePixelRatio || 1, 1.5), 2.0)
  const okOff = typeof OffscreenCanvas !== 'undefined' && typeof canvas.transferControlToOffscreen === 'function' && typeof Worker !== 'undefined'
  if (!okOff) {
    const z = getSize(); canvas.width = Math.round(z.w * dpr); canvas.height = Math.round(z.h * dpr)
    staticFallback(canvas, canvas.width, canvas.height)
  } else {
    try {
      const off = canvas.transferControlToOffscreen()
      const worker = new Worker(new URL('./cine-orb-worker.js', import.meta.url), { type: 'module' })
      window.__orb = { worker }
      const sendResize = () => { const z = getSize(); let d = dpr; if (z.w >= 2400) d = Math.min(d, 1.25); worker.postMessage({ type: 'resize', w: z.w, h: z.h, dpr: d }) }
      worker.onmessage = (ev) => {
        const m = ev.data || {}
        if (m.type === 'ready') { window.__orbReady = true; canvas.classList.add('orb-ready') }
        else if (m.type === 'fps') { /* 旧 HUD 已停用；保留消息口 */ }
        else if (m.type === 'error') { console.error('[cine-orb-worker]', m.message) }
      }
      worker.onerror = (e) => { console.error('[cine-orb-worker]', e && e.message || e) }
      const z = getSize()
      worker.postMessage({ type: 'init', canvas: off, w: z.w, h: z.h, dpr, capture: CAPTURE, fixedT: FIXED_T, fixedDpr: FIXED_DPR }, [off])
      const activeOn = () => !!(document.querySelector('#v-overview')?.classList.contains('on'))
      worker.postMessage({ type: 'active', on: activeOn() })
      // ResizeObserver 回调里不直接改布局：合并到下一帧，避免 “ResizeObserver loop” 警告
      let rszRaf = 0
      const queueResize = () => { if (rszRaf) return; rszRaf = requestAnimationFrame(() => { rszRaf = 0; sendResize() }) }
      window.addEventListener('resize', queueResize)
      try { new ResizeObserver(queueResize).observe(hero) } catch {}
      window.addEventListener('pointermove', (e) => {
        const r = hero.getBoundingClientRect()
        worker.postMessage({ type: 'pointer', mx: (e.clientX - r.left) / Math.max(1, r.width), my: (e.clientY - r.top) / Math.max(1, r.height) })
      }, { passive: true })
      const ov = document.querySelector('#v-overview')
      if (ov && typeof MutationObserver === 'function') {
        new MutationObserver(() => worker.postMessage({ type: 'active', on: activeOn() })).observe(ov, { attributes: true, attributeFilter: ['class'] })
      }
    } catch (e) {
      console.error('[cine-orb] init', e)
      const z = getSize(); try { canvas.width = Math.round(z.w * dpr); canvas.height = Math.round(z.h * dpr) } catch {}
      staticFallback(canvas, canvas.width, canvas.height)
    }
  }
}
