#!/usr/bin/env node
/**
 * H19 回归：diversity 标题元数据/ISO 日期通用修法
 *
 * 覆盖：
 *   1) LME/LoCoMo 结构化标题（[lme …] 2023-05-22 11:22 / [locomo …] 2023-05-22）
 *      剥掉前缀元数据与 ISO 日期后不再整片海算同一主题；pickDiverse 不再压成 3 张。
 *   2) 普通中文/英文标题行为不变；同一主题仍会命中。
 *   3) 真主题上的 divMax 仍生效：结构化标题放行，普通同题最多 3 张。
 *   4) 真实主题 + 元数据/日期混排、〔合成〕前缀、空壳标题。
 *
 * 隔离：helpers/test-isolation.mjs 给临时 HOME；本文件另建临时 root。
 */
import './helpers/test-isolation.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync } from 'node:fs'
import { tempRoot } from './helpers/test-isolation.mjs'
import { sameTopic, pickDiverse } from '../lib/diversity.js'

const ROOT = tempRoot('h19-diversity')
mkdirSync(ROOT, { recursive: true })

const row = (id, title) => ({ p: { id, title, text: '' } })

test('H19 diversity：LME/LoCoMo 结构化标题剥元数据+ISO 日期后不再同主题', () => {
  const lme = Array.from({ length: 8 }, (_, i) => row(i + 1, `[lme q1 s filler${i}] 2023-05-0${(i % 9) + 1} 12:00`))
  const locomo = Array.from({ length: 8 }, (_, i) => row(100 + i, `[locomo conv s${i + 1}] 2023-05-0${(i % 9) + 1}`))

  assert.equal(sameTopic(lme[0].p.title, lme[1].p.title, 0.6), false, '两张 LME 结构化卡不该算同主题')
  assert.equal(sameTopic(locomo[0].p.title, locomo[1].p.title, 0.6), false, '两张 LoCoMo 结构化卡不该算同主题')
  assert.equal(pickDiverse(lme, 10, 3, 0.6).length, 8, '8 张 LME 卡应全部保留，不再是 3 张')
  assert.equal(pickDiverse(locomo, 10, 3, 0.6).length, 8, '8 张 LoCoMo 卡应全部保留，不再是 3 张')
  // ISO datetime 的 T/Z、空白时刻、点号日期变体都不该残留成主题。
  assert.equal(sameTopic('[lme q1 s a] 2023-05-22T11:22:00Z', '[lme q1 s b] 2023-05-23T08:00:00Z', 0.6), false)
  assert.equal(sameTopic('[lme q1 s a] 2023.05.22 11:22', '[lme q1 s b] 2023.05.23 08:00', 0.6), false)
})

test('H19 diversity：普通中英标题行为不变，真主题仍被压到 divMax', () => {
  assert.equal(sameTopic('他答应录 GMod 第一集四段素材', '他答应录 GMod 第一集四段素材（补充）', 0.6), true)
  assert.equal(sameTopic('识海 0.8.0 发布说明', 'GMod 第一集四段素材', 0.6), false)
  assert.equal(sameTopic('Weekly project status update', 'Weekly project status update for team', 0.6), true)
  assert.equal(sameTopic('Weekly project status update', 'Asylum application decision timeline', 0.6), false)

  // 4 张普通同题 + 8 张纯元数据结构化；限 20 时结构化全留，普通同题仍只留 3。
  const ordinary = Array.from({ length: 4 }, (_, i) => row(200 + i, `项目周报 第${i + 1}期`))
  const structured = Array.from({ length: 8 }, (_, i) => row(300 + i, `[lme q1 s x${i}] 2023-05-0${(i % 9) + 1} 12:00`))
  const out = pickDiverse([...ordinary, ...structured], 20, 3, 0.6)
  assert.equal(out.length, 11, '8 张结构化 + 3 张普通同题')
  assert.equal(out.filter((x) => x.p.id >= 200 && x.p.id < 300).length, 3, '普通同题仍受 divMax=3 约束')
  assert.equal(out.filter((x) => x.p.id >= 300).length, 8, '结构化标题不因元数据/日期被压')
})

test('H19 diversity：剥前缀/日期、〔合成〕、空壳标题', () => {
  assert.equal(sameTopic('[公告] 识海 0.8.0 发布', '[公告] 识海 0.8.0 发布说明', 0.6), true, '剥掉 [公告] 后仍能判同主题')
  assert.equal(sameTopic('2023-05-01 项目周报', '2023-05-02 项目周报', 0.6), true, 'ISO 日期前缀不参与同主题')
  assert.equal(sameTopic('[lme q1 s x] 2023-05-01 12:00 项目周报', '[lme q1 s y] 2023-05-02 12:00 项目周报', 0.6), true, '混合前缀+日期后仍能判同主题')
  assert.equal(sameTopic('〔合成〕项目周报', '项目周报', 0.6), true, '老前缀〔合成〕仍剥')
  assert.equal(sameTopic('[lme q1 s a] 2023-05-01', '[lme q1 s b] 2023-05-02', 0.6), false, '纯元数据空壳互不合并')
  assert.equal(pickDiverse([row(1, '[lme q1 s a] 2023-05-01'), row(2, '[lme q1 s b] 2023-05-02')], 10, 3, 0.6).length, 2)
})
