import type { Plane } from './types'

/**
 * 矩形结构元的膨胀/腐蚀/闭运算。
 * 用 van Herk–Gil–Werman 算法做 O(n) 的滑动最值：每行按块长 k=2r+1 预计算
 * 块内前缀最值与后缀最值，窗口 [i-r, i+r] 的最值 = max(suffix[i-r], prefix[i+r])。
 */

function extremeLine(
  src: Plane,
  dst: Plane,
  start: number,
  n: number,
  stride: number,
  r: number,
  prefix: Plane,
  suffix: Plane,
  isMax: boolean,
): void {
  const k = 2 * r + 1
  const negInf = -Infinity
  const posInf = Infinity
  const init = isMax ? negInf : posInf
  const pick = isMax ? Math.max : Math.min
  // 前缀：块起点到 i 的最值
  let cur = init
  for (let i = 0; i < n; i++) {
    if (i % k === 0) cur = init
    cur = pick(cur, src[start + i * stride]!)
    prefix[i] = cur
  }
  // 后缀：i 到块终点的最值
  cur = init
  for (let i = n - 1; i >= 0; i--) {
    if (i % k === k - 1 || i === n - 1) cur = init
    cur = pick(cur, src[start + i * stride]!)
    suffix[i] = cur
  }
  for (let i = 0; i < n; i++) {
    const lo = Math.max(0, i - r)
    const hi = Math.min(n - 1, i + r)
    dst[start + i * stride] = pick(suffix[lo]!, prefix[hi]!)
  }
}

function filter2D(src: Plane, w: number, h: number, rx: number, ry: number, isMax: boolean): Plane {
  let cur = src
  const prefix = new Float32Array(Math.max(w, h))
  const suffix = new Float32Array(Math.max(w, h))
  if (rx > 0) {
    const dst = new Float32Array(w * h)
    for (let y = 0; y < h; y++) {
      extremeLine(cur, dst, y * w, w, 1, rx, prefix, suffix, isMax)
    }
    cur = dst
  }
  if (ry > 0) {
    const dst = new Float32Array(w * h)
    for (let x = 0; x < w; x++) {
      extremeLine(cur, dst, x, h, w, ry, prefix, suffix, isMax)
    }
    cur = dst
  }
  return cur
}

export function dilateRect(src: Plane, w: number, h: number, rx: number, ry: number): Plane {
  return filter2D(src, w, h, rx, ry, true)
}

export function erodeRect(src: Plane, w: number, h: number, rx: number, ry: number): Plane {
  return filter2D(src, w, h, rx, ry, false)
}

/** 闭运算 = 膨胀后腐蚀：填掉小于结构元的暗细节，得到纸张背景估计 */
export function closeRect(src: Plane, w: number, h: number, rx: number, ry: number): Plane {
  return erodeRect(dilateRect(src, w, h, rx, ry), w, h, rx, ry)
}
