import { rng } from './png'
import type { Quad, RgbImage } from '@/lib/scan/types'

/** 单位正方形 → 四边形的射影映射（Heckbert 闭式解），独立于被测实现 */
function squareToQuadH(q: Quad): number[] {
  const [p0, p1, p2, p3] = q
  const sx = p0.x - p1.x + p2.x - p3.x
  const sy = p0.y - p1.y + p2.y - p3.y
  if (Math.abs(sx) < 1e-9 && Math.abs(sy) < 1e-9) {
    return [p1.x - p0.x, p2.x - p1.x, p0.x, p1.y - p0.y, p2.y - p1.y, p0.y, 0, 0, 1]
  }
  const dx1 = p1.x - p2.x
  const dx2 = p3.x - p2.x
  const dy1 = p1.y - p2.y
  const dy2 = p3.y - p2.y
  const det = dx1 * dy2 - dx2 * dy1
  const g = (sx * dy2 - sy * dx2) / det
  const h = (dx1 * sy - dy1 * sx) / det
  return [
    p1.x - p0.x + g * p1.x,
    p3.x - p0.x + h * p3.x,
    p0.x,
    p1.y - p0.y + g * p1.y,
    p3.y - p0.y + h * p3.y,
    p0.y,
    g,
    h,
    1,
  ]
}

function invert3(m: number[]): number[] {
  const [a = 0, b = 0, c = 0, d = 0, e = 0, f = 0, g = 0, h = 0, i = 0] = m
  const A = e * i - f * h
  const B = c * h - b * i
  const C = b * f - c * e
  const D = f * g - d * i
  const E = a * i - c * g
  const F = c * d - a * f
  const G = d * h - e * g
  const H = b * g - a * h
  const I = a * e - b * d
  const det = a * A + b * D + c * G
  return [A, B, C, D, E, F, G, H, I].map((v) => v / det)
}

function hash(a: number, b: number): number {
  let h = (a * 374761393 + b * 668265263) | 0
  h = (h ^ (h >>> 13)) * 1274126177
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296
}

/** 纸张纹理：带文字行的白纸，返回 0..255 的线性 RGB */
function paperTexel(px: number, py: number, pw: number): [number, number, number] {
  const margin = 22
  const inTextColumn = px > margin && px < pw - margin
  const lineH = 14
  const glyphH = 8
  const ly = py % lineH
  const inBand = ly < glyphH
  const y = py
  const hasLine = y > 40 && y < 960 && !(y > 380 && y < 440) // 中间留一块“图片”区域
  const dark =
    inTextColumn && inBand && hasLine && hash(Math.floor(px / 3), Math.floor(y / 3)) < 0.55
  if (dark) return [28, 30, 34]
  return [248, 246, 240]
}

export interface Scene {
  image: RgbImage
  quad: Quad
  paper: { width: number; height: number }
}

/** 合成一张“桌面上有透视变形纸张”的照片：带阴影、色偏、噪声 */
export function makeDocumentScene(): Scene {
  const W = 1200
  const H = 900
  const pw = 780
  const ph = 1000
  const quad: Quad = [
    { x: 360, y: 110 },
    { x: 840, y: 95 },
    { x: 880, y: 800 },
    { x: 330, y: 790 },
  ]
  const hInv = invert3(squareToQuadH(quad))
  const data = new Uint8ClampedArray(W * H * 4)
  const rand = rng(7)
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const cx = x + 0.5
      const cy = y + 0.5
      const w = hInv[6]! * cx + hInv[7]! * cy + hInv[8]!
      const u = (hInv[0]! * cx + hInv[1]! * cy + hInv[2]!) / w
      const v = (hInv[3]! * cx + hInv[4]! * cy + hInv[5]!) / w
      let r: number
      let g: number
      let b: number
      if (u >= 0 && u < 1 && v >= 0 && v < 1) {
        const tex = paperTexel(
          Math.min(pw - 1, Math.floor(u * pw)),
          Math.min(ph - 1, Math.floor(v * ph)),
          pw,
        )
        // 光照：上亮下暗 + 左侧软阴影 + 暖色偏
        const lum = (0.62 + 0.38 * (1 - v)) * (0.72 + 0.28 * Math.min(1, u / 0.35))
        r = tex[0] * lum * 1.0
        g = tex[1] * lum * 0.97
        b = tex[2] * lum * 0.9
      } else {
        // 深色木纹桌面
        const grain = 8 * Math.sin((x + y * 0.3) / 9) + (rand() - 0.5) * 10
        r = 58 + grain
        g = 42 + grain * 0.8
        b = 30 + grain * 0.6
      }
      const noise = (rand() - 0.5) * 6
      const i = (y * W + x) * 4
      data[i] = r + noise
      data[i + 1] = g + noise
      data[i + 2] = b + noise
      data[i + 3] = 255
    }
  }
  return { image: { width: W, height: H, data }, quad, paper: { width: pw, height: ph } }
}
