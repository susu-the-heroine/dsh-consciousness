#!/usr/bin/env node
/** 沙箱只读预览服务：真数据（dry-run 沙箱根）；不写 live、不读旧 key。 */
import { createServer } from 'node:http'
import { existsSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import {
  panelState, panelCards, panelCard, panelIdentity, panelAutobiography, panelConservation, panelTurn, panelEpisodes, panelRawExcerpt,
  panelProposals, panelCreateProposal, panelApproveProposal, panelRejectProposal,
} from '../lib/fusion-panel.js'

const WORK = 'C:/Users/Administrator/Desktop/dsh-consciousness2-work'
const ROOT = resolve(process.env.CONSCIOUSNESS_HOME || join(WORK, 'experiments', 'fusion-sandbox', 'root'))
const PORT = Number(process.env.FUSION_PANEL_PORT || 8792)
const PAGE = join(WORK, 'experiments', 'fusion-sandbox', 'panel.html')
const json = (res, code, obj) => { const b = JSON.stringify(obj); res.writeHead(code, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'content-length': Buffer.byteLength(b) }); res.end(b) }
const readBody = (req) => new Promise((resolve, reject) => { let b = ''; req.on('data', (c) => { b += c; if (b.length > 20000) { reject(new Error('body too large')); req.destroy() } }); req.on('end', () => { try { resolve(b ? JSON.parse(b) : {}) } catch (e) { reject(e) } }); req.on('error', reject) })
const ACTIONS_OK = ROOT.replace(/\\/g, '/').includes('fusion-sandbox') || process.env.FUSION_PANEL_ALLOW_ACTIONS === '1'

const server = createServer(async (req, res) => {
  try {
    const u = new URL(req.url || '/', 'http://127.0.0.1')
    const p = u.pathname
    const isPost = req.method === 'POST'
    if (req.method !== 'GET' && req.method !== 'HEAD' && !isPost) return json(res, 405, { ok: false, error: 'readonly preview' })
    if (isPost && !ACTIONS_OK) return json(res, 403, { ok: false, error: 'actions disabled for this root' })
    if (p === '/' || p === '/home' || p === '/index.html') {
      if (!existsSync(PAGE)) return json(res, 500, { ok: false, error: 'panel.html missing' })
      const b = readFileSync(PAGE)
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' }); return res.end(b)
    }
    if (p === '/health') return json(res, 200, { ok: true, sandbox: true, root: ROOT, asOf: new Date().toISOString() })
    if (p === '/panel/state') return json(res, 200, panelState(ROOT))
    if (p === '/panel/cards') return json(res, 200, panelCards(ROOT, { limit: Number(u.searchParams.get('limit') || 20) }))
    if (p.startsWith('/panel/card/')) return json(res, 200, panelCard(ROOT, decodeURIComponent(p.slice('/panel/card/'.length))))
    if (p === '/panel/identity') return json(res, 200, panelIdentity(ROOT))
    if (p === '/panel/autobiography') return json(res, 200, panelAutobiography(ROOT, { offset: Number(u.searchParams.get('offset') || 0), limit: Number(u.searchParams.get('limit') || 4000) }))
    if (p === '/panel/conservation') return json(res, 200, panelConservation(ROOT))
    if (p === '/panel/turn') return json(res, 200, panelTurn(ROOT, u.searchParams.get('turnId') || null))
    if (p === '/panel/episodes') return json(res, 200, panelEpisodes(ROOT, { limit: Number(u.searchParams.get('limit') || 30) }))
    if (p === '/panel/raw') return json(res, 200, panelRawExcerpt(ROOT, { file: u.searchParams.get('file'), line: Number(u.searchParams.get('line') || 0) }, { max: Number(u.searchParams.get('max') || 500) }))
    if (p === '/panel/proposals' && (req.method === 'GET' || req.method === 'HEAD')) return json(res, 200, panelProposals(ROOT))
    if (isPost && p === '/panel/proposals/create') { const b = await readBody(req); return json(res, 200, panelCreateProposal(ROOT, { target: b.target || 'identity', diff: b.diff || {}, basis: b.basis || [], turnId: b.turnId || null })) }
    if (isPost && p === '/panel/proposals/approve') { const b = await readBody(req); return json(res, 200, panelApproveProposal(ROOT, String(b.id || ''), { approvedBy: 'user', note: b.note || '' })) }
    if (isPost && p === '/panel/proposals/reject') { const b = await readBody(req); return json(res, 200, panelRejectProposal(ROOT, String(b.id || ''), { by: 'user', reason: b.reason || '' })) }
    return json(res, 404, { ok: false, error: 'not found' })
  } catch (e) { return json(res, 500, { ok: false, error: String((e && e.message) || e) }) }
})
server.listen(PORT, '127.0.0.1', () => console.log(`fusion panel preview http://127.0.0.1:${PORT}/ root=${ROOT} readonly=1`))
