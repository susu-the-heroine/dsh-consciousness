import '../tests/helpers/test-isolation.mjs'
import http from 'node:http'
import { mkdirSync, readFileSync, existsSync, rmSync } from 'node:fs'
import { join, extname } from 'node:path'
import { createRequire } from 'node:module'
const require = createRequire(process.env.C2_PUPPETEER_REQ || 'C:/Users/Administrator/Desktop/dsh-consciousness2-work/experiments/vibe-motion-demo/package.json')
const puppeteer = require('puppeteer-core')
import { resolveRoot, layoutFor, ensureLayout, writeJsonAtomic } from '../lib/fusion-root.js'
import { refreshActiveRoot } from '../lib/paths.js'
import { handlePanelPost, handlePanelRequest, panelHtml } from '../lib/fusion-mount.js'
import { dataJs, V04_DIR } from '../lib/fusion-v04.js'
import { readMute } from '../lib/mute.js'
import { norecordState } from '../lib/record-gate.js'
const root = resolveRoot(); ensureLayout(root); const L = layoutFor(root, 'main'); mkdirSync(L.evidence, { recursive: true })
writeJsonAtomic(join(L.evidence, 'data.json'), { schema: 1, points: [
  { id: 201, title: '阑尾炎那回', text: '急性阑尾炎打了八天吊针，两头都是头孢。', born: 1730000000000, kind: 'fact', strength: 9, dead: false, archived: false },
  { id: 202, title: '阑尾炎复查', text: '复查时医生说恢复得不错。', born: 1730100000000, kind: 'fact', strength: 8, dead: false, archived: false },
  { id: 203, title: '旧相机', text: '买了一台旧相机，镜头有点问题。', born: 1730200000000, kind: 'fact', strength: 7, dead: false, archived: false },
], edges: [] })
refreshActiveRoot({ ...process.env, CONSCIOUSNESS_HOME: root })
const MIME = { '.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.css':'text/css; charset=utf-8','.json':'application/json','.svg':'image/svg+xml','.png':'image/png' }
const PORT = Number(process.env.C2_PANEL_TEST_PORT || 5211)
const srv = http.createServer(async (req, res) => {
  try {
    const u = new URL(req.url, 'http://x'); const p = u.pathname
    const sea = (() => { const s = String(u.searchParams.get('sea') || 'main'); return /^[\w\u4e00-\u9fff.-]{1,40}$/.test(s) ? s : 'main' })()
    const send = (code, type, body) => { res.writeHead(code, { 'content-type': type, 'cache-control': 'no-store' }); res.end(body) }
    if (p === '/consciousness/home' || p === '/consciousness/home/') return send(200, MIME['.html'], panelHtml(root, sea))
    if (p === '/consciousness/home/real-v04-data.js') return send(200, MIME['.js'], dataJs({ root, sea }))
    if (p.startsWith('/consciousness/home/api/')) {
      if (req.method === 'POST') { let b=''; for await (const c of req) b+=c; let body={}; try{ body=JSON.parse(b||'{}') }catch{}; const r = await handlePanelPost(root, p, body, { sea }); return send(r.status, r.type, r.body) }
      const r = handlePanelRequest(root, req.url); return send(r.status, r.type, r.body)
    }
    let rel = p.replace(/^\/consciousness\/home\//, ''); if (rel.includes('..') || rel.includes('\\')) return send(403, 'text/plain', 'no')
    const f = join(V04_DIR, rel); if (!existsSync(f)) return send(404, 'text/plain', 'not found')
    return send(200, MIME[extname(f).toLowerCase()] || 'application/octet-stream', readFileSync(f))
  } catch (e) { try { res.writeHead(500); res.end(String(e && e.message || e)) } catch {} }
})
await new Promise((ok) => srv.listen(PORT, '127.0.0.1', ok))
const b = await puppeteer.launch({ executablePath: 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', headless: 'new', args: ['--no-sandbox','--enable-webgl','--ignore-gpu-blocklist','--use-angle=d3d11','--hide-scrollbars'] })
const p = await b.newPage(); await p.setViewport({ width: 1440, height: 900 }); p.on('dialog', (d) => d.accept()); const errs=[]; p.on('pageerror', e => errs.push(e.message))
const out = {}
await p.goto(`http://127.0.0.1:${PORT}/consciousness/home?sea=main`, { waitUntil: 'domcontentloaded', timeout: 60000 })
await p.waitForSelector('#muteBtn', { timeout: 20000 }); await new Promise(r => setTimeout(r, 700))
out.btn0 = await p.evaluate(() => document.getElementById('muteBtn').textContent)
out.overview = await p.evaluate(() => ({ hasMute: !!document.getElementById('mutePanel'), cards: document.querySelectorAll('.mcard').length }))
await p.evaluate(() => document.querySelector('.mcard')?.click()); await new Promise(r => setTimeout(r, 500))
out.drawerMuteBtn = await p.evaluate(() => !!document.querySelector('#drawer [data-act="mute"]'))
// 1) 面板停提
let navP = p.waitForNavigation({ waitUntil: 'domcontentloaded', timeout: 15000 }).catch(() => {}); await p.evaluate(() => document.querySelector('#drawer [data-act="mute"]')?.click()); await navP; await new Promise(r => setTimeout(r, 900))
out.mutedFile1 = readMute('main').map(x => x.id); out.btn1 = await p.evaluate(() => document.getElementById('muteBtn')?.textContent)
await p.evaluate(() => document.querySelector('.mcard')?.click()); await new Promise(r => setTimeout(r, 450)); out.drawerAfterMute = await p.evaluate(() => ({ unmuteBtn: !!document.querySelector('#drawer [data-act="unmute"]'), badge: /已停提/.test(document.getElementById('drawer')?.innerText || ''), state: /已停提/.test(document.querySelector('#drawer .dlist')?.innerText || '') })); await p.evaluate(() => document.getElementById('dClose')?.click()); await new Promise(r => setTimeout(r, 400))
// 2) 打开停提管理，列表里应有该卡，点恢复
await p.evaluate(() => document.getElementById('muteBtn')?.click()); await new Promise(r => setTimeout(r, 400))
out.rows1 = await p.evaluate(() => [...document.querySelectorAll('#muteRows .mrow')].map(x => x.textContent.replace(/\s+/g,' ').trim()))
navP = p.waitForNavigation({ waitUntil: 'domcontentloaded', timeout: 15000 }).catch(() => {}); await p.evaluate(() => document.querySelector('#muteRows [data-act="unmute"]')?.click()); await navP; await new Promise(r => setTimeout(r, 900))
out.mutedFile2 = readMute('main').map(x => x.id); out.btn2 = await p.evaluate(() => document.getElementById('muteBtn')?.textContent)
// 3) 本海停记/恢复
await p.evaluate(() => document.getElementById('muteBtn')?.click()); await new Promise(r => setTimeout(r, 400))
out.noRecBefore = await p.evaluate(() => document.getElementById('noRecState')?.textContent)
await p.evaluate(() => document.getElementById('noRecBtn')?.click()); await new Promise(r => setTimeout(r, 700))
out.stateOn = norecordState('main'); out.noRecAfter = await p.evaluate(() => ({ btn: document.getElementById('noRecBtn')?.textContent, st: document.getElementById('noRecState')?.textContent }))
await p.evaluate(() => document.getElementById('noRecBtn')?.click()); await new Promise(r => setTimeout(r, 700))
out.stateOff = norecordState('main'); out.noRecRestored = await p.evaluate(() => document.getElementById('noRecBtn')?.textContent)
out.errs = errs
console.log(JSON.stringify(out, null, 1))
await b.close(); srv.close()
