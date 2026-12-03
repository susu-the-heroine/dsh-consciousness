/**
 * BERT WordPiece 分词器（给 bge-small 用）。
 *
 * 和 HuggingFace 的 tokenizer.json 对齐：
 *   normalizer    = BertNormalizer(clean_text, handle_chinese_chars, lowercase=false)
 *   pre_tokenizer = BertPreTokenizer（空白切 + 标点单独成词）
 *   model         = WordPiece，词表 21128，unk=[UNK]，max_input_chars_per_word=100
 *
 * 2026-11-28：把 bge-small 量化到 int8 只有 23.9 MB（现在那个词袋模型 20.5 MB），
 * 单打 top1 86.5 对 76.0——差 10.5 个点。所以要把检索向量换成它。
 * 换之前必须先证明「JS 版分词和官方逐条 id 一致」，否则向量全是歪的。
 */
import { readFileSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = dirname(fileURLToPath(import.meta.url))
const VOCAB_PATH = join(HERE, '..', 'assets', 'embed', 'bert_vocab.txt')

let _vocab = null
let _cls = 101
let _sep = 102
let _unk = 100

function load() {
  if (_vocab) return _vocab
  const txt = readFileSync(VOCAB_PATH, 'utf8')
  const lines = txt.split('\n')
  _vocab = new Map()
  for (let i = 0; i < lines.length; i++) {
    const w = lines[i].replace(/\r$/, '')
    if (w === '' && i === lines.length - 1) continue
    if (!_vocab.has(w)) _vocab.set(w, i)
  }
  _cls = _vocab.get('[CLS]')
  _sep = _vocab.get('[SEP]')
  _unk = _vocab.get('[UNK]')
  return _vocab
}

const isCJK = (cp) =>
  (cp >= 0x4e00 && cp <= 0x9fff) ||
  (cp >= 0x3400 && cp <= 0x4dbf) ||
  (cp >= 0x20000 && cp <= 0x2a6df) ||
  (cp >= 0x2a700 && cp <= 0x2b73f) ||
  (cp >= 0x2b740 && cp <= 0x2b81f) ||
  (cp >= 0x2b820 && cp <= 0x2ceaf) ||
  (cp >= 0xf900 && cp <= 0xfaff) ||
  (cp >= 0x2f800 && cp <= 0x2fa1f)

const isControl = (cp) =>
  (cp >= 0 && cp <= 31) || (cp >= 127 && cp <= 159) ||
  (cp >= 0x200b && cp <= 0x200f) || (cp >= 0x202a && cp <= 0x202e) ||
  (cp >= 0x2060 && cp <= 0x2064) || cp === 0xfffd

const isWhitespace = (cp) =>
  cp === 32 || cp === 9 || cp === 10 || cp === 13 ||
  cp === 0x00a0 || cp === 0x1680 || (cp >= 0x2000 && cp <= 0x200a) ||
  cp === 0x2028 || cp === 0x2029 || cp === 0x202f || cp === 0x205f || cp === 0x3000

const isPunct = (cp) =>
  (cp >= 33 && cp <= 47) || (cp >= 58 && cp <= 64) ||
  (cp >= 91 && cp <= 96) || (cp >= 123 && cp <= 126) ||
  (cp >= 0x2000 && cp <= 0x206f) ||
  (cp >= 0x3001 && cp <= 0x303f) ||
  (cp >= 0xff01 && cp <= 0xff0f) || (cp >= 0xff1a && cp <= 0xff20) ||
  (cp >= 0xff3b && cp <= 0xff40) || (cp >= 0xff5b && cp <= 0xff65)

/** 归一化 + 预切分，产出「基本词」列表 */
function basicTokens(text) {
  const s = String(text == null ? '' : text)
  let out = ''
  for (const ch of s) {
    const cp = ch.codePointAt(0)
    if (cp === 0) continue
    if (isControl(cp)) continue
    if (isWhitespace(cp)) { out += ' '; continue }
    if (isCJK(cp)) { out += ' ' + ch + ' '; continue }
    out += ch
  }
  // BertPreTokenizer：空白切，再按标点切
  const words = []
  for (const chunk of out.split(/\s+/)) {
    if (!chunk) continue
    let cur = ''
    for (const ch of chunk) {
      const cp = ch.codePointAt(0)
      if (isPunct(cp)) {
        if (cur) { words.push(cur); cur = '' }
        words.push(ch)
      } else {
        cur += ch
      }
    }
    if (cur) words.push(cur)
  }
  return words
}

function wordPiece(w, vocab) {
  if (w.length > 100) return null
  const subs = []
  let start = 0
  while (start < w.length) {
    let end = w.length
    let found = null
    while (start < end) {
      let sub = w.slice(start, end)
      if (start > 0) sub = '##' + sub
      if (vocab.has(sub)) { found = sub; break }
      end--
    }
    if (found === null) return null
    subs.push(found)
    start = end
  }
  return subs
}

/** 文本 → id 数组（含 [CLS] / [SEP]，超长截断） */
export function encodeBert(text, maxLen = 512) {
  const vocab = load()
  const ids = [_cls]
  for (const w of basicTokens(text)) {
    const subs = wordPiece(w, vocab)
    if (!subs) { ids.push(_unk); continue }
    for (const s of subs) ids.push(vocab.get(s))
    if (ids.length >= maxLen - 1) break
  }
  ids.push(_sep)
  return ids.slice(0, maxLen)
}

/** 批量 → 定长 pad 后的三件套（给 onnx 直接喂） */
export function encodeBertBatch(texts, maxLen = 256) {
  const list = texts.map((t) => encodeBert(t, maxLen))
  const len = Math.max(1, Math.min(maxLen, Math.max(...list.map((a) => a.length))))
  const n = list.length
  const ids = new Array(n * len).fill(0)
  const mask = new Array(n * len).fill(0)
  for (let i = 0; i < n; i++) {
    const a = list[i]
    for (let j = 0; j < a.length && j < len; j++) { ids[i * len + j] = a[j]; mask[i * len + j] = 1 }
  }
  return { ids, mask, len, n }
}

export const BERT_SPECIAL = { cls: 101, sep: 102, unk: 100 }
