// 把本机语料洗成一份纯文本训练集（自采，零许可风险）
// 输出：D:/AISong/embed_test/corpus.txt
import { readFileSync, writeFileSync, existsSync } from 'node:fs'

const OUT = 'D:/AISong/embed_test/corpus.txt'
const lines = []
const seen = new Set()

const clean = (s) => String(s)
  .replace(/```[\s\S]*?```/g, ' ')        // 代码块
  .replace(/https?:\/\/\S+/g, ' ')        // 链接
  .replace(/<[^>]{1,40}>/g, ' ')          // 标签
  .replace(/[#*`>|]+/g, ' ')              // markdown 记号
  .replace(/\s+/g, ' ')
  .trim()

// 命令句不进语料：他只算一份子，不是主角
const IMPER = /^(给我|帮我|把|改成|加上|删掉|删除|先|去|你给|你帮|快|马上|赶紧|做一个|做个|加个|换个|重做|再来|继续|开始)/

const push = (t) => {
  const s = clean(t)
  if (IMPER.test(s)) return
  if (s.length < 4 || s.length > 300) return
  if (!/[\u4e00-\u9fa5]/.test(s)) return
  const k = s.replace(/[，。！？、,.!?；;：:\s]/g, '')
  if (k.length < 4 || seen.has(k)) return
  seen.add(k)
  lines.push(s)
}

// 1) jsonl 语料
const jsonls = [
  'C:/Users/Administrator/.dsh/记忆/_外人语料.jsonl',
  'C:/Users/Administrator/.dsh/记忆/_双向语料.jsonl',
  'C:/Users/Administrator/.dsh/记忆/_活人.jsonl',
  'C:/Users/Administrator/.dsh/记忆/_AI短句.jsonl',
]
for (const f of jsonls) {
  if (!existsSync(f)) continue
  let n = 0
  for (const l of readFileSync(f, 'utf8').split(/\r?\n/)) {
    if (!l.trim()) continue
    try {
      const o = JSON.parse(l)
      const t = o.t || o.text || o.content || o.q || o.a || ''
      if (Array.isArray(o.lines)) { for (const x of o.lines) if (typeof x === 'string') { push(x); n++ } }
      else if (typeof t === 'string') { push(t); n++ }
    } catch {}
  }
  console.log('  ' + f.split('/').pop() + '：收了 ' + n + ' 条')
}

// 2) markdown 对话
const mds = [
  'C:/Users/Administrator/Desktop/识海档案/04_原始对话_74万字.md',
  'C:/Users/Administrator/Desktop/识海档案/03_对话索引_758条.md',
]
for (const f of mds) {
  if (!existsSync(f)) continue
  const raw = readFileSync(f, 'utf8')
  let n = 0
  for (const para of raw.split(/\r?\n\r?\n/)) {
    for (const ln of para.split(/\r?\n/)) {
      if (ln.trim()) { push(ln); n++ }
    }
  }
  console.log('  ' + f.split('/').pop() + '：过了 ' + n + ' 行')
}

writeFileSync(OUT, lines.join('\n') + '\n', 'utf8')
const chars = lines.reduce((a, s) => a + s.length, 0)
console.log('')
console.log('  写出 ' + OUT)
console.log('  ' + lines.length + ' 行，' + chars + ' 字（≈ ' + Math.round(chars * 1.5 / 10000) + ' 万 token 粗估）')
console.log('  平均每行 ' + (chars / lines.length).toFixed(1) + ' 字')
