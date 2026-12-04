import { connectedComponents } from './contour'

/**
 * Sauvola 局部二值化：T = m · (1 + k · (s / R − 1))，R = 128。
 * 用积分图求窗口均值 m 与标准差 s，O(n) 与窗口大小无关。
 * 返回 0（黑）/255（白）。
 */
export function sauvola(
  gray: ArrayLike<number>,
  w: number,
  h: number,
  window: number,
  k: number,
): Uint8Array {
  const r = Math.max(1, window >> 1)
  const iw = w + 1
  const integral = new Float64Array(iw * (h + 1))
  const sq = new Float64Array(iw * (h + 1))
  for (let y = 0; y < h; y++) {
    let rowSum = 0
    let rowSq = 0
    const row = y * iw
    const prev = (y + 1) * iw
    for (let x = 0; x < w; x++) {
      const v = gray[y * w + x]!
      rowSum += v
      rowSq += v * v
      integral[prev + x + 1] = integral[row + x + 1]! + rowSum
      sq[prev + x + 1] = sq[row + x + 1]! + rowSq
    }
  }
  const out = new Uint8Array(w * h)
  for (let y = 0; y < h; y++) {
    const y0 = Math.max(0, y - r)
    const y1 = Math.min(h, y + r + 1)
    const rowA = y0 * iw
    const rowB = y1 * iw
    for (let x = 0; x < w; x++) {
      const x0 = Math.max(0, x - r)
      const x1 = Math.min(w, x + r + 1)
      const cnt = (x1 - x0) * (y1 - y0)
      const sum =
        integral[rowB + x1]! - integral[rowA + x1]! - integral[rowB + x0]! + integral[rowA + x0]!
      const sumSq = sq[rowB + x1]! - sq[rowA + x1]! - sq[rowB + x0]! + sq[rowA + x0]!
      const mean = sum / cnt
      const variance = Math.max(0, sumSq / cnt - mean * mean)
      const std = Math.sqrt(variance)
      const t = mean * (1 + k * (std / 128 - 1))
      out[y * w + x] = gray[y * w + x]! < t ? 0 : 255
    }
  }
  return out
}

/** 去孤点：删除面积小于 minArea 的黑色连通域（原地修改） */
export function despeckle(bin: Uint8Array, w: number, h: number, minArea: number): void {
  const mask = new Uint8Array(w * h)
  for (let i = 0; i < bin.length; i++) mask[i] = bin[i] === 0 ? 1 : 0
  const comps = connectedComponents(mask, w, h, 1, true)
  for (const c of comps) {
    if (c.area >= minArea) continue
    for (const i of c.pixels!) bin[i] = 255
  }
}
