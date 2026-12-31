/**
 * 海的配色：不按名字写死，按位置发色。
 * 第 1 个海（main）永远是金色；之后按创建顺序依次领色，共 20 色，超过 20 再循环（名字带 ·2 并微调明度）。
 */
export const SEA_PALETTE = Object.freeze([
  { name: '鎏金', hex: '#e6c78a' },
  { name: '月白', hex: '#dfe6ee' },
  { name: '胭脂', hex: '#e07a8a' },
  { name: '青瓷', hex: '#79c7bf' },
  { name: '靛蓝', hex: '#7c9cf0' },
  { name: '松绿', hex: '#69c48c' },
  { name: '琥珀', hex: '#e8a55c' },
  { name: '紫檀', hex: '#b58be8' },
  { name: '朱砂', hex: '#e07b5f' },
  { name: '薄荷', hex: '#8fd6b4' },
  { name: '雾蓝', hex: '#86b6d9' },
  { name: '杏黄', hex: '#e6c36a' },
  { name: '玫紫', hex: '#d98ac4' },
  { name: '苔绿', hex: '#9dbf6e' },
  { name: '海蓝', hex: '#67b6e8' },
  { name: '珊瑚', hex: '#f08f7a' },
  { name: '玉青', hex: '#8fd9cd' },
  { name: '星灰', hex: '#b3bdd0' },
  { name: '酒红', hex: '#cf6f80' },
  { name: '铜绿', hex: '#84b7a3' },
])

const rgb = (hex) => { const h = String(hex || '').replace('#', ''); return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16) || 0) }
const toHex = (a) => '#' + a.map((x) => Math.max(0, Math.min(255, Math.round(x))).toString(16).padStart(2, '0')).join('')
export function mixHex(hex, target, t) { const a = rgb(hex); const b = rgb(target); return toHex(a.map((v, i) => v + (b[i] - v) * t)) }

/** 第 i 个海的配色（0 = 金色，1 = 月白，2 = 胭脂，…… 20 色一轮）。 */
export function accentForIndex(i, { soft = true } = {}) {
  const n = SEA_PALETTE.length
  const idx = ((Number(i) || 0) % n + n) % n
  const cycle = Math.floor((Number(i) || 0) / n)
  const base = SEA_PALETTE[idx]
  const hex = cycle > 0 ? (cycle % 2 ? mixHex(base.hex, '#ffffff', 0.14) : mixHex(base.hex, '#000000', 0.14)) : base.hex
  const hi = mixHex(hex, '#ffffff', 0.42)
  const dim = mixHex(hex, '#000000', 0.42)
  const out = { index: idx, cycle, name: base.name + (cycle > 0 ? '·' + (cycle + 1) : ''), hex, hi, dim }
  if (soft) { const [r, g, b] = rgb(hex); out.soft = `rgba(${r},${g},${b},0.16)` }
  return out
}
