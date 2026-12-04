import { toGray } from './color'
import { fitSize, resizeRgba } from './resize'
import { closeRect } from './morphology'
import { connectedComponents, convexHull, polygonArea } from './contour'
import { otsu } from './edge'
import { histogram } from './color'
import type { Point, Quad, RgbImage } from './types'

export interface DetectOptions {
  /** 检测时的最长边（像素），越大越慢、越精 */
  maxSide?: number
  /** 候选面积至少占图面的比例 */
  minAreaRatio?: number
}

/** 纸张区应覆盖在「画面中央」附近：用来否掉贴着画面边角的伪候选 */
const CENTER_BIAS = 0.25

/**
 * 文档边缘检测（“自动裁边”）。
 *
 * 为什么不像第一版那样用 Canny + 连通域？
 * 手机拍的文档照片里，桌面木纹、阴影、反光都包含大量高频边缘；Canny 会把它们全当成
 * “纸张边缘”，再闭运算后整张桌子连成一个连通域，凸包退化为图片四角。
 *
 * 当前方案依赖三个更可靠的先验：
 * 1. 纸张是画面中**面积最大的亮色连通区**。桌面（木纹、深色）暗得多，Otsu 二值化能干净分开；
 * 2. 纸张是**一整块**：闭运算把文字、印章的暗孔填掉，剩下连通实心块；
 * 3. 纸张**覆盖画面中心**：贴着边角的暗块、零碎纹理不会被误选。
 *
 * 返回四角在**原图坐标系**下（左上、右上、右下、左下），未检出返回 null。
 */
export function detectDocument(src: RgbImage, opts: DetectOptions = {}): Quad | null {
  const maxSide = opts.maxSide ?? 800
  const minAreaRatio = opts.minAreaRatio ?? 0.08
  const { width: dw, height: dh } = fitSize(src.width, src.height, maxSide)
  const small: RgbImage = {
    width: dw,
    height: dh,
    data: resizeRgba(src.data, src.width, src.height, dw, dh),
  }
  const gray = toGray(small)
  const frameArea = dw * dh

  // ---- 1. Otsu 二值化 ----
  // 对 8–30px 的模糊去噪后做 Otsu：纸张主体（亮）变成 1，桌面与阴影（暗）变成 0。
  const t = otsu(histogram(gray))
  const bin = new Uint8Array(gray.length)
  for (let i = 0; i < bin.length; i++) bin[i] = gray[i]! >= t ? 1 : 0

  // ---- 2. 形态学闭运算填孔 ----
  const closeR = Math.min(31, Math.max(4, Math.round(dw / 60)))
  let mask: Float32Array = new Float32Array(bin)
  mask = closeRect(mask, dw, dh, closeR, closeR)
  const filled = new Uint8Array(gray.length)
  for (let i = 0; i < filled.length; i++) filled[i] = mask[i]! > 0.5 ? 1 : 0

  // ---- 3. 最大连通域 ----
  const comps = connectedComponents(filled, dw, dh, frameArea * minAreaRatio, false)
  if (comps.length === 0) return null
  const main = comps[0]!

  // ---- 4. 用凸包 → 四边形（无需 PCA，直接复用旋转矩形思路）----
  const hull = convexHull(componentPixels(filled, main, dw), dw)
  if (hull.length < 4) return null
  const raw = hullToQuad(hull, dw, dh)
  const quad = raw ? sortCorners(raw) : null
  if (!quad) return null

  // ---- 5. 面积 / 中心 / 边界检查 ----
  if (polygonArea(quad) < frameArea * minAreaRatio) return null
  if (!centered(quad, dw, dh)) return null
  const sz = quadSize(quad)
  if ((sz.w * sz.h) / frameArea > 0.98) return null

  // ---- 6. 映射回原图，外扩 1% 防止 clip ----
  const sx = src.width / dw
  const sy = src.height / dh
  const scaled = quad.map((p) => ({
    x: Math.min(src.width - 1, Math.max(0, p.x * sx)),
    y: Math.min(src.height - 1, Math.max(0, p.y * sy)),
  })) as Quad
  return expandQuad(scaled, 0.01, src.width, src.height)
}

/** 像素级标记：把主连通域取出，供凸包使用 */
function componentPixels(
  filled: Uint8Array,
  c: { minX: number; minY: number; maxX: number; maxY: number },
  dw: number,
): number[] {
  const out: number[] = []
  for (let y = c.minY; y <= c.maxY; y++) {
    const row = y * dw
    for (let x = c.minX; x <= c.maxX; x++) {
      if (filled[row + x] === 1) out.push(row + x)
    }
  }
  return out
}

/** 凸包 → 四边形：迭代剔除离邻边最近的顶点 */
function hullToQuad(hull: Point[], _w: number, _h: number): Point[] | null {
  // 起点：极简 Douglas-Peucker（合并共线点）
  let pts = simplifyClosed(hull, 0.5)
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
    if (idx < 0) break
    pts = pts.filter((_, i) => i !== idx)
  }
  if (pts.length !== 4) return null
  // 角度检查：内角须在 (20°, 160°)
  const n = 4
  for (let i = 0; i < n; i++) {
    const p = pts[i]!
    const a = pts[(i - 1 + n) % n]!
    const b = pts[(i + 1) % n]!
    const ax = a.x - p.x
    const ay = a.y - p.y
    const bx = b.x - p.x
    const by = b.y - p.y
    const dot = ax * bx + ay * by
    const lenA = Math.hypot(ax, ay)
    const lenB = Math.hypot(bx, by)
    const ang = (Math.acos(Math.max(-1, Math.min(1, dot / (lenA * lenB || 1)))) * 180) / Math.PI
    if (ang < 20 || ang > 160) return null
  }
  return sortCorners(pts)
}

function simplifyClosed(pts: Point[], epsilon: number): Point[] {
  // 反复去掉离邻点连线小于 epsilon 的点，直到不再变化
  let cur = pts
  let changed = true
  while (changed && cur.length > 4) {
    changed = false
    const n = cur.length
    const next: Point[] = []
    for (let i = 0; i < n; i++) {
      const p = cur[i]!
      const a = cur[(i - 1 + n) % n]!
      const b = cur[(i + 1) % n]!
      const dx = b.x - a.x
      const dy = b.y - a.y
      const len = Math.hypot(dx, dy) || 1
      const d = Math.abs((p.x - a.x) * dy - (p.y - a.y) * dx) / len
      if (d > epsilon) next.push(p)
      else changed = true
    }
    cur = next
  }
  return cur
}

/** 纸张四角按屏幕坐标系排序 */
function sortCorners(pts: Point[]): Quad {
  let cx = 0,
    cy = 0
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

function centered(quad: Quad, w: number, h: number): boolean {
  let cx = 0,
    cy = 0
  for (const p of quad) {
    cx += p.x
    cy += p.y
  }
  return Math.abs(cx / 4 - w / 2) < w * CENTER_BIAS && Math.abs(cy / 4 - h / 2) < h * CENTER_BIAS
}

function quadSize(quad: Quad): { w: number; h: number } {
  const [tl, tr, br, bl] = quad
  const d = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y)
  return {
    w: Math.max(d(tl, tr), d(bl, br)),
    h: Math.max(d(tl, bl), d(tr, br)),
  }
}

function expandQuad(quad: Quad, ratio: number, w: number, h: number): Quad {
  let cx = 0,
    cy = 0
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
