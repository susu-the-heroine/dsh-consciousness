/**
 * 给我们自己那个 4 层 512 的交叉编码器用的分词器。
 *
 * 为什么不能复用 embed-onnx.js 里那个：那个是给 bge 的 WordPiece 写的，
 * 词表 21128；我们这个是 BPE，词表 10000，且是 ByteLevel 预切分
 * （跟 GPT-2 同一套）。id 对不上，喂进去全是错的。
 *
 * 纯 JS，不联网，读 assets/embed/tokenizer_xiaohai.json。
 */
import { readFileSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = dirname(fileURLToPath(import.meta.url))
const TK_PATH = join(HERE, '..', 'assets', 'embed', 'tokenizer_xiaohai.json')

/** GPT-2 的字节 → 可见字符表，字节级 BPE 必须先用这套把 bytes 变成可打印字符。 */
function bytesToUnicode() {
  const bs = []
  for (let i = 33; i <= 126; i++) bs.push(i)
  for (let i = 161; i <= 172; i++) bs.push(i)
  for (let i = 174; i <= 255; i++) bs.push(i)
  const cs = bs.slice()
  let n = 0
  for (let b = 0; b < 256; b++) {
    if (!bs.includes(b)) {
      bs.push(b)
      cs.push(256 + n)
      n++
    }
  }
  const map = new Map()
  for (let i = 0; i < bs.length; i++) map.set(bs[i], String.fromCharCode(cs[i]))
  return map
}

const BYTE_TO_CHAR = bytesToUnicode()

let _tk = null
function load() {
  if (_tk) return _tk
  const raw = JSON.parse(readFileSync(TK_PATH, 'utf8'))
  const vocab = new Map(Object.entries(raw.model.vocab))
  const merges = raw.model.merges.map((m) => (Array.isArray(m) ? m.join('\u0000') : m))
  _tk = { vocab, rank: new Map(merges.map((m, i) => [m, i])), unk: vocab.get('<unk>') ?? 0 }
  return _tk
}

/** 预切分：跟 tokenizer.json 里 ByteLevel 的 use_regex 一致。 */
const SPLIT = /'s|'t|'re|'ve|'m|'ll|'d| ?\p{L}+| ?\p{N}+| ?[^\s\p{L}\p{N}]+|\s+(?!\S)|\s+/gu

/** 对一段文本做字节级 BPE，返回 id 数组。 */
function bpe(text, limit = Infinity) {
  const { vocab, rank, unk } = load()
  const out = []
  for (const piece of text.match(SPLIT) ?? []) {
    // 先把这段按 UTF-8 拆成字节，再映射成可见字符。
    // 2026-12-05：中文没有空格，一整段长文会被 `\p{L}+` 匹配成**一个** piece——
    // 一万字的正文就是三万个字节符号、每个合并循环扫一遍，O(n²)，实测 10k 字要 62 秒。
    // 调用方（人话分/值不值得记）只要前几十个 token，所以超长的只取开头一段。
    const bytesAll = Buffer.from(piece, 'utf8')
    const bytes = Number.isFinite(limit) ? bytesAll.subarray(0, limit * 12 + 64) : bytesAll
    let syms = []
    for (const b of bytes) syms.push(BYTE_TO_CHAR.get(b))

    // 反复合并 rank 最小的相邻对
    while (syms.length > 1) {
      let best = null
      let bestRank = Infinity
      for (let i = 0; i < syms.length - 1; i++) {
        const r = rank.get(syms[i] + '\u0000' + syms[i + 1])
        if (r !== undefined && r < bestRank) {
          bestRank = r
          best = i
        }
      }
      if (best === null) break
      syms = [...syms.slice(0, best), syms[best] + syms[best + 1], ...syms.slice(best + 2)]
    }
    for (const s of syms) {
      out.push(vocab.get(s) ?? unk)
      if (out.length >= limit) return out
    }
  }
  return out
}

/** 截断到 maxLen 个 token。 */
export function tokenize(text, maxLen = 32) {
  // 只要够截断就行：把上限传下去，长文不用算完所有 token
  const ids = bpe(text, maxLen + 1)
  return ids.length > maxLen ? ids.slice(0, maxLen) : ids
}

/**
 * 把 query 和 passage 拼成一条序列，长度固定 2*maxLen+1。
 *
 * 两个坑，都要照训练的来，不然分数对不上：
 *  1. 分隔位是 V-1（9999），训练时 pair_tok 里就是这么放的；
 *  2. 填充位是 V-2（9998），不是 0——训练时 tokenizer 把 pad 加成了
 *     词表外的 id，再用 np.clip(..., 0, V-2) 压到 9998。
 *     用 0 填会让模型看到一堆 <unk>，分数整体漂移。
 */
export function pairEncode(query, passage, maxLen = 32, V = 10000) {
  const q = tokenize(query, maxLen)
  const p = tokenize(passage, maxLen)
  const sep = V - 1
  const pad = V - 2
  const ids = new Array(2 * maxLen + 1).fill(pad)
  for (let i = 0; i < q.length; i++) ids[i] = q[i]
  ids[maxLen] = sep
  for (let i = 0; i < p.length; i++) ids[maxLen + 1 + i] = p[i]
  return ids
}

export const SEQ_LEN = 65
