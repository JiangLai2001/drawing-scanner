import { toGray } from './color'
import { fitSize, resizeRgba } from './resize'
import { canny } from './edge'
import { closeRect, dilateRect } from './morphology'
import {
  connectedComponents,
  convexHull,
  interiorAngles,
  polygonArea,
  simplifyPolygon,
} from './contour'
import type { Point, Quad, RgbImage } from './types'

export interface DetectOptions {
  /** 检测时的最长边（像素），越大越慢、越精 */
  maxSide?: number
  /** 候选四边形至少占图面的比例 */
  minAreaRatio?: number
}

const TAU = 2 * Math.PI

/** 任意 4 点 → 左上/右上/右下/左下 */
export function orderQuad(pts: Point[]): Quad {
  const by = (fn: (p: Point) => number, max: boolean) => {
    let best = pts[0]!
    let v = max ? -Infinity : Infinity
    for (const p of pts) {
      const cur = fn(p)
      if (max ? cur > v : cur < v) {
        v = cur
        best = p
      }
    }
    return best
  }
  return [
    by((p) => p.x + p.y, false),
    by((p) => p.x - p.y, true),
    by((p) => p.x + p.y, true),
    by((p) => p.x - p.y, false),
  ]
}

/**
 * 凸包 → 四边形：先用极小 ε 去掉共线点，再反复剔除“离两邻点连线最近”的顶点，
 * 直到只剩 4 个。真实角点离邻边很远，会被保留；边缘上的小凸起会被去掉。
 */
function hullToQuad(hull: Point[]): Point[] | null {
  let pts = simplifyPolygon(hull, 0.5)
  while (pts.length > 4) {
    let minD = Infinity
    let idx = -1
    const n = pts.length
    for (let i = 0; i < n; i++) {
      const p = pts[i]!
      const a = pts[(i - 1 + n) % n]!
      const b = pts[(i + 1) % n]!
      const dx = b.x - a.x
      const dy = b.y - a.y
      const len = Math.hypot(dx, dy) || 1
      const d = Math.abs((p.x - a.x) * dy - (p.y - a.y) * dx) / len
      if (d < minD) {
        minD = d
        idx = i
      }
    }
    pts = pts.filter((_, i) => i !== idx)
  }
  return pts.length === 4 ? pts : null
}

function anglesOk(quad: Point[]): boolean {
  return interiorAngles(quad).every((a) => a > TAU / 14 && a < (TAU / 14) * 6)
}

function expandQuad(quad: Quad, ratio: number, w: number, h: number): Quad {
  let cx = 0
  let cy = 0
  for (const p of quad) {
    cx += p.x
    cy += p.y
  }
  cx /= 4
  cy /= 4
  return quad.map((p) => ({
    x: Math.min(w - 1, Math.max(0, cx + (p.x - cx) * (1 + ratio))),
    y: Math.min(h - 1, Math.max(0, cy + (p.y - cy) * (1 + ratio))),
  })) as Quad
}

/**
 * 文档边缘检测（“自动裁边”的公开等价方法）：
 * 缩图 → Canny → 闭运算连接断裂边缘 → 连通域 → 凸包 → Douglas-Peucker 化简为四边形
 * → 在所有合法候选中取包围面积最大者；只框住页面局部（如正文文字块）的候选会被拒绝。
 * 返回原图坐标系下的四角；未检出时返回 null（由调用方退化为不裁切）。
 */
export function detectDocument(src: RgbImage, opts: DetectOptions = {}): Quad | null {
  const maxSide = opts.maxSide ?? 600
  const minAreaRatio = opts.minAreaRatio ?? 0.15
  const { width: dw, height: dh } = fitSize(src.width, src.height, maxSide)
  const small: RgbImage = {
    width: dw,
    height: dh,
    data: resizeRgba(src.data, src.width, src.height, dw, dh),
  }
  const gray = toGray(small)
  const edges = canny(gray, dw, dh)
  let mask: Float32Array = new Float32Array(edges)
  mask = closeRect(mask, dw, dh, 3, 3)
  mask = dilateRect(mask, dw, dh, 1, 1)
  const bin = new Uint8Array(dw * dh)
  for (let i = 0; i < bin.length; i++) bin[i] = mask[i]! > 0 ? 1 : 0
  const frameArea = dw * dh
  const comps = connectedComponents(bin, dw, dh, frameArea * 0.003, true)

  // 大块内容的包围盒：真正的纸张轮廓应覆盖它，而不是只框住其中一块
  let bx0 = dw
  let by0 = dh
  let bx1 = 0
  let by1 = 0
  for (const c of comps) {
    if (c.area < frameArea * 0.03) continue
    bx0 = Math.min(bx0, c.minX)
    by0 = Math.min(by0, c.minY)
    bx1 = Math.max(bx1, c.maxX)
    by1 = Math.max(by1, c.maxY)
  }
  const bboxArea = bx1 > bx0 && by1 > by0 ? (bx1 - bx0) * (by1 - by0) : 0

  let best: Point[] | null = null
  let bestArea = 0
  for (const c of comps) {
    const hull = convexHull(c.pixels!, dw)
    if (hull.length < 4) continue
    const quad = hullToQuad(hull)
    if (!quad) continue
    const area = polygonArea(quad)
    if (area < frameArea * minAreaRatio) continue
    if (bboxArea > 0 && area < bboxArea * 0.6) continue
    if (!anglesOk(quad)) continue
    if (area > bestArea) {
      bestArea = area
      best = quad
    }
  }
  if (!best || bestArea > frameArea * 0.97) return null
  const sx = src.width / dw
  const sy = src.height / dh
  const scaled = best.map((p) => ({ x: p.x * sx, y: p.y * sy })) as Quad
  return expandQuad(scaled, 0.01, src.width, src.height)
}
