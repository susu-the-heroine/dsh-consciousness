/**
 * 多角色与识海之间的桥
 * ====================
 *
 * 一个角色 = 一个识海 + 一份人设。角色之间记忆完全隔离，但可以建桥。
 * 桥是只读的：A 能看见 B 的某几条，但写不进 B。
 */
// 2026-12-04 审计：原来 import 了 writeFileSync / SEAS_DIR / readMeta，**三个一次没用过**
// （写盘一直走 writeJsonAtomic）。删掉，别让人以为这里还有另一条写路径。
import { existsSync, readFileSync } from 'node:fs'
import { writeJsonAtomic } from './json-file.js'
import { ROLES_FILE, SEA_LINKS } from './paths.js'
import { readSea } from './store.js'
import { readSeaOverride, writeSeaOverride } from './sea-config.js'

export function readRoles(sea = null) {
  const s = String(sea == null ? '' : sea).trim()
  try {
    // 2026-12-28 全修 C2：非 main 可放本海 state/roles.json 覆盖；没有回全局 roles。
    if (s && s !== 'main') {
      const o = readSeaOverride(s, 'roles.json')
      if (o && typeof o === 'object') return o
    }
    if (!existsSync(ROLES_FILE)) return {}
    // 2026-11-20：别处读文件都先削掉 BOM，这两处没有。这机器上拿编辑器/命令行存一次就带 BOM，
    // 一带就是整份读不出来、回空表——角色配置看着像凭空没了。跟别处对齐。
    return JSON.parse(readFileSync(ROLES_FILE, 'utf8').replace(/^\uFEFF/, ''))
  } catch {
    return {}
  }
}

export function writeRoles(o, { sea = null, root = null } = {}) {
  const s = String(sea == null ? '' : sea).trim()
  if (s && s !== 'main') return writeSeaOverride(s, 'roles.json', o, root)
  // 2026-11-20：原子写失败只回假、不抛——这里原来照样回真，等于骗调用方。
  return writeJsonAtomic(ROLES_FILE, o) === true
}

/* 角色名 -> 识海名。没配过就用识海名当角色名。 */
export function roleOfSea(sea) {
  const roles = readRoles(sea)
  for (const [name, info] of Object.entries(roles)) {
    if (info && info.sea === sea) return name
  }
  return sea
}

/** 桥是跨海的（A↔B），保持全局；不按海覆盖，否则两边看到的桥会不一致。 */
export function readLinks() {
  try {
    if (!existsSync(SEA_LINKS)) return { bridges: [], masters: {} }
    return JSON.parse(readFileSync(SEA_LINKS, 'utf8').replace(/^\uFEFF/, ''))
  } catch {
    return { bridges: [], masters: {} }
  }
}

export function writeLinks(o) {
  return writeJsonAtomic(SEA_LINKS, o) === true
}

/* 桥上的记忆：两个识海都能看到，但只读（改还是改自己那边） */
export function bridgedMemories(sea) {
  const links = readLinks()
  const out = []
  for (const b of (links.bridges || [])) {
    if (b.a !== sea && b.b !== sea) continue
    const other = b.a === sea ? b.b : b.a
    const data = readSea(other)
    if (!data) continue
    const ids = new Set(b.ids || [])
    for (const p of (data.points || [])) {
      // 2026-12-04：沉底的（dead）本来就不该露；归档的（archived）也一样——
      // 桥上是「能看见的那几条」，把收起来的东西再翻出来给对面看没道理。
      if (p.dead || p.archived) continue
      if (ids.size && !ids.has(p.id)) continue
      out.push({ ...p, _from: other })
    }
  }
  return out
}
