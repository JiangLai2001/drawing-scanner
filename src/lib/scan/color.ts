import type { Plane, RgbImage } from './types'

/** ITU-R BT.601 亮度（与 OpenCV 默认一致） */
export function toGray(img: RgbImage): Plane {
  const { width, height, data } = img
  const out = new Float32Array(width * height)
  for (let i = 0, j = 0; i < out.length; i++, j += 4) {
    out[i] = 0.299 * data[j]! + 0.587 * data[j + 1]! + 0.114 * data[j + 2]!
  }
  return out
}

/** 0..255 灰度直方图（256 桶） */
export function histogram(gray: ArrayLike<number>): Float64Array {
  const hist = new Float64Array(256)
  for (let i = 0; i < gray.length; i++) {
    const v = gray[i]!
    const b = v < 0 ? 0 : v >= 255 ? 255 : v | 0
    hist[b]!++
  }
  return hist
}

/** 直方图分位点（p ∈ [0,1]），返回 0..255 的桶下标 */
export function percentile(hist: ArrayLike<number>, p: number): number {
  let total = 0
  for (let i = 0; i < hist.length; i++) total += hist[i]!
  const target = total * p
  let acc = 0
  for (let i = 0; i < 256; i++) {
    acc += hist[i]!
    if (acc >= target) return i
  }
  return 255
}
