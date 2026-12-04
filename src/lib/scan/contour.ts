import type { Point } from './types'

export interface Component {
  area: number
  minX: number
  minY: number
  maxX: number
  maxY: number
  /** 组成该连通域的像素下标（可选收集） */
  pixels?: number[]
}

/** 二值图连通域（8 邻域），返回面积 ≥ minArea 的组件，按面积降序 */
export function connectedComponents(
  bin: Uint8Array,
  w: number,
  h: number,
  minArea = 1,
  collectPixels = false,
): Component[] {
  const n = w * h
  const labels = new Int32Array(n) // 0 = 未访问
  const stack = new Int32Array(n)
  const comps: Component[] = []
  let label = 0
  for (let seed = 0; seed < n; seed++) {
    if (bin[seed] === 0 || labels[seed] !== 0) continue
    label++
    let sp = 0
    stack[sp++] = seed
    labels[seed] = label
    let area = 0
    let minX = w
    let minY = h
    let maxX = 0
    let maxY = 0
    const pixels: number[] | undefined = collectPixels ? [] : undefined
    while (sp > 0) {
      const i = stack[--sp]!
      area++
      if (pixels) pixels.push(i)
      const x = i % w
      const y = (i - x) / w
      if (x < minX) minX = x
      if (x > maxX) maxX = x
      if (y < minY) minY = y
      if (y > maxY) maxY = y
      for (let dy = -1; dy <= 1; dy++) {
        const yy = y + dy
        if (yy < 0 || yy >= h) continue
        for (let dx = -1; dx <= 1; dx++) {
          if (dx === 0 && dy === 0) continue
          const xx = x + dx
          if (xx < 0 || xx >= w) continue
          const j = yy * w + xx
          if (bin[j] !== 0 && labels[j] === 0) {
            labels[j] = label
            stack[sp++] = j
          }
        }
      }
    }
    if (area >= minArea) {
      comps.push({ area, minX, minY, maxX, maxY, pixels })
    }
  }
  comps.sort((a, b) => b.area - a.area)
  return comps
}

/** 凸包（Andrew 单调链），输入为像素下标 + 图宽 */
export function convexHull(indices: ArrayLike<number>, w: number): Point[] {
  const n = indices.length
  const order = Array.from({ length: n }, (_, i) => i)
  const coordX = (i: number) => indices[i]! % w
  const coordY = (i: number) => (indices[i]! - (indices[i]! % w)) / w
  order.sort((p, q) => {
    const xp = coordX(p)
    const xq = coordX(q)
    if (xp !== xq) return xp - xq
    return coordY(p) - coordY(q)
  })
  const cross = (o: number, a: number, b: number) => {
    const io = order[o]!
    const ia = order[a]!
    const ib = order[b]!
    const yo = coordY(io)
    const xo = coordX(io)
    return (coordX(ia) - xo) * (coordY(ib) - yo) - (coordY(ia) - yo) * (coordX(ib) - xo)
  }
  const lower: number[] = []
  for (let i = 0; i < n; i++) {
    while (lower.length >= 2 && cross(lower[lower.length - 2]!, lower[lower.length - 1]!, i) <= 0) {
      lower.pop()
    }
    lower.push(i)
  }
  const upper: number[] = []
  for (let i = n - 1; i >= 0; i--) {
    while (upper.length >= 2 && cross(upper[upper.length - 2]!, upper[upper.length - 1]!, i) <= 0) {
      upper.pop()
    }
    upper.push(i)
  }
  lower.pop()
  upper.pop()
  const out: Point[] = []
  for (const i of lower) out.push({ x: coordX(order[i]!), y: coordY(order[i]!) })
  for (const i of upper) out.push({ x: coordX(order[i]!), y: coordY(order[i]!) })
  return out
}

function dist(a: Point, b: Point): number {
  const dx = a.x - b.x
  const dy = a.y - b.y
  return Math.sqrt(dx * dx + dy * dy)
}

/** 点 p 到线段 ab 的距离 */
function pointLineDistance(p: Point, a: Point, b: Point): number {
  const dx = b.x - a.x
  const dy = b.y - a.y
  const len2 = dx * dx + dy * dy
  if (len2 === 0) return dist(p, a)
  let t = ((p.x - a.x) * dx + (p.y - a.y) * dy) / len2
  t = Math.max(0, Math.min(1, t))
  return dist(p, { x: a.x + t * dx, y: a.y + t * dy })
}

/** 开放折线的 Douglas-Peucker 简化，keep 标记保留点 */
function dpOpen(pts: Point[], s: number, e: number, epsilon: number, keep: Uint8Array): void {
  if (e <= s + 1) return
  const a = pts[s]!
  const b = pts[e]!
  let maxD = -1
  let idx = -1
  for (let i = s + 1; i < e; i++) {
    const d = pointLineDistance(pts[i]!, a, b)
    if (d > maxD) {
      maxD = d
      idx = i
    }
  }
  if (maxD > epsilon && idx > 0) {
    keep[idx] = 1
    dpOpen(pts, s, idx, epsilon, keep)
    dpOpen(pts, idx, e, epsilon, keep)
  }
}

/** 闭合多边形的 Douglas-Peucker 简化（在离首点最远处置空拆成两段） */
export function simplifyPolygon(pts: Point[], epsilon: number): Point[] {
  const n = pts.length
  if (n <= 4) return pts.slice()
  let far = 1
  let farD = -1
  for (let i = 1; i < n; i++) {
    const d = dist(pts[i]!, pts[0]!)
    if (d > farD) {
      farD = d
      far = i
    }
  }
  const keep = new Uint8Array(n)
  keep[0] = 1
  keep[far] = 1
  dpOpen(pts, 0, far, epsilon, keep)
  // 末段：从最远点回到起点（pts[0] 与 pts[n] 同一点，用 pts[e % n] 取值）
  dpClosedTail(pts, far, n, epsilon, keep)
  const out: Point[] = []
  for (let i = 0; i < n; i++) if (keep[i] === 1) out.push(pts[i]!)
  return out
}

function dpClosedTail(pts: Point[], s: number, e: number, epsilon: number, keep: Uint8Array): void {
  if (e <= s + 1) return
  const a = pts[s]!
  const b = pts[0]!
  let maxD = -1
  let idx = -1
  for (let i = s + 1; i < e; i++) {
    const d = pointLineDistance(pts[i]!, a, b)
    if (d > maxD) {
      maxD = d
      idx = i
    }
  }
  if (maxD > epsilon && idx > 0) {
    keep[idx] = 1
    dpOpen(pts, s, idx, epsilon, keep)
    dpClosedTail(pts, idx, e, epsilon, keep)
  }
}

/** 鞋带公式（绝对值面积） */
export function polygonArea(pts: ArrayLike<Point>): number {
  let s = 0
  const n = pts.length
  for (let i = 0; i < n; i++) {
    const a = pts[i]!
    const b = pts[(i + 1) % n]!
    s += a.x * b.y - b.x * a.y
  }
  return Math.abs(s) / 2
}

export function perimeter(pts: ArrayLike<Point>): number {
  let s = 0
  const n = pts.length
  for (let i = 0; i < n; i++) s += dist(pts[i]!, pts[(i + 1) % n]!)
  return s
}

/** 四边形内角（弧度）列表 */
export function interiorAngles(pts: ArrayLike<Point>): number[] {
  const n = pts.length
  const out: number[] = []
  for (let i = 0; i < n; i++) {
    const p = pts[i]!
    const prev = pts[(i - 1 + n) % n]!
    const next = pts[(i + 1) % n]!
    const ax = prev.x - p.x
    const ay = prev.y - p.y
    const bx = next.x - p.x
    const by = next.y - p.y
    const dot = ax * bx + ay * by
    const len = Math.sqrt(ax * ax + ay * ay) * Math.sqrt(bx * bx + by * by)
    out.push(Math.acos(Math.max(-1, Math.min(1, dot / (len || 1)))))
  }
  return out
}
