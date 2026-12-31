/* v0.4 shell micro-interactions: top accent band, top-right toast (replaces alert), hover glow, drawer slide, reduced motion.
 * Loaded after sea-ui.js; works with CSS vars --sea-accent / --gold set per sea.
 */
(() => {
  const style = document.createElement('style')
  style.textContent = `
  #v04TopBand{position:fixed;left:0;right:0;top:0;height:2px;z-index:160;pointer-events:none;background:linear-gradient(90deg,transparent 0%,color-mix(in srgb,var(--sea-accent) 65%,transparent) 18%,var(--sea-accent) 50%,color-mix(in srgb,var(--sea-accent) 65%,transparent) 82%,transparent 100%);opacity:.85;box-shadow:0 0 18px color-mix(in srgb,var(--sea-accent) 45%,transparent);transform-origin:center}
  #v04TopBand.pulse{animation:v04Band .9s ease both}
  @keyframes v04Band{0%{transform:scaleX(.15);opacity:.2}55%{transform:scaleX(1);opacity:1}100%{transform:scaleX(1);opacity:.85}}
  #v04Toasts{position:fixed;top:74px;right:34px;z-index:220;display:flex;flex-direction:column;gap:8px;align-items:flex-end;pointer-events:none}
  .v04-toast{max-width:360px;background:linear-gradient(165deg,#111820,#090d12 70%);border:1px solid color-mix(in srgb,var(--sea-accent) 52%,transparent);color:#f2ead9;font-size:12px;line-height:1.7;letter-spacing:.02em;padding:10px 15px;border-radius:11px;box-shadow:0 18px 50px rgba(0,0,0,.55),inset 0 1px 0 rgba(255,255,255,.05);transform:translateY(-8px);opacity:0;transition:transform .22s cubic-bezier(.2,.7,.2,1),opacity .22s;border-left:3px solid var(--sea-accent)}
  .v04-toast.on{transform:none;opacity:1}
  .btn-primary,.btn-quiet,.gold,.sm-btn,.morebtn,.lens-btn{transition:transform .16s ease,box-shadow .2s ease,border-color .16s ease,background .16s ease}
  .btn-primary:hover,.gold:hover{transform:translateY(-1px);box-shadow:0 14px 38px color-mix(in srgb,var(--sea-accent) 26%,transparent)!important;filter:brightness(1.04)}
  .btn-quiet:hover,.sm-btn:hover,.morebtn:hover,.lens-btn:hover{transform:translateY(-1px);border-color:color-mix(in srgb,var(--sea-accent) 65%,transparent)!important}
  #drawer{transition:transform .32s cubic-bezier(.2,.7,.2,1),opacity .24s ease!important;border-left:1px solid color-mix(in srgb,var(--sea-accent) 48%,transparent)!important;box-shadow:-30px 0 90px rgba(0,0,0,.62)!important}
  #drawer .dTitle,#drawer h3{color:var(--sea-accent-hi)}
  #drawer .dfoot{border-top-color:color-mix(in srgb,var(--sea-accent) 22%,transparent)!important}
  #mask{transition:opacity .24s ease!important}
  ::selection{background:color-mix(in srgb,var(--sea-accent) 38%,transparent);color:#fff}
  @media(prefers-reduced-motion:reduce){#v04TopBand,.v04-toast,#drawer,#mask,.btn-primary,.btn-quiet,.gold,.sm-btn,.morebtn,.lens-btn{animation:none!important;transition:none!important}}
  `
  document.head.appendChild(style)
  if (!document.getElementById('v04TopBand')) {
    const band = document.createElement('div'); band.id = 'v04TopBand'; document.body.appendChild(band)
  }
  if (!document.getElementById('v04Toasts')) {
    const box = document.createElement('div'); box.id = 'v04Toasts'; document.body.appendChild(box)
  }
  const showToast = (msg, ms = 2800) => {
    const box = document.getElementById('v04Toasts'); if (!box) return
    const el = document.createElement('div'); el.className = 'v04-toast'; el.textContent = String(msg == null ? '' : msg).slice(0, 320)
    box.appendChild(el); requestAnimationFrame(() => el.classList.add('on'))
    setTimeout(() => { el.classList.remove('on'); setTimeout(() => el.remove(), 260) }, ms)
  }
  window.__v04Toast = showToast
  // 浏览器原生弹窗太出戏：统一换成右上角细金条（保留原文，不吞错）。
  const nativeAlert = window.alert ? window.alert.bind(window) : null
  window.alert = (msg) => { try { showToast(msg) } catch { if (nativeAlert) nativeAlert(msg) } }
  // 换海时顶部光带轻脉冲（sea-ui.js 设置好主题色后）
  try {
    if (sessionStorage.getItem('v04-sea-move')) {
      const band = document.getElementById('v04TopBand')
      if (band && !(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches)) band.classList.add('pulse')
    }
  } catch {}
})()
