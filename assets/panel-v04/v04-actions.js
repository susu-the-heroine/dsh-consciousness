/* =============================================================================
 * v04-actions.js — v0.4 面板真动作（2026-12-28 全修 C）
 *
 * 只做一件事：把 [data-act] 按钮接到真 API；不再用 toast 冒充动作。
 * 覆盖：卡（确认/存疑/批注/归档/删）、身份（保存/长身份/编辑目标）、自述、
 *       导入/导出/选择文件、租约、人格档、自述历史、离线体检。
 *
 * 约定：所有 POST/GET 都带 sea（window.__V04.sea 或 URL ?sea=）；
 *       C2_PANEL_ACTIONS=0 时后端回 403，这里如实显示「动作已关闭」。
 * 不写 live：只打同源 /consciousness/home/api/*。
 * ========================================================================== */
(() => {
  const doc = document
  const sea = () => {
    try {
      return String((window.__V04 && window.__V04.sea) || new URLSearchParams(location.search).get('sea') || 'main')
    } catch { return 'main' }
  }
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]))
  const msg = (text, ok = true) => {
    const el = doc.getElementById('actMsg') || doc.getElementById('idActMsg')
    if (el) { el.textContent = String(text || ''); el.style.color = ok ? '#c8c0b2' : '#e4b2b2' }
    try {
      if (typeof window.__v04Toast === 'function') window.__v04Toast(String(text || ''))
      else if (typeof window.toast === 'function') window.toast(String(text || ''))
    } catch {}
  }
  const api = async (path, { method = 'GET', body = null } = {}) => {
    const q = (path.includes('?') ? '&' : '?') + 'sea=' + encodeURIComponent(sea())
    const opt = { method, cache: 'no-store', headers: {} }
    if (body != null) { opt.headers['content-type'] = 'application/json'; opt.body = JSON.stringify(body) }
    const r = await fetch(path + q, opt)
    let j = null
    try { j = await r.json() } catch {}
    if (!j) j = { ok: false, error: 'HTTP ' + r.status }
    if (r.status === 403) j = { ...j, ok: false, error: j.error || '面板动作已关（C2_PANEL_ACTIONS=0）' }
    return j
  }
  const showDrawer = (title, html) => {
    const dr = doc.getElementById('drawer'), mask = doc.getElementById('mask'), t = doc.getElementById('dTitle'), b = doc.getElementById('dBody')
    if (!dr || !b) { alert(String(title) + '\n' + String(html).replace(/<[^>]+>/g, ' ')) ; return }
    if (t) t.textContent = title
    b.innerHTML = html
    const ey = doc.getElementById('dEyebrow'); if (ey) ey.textContent = 'PANEL ACTION · ' + sea()
    dr.classList.add('open'); if (mask) mask.classList.add('on'); dr.setAttribute('aria-hidden', 'false')
  }
  const closeDrawer = () => {
    const dr = doc.getElementById('drawer'), mask = doc.getElementById('mask')
    if (dr) { dr.classList.remove('open'); dr.setAttribute('aria-hidden', 'true') }
    if (mask) mask.classList.remove('on')
  }
  const reload = (delay = 450) => setTimeout(() => { try { location.reload() } catch {} }, delay)

  // 档位切换（low/high/max）样式：放顶栏右侧；窄屏固定右下，不吃导航。
  try {
    if (!doc.getElementById('v04act-style')) {
      const st = doc.createElement('style'); st.id = 'v04act-style'
      st.textContent = '#qualityBox{display:flex;align-items:center;gap:5px;font-size:11px;color:#a8a297;margin-left:8px;white-space:nowrap}'
        + '#qualityBox label{opacity:.8}#qualitySel{background:#0b1016;border:1px solid rgba(217,182,117,.28);color:#e9e3d6;border-radius:8px;padding:3px 6px;font-size:11px;line-height:1.4}'
        + '#qualityState{font-size:10px;color:#c8b282;min-width:12px}'
        + '#consLedger{margin-top:14px;border-top:1px dashed rgba(217,182,117,.18);padding-top:10px;display:flex;flex-direction:column;gap:6px}'
        + '#consLedger .cl-head{font-size:11.5px;color:#cdb88c;letter-spacing:.03em}'
        + '#consLedger .cl-row{display:flex;gap:8px;align-items:baseline;flex-wrap:wrap;font-size:11.5px;line-height:1.66;color:#a39c8c}'
        + '#consLedger .cl-row small{font-family:var(--mono);font-size:11px;letter-spacing:.01em;color:#b7ad98;white-space:nowrap}'
        + '#consLedger .cl-row b{color:#e2dac9;font-weight:500}'
        + '#wantsBox .conv-tools button{min-height:36px;padding:9px 18px;border:0 !important;border-radius:9px;background:linear-gradient(135deg,rgba(247,228,189,.95),rgba(201,159,90,.95)) !important;color:#171006 !important;font-weight:600;font-size:12.5px;letter-spacing:.02em;cursor:pointer;box-shadow:0 4px 14px rgba(0,0,0,.28);transition:filter .18s ease}'
        + '#wantsBox .conv-tools button:hover{filter:brightness(1.07)}'
        + '#wantsBox .conv-tools button:focus-visible{outline:2px solid var(--gold-hi);outline-offset:2px}'
        + '#wantsBox .conv-tools input{min-height:38px;padding:8px 12px;font-size:12.5px}'
        + '@media(max-width:720px){#qualityBox{position:fixed;right:10px;bottom:70px;z-index:95;margin:0;background:rgba(11,17,23,.94);border:1px solid rgba(217,182,117,.28);border-radius:999px;padding:4px 9px;backdrop-filter:blur(6px)}}'
      doc.head.appendChild(st)
    }
  } catch {}

  // 档位：读真值、切真后端（/consciousness/home/api/quality → lib/quality.js），刷新后仍在。
  const initQuality = async () => {
    const sel = doc.getElementById('qualitySel'), out = doc.getElementById('qualityState')
    if (!sel) return
    try {
      const j = await api('api/quality')
      if (j && j.ok && ['low', 'high', 'max'].includes(j.quality)) {
        sel.value = j.quality
        if (out) out.textContent = ''
        sel.title = j.meaning || ''
      } else if (out) out.textContent = '未读到'
    } catch { if (out) out.textContent = '未读到' }
    if (sel.dataset.v04actBound === '1') return
    sel.dataset.v04actBound = '1'
    sel.addEventListener('change', async () => {
      const want = String(sel.value || '')
      if (!['low', 'high', 'max'].includes(want)) return
      if (out) out.textContent = '保存中…'
      try {
        const j = await api('api/quality', { method: 'POST', body: { quality: want } })
        if (!j.ok) { if (out) out.textContent = '失败'; msg('换档失败：' + (j.error || '未知'), false); return }
        if (out) out.textContent = j.saved ? '已保存' : '未存住'
        const meaning = doc.getElementById('qualityState')
        if (meaning) meaning.title = j.meaning || ''
        msg('档位已切到 ' + j.quality + (j.scope === 'sea' ? '（本海覆盖，全局默认 ' + (j.global || '?') + ' 不变）' : '（全局默认，已写入 quality.json）') + (j.saved ? '，立即生效' : '，但没存住'), true)
        setTimeout(() => { if (out) out.textContent = '' }, 2200)
      } catch (e) { if (out) out.textContent = '失败'; msg('换档失败：' + e.message, false) }
    })
  }

  const cardAct = async (act, id) => {
    const note = String((doc.getElementById('actNote') || {}).value || '').trim()
    const why = String((doc.getElementById('actWhy') || {}).value || '').trim()
    const label = { confirm: '确认（清待复核、维持原样）', doubt: '存疑（降置信、最多连坐 3 张）', annotate: '批注（不改正文）', archive: '归档（不进检索，可捞回）', delete: '沉底（只改 data.json，raw/备份/向量不删）', mute: '别再提（停提：注入/检索不带它，可撤）', unmute: '恢复提及（可再次注入/检索）' }[act] || act
    if (act === 'annotate' && !note) { msg('批注要写一句（≤120 字）；只清待复核请点「确认」。', false); return }
    if (act === 'delete' && !confirm('确定把 #' + id + ' 沉底？\n只改 data.json；raw / 备份 / 向量不删；面板会给收据。')) return
    if (act === 'archive' && !confirm('确定把 #' + id + ' 归档？不进检索，随时能捞回。')) return
    if (act === 'confirm' && !confirm('确认 #' + id + ' 维持原样？只清「待复核」牌，不改正文/置信度。')) return
    if (act === 'doubt' && !confirm('把 #' + id + ' 标为存疑？置信度降到 0.25，关联旧卡最多 3 张标待复核。')) return
    if (act === 'mute' && !confirm('把 #' + id + ' 设为「别再提」？\n停提≠删除：卡和原话都保留，只是不再注入、不再主动提、不被检索；随时可以恢复。')) return
    msg(label + '…')
    try {
      const j = await api('api/card/action', { method: 'POST', body: { action: act, id: Number(id), note, why } })
      if (!j.ok) { msg('没做成：' + (j.error || j.message || '未知'), false); return }
      msg(j.message || ('已' + label + '：#' + id) + (j.receipt ? '\n收据：' + JSON.stringify(j.receipt) : ''), true)
      closeDrawer(); reload(600)
    } catch (e) { msg('动作失败：' + e.message, false) }
  }

  // 停提管理（T-P0-01）：顶栏「停提 N」→ 列表 + 恢复；本海停记 30 分钟开关（停记≠删）。
  let _noRecActive = false, _noRecLeft = 0, _noRecBusy = false
  const paintNoRec = (st) => {
    if (st && typeof st === 'object') {
      _noRecActive = !!st.active
      _noRecLeft = Number(st.leftMin) || 0
    }
    const b = doc.getElementById('noRecBtn'), s = doc.getElementById('noRecState')
    if (b) b.textContent = _noRecActive ? ('恢复记录（剩 ' + _noRecLeft + ' 分）') : '本海停记 30 分'
    if (s) s.textContent = _noRecActive ? ('本海停记中（所有窗口），剩 ' + _noRecLeft + ' 分钟；已有记忆照常可用') : '本海正常记录中'
  }
  const loadNoRec = async () => {
    try { const j = await api('api/record-gate'); paintNoRec(j && j.state ? j.state : j) } catch { const s = doc.getElementById('noRecState'); if (s) s.textContent = '状态没读到' }
  }
  const toggleNoRec = async () => {
    if (_noRecBusy) return
    _noRecBusy = true
    try {
      const j = await api('api/record-gate', { method: 'POST', body: { on: !_noRecActive, minutes: 30 } })
      if (!j.ok) { msg('停记没切成：' + (j.error || '未知'), false); return }
      paintNoRec(j.state || { active: j.action === 'on', leftMin: j.minutes || 30 })
      msg(j.message || (j.action === 'on' ? '本海停记 30 分钟：不写 raw/不抽取/不自动写；不是删除。' : '已恢复记录（本海）'), true)
    } catch (e) { msg('停记失败：' + e.message, false) }
    finally { _noRecBusy = false }
  }
  const paintMute = () => {
    const v = (typeof window !== 'undefined' && window.__V04) || {}
    const list = Array.isArray(v.mutedCards) ? v.mutedCards : []
    const btn = doc.getElementById('muteBtn'), box = doc.getElementById('muteRows')
    if (btn) btn.textContent = '停提 ' + list.length
    if (!box) return
    box.innerHTML = list.length
      ? list.map((x) => `<div class="mrow"><span class="mt">#${esc(x.id)} ${esc(x.title || '')}</span><button type="button" data-act="unmute" data-id="${esc(x.id)}">恢复提及</button></div>`).join('')
      : '<div class="mrow"><span class="mt">还没有停提的卡。</span></div>'
  }
  const toggleMutePanel = (force) => {
    const el = doc.getElementById('mutePanel')
    if (!el) return
    const show = force == null ? el.hasAttribute('hidden') : !!force
    if (show) { paintMute(); el.removeAttribute('hidden'); try { loadNoRec() } catch {} } else el.setAttribute('hidden', '')
  }

  const acts = {
    confirm: (b) => cardAct('confirm', b.dataset.id),
    doubt: (b) => cardAct('doubt', b.dataset.id),
    annotate: (b) => cardAct('annotate', b.dataset.id),
    archive: (b) => cardAct('archive', b.dataset.id),
    delete: (b) => cardAct('delete', b.dataset.id),
    // H200（圆桌 P0-01）：服务端 /api/card/action 早支持 mute/unmute；接线，不再假报"当前未接"
    mute: (b) => cardAct('mute', b.dataset.id),
    unmute: (b) => cardAct('unmute', b.dataset.id),
    'mute-list': () => toggleMutePanel(),
    'norecord-toggle': () => toggleNoRec(),

    async 'identity-save'() {
      const name = String((doc.getElementById('idName') || {}).value || '').trim()
      const address = String((doc.getElementById('idAddress') || {}).value || '').trim()
      const relationship = String((doc.getElementById('idRelationship') || {}).value || '').trim()
      const tone = String((doc.getElementById('idTone') || {}).value || '').trim()
      const boundaries = String((doc.getElementById('idBoundaries') || {}).value || '').split(/[,，\n]/).map((x) => x.trim()).filter(Boolean)
      if (!name) { msg('名字不能为空（空身份档不合法）', false); return }
      if (!confirm('本人确认：保存身份档？\n名字=' + name + '；关系=' + (relationship || '未写') + '；边界=' + boundaries.length + ' 条。\n会 version+1 并保留旧版历史；模型不会自动改身份。')) return
      msg('保存身份档…')
      try {
        const j = await api('api/identity/save', { method: 'POST', body: { patch: { name, address, relationship, tone: { address, style: tone }, boundaries }, basis: [], note: '面板本人保存' } })
        if (!j.ok) { msg('没保存成：' + (Array.isArray(j.errors) ? j.errors.join('；') : (j.error || '未知')), false); return }
        msg('已保存：v' + (j.version || '?') + (j.fallback ? '（兼容写入）' : '') + '；旧版保留。', true)
        reload(700)
      } catch (e) { msg('保存失败：' + e.message, false) }
    },

    async 'identity-evolve'() {
      if (!confirm('长身份：会按当前身份/目标生成变更；条款/目标类通常走提案，人批才落。继续？')) return
      msg('长身份…')
      try {
        const j = await api('api/identity/evolve', { method: 'POST', body: { patch: {}, force: false } })
        msg(j.ok ? ('已长身份：' + (j.version || '') + (j.skipped ? '；跳过：' + j.skipped : '')) : ('没长成：' + (j.error || j.skipped || '未知') + (j.pending ? '（后端未落盘）' : '') + (j.skipped ? '（无宿主模型/样例不足时跳过，不假装长成）' : '')), !!j.ok)
        if (j.ok) reload(700)
      } catch (e) { msg('长身份失败：' + e.message, false) }
    },

    async 'self-write'() {
      const ta = doc.getElementById('selfWrite')
      const text = String((ta && ta.value) || '').trim()
      if (!text) { msg('先写一条自述（≤200 字）。', false); return }
      if (text.length > 200) { msg('自述太长：' + text.length + ' 字（≤200）。', false); return }
      if (!confirm('写入自述？\n旧版会保留为历史（不覆盖），只新增一版。')) return
      msg('写入自述…')
      try {
        const j = await api('api/self/write', { method: 'POST', body: { text, source: 'panel', basis: [] } })
        if (!j.ok) { msg('没写成：' + (j.error || '未知'), false); return }
        msg('已写入自述：' + (j.id || '') + ' · ' + String(j.selfAt || '').slice(0, 19), true)
        reload(700)
      } catch (e) { msg('写自述失败：' + e.message, false) }
    },

    async 'edit-targets'() {
      const cur = (window.__V04 && window.__V04.SHITAI && window.__V04.SHITAI.identity && window.__V04.SHITAI.identity.goals) || []
      const v = prompt('目标（每行/逗号一条；留空清空）：', cur.join('\n'))
      if (v == null) return
      const goals = String(v).split(/[\n,，]/).map((x) => x.trim()).filter(Boolean)
      if (!confirm('本人确认改目标？共 ' + goals.length + ' 条，会走身份保存（version+1）。')) return
      msg('保存目标…')
      try {
        const j = await api('api/identity/save', { method: 'POST', body: { patch: { goals }, note: '面板本人编辑目标' } })
        if (!j.ok) { msg('没保存成：' + (Array.isArray(j.errors) ? j.errors.join('；') : (j.error || '未知')), false); return }
        msg('目标已保存（v' + (j.version || '?') + '）', true); reload(700)
      } catch (e) { msg('保存失败：' + e.message, false) }
    },

    'pick-file'() { const f = doc.getElementById('importFile'); if (f) f.click() },

    async import() {
      const ta = doc.getElementById('importBox')
      const raw = String((ta && ta.value) || '').trim()
      if (!raw) { msg('先把导出的 JSON（或一行一条文本）贴进来，或点「选择文件」。', false); return }
      let bundle = null
      try { const j = JSON.parse(raw); bundle = j.bundle || j } catch {
        const episodes = raw.split(/\r?\n/).map((x) => x.trim()).filter(Boolean).map((text) => ({ text }))
        bundle = { episodes }
      }
      if (!confirm('导入到当前识胎？\n只追加/补缺，不覆盖旧史；核心身份仍走身份 gate。\n（当前海：' + sea() + '）')) return
      msg('导入中…')
      try {
        const j = await api('api/identity/import', { method: 'POST', body: { bundle } })
        if (!j.ok) { msg('没导入成：' + (Array.isArray(j.errors) ? j.errors.join('；') : (j.error || '未知')), false); return }
        msg('已导入：identity ' + ((j.applied && j.applied.identity) || 0) + ' · self ' + ((j.applied && j.applied.self) || 0) + ' · episodes ' + ((j.applied && j.applied.episodes) || 0), true)
        reload(800)
      } catch (e) { msg('导入失败：' + e.message, false) }
    },

    async export() {
      msg('导出识胎包…')
      try {
        const j = await api('api/identity/export')
        if (!j.ok) { msg('没导出成：' + (j.error || '未知'), false); return }
        const text = JSON.stringify(j, null, 2)
        try {
          const blob = new Blob([text], { type: 'application/json' })
          const a = doc.createElement('a')
          a.href = URL.createObjectURL(blob)
          a.download = '识胎-export-' + sea() + '-' + new Date().toISOString().slice(0, 10) + '.json'
          doc.body.appendChild(a); a.click(); a.remove()
          setTimeout(() => { try { URL.revokeObjectURL(a.href) } catch {} }, 2000)
        } catch {}
        showDrawer('导出 · 识胎包', '<div class="dmeta"><span>format</span><span class="gold">' + esc(j.format || '') + '</span><span>' + esc(String(j.at || '').slice(0, 19)) + '</span></div><div style="white-space:pre-wrap;font-size:11px;line-height:1.7;color:#c8c0b2;margin-top:8px;max-height:55vh;overflow:auto">' + esc(text.slice(0, 20000)) + '</div><div class="dfoot">下载已触发（浏览器拦截则复制上面 JSON）；不含 raw 全文/密钥。</div>')
        msg('已导出（下载 + 抽屉预览）', true)
      } catch (e) { msg('导出失败：' + e.message, false) }
    },

    async lease() {
      try {
        const j = await api('api/lease')
        showDrawer('租约 / 实例', '<div class="dmeta"><span>模式</span><span class="gold">' + esc(j.mode || 'in-process') + '</span><span>daemon ' + (j.daemon ? 'on' : '无') + '</span><span>海 ' + esc(sea()) + '</span></div>'
          + '<div class="dsec"><p>当前：<b>' + (j.daemon ? '独立 daemon' : '无独立租约 · 宿主模型开口') + '</b>。</p>'
          + '<p>融合后不单开 daemon/provider，不另配 key；身份档只由人改，模型自动写进不了身份层。</p>'
          + '<p>写锁：<b>' + esc(JSON.stringify(j.lock || '未记')) + '</b></p>'
          + '<p>心跳：<b>' + esc(JSON.stringify(j.heartbeat || '未记')) + '</b></p>'
          + '<p>旧 key/租约不迁入新根；需要时由本人轮换。</p></div><div class="dfoot">只读真数据 · 不写 live' + (j.note ? ' · ' + esc(j.note) : '') + '</div>')
      } catch (e) { msg('读租约失败：' + e.message, false) }
    },

    async persona() {
      try {
        const j = await api('api/persona')
        if (!j.ok) { msg('没读到人格档：' + (j.error || '未知'), false); return }
        showDrawer('人格档 · persona', '<div class="dmeta"><span>' + (j.chars || 0) + ' 字</span><span>' + esc(String(j.updatedAt || '未记').slice(0, 19)) + '</span><span>来源 ' + esc(j.source || '未记') + '</span></div><div style="white-space:pre-wrap;font-size:12px;line-height:1.8;color:#d8d2c4;margin-top:10px;max-height:60vh;overflow:auto">' + esc(j.text || '（空）') + '</div><div class="dfoot">只读真数据 · 来自本海 identity/persona.json</div>')
      } catch (e) { msg('读人格档失败：' + e.message, false) }
    },

    async 'self-history'() {
      try {
        const j = await api('api/self')
        if (!j.ok) { msg('没读到自述历史：' + (j.error || '未知'), false); return }
        const rows = (j.versions || []).map((v) => '<div class="dsec" style="border-top:1px dashed rgba(217,182,117,.18);padding-top:8px"><div class="dmeta"><span>第 ' + v.n + ' 版</span><span>' + esc(String(v.at || '').slice(0, 19)) + '</span><span>依据 ' + (v.basis || 0) + ' 条</span></div><p style="white-space:pre-wrap">' + esc(v.text || '') + '</p></div>').join('')
        showDrawer('自述 · 全部版本（' + (j.count || 0) + '）', rows || '<p>还没有自述。</p>')
      } catch (e) { msg('读自述历史失败：' + e.message, false) }
    },

    async offline(b) {
      msg('跑离线体检（只读账本/判据，不写 live）…')
      try {
        const j = await api('api/conservation/check')
        if (!j.ok) { msg('体检没跑成：' + (j.error || '未知'), false); return }
        const l = j.ledger || {}, a = j.alarms || {}, off = j.offline || {}
        const recent = (l.recent || []).slice(-10).map((r) => '<div class="li"><span>' + esc(String(r.at || '').slice(0, 19)) + '</span><b>' + esc((r.kind || '') + ' · ' + (r.tier || '') + ' · ' + (r.verdict || '') + (r.code ? ' · ' + r.code : '')) + '</b></div>').join('')
        showDrawer('离线体检 · 三守恒', '<div class="dmeta"><span>海 ' + esc(j.sea || sea()) + '</span><span class="gold">' + esc(j.runtime || '') + '</span><span>' + esc(String(j.asOf || '').slice(0, 19)) + '</span></div>'
          + '<div class="dsec"><h4>账本</h4><div class="dlist"><div class="li"><span>总账目</span><b>' + (l.total || 0) + '</b></div><div class="li"><span>按 kind</span><b>' + esc(JSON.stringify(l.byKind || l.byKind || '未记')) + '</b></div><div class="li"><span>告警</span><b>' + (a.total || 0) + '</b></div></div>' + (recent ? '<div class="dlist" style="margin-top:8px">' + recent + '</div>' : '') + '</div>'
          + '<div class="dsec"><h4>判据</h4><p>' + esc(off.note || '离线判据就绪；不冒充实时通过。') + '</p><p>judgeBox=' + (off.judgeBox ? '就绪' : '未记') + ' · tests=' + esc((off.tests || []).join(', ')) + '</p></div>'
          + '<div class="dfoot">离线体检只读；运行态每轮是否通过要看 ledger/ops turns，不由这个按钮宣布。</div>')
      } catch (e) { msg('体检失败：' + e.message, false) }
    },
  }

  /* ---- 想要 / 未兑现（wants）：只读本海；加/关仅本人显式；错误如实 ---- */
  const wantsMsg = (text, ok = true) => {
    const el = doc.getElementById('wantMsg')
    if (el) { el.textContent = String(text || ''); el.style.color = ok ? '#c8c0b2' : '#e4b2b2' }
  }
  const wantsRow = (w, closed) => {
    const when = String((closed ? w.doneAt : w.createdAt) || '').slice(0, 19).replace('T', ' ')
    return '<div class="conv-row" data-want-id="' + esc(w.id || '') + '" style="cursor:default"><div class="who"><span class="role">' + (closed ? '已关' : '想要') + '</span><span class="ctime">' + esc(when || '未记时间') + '</span></div>'
      + '<div class="cbody"><div class="ctext">' + esc(w.text || '') + '</div>'
      + (w.why ? '<div class="ctime" style="margin-top:4px">' + esc(w.why) + '</div>' : '')
      + (closed ? '<div class="ctime" style="margin-top:6px">关掉的人：' + esc(w.closedBy || 'user') + '</div>' : '<div style="margin-top:6px"><button class="conv-btn" data-act="want-close" data-wid="' + esc(w.id || '') + '">关闭（本人确认）</button></div>')
      + '</div></div>'
  }
  window.__v04WantsLoad = async () => {
    const box = doc.getElementById('wantsList'), cnt = doc.getElementById('wantsCount')
    if (!box) return
    box.innerHTML = '<div class="conv-empty">读取本海想要……</div>'
    try {
      const j = await api('api/wants')
      if (!j.ok) { box.innerHTML = '<div class="conv-empty">没读到：' + esc(j.error || '未知') + '</div>'; if (cnt) cnt.textContent = '读取失败'; return }
      const open = Array.isArray(j.open) ? j.open : [], closed = Array.isArray(j.closed) ? j.closed : []
      if (cnt) cnt.textContent = '开着 ' + open.length + ' · 已关 ' + closed.length + ' · 本海 ' + (j.sea || sea())
      box.innerHTML = (open.length || closed.length)
        ? ((open.length ? open.map((w) => wantsRow(w, false)).join('') : '<div class="conv-empty">现在没有开着的想要。</div>') + (closed.length ? '<div class="ctime" style="margin:8px 0 4px">已关闭（历史）</div>' + closed.slice().reverse().map((w) => wantsRow(w, true)).join('') : ''))
        : '<div class="conv-empty">这个海还没有想要/未兑现。open 的条目会进身份块。</div>'
    } catch (e) { box.innerHTML = '<div class="conv-empty">读取失败：' + esc(e.message) + '</div>'; if (cnt) cnt.textContent = '读取失败' }
  }
  acts['want-add'] = async () => {
    const inp = doc.getElementById('wantInput')
    const text = String((inp && inp.value) || '').trim()
    if (!text) { wantsMsg('想要写什么？正文不能为空。', false); return }
    if ([...text].length > 500) { wantsMsg('正文太长（' + [...text].length + '/500 字）。', false); return }
    if (!confirm('本人确认加一条「想要 / 未兑现」？\n' + text.slice(0, 120) + (text.length > 120 ? '…' : '') + '\n会写进本海 identity/wants.jsonl；open 条目会进身份块。')) return
    wantsMsg('写入中…')
    try {
      const j = await api('api/wants', { method: 'POST', body: { action: 'add', text } })
      if (!j.ok) { wantsMsg('没加成：' + (j.error || '未知') + (j.skipped === 'wants_off' ? '（C2_WANTS=0 关写）' : ''), false); return }
      if (inp) inp.value = ''
      wantsMsg(j.deduped ? '这条已经开着（去重，没重复写）。' : '已加一条想要；open 条目会进身份块。', true)
      await window.__v04WantsLoad()
    } catch (e) { wantsMsg('加失败：' + e.message, false) }
  }
  acts['want-close'] = async (b) => {
    const id = String(b.dataset.wid || '').trim()
    if (!id) { wantsMsg('缺 id，没关成。', false); return }
    if (!confirm('本人确认把这条想要标为已关（done）？\n只改本海 wants.jsonl；不删原文，历史保留。')) return
    wantsMsg('关闭中…')
    try {
      const j = await api('api/wants', { method: 'POST', body: { action: 'close', id } })
      if (!j.ok) { wantsMsg('没关成：' + (j.error || '未知'), false); return }
      wantsMsg('已关闭；不再进身份块。', true)
      await window.__v04WantsLoad()
    } catch (e) { wantsMsg('关闭失败：' + e.message, false) }
  }

  // 捕获阶段先接：旧的内联 toast/兼容绑定不再响。只处理带 data-act 的按钮。
  doc.addEventListener('click', (e) => {
    const b = e.target && e.target.closest ? e.target.closest('[data-act]') : null
    if (!b) return
    const act = String(b.dataset.act || '')
    const fn = acts[act]
    if (!fn) return
    e.preventDefault(); e.stopPropagation()
    if (b.disabled) return
    try { fn(b) } catch (err) { msg('动作失败：' + err.message, false) }
  }, true)

  // 选文件 → 填进 importBox（不自动提交）。
  doc.addEventListener('change', (e) => {
    const f = e.target
    if (!f || f.id !== 'importFile' || !f.files || !f.files[0]) return
    const file = f.files[0]
    if (file.size > 8 * 1024 * 1024) { msg('文件太大（>8MB）；只导识胎包，不导 raw 全文。', false); return }
    const r = new FileReader()
    r.onload = () => {
      const ta = doc.getElementById('importBox')
      if (ta) ta.value = String(r.result || '')
      msg('已读入 ' + file.name + '（' + Math.round(file.size / 1024) + ' KB）；点「导入」再提交。', true)
    }
    r.onerror = () => msg('读文件失败', false)
    r.readAsText(file, 'utf-8')
  }, true)

  try { if (doc.readyState === 'loading') doc.addEventListener('DOMContentLoaded', initQuality, { once: true }); else initQuality() } catch {}
  // 初次直接落在身份页时补一次 wants 读数（showView 在 v04-actions 加载前可能已跑过）。
  try { setTimeout(() => { const wb = doc.getElementById('wantsBox'); const wl = doc.getElementById('wantsList'); if (wb && wl && !wl.children.length && typeof window.__v04WantsLoad === 'function') window.__v04WantsLoad() }, 0) } catch {}
  // T-P0-01：停提计数 + 本海停记状态；点面板外收起
  try {
    paintMute()
    setTimeout(loadNoRec, 0)
    const mc = doc.getElementById('muteClose')
    if (mc) mc.addEventListener('click', () => toggleMutePanel(false))
    doc.addEventListener('click', (e) => {
      const p = doc.getElementById('mutePanel')
      if (!p || p.hasAttribute('hidden')) return
      if (p.contains(e.target) || (e.target && e.target.closest && e.target.closest('#muteBtn'))) return
      toggleMutePanel(false)
    })
  } catch {}
})()
