import type { Plane } from './types'

/** 一维高斯核，半径 ceil(3σ)，归一化 */
export function gaussianKernel1D(sigma: number): Float32Array {
  const r = Math.max(1, Math.ceil(sigma * 3))
  const k = new Float32Array(2 * r + 1)
  let sum = 0
  for (let i = -r; i <= r; i++) {
    const v = Math.exp(-(i * i) / (2 * sigma * sigma))
    k[i + r] = v
    sum += v
  }
  for (let i = 0; i < k.length; i++) k[i]! /= sum
  return k
}

/** 可分离卷积（边缘钳位） */
export function separableConvolve(src: Plane, w: number, h: number, kernel: Float32Array): Plane {
  const r = kernel.length >> 1
  const mid = new Float32Array(w * h)
  const out = new Float32Array(w * h)
  for (let y = 0; y < h; y++) {
    const row = y * w
    for (let x = 0; x < w; x++) {
      let acc = 0
      for (let k = -r; k <= r; k++) {
        const xx = x + k
        const xi = xx < 0 ? 0 : xx >= w ? w - 1 : xx
        acc += src[row + xi]! * kernel[k + r]!
      }
      mid[row + x] = acc
    }
  }
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let acc = 0
      for (let k = -r; k <= r; k++) {
        const yy = y + k
        const yi = yy < 0 ? 0 : yy >= h ? h - 1 : yy
        acc += mid[yi * w + x]! * kernel[k + r]!
      }
      out[y * w + x] = acc
    }
  }
  return out
}

export function gaussianBlur(src: Plane, w: number, h: number, sigma: number): Plane {
  return separableConvolve(src, w, h, gaussianKernel1D(sigma))
}

/** 盒式模糊，半径 r，滑动窗口 O(n)，边缘按实际窗口长度归一化 */
export function boxBlur(src: Plane, w: number, h: number, r: number): Plane {
  if (r <= 0) return src
  const mid = new Float32Array(w * h)
  const out = new Float32Array(w * h)
  // 横向：先累加 x=0 处的钳位窗口 [0, r]，之后每右移一格加 hi、减 lo
  for (let y = 0; y < h; y++) {
    const row = y * w
    let sum = 0
    for (let x = 0; x <= Math.min(r, w - 1); x++) sum += src[row + x]!
    for (let x = 0; x < w; x++) {
      if (x > 0) {
        const hi = x + r
        if (hi <= w - 1) sum += src[row + hi]!
        const lo = x - r - 1
        if (lo >= 0) sum -= src[row + lo]!
      }
      const loWin = Math.max(0, x - r)
      const hiWin = Math.min(w - 1, x + r)
      mid[row + x] = sum / (hiWin - loWin + 1)
    }
  }
  // 纵向
  for (let x = 0; x < w; x++) {
    let sum = 0
    for (let y = 0; y <= Math.min(r, h - 1); y++) sum += mid[y * w + x]!
    for (let y = 0; y < h; y++) {
      if (y > 0) {
        const hi = y + r
        if (hi <= h - 1) sum += mid[hi * w + x]!
        const lo = y - r - 1
        if (lo >= 0) sum -= mid[lo * w + x]!
      }
      const loWin = Math.max(0, y - r)
      const hiWin = Math.min(h - 1, y + r)
      out[y * w + x] = sum / (hiWin - loWin + 1)
    }
  }
  return out
}

/** 用 3 次盒式模糊逼近高斯（大 σ 时比精确卷积快一个量级） */
export function boxesForGauss(sigma: number, n = 3): number[] {
  const wIdeal = Math.sqrt((12 * sigma * sigma) / n + 1)
  let wl = Math.floor(wIdeal)
  if (wl % 2 === 0) wl--
  const wu = wl + 2
  const mIdeal = (12 * sigma * sigma - n * wl * wl - 4 * n * wl - 3 * n) / (-4 * wl - 4)
  const m = Math.round(mIdeal)
  const sizes: number[] = []
  for (let i = 0; i < n - m; i++) sizes.push(wl)
  for (let i = 0; i < m; i++) sizes.push(wu)
  return sizes
}

export function blurApprox(src: Plane, w: number, h: number, sigma: number): Plane {
  if (sigma <= 2) return gaussianBlur(src, w, h, sigma)
  let cur = src
  for (const size of boxesForGauss(sigma, 3)) {
    cur = boxBlur(cur, w, h, Math.max(1, size >> 1))
  }
  return cur
}
