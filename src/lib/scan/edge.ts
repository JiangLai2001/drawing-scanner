import type { Plane } from './types'
import { gaussianBlur } from './blur'

export interface CannyOptions {
  /** 预平滑 σ */
  sigma?: number
  /** 低阈值相对高阈值的比例 */
  lowRatio?: number
}

/** Otsu 阈值：返回使类间方差最大的桶下标 */
export function otsu(hist: ArrayLike<number>): number {
  let total = 0
  let sumAll = 0
  for (let i = 0; i < hist.length; i++) {
    total += hist[i]!
    sumAll += i * hist[i]!
  }
  let wB = 0
  let sumB = 0
  let best = 0
  let thresh = 0
  for (let t = 0; t < hist.length; t++) {
    wB += hist[t]!
    if (wB === 0) continue
    const wF = total - wB
    if (wF === 0) break
    sumB += t * hist[t]!
    const mB = sumB / wB
    const mF = (sumAll - sumB) / wF
    const between = wB * wF * (mB - mF) * (mB - mF)
    if (between > best) {
      best = between
      thresh = t
    }
  }
  return thresh
}

/**
 * Canny 边缘检测：高斯平滑 → Sobel → 梯度方向非极大值抑制 → Otsu 自动双阈值 → 滞后连接。
 * 返回 0/1 的 Uint8Array。
 */
export function canny(gray: Plane, w: number, h: number, opts: CannyOptions = {}): Uint8Array {
  const sigma = opts.sigma ?? 1.4
  const lowRatio = opts.lowRatio ?? 0.4
  const img = gaussianBlur(gray, w, h, sigma)
  const n = w * h
  const mag = new Float32Array(n)
  const dir = new Uint8Array(n) // 0: 水平梯度 1: 45° 2: 垂直梯度 3: 135°
  let maxMag = 0
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const i = y * w + x
      const a = img[i - w - 1]!
      const b = img[i - w]!
      const c = img[i - w + 1]!
      const d = img[i - 1]!
      const f = img[i + 1]!
      const g = img[i + w - 1]!
      const hh = img[i + w]!
      const k = img[i + w + 1]!
      const gx = -a + c - 2 * d + 2 * f - g + k
      const gy = -a - 2 * b - c + g + 2 * hh + k
      const m = Math.sqrt(gx * gx + gy * gy)
      mag[i] = m
      if (m > maxMag) maxMag = m
      // 梯度量化到 4 个方向（tan 22.5° ≈ 0.414）；对角线方向需按 gx、gy 符号区分
      const ax = Math.abs(gx)
      const ay = Math.abs(gy)
      if (ay <= ax * 0.41421356) {
        dir[i] = 0
      } else if (ax <= ay * 0.41421356) {
        dir[i] = 2
      } else {
        dir[i] = gx * gy > 0 ? 1 : 3
      }
    }
  }
  if (maxMag <= 0) return new Uint8Array(n)

  // 非极大值抑制
  const nms = new Float32Array(n)
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const i = y * w + x
      const m = mag[i]!
      if (m === 0) continue
      let m1: number
      let m2: number
      switch (dir[i]) {
        case 0:
          m1 = mag[i - 1]!
          m2 = mag[i + 1]!
          break
        case 1:
          m1 = mag[i - w - 1]!
          m2 = mag[i + w + 1]!
          break
        case 2:
          m1 = mag[i - w]!
          m2 = mag[i + w]!
          break
        default:
          m1 = mag[i - w + 1]!
          m2 = mag[i + w - 1]!
          break
      }
      if (m >= m1 && m >= m2) nms[i] = m
    }
  }

  // Otsu 自动阈值（只统计非零梯度）
  const hist = new Float64Array(256)
  const scale = 255 / maxMag
  let count = 0
  for (let i = 0; i < n; i++) {
    const m = nms[i]!
    if (m <= 0) continue
    hist[Math.min(255, (m * scale) | 0)]!++
    count++
  }
  if (count === 0) return new Uint8Array(n)
  let high = otsu(hist) / scale
  // Otsu 在边缘极少时可能贴近 0，给一个相对最大梯度的下限
  high = Math.max(high, maxMag * 0.08)
  const low = high * lowRatio

  // 滞后阈值：强边缘出发，沿弱边缘做 flood fill
  const out = new Uint8Array(n)
  const stack = new Int32Array(n)
  let sp = 0
  for (let i = 0; i < n; i++) {
    if (nms[i]! >= high) {
      out[i] = 1
      stack[sp++] = i
    }
  }
  while (sp > 0) {
    const i = stack[--sp]!
    const x = i % w
    const y = (i - x) / w
    for (let dy = -1; dy <= 1; dy++) {
      const yy = y + dy
      if (yy < 0 || yy >= h) continue
      for (let dx = -1; dx <= 1; dx++) {
        if (dx === 0 && dy === 0) continue
        const xx = x + dx
        if (xx < 0 || xx >= w) continue
        const j = yy * w + xx
        if (out[j] === 0 && nms[j]! >= low) {
          out[j] = 1
          stack[sp++] = j
        }
      }
    }
  }
  return out
}
