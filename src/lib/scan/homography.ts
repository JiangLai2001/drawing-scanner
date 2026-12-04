import { createRgb, type Point, type Quad, type RgbImage } from './types'

/** 四角对应的目标矩形尺寸：取对边中较长者 */
export function quadOutputSize(quad: Quad): { width: number; height: number } {
  const [tl, tr, br, bl] = quad
  const d = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y)
  return {
    width: Math.max(1, Math.round(Math.max(d(tl, tr), d(bl, br)))),
    height: Math.max(1, Math.round(Math.max(d(tl, bl), d(tr, br)))),
  }
}

/** 高斯消元（列主元）求解 A x = b，A 为 n×n 行主序 */
function solveLinear(A: Float64Array, b: Float64Array, n: number): Float64Array {
  const M = new Float64Array(n * (n + 1))
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < n; j++) M[i * (n + 1) + j] = A[i * n + j]!
    M[i * (n + 1) + n] = b[i]!
  }
  for (let col = 0; col < n; col++) {
    let pivot = col
    let maxAbs = Math.abs(M[col * (n + 1) + col]!)
    for (let r = col + 1; r < n; r++) {
      const v = Math.abs(M[r * (n + 1) + col]!)
      if (v > maxAbs) {
        maxAbs = v
        pivot = r
      }
    }
    if (maxAbs < 1e-12) throw new Error('透视矩阵奇异，四角共线或重合')
    if (pivot !== col) {
      for (let j = 0; j <= n; j++) {
        const t = M[col * (n + 1) + j]!
        M[col * (n + 1) + j] = M[pivot * (n + 1) + j]!
        M[pivot * (n + 1) + j] = t
      }
    }
    const piv = M[col * (n + 1) + col]!
    for (let r = col + 1; r < n; r++) {
      const f = M[r * (n + 1) + col]! / piv
      if (f === 0) continue
      for (let j = col; j <= n; j++) {
        M[r * (n + 1) + j]! -= f * M[col * (n + 1) + j]!
      }
    }
  }
  const x = new Float64Array(n)
  for (let i = n - 1; i >= 0; i--) {
    let s = M[i * (n + 1) + n]!
    for (let j = i + 1; j < n; j++) s -= M[i * (n + 1) + j]! * x[j]!
    x[i] = s / M[i * (n + 1) + i]!
  }
  return x
}

/** 求把 目标矩形四角 → 源四角 的单应矩阵（8 个未知量，h33 = 1） */
function squareToQuad(dst: Quad, src: Quad): Float64Array {
  const A = new Float64Array(64)
  const b = new Float64Array(8)
  for (let i = 0; i < 4; i++) {
    const X = dst[i]!.x
    const Y = dst[i]!.y
    const u = src[i]!.x
    const v = src[i]!.y
    const r0 = i * 2
    const r1 = i * 2 + 1
    A[r0 * 8] = X
    A[r0 * 8 + 1] = Y
    A[r0 * 8 + 2] = 1
    A[r0 * 8 + 6] = -u * X
    A[r0 * 8 + 7] = -u * Y
    b[r0] = u
    A[r1 * 8 + 3] = X
    A[r1 * 8 + 4] = Y
    A[r1 * 8 + 5] = 1
    A[r1 * 8 + 6] = -v * X
    A[r1 * 8 + 7] = -v * Y
    b[r1] = v
  }
  return solveLinear(A, b, 8)
}

/**
 * 透视校正：把 src 中的 quad 拉成正视图（outW × outH）。
 * 目标像素坐标 (x+0.5, y+0.5) 经单应映射回源图做双线性采样；
 * 缩小倍率超过 1.25× 时用 2×2 超采样抑制锯齿。
 */
export function warpPerspective(src: RgbImage, quad: Quad, outW: number, outH: number): RgbImage {
  const out = createRgb(outW, outH)
  const dst: Quad = [
    { x: 0, y: 0 },
    { x: outW, y: 0 },
    { x: outW, y: outH },
    { x: 0, y: outH },
  ]
  const h = squareToQuad(dst, quad)
  const h0 = h[0]!
  const h1 = h[1]!
  const h2 = h[2]!
  const h3 = h[3]!
  const h4 = h[4]!
  const h5 = h[5]!
  const h6 = h[6]!
  const h7 = h[7]!
  const sw = src.width
  const sh = src.height
  const sd = src.data
  const od = out.data

  // 局部缩放 = 源四边形面积 / 输出面积
  let area2 = 0
  for (let i = 0; i < 4; i++) {
    const a = quad[i]!
    const b = quad[(i + 1) % 4]!
    area2 += a.x * b.y - b.x * a.y
  }
  const scale = Math.sqrt(Math.abs(area2) / 2 / (outW * outH))
  const ss = scale < 0.8 ? 2 : 1
  const inv = 1 / (ss * ss)
  const step = 1 / ss

  for (let y = 0; y < outH; y++) {
    for (let x = 0; x < outW; x++) {
      let r = 0
      let g = 0
      let bch = 0
      for (let sy = 0; sy < ss; sy++) {
        for (let sx = 0; sx < ss; sx++) {
          const px = x + (sx + 0.5) * step
          const py = y + (sy + 0.5) * step
          const den = h6 * px + h7 * py + 1
          const ux = (h0 * px + h1 * py + h2) / den - 0.5
          const uy = (h3 * px + h4 * py + h5) / den - 0.5
          const x0 = Math.floor(ux)
          const y0 = Math.floor(uy)
          const fx = ux - x0
          const fy = uy - y0
          const xa = Math.min(sw - 1, Math.max(0, x0))
          const xb = Math.min(sw - 1, Math.max(0, x0 + 1))
          const ya = Math.min(sh - 1, Math.max(0, y0))
          const yb = Math.min(sh - 1, Math.max(0, y0 + 1))
          const i00 = (ya * sw + xa) * 4
          const i10 = (ya * sw + xb) * 4
          const i01 = (yb * sw + xa) * 4
          const i11 = (yb * sw + xb) * 4
          const w00 = (1 - fx) * (1 - fy)
          const w10 = fx * (1 - fy)
          const w01 = (1 - fx) * fy
          const w11 = fx * fy
          r += sd[i00]! * w00 + sd[i10]! * w10 + sd[i01]! * w01 + sd[i11]! * w11
          g += sd[i00 + 1]! * w00 + sd[i10 + 1]! * w10 + sd[i01 + 1]! * w01 + sd[i11 + 1]! * w11
          bch += sd[i00 + 2]! * w00 + sd[i10 + 2]! * w10 + sd[i01 + 2]! * w01 + sd[i11 + 2]! * w11
        }
      }
      const o = (y * outW + x) * 4
      od[o] = r * inv
      od[o + 1] = g * inv
      od[o + 2] = bch * inv
      od[o + 3] = 255
    }
  }
  return out
}
