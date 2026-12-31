/**
 * core/data.mjs —— 数据兼容（第 6 步）
 *
 * 两件事：
 *   1. schemaVersion：读到旧库先补版本号再写回，迁移前必留备份。
 *   2. JSONL 导出：一行一条记忆，别的系统能直接吃。
 *
 * 不碰字段含义，只加版本与出口。
 */
import { readSea, writeSea, backupSea } from '../lib/store.js'
import { CURRENT_SCHEMA, detectVersion, stampVersion } from '../lib/versioning.js'

// 版本号不另定一个：库里已有唯一权威，照它来，免得两套数字打架
export const SCHEMA_VERSION = CURRENT_SCHEMA

/** 补齐版本号；返回 { data, migrated, from } */
export function ensureSchema(sea) {
  const data = readSea(sea)
  const from = Number(detectVersion(data) || 0)
  if (from >= CURRENT_SCHEMA) return { data, migrated: false, from }
  backupSea(sea)                    // 迁移前必留一份
  stampVersion(data)                // 用库里的同一把戳
  if (!Array.isArray(data.points)) data.points = []
  writeSea(sea, data)
  return { data, migrated: true, from }
}

/** 一条记忆 → 一行 JSON（稳定字段顺序，便于 diff） */
export function pointToLine(p) {
  const row = {
    id: p.id ?? null,
    title: p.title ?? '',
    text: p.text ?? '',
    kind: p.kind ?? 'fact',
    imp: p.imp ?? 0.6,
    polarity: p.polarity ?? 0,
    ts: p.ts ?? null,
    date: p.date ?? null,
    alias: p.alias ?? '',
    // 2026-12-04 审计：库里正经字段是复数 `entities`（写入端一直写复数），这里只读单数——
    // 导出的 JSONL 里实体永远是空的。和 rerank-learned 11-21 那处同源，改成先读复数、再兜单数。
    entity: Array.isArray(p.entities) ? p.entities : (Array.isArray(p.entity) ? p.entity : []),
    category: Array.isArray(p.category) ? p.category : [],
    confidence: p.confidence ?? null,
    herFelt: p.herFelt ?? '',
    herWanted: p.herWanted ?? '',
    herDid: p.herDid ?? '',
    herRegret: p.herRegret ?? '',
  }
  return JSON.stringify(row)
}

/** 导出 JSONL 文本 */
export function exportJSONL(sea = 'main') {
  const { data } = ensureSchema(sea)
  const points = Array.isArray(data.points) ? data.points : []
  const lines = points.map(pointToLine)
  return { ok: true, sea, count: lines.length, jsonl: lines.join('\n') + (lines.length ? '\n' : '') }
}
