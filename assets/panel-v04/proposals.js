/* v0.4 身份提案箱（沙箱动作；批准才落身份档；不写 live） */
(function () {
  const sea0 = (window.__V04 && window.__V04.sea) || 'main'
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]))
  const post = async (url, body) => {
    const r = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body || {}) })
    return r.json()
  }
  window.__v04PropAct = async (op, id) => {
    try {
      const j = await post('api/proposals/' + op, { id, sea: sea0 })
      if (!j.ok) { alert('失败：' + JSON.stringify(j.errors || j.error || j)); return }
      location.reload()
    } catch (e) { alert('失败：' + e.message) }
  }
  window.__v04PropCreate = async () => {
    const f = (document.getElementById('propField')?.value || '').trim()
    const v = (document.getElementById('propValue')?.value || '').trim()
    const c = (document.getElementById('propCard')?.value || '').trim()
    const raw = (document.getElementById('propRaw')?.value || '').trim()
    if (!f || !v) { alert('字段和值都要填'); return }
    const target = ['goals', 'projects'].includes(f) ? f : 'identity'
    let value = v
    if (['aliases', 'boundaries', 'goals', 'projects'].includes(f)) value = v.split(/[,，]/).map((s) => s.trim()).filter(Boolean)
    const basis = []
    if (c) basis.push({ cardId: Number(c) })
    if (raw && raw.includes(':')) { const i = raw.lastIndexOf(':'); basis.push({ rawRef: { file: raw.slice(0, i), line: Number(raw.slice(i + 1)) } }) }
    if (!basis.length) { alert('至少给一个证据卡 id 或 raw file:line'); return }
    try {
      const j = await post('api/proposals/create', { target, diff: { [f]: value }, basis, sea: sea0 })
      if (!j.ok) { alert('失败：' + JSON.stringify(j.errors || j)); return }
      location.reload()
    } catch (e) { alert('失败：' + e.message) }
  }
  const showDrawer = (title, html) => {
    const dr = document.getElementById('drawer'); const mask = document.getElementById('mask'); const t = document.getElementById('dTitle'); const b = document.getElementById('dBody')
    if (!dr || !b) return
    if (t) t.textContent = title
    b.innerHTML = html
    dr.classList.add('open'); if (mask) mask.classList.add('on'); dr.setAttribute('aria-hidden', 'false')
  }
  window.__v04Auto = async () => {
    try {
      const r = await fetch('api/autobiography?sea=' + encodeURIComponent((window.__V04 && window.__V04.sea) || 'main')); const j = await r.json()
      showDrawer('自传 · 自动拼接版', '<div class="dmeta"><span>自动拼接</span><span class="gold">' + (j.chars || 0) + ' 字 / ' + (j.lines || 0) + ' 行</span><span>' + esc(j.manualLabel || '人工精选版未写') + '</span></div><div style="white-space:pre-wrap;font-size:12px;line-height:1.8;color:#d8d2c4;margin-top:10px">' + esc(j.text || '') + '</div><div class="dfoot">只读真数据：当前自述 + 叙事节点拼出来；人工精选版还没写，不拿旧版充数。</div>')
    } catch (e) { alert('读取失败：' + e.message) }
  }
  window.__v04Lease = () => {
    showDrawer('租约 / 实例', '<div class="dsec"><p>当前：<b>无独立租约 · 宿主模型开口</b>。</p><p>融合后不再单开 daemon/provider，不另配 key；身份档只由人改，模型自动写进不了身份层。</p><p>切窗时旧 daemon 停掉、旧 key 由本人轮换；新根不复制 key/token/provider/lease。</p></div><div class="dfoot">只读真数据 · 不写 live</div>')
  }
  window.__v04Raw = async (file, line) => {
    const out = document.getElementById('rawOut')
    if (out) out.textContent = '读取中…'
    try {
      const r = await fetch('api/raw?file=' + encodeURIComponent(file) + '&line=' + encodeURIComponent(line) + '&sea=' + encodeURIComponent((window.__V04 && window.__V04.sea) || 'main')); const j = await r.json()
      if (!j.ok) { if (out) out.textContent = '没读到：' + (j.error || '未知'); return }
      if (out) out.textContent = 'raw ' + j.file + ':' + j.line + '（' + (j.who || '?') + '）\n' + j.text
    } catch (e) { if (out) out.textContent = '读取失败：' + e.message }
  }
  const curSea = (window.__V04 && window.__V04.sea) || 'main'
  const page = document.getElementById('pageIdentity')
  if (!page) return
  const P = (window.__V04 && window.__V04.PROPOSALS) || { pending: [], recent: [] }
  const row = (p, act) => '<div style="border:1px solid rgba(217,182,117,.16);border-radius:10px;padding:10px 12px;margin:8px 0;background:rgba(8,12,17,.45)">'
    + '<div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap"><b>' + esc(p.id) + '</b><span class="chip">' + esc(p.target || 'identity') + '</span><span class="chip">' + esc(String(p.at || '').slice(0, 16)) + '</span>' + (p.status === 'pending' ? '' : '<span class="chip">' + esc(p.status) + '</span>') + '</div>'
    + '<div style="font-size:12px;color:#c8c0b2;margin-top:6px">改动：' + esc(JSON.stringify(p.diff || {})) + '</div>'
    + '<div style="font-size:11px;color:#8a867b;margin-top:4px">依据：' + esc((p.basis || []).map((b) => b.cardId != null ? ('卡 #' + b.cardId) : (b.rawRef ? ('原话 ' + b.rawRef.file + ':' + b.rawRef.line) : '?')).join('、') || '无') + '</div>'
    + (act ? '<div style="margin-top:8px"><button class="conv-btn" onclick="__v04PropAct(\'reject\',\'' + esc(p.id) + '\')">退回</button> <button class="gold" onclick="__v04PropAct(\'approve\',\'' + esc(p.id) + '\')">批准（人批才落盘）</button></div>' : '') + '</div>'
  const box = document.createElement('div')
  box.id = 'propBox'
  box.innerHTML = '<div class="glass" style="margin-top:18px;padding:18px 22px">'
    + '<div style="display:flex;justify-content:space-between;align-items:baseline;gap:12px"><h3 style="margin:0">身份提案箱 <small>PROPOSALS · 人批才落盘</small></h3><span class="chip">当前海：' + esc(curSea) + ' · 沙箱动作</span></div>'
    + '<div class="sub" style="margin:6px 0 4px">模型改身份核心字段只能出提案；每轮≤1、7 天过期、无依据不落；批准后才写身份档 v+1 与历史；每个海各写自己的胎的提案；这里只写沙箱/新根，不写 live。</div>'
    + ((P.pending && P.pending.length) ? P.pending.map((p) => row(p, true)).join('') : '<div style="font-size:12px;color:#8a867b;padding:8px 0">当前没有待批提案。</div>')
    + ((P.recent && P.recent.length) ? '<div style="font-size:11px;color:#8a867b;margin-top:8px">最近处理</div>' + P.recent.slice(0, 5).map((p) => row(p, false)).join('') : '')
    + '<div style="margin-top:12px;border-top:1px dashed rgba(217,182,117,.18);padding-top:10px"><div style="font-size:12px;color:#c8c0b2;margin-bottom:6px">新建一条提案（人也走审批）</div>'
    + '<input id="propField" placeholder="字段：name/address/relationship/boundaries/goals/projects" style="width:300px;margin:4px 6px 0 0;background:#0b1016;border:1px solid rgba(217,182,117,.2);color:#e9e3d6;border-radius:8px;padding:7px 10px">'
    + '<input id="propValue" placeholder="值（数组用逗号分隔）" style="width:240px;margin:4px 6px 0 0;background:#0b1016;border:1px solid rgba(217,182,117,.2);color:#e9e3d6;border-radius:8px;padding:7px 10px">'
    + '<input id="propCard" placeholder="证据卡 id" style="width:100px;margin:4px 6px 0 0;background:#0b1016;border:1px solid rgba(217,182,117,.2);color:#e9e3d6;border-radius:8px;padding:7px 10px">'
    + '<input id="propRaw" placeholder="或 raw file:line" style="width:190px;margin:4px 6px 0 0;background:#0b1016;border:1px solid rgba(217,182,117,.2);color:#e9e3d6;border-radius:8px;padding:7px 10px">'
    + '<button class="gold" onclick="__v04PropCreate()" style="margin-top:6px">出提案</button></div></div>'
  page.appendChild(box)
})()
