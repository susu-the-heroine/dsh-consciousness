#!/usr/bin/env node
/** v0.4 卡详情真数据补丁：真实原话指针/旧链接替/批注/答法未记；只读，不改数据。 */
import { readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const P = join(ROOT, 'experiments', 'panel-v04-real', 'index.html')
let h = readFileSync(P, 'utf8')
const rep = (a, b) => { if (!h.includes(a)) console.error('未命中：' + a.slice(0, 60)); h = h.replaceAll(a, b) }
rep(
  "原话指针已绑定 · raw 本机文件 · hash 链校验；点「看原话」可展开 raw 行。",
  "${c.rawRef?('原话在 raw '+c.rawRef.file+':'+c.rawRef.line):'原话指针已绑定'}${c.quote?'｜“'+c.quote+'”':''}（只读真数据）"
)
rep("<b>direct</b>", "<b>${(typeof TURN_META!=='undefined'&&TURN_META&&TURN_META.ap)||'答法未记'}</b>")
rep(
  '<div class="dsec"><h4>内容摘录</h4><p>${c.body}</p></div>',
  '<div class="dsec"><h4>内容摘录</h4><p>${c.body}</p>${c.rawRef?`<p style="margin-top:8px;font-size:11px;color:#9a968b">原话：raw ${c.rawRef.file}:${c.rawRef.line}${c.quote?\'｜“\'+c.quote+\'”\':\'\'}</p>`:\'\'}${c.supersedes&&c.supersedes.length?`<p style="margin-top:6px;font-size:11px;color:#9a968b">接替了：${c.supersedes.map(x=>\'#\'+x).join(\'、\')}</p>`:\'\'}${c.note?`<p style="margin-top:6px;font-size:11px;color:#9a968b">后来补一句：${c.note}</p>`:\'\'}</div>'
)
rep("<b>${c.tag==='旧值'?'历史 · 已被接替':'现在有效'}</b>", "<b>${c.oldBy?('历史 · 已被 #'+c.oldBy+' 接替'):'现在有效'}</b>")
rep('原型只读 · 不写 live', '只读真数据 · 不写 live')
rep('预览快照 ${SNAPSHOT} · 这里的按钮只演示位置和回执，不写任何数据。', '真数据 ${SNAPSHOT} · 只读；动作按钮还没接（原型）。')
rep(
  "${inTurn.w.map((w,i)=>`<div class=\"li\"><span>命中词 ${i+1}</span><b>${w}</b></div>`).join('')}",
  "${inTurn.w.length?inTurn.w.map((w,i)=>`<div class=\"li\"><span>命中词 ${i+1}</span><b>${w}</b></div>`).join(''):'<div class=\"li\"><span>命中词</span><b>未记（只存 id）</b></div>'}"
)
// 真数据小动作：看自传 / 看租约 / 看原话行；其余写动作仍明确标只读。
h = h.replace(/<button class="gold" data-toast="(?:原型|只读)：看(?:长篇)?自传[^"]*">看(?:长篇)?自传<\/button>/g, '<button class="gold" onclick="__v04Auto()">看自传</button>')
h = h.replace(/<button data-toast="(?:原型|只读)：看租约[^"]*">看租约<\/button>/g, '<button onclick="__v04Lease()">看租约</button>')
h = h.replace('<div class="dsec"><h4>原话 / 证据</h4>${ev.html}</div>', '<div class="dsec"><h4>原话 / 证据</h4>${ev.html}${c.rawRef?\'<button id="rawBtn" class="conv-btn" style="margin-top:6px">看原话行</button>\':\'\'}<div id="rawOut" style="margin-top:8px;font-size:11px;color:#c8c0b2;white-space:pre-wrap"></div></div>')
h = h.replace("$$('.dacts button',$('#dBody')).forEach(b=>b.addEventListener('click',()=>toast(b.dataset.toast||'原型按钮')));", "$$$$('.dacts button',$('#dBody')).forEach(b=>b.addEventListener('click',()=>toast(b.dataset.toast||'只读预览'))); const _rb=$('#rawBtn'); if(_rb) _rb.addEventListener('click',()=>{ if(c.rawRef) window.__v04Raw(c.rawRef.file,c.rawRef.line) });")
h = h.replaceAll('原型：', '只读：')
// 2026-12-28：总览大标题「记得你。」改「识海。」（用户指定）；页面标题同步。
h = h.replace('<h1 class="enter d2">记得你<span class="dot">。</span></h1>', '<h1 class="enter d2">识海<span class="dot">。</span></h1>')
h = h.replace('<h1 class="enter d2">识海<span class="dot">。</span></h1>', '<h1 class="enter d2">识海</h1>')
h = h.replace('<title>识海 · 记得你</title>', '<title>识海</title>')
writeFileSync(P, h, 'utf8')
console.log(JSON.stringify({ patched: true, bytes: Buffer.byteLength(h) }))
