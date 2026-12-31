/**
 * 私人词 · 可选配置
 * ================
 *
 * 产品里不写死任何人的称呼、昵称、地名。别人的库里没有这些词，
 * 所以默认空：泛实体只认通用的「识海/识胎/DSH/他/我」，称呼意图只认
 * 「叫我/叫他/别叫…真名」这种通用说法。
 *
 * 作者本机 / 想保留个人习惯的人，自己配一份（不存在就当空，不报错）：
 *
 *   ~/.dsh/consciousness-personal.json
 *   {
 *     "terms": ["称呼A", "昵称B"],            // 通用：下面两项没写时都取它
 *     "genericEntities": ["称呼A", "昵称B"],  // 检索里当「泛词」跳过/降权的实体名（追加到通用词上）
 *     "names": ["称呼A"]                       // 称呼/排序意图里额外认的私人称呼
 *   }
 *
 * 也可以用环境变量（逗号/顿号/空格分隔，JSON 数组也认；优先级高于文件）：
 *   C2_PERSONAL_TERMS    等价于 terms：泛实体和称呼都用它，除非下面两项另给了
 *   C2_PERSONAL_GENERIC  只覆盖 genericEntities
 *   C2_PERSONAL_NAMES    只覆盖 names（设为空字符串表示有意清空）
 *   C2_PERSONAL_FILE     改用别的配置文件路径（测试 / 便携）
 *
 * 文件不存在、JSON 坏了、字段类型不对 —— 一律当空，不抛错。
 * 读文件按 mtime 缓存，改了文件下一轮就生效，和 tuning.json 一个路子。
 */
import { existsSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { HOME } from './paths.js'

/** 通用泛实体：不管谁用都算「到处都有的词」。私人泛词只能追加，不能改这份 */
export const BASE_GENERIC_ENTITIES = ['识海', '识胎', 'DSH', '他', '我']

const DEFAULT_FILE = join(HOME, '.dsh', 'consciousness-personal.json')

/** 把数组 / JSON 数组字符串 / 分隔符字符串统一成去重后的字符串数组 */
function parseList(v) {
  if (Array.isArray(v)) return uniq(v.map((x) => String(x ?? '').trim()).filter(Boolean))
  if (typeof v !== 'string') return []
  const s = v.trim()
  if (!s) return []
  if (s.startsWith('[')) {
    try {
      const j = JSON.parse(s)
      if (Array.isArray(j)) return uniq(j.map((x) => String(x ?? '').trim()).filter(Boolean))
    } catch {}
  }
  return uniq(s.split(/[,，;；、\s]+/).map((x) => x.trim()).filter(Boolean))
}

function uniq(arr) {
  return [...new Set(arr)]
}

function fileOf() {
  return String(process.env.C2_PERSONAL_FILE || '').trim() || DEFAULT_FILE
}

function envRaw() {
  return {
    terms: process.env.C2_PERSONAL_TERMS,
    generic: process.env.C2_PERSONAL_GENERIC,
    names: process.env.C2_PERSONAL_NAMES,
  }
}

let _cacheKey = ''
let _cacheAt = -1
let _cacheVal = null

/** 当前生效的私人词配置：{ terms, genericEntities, names } */
export function personalConfig() {
  const env = envRaw()
  const f = fileOf()
  const key = [env.terms, env.generic, env.names, f].map((x) => String(x ?? '')).join('\u0001')
  let mt = -1
  try { if (existsSync(f)) mt = statSync(f).mtimeMs } catch {}
  if (_cacheVal && key === _cacheKey && mt === _cacheAt) return _cacheVal

  let obj = {}
  try {
    if (mt >= 0) {
      const j = JSON.parse(readFileSync(f, 'utf8').replace(/^\uFEFF/, ''))
      if (j && typeof j === 'object' && !Array.isArray(j)) obj = j
    }
  } catch {
    obj = {}
  }

  const envTerms = parseList(env.terms)
  const hasEnvTerms = envTerms.length > 0
  const fileTerms = parseList(obj.terms ?? obj.personalTerms)
  const hasFileGeneric = obj.genericEntities !== undefined || obj.generic !== undefined
  const hasFileNames = obj.names !== undefined || obj.nameTerms !== undefined
  const fileGeneric = parseList(obj.genericEntities ?? obj.generic)
  const fileNames = parseList(obj.names ?? obj.nameTerms)

  // 空 C2_PERSONAL_TERMS 等于没给；文件里显式写了 [] 就是有意清空，不回退到 terms。
  // 优先级：环境变量专用项 > C2_PERSONAL_TERMS > 文件专用项 > 文件 terms。
  const terms = hasEnvTerms ? envTerms : fileTerms
  const genericEntities =
    env.generic !== undefined
      ? parseList(env.generic)
      : hasEnvTerms
        ? envTerms
      : hasFileGeneric
        ? fileGeneric
        : terms
  const names =
    env.names !== undefined
      ? parseList(env.names)
      : hasEnvTerms
        ? envTerms
      : hasFileNames
        ? fileNames
        : terms

  const out = { terms, genericEntities, names }
  _cacheKey = key
  _cacheAt = mt
  _cacheVal = out
  return out
}

/** 泛实体全表：通用词 + 配置里的私人泛词（只读） */
let _setKey = ''
let _setVal = null
export function genericEntitySet() {
  const extra = personalConfig().genericEntities
  const key = extra.join('\u0001')
  if (_setVal && key === _setKey) return _setVal
  _setKey = key
  _setVal = new Set([...BASE_GENERIC_ENTITIES, ...extra])
  return _setVal
}

/** 泛实体数组形式（给需要遍历的地方用） */
export function genericEntities() {
  return [...genericEntitySet()]
}

/** 称呼/排序意图里认的私人称呼 */
export function nameTerms() {
  return personalConfig().names
}
