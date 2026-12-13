import { histogram, toGray } from './color'
import { connectedComponents, convexHull, polygonArea } from './contour'
import { detectDocument as detectCanny } from './detect'
import { detectDocument as detectOtsu } from './detect-v3'
import { otsu } from './edge'
import { closeRect } from './morphology'
import { fitSize, resizeRgba } from './resize'
import type { Point, Quad, RgbImage } from './types'

const clamp = (v: number, lo: number, hi: number) => (v < lo ? lo : v > hi ? hi : v)

function sortQuad(pts: Point[]): Quad {
  let cx = 0
  let cy = 0
  for (const p of pts) {
    cx += p.x
    cy += p.y
  }
  cx /= 4
  cy /= 4
  const sorted = pts
    .slice()
    .sort((a, b) => Math.atan2(a.y - cy, a.x - cx) - Math.atan2(b.y - cy, b.x - cx))
  let start = 0
  let minSum = Infinity
  for (let i = 0; i < 4; i++) {
    const s = sorted[i]!.x + sorted[i]!.y
    if (s < minSum) {
      minSum = s
      start = i
    }
  }
  return [
    sorted[start]!,
    sorted[(start + 1) % 4]!,
    sorted[(start + 2) % 4]!,
    sorted[(start + 3) % 4]!,
  ]
}

function isConvexValid(q: Quad, frameArea: number): boolean {
  const area = polygonArea(q)
  if (area < frameArea * 0.07 || area > frameArea * 0.96) return false
  for (let i = 0; i < 4; i++) {
    const a = q[i]!
    const b = q[(i + 1) % 4]!
    const c = q[(i + 2) % 4]!
    const cross = (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x)
    if (cross <= 0) return false
    const ax = a.x - b.x
    const ay = a.y - b.y
    const cx = c.x - b.x
    const cy = c.y - b.y
    const cos = (ax * cx + ay * cy) / (Math.hypot(ax, ay) * Math.hypot(cx, cy) || 1)
    const angle = (Math.acos(clamp(cos, -1, 1)) * 180) / Math.PI
    if (angle < 28 || angle > 158) return false
  }
  return true
}

/** 计算候选四边形四条边内外的亮度对比度得分，抑制显示器/桌面误框 */
function edgeContrastScore(q: Quad, gray: Float32Array, w: number, h: number): number {
  const stepDist = clamp(Math.round(Math.min(w, h) * 0.03), 3, 10)
  const sample = (x: number, y: number) =>
    gray[clamp(Math.round(y), 0, h - 1) * w + clamp(Math.round(x), 0, w - 1)]!

  let totalContrast = 0
  let strongSides = 0
  for (let i = 0; i < 4; i++) {
    const a = q[i]!
    const b = q[(i + 1) % 4]!
    const len = Math.hypot(b.x - a.x, b.y - a.y) || 1
    // 顺时针四边形的向内法线
    const nx = -(b.y - a.y) / len
    const ny = (b.x - a.x) / len
    let diffSum = 0
    const samples = 10
    for (let s = 1; s <= samples; s++) {
      const t = s / (samples + 1)
      const px = a.x + (b.x - a.x) * t
      const py = a.y + (b.y - a.y) * t
      const inside = sample(px + nx * stepDist, py + ny * stepDist)
      const outside = sample(px - nx * stepDist, py - ny * stepDist)
      diffSum += inside - outside
    }
    const avgDiff = diffSum / samples
    totalContrast += Math.abs(avgDiff)
    if (Math.abs(avgDiff) >= 7) strongSides++
  }
  if (strongSides < 3) return -1
  return totalContrast / 4
}

function hullToQuadSimple(hull: Point[]): Quad | null {
  let pts = hull.slice()
  while (pts.length > 4) {
    let minD = Infinity
    let idx = 0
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
    pts.splice(idx, 1)
  }
  return pts.length === 4 ? sortQuad(pts) : null
}

/** 基于画面中心区域自适应亮度的快速纸张分割（应对顶部有发光显示器的场景） */
function detectCenterPaper(small: RgbImage, gray: Float32Array): Quad | null {
  const { width: w, height: h } = small
  const samples: number[] = []
  for (const ry of [0.42, 0.54, 0.66]) {
    for (const rx of [0.36, 0.5, 0.64]) {
      samples.push(gray[Math.floor(ry * h) * w + Math.floor(rx * w)]!)
    }
  }
  samples.sort((a, b) => a - b)
  const centerTone = samples[4]!
  const globalT = otsu(histogram(gray))
  const thresh = Math.round(Math.max(globalT, centerTone - 32))

  const bin = new Uint8Array(w * h)
  for (let i = 0; i < bin.length; i++) bin[i] = gray[i]! >= thresh ? 1 : 0
  const r = clamp(Math.round(w / 55), 3, 14)
  const closed = closeRect(new Float32Array(bin), w, h, r, r)
  const mask = new Uint8Array(w * h)
  for (let i = 0; i < mask.length; i++) mask[i] = closed[i]! > 0.5 ? 1 : 0

  const comps = connectedComponents(mask, w, h, w * h * 0.07, true)
  const cx = w * 0.5
  const cy = h * 0.55
  let best: Quad | null = null
  let bestScore = -1

  for (const c of comps) {
    if (!c.pixels) continue
    // 排除紧贴画面顶边但远离中心的上方显示器亮块
    const touchesTop = c.minY <= 2
    const compCy = (c.minY + c.maxY) / 2
    if (touchesTop && compCy < h * 0.32) continue
    const hull = convexHull(c.pixels, w)
    if (hull.length < 4) continue
    const quad = hullToQuadSimple(hull)
    if (!quad || !isConvexValid(quad, w * h)) continue
    const contrast = edgeContrastScore(quad, gray, w, h)
    if (contrast < 0) continue
    const qcx = (quad[0].x + quad[1].x + quad[2].x + quad[3].x) / 4
    const qcy = (quad[0].y + quad[1].y + quad[2].y + quad[3].y) / 4
    const centerPenalty = Math.hypot((qcx - cx) / w, (qcy - cy) / h)
    const areaRatio = polygonArea(quad) / (w * h)
    const score = areaRatio * 0.7 + clamp(contrast / 40, 0, 1) * 0.4 - centerPenalty * 0.35
    if (score > bestScore) {
      bestScore = score
      best = quad
    }
  }
  return best
}

/**
 * 实时取景快速回退检测（在 DocAligner 模型加载完成前或低置信度时工作）：
 * 综合中心纸面分割、Otsu 闭运算与 Canny 轮廓候选，取边缘对比度与面积最优的凸四边形。
 */
export function detectLiveFallback(src: RgbImage): Quad | null {
  const { width: dw, height: dh } = fitSize(src.width, src.height, 360)
  const small: RgbImage =
    dw === src.width && dh === src.height
      ? src
      : {
          width: dw,
          height: dh,
          data: resizeRgba(src.data, src.width, src.height, dw, dh),
        }
  const gray = toGray(small)
  const candidates: Quad[] = []

  const c1 = detectCenterPaper(small, gray)
  if (c1) candidates.push(c1)

  const c2 = detectOtsu(small, { maxSide: 360, minAreaRatio: 0.08 })
  if (c2) candidates.push(sortQuad(c2))

  const c3 = detectCanny(small, { maxSide: 360, minAreaRatio: 0.12 })
  if (c3) candidates.push(sortQuad(c3))

  let winner: Quad | null = null
  let bestScore = -1
  const areaTotal = dw * dh

  for (const q of candidates) {
    if (!isConvexValid(q, areaTotal)) continue
    const contrast = edgeContrastScore(q, gray, dw, dh)
    if (contrast < 0) continue
    const areaRatio = polygonArea(q) / areaTotal
    const score = areaRatio * 0.75 + clamp(contrast / 35, 0, 1) * 0.35
    if (score > bestScore) {
      bestScore = score
      winner = q
    }
  }

  if (!winner) return null
  const sx = src.width / dw
  const sy = src.height / dh
  return winner.map((p) => ({
    x: clamp(p.x * sx, 0, src.width - 1),
    y: clamp(p.y * sy, 0, src.height - 1),
  })) as Quad
}
