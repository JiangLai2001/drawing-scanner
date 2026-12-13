import type { Point, Quad, RgbImage } from './types'
import { resizeRgba } from './resize'
import mjsBase from 'onnxruntime-web/ort-wasm-simd-threaded.mjs?url'
import { connectedComponents } from './contour'

/** DocAligner 输入分辨率 */
export const MODEL_INPUT = 256

export interface ModelDetectorOptions {
  modelUrl: string
  /** 首选执行后端；不可用时自动回退 */
  providers?: ('webgpu' | 'wasm')[]
  onProgress?: (loaded: number, total: number) => void
}

export interface ModelDetection {
  quad: Quad | null
  /** 每个角点的热力图峰值（0..1），用于置信度判断 */
  peaks: [number, number, number, number]
}

type OrtModule = typeof import('onnxruntime-web/wasm')

let ortModule: Promise<OrtModule> | null = null

function loadOrt(): Promise<OrtModule> {
  if (!ortModule) {
    ortModule = import('onnxruntime-web/wasm').then((ort) => {
      // 用单线程 wasm 运行时（体积更小、无需 COOP/COEP）
      // mjsBase 是 Vite 产出的 URL（dev 下为相对路径），展开成绝对 URL 再取目录
      ort.env.wasm.wasmPaths = new URL('.', new URL(mjsBase, self.location.href)).href
      // 单线程回退：没有 COOP/COEP 头时多线程不可用
      // 单线程 SIMD 关闭：避免与不支持的运行时冲突
      ort.env.wasm.numThreads = 1
      return ort
    })
  }
  return ortModule
}

/**
 * 基于 DocAligner（Apache-2.0）四角热力图模型的纸张检测。
 * 模型输入 (1,3,256,256)，输出 (1,4,H,W)：每个通道对应一个角的概率热力图。
 * 每个通道取最大连通块的强度加权质心作为该角位置。
 */
export class DocumentCornerModel {
  private session: import('onnxruntime-web/wasm').InferenceSession | null = null
  private loading: Promise<import('onnxruntime-web/wasm').InferenceSession> | null = null
  private inputName = ''
  private outputSize = 0

  constructor(private readonly opts: ModelDetectorOptions) {}

  get ready(): boolean {
    return this.session !== null
  }

  async init(): Promise<void> {
    if (!this.loading) {
      this.loading = this.createSession().catch((err) => {
        this.loading = null
        throw err
      })
    }
    await this.loading
  }

  private async createSession() {
    const providers = this.opts.providers ?? ['webgpu', 'wasm']
    const available: string[] = []
    for (const p of providers) {
      if (p === 'webgpu' && !('gpu' in navigator)) continue
      available.push(p)
    }
    if (available.length === 0) available.push('wasm')
    return this.loadOnce(available)
  }

  private async loadOnce(available: string[]) {
    const ort = await loadOrt()
    const response = await fetch(this.opts.modelUrl)
    if (!response.ok || !response.body) throw new Error(`模型下载失败（HTTP ${response.status}）`)
    const total = Number(response.headers.get('content-length') ?? 0)
    const reader = response.body.getReader()
    const chunks: Uint8Array[] = []
    let loaded = 0
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      chunks.push(value)
      loaded += value.length
      this.opts.onProgress?.(loaded, total)
    }
    const bytes = new Uint8Array(loaded)
    let offset = 0
    for (const c of chunks) {
      bytes.set(c, offset)
      offset += c.length
    }
    const session = await ort.InferenceSession.create(bytes, {
      executionProviders: available as never,
      graphOptimizationLevel: 'all',
    })
    this.inputName = session.inputNames[0]!
    this.session = session
    return session
  }

  /**
   * 检测一张图里的纸张四角，返回原图坐标系下的四角。
   * 没有把握时返回 quad=null（调用方退化为不裁切）。
   */
  async detect(src: RgbImage): Promise<ModelDetection> {
    await this.init()
    const ort = await loadOrt()
    const session = this.session!
    const n = MODEL_INPUT
    const resized = resizeRgba(src.data, src.width, src.height, n, n)
    // NCHW，归一化到 0..1
    const input = new Float32Array(3 * n * n)
    for (let i = 0; i < n * n; i++) {
      input[i] = resized[i * 4]! / 255
      input[n * n + i] = resized[i * 4 + 1]! / 255
      input[2 * n * n + i] = resized[i * 4 + 2]! / 255
    }
    const tensor = new ort.Tensor('float32', input, [1, 3, n, n])
    const out = (await session.run({ [this.inputName]: tensor }))[session.outputNames[0]!]!
    const dims = out.dims
    const height = dims[dims.length - 2]!
    const width = dims[dims.length - 1]!
    this.outputSize = height
    const data = out.data as Float32Array
    const plane = width * height
    const corners: Point[] = []
    const peaks: number[] = []
    for (let c = 0; c < 4; c++) {
      const { point, peak } = heatmapCentroid(data, c * plane, width, height)
      corners.push(point)
      peaks.push(peak)
    }
    // 映射回原图坐标
    const quad = corners.map((p) => ({
      x: (p.x / width) * src.width,
      y: (p.y / height) * src.height,
    })) as Quad
    // 只要至少三个角检测到明显热力即视为有效（第四个角可能被遮或贴边）
    const confident = peaks.filter((p) => p > 0.1).length >= 3 && peaks.some((p) => p > 0.5)
    return {
      quad: confident ? expandQuad(orderQuad(quad), src) : null,
      peaks: peaks as [number, number, number, number],
    }
  }
}

/** 取单个通道内最大连通区域（> 阈值）的强度加权质心 */
function heatmapCentroid(
  data: Float32Array,
  offset: number,
  w: number,
  h: number,
): { point: Point; peak: number } {
  let peak = 0
  for (let i = 0; i < w * h; i++) if (data[offset + i]! > peak) peak = data[offset + i]!
  // 自适应阈值：高于峰值 30% 视为该角的分布区
  const thresh = Math.max(0.15, peak * 0.3)
  const bin = new Uint8Array(w * h)
  for (let i = 0; i < w * h; i++) bin[i] = data[offset + i]! >= thresh ? 1 : 0
  const comps = connectedComponents(bin, w, h, 1, true)
  const main = comps[0]
  if (!main || !main.pixels) {
    // 没有明显区域：退回整张图的加权质心
    let sx = 0
    let sy = 0
    let sw = 0
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const v = data[offset + y * w + x]!
        sx += x * v
        sy += y * v
        sw += v
      }
    }
    if (sw <= 0) return { point: { x: w / 2, y: h / 2 }, peak: 0 }
    return { point: { x: sx / sw, y: sy / sw }, peak }
  }
  let sx = 0
  let sy = 0
  let sw = 0
  for (const idx of main.pixels) {
    const x = idx % w
    const y = (idx - x) / w
    const v = data[offset + idx]!
    sx += x * v
    sy += y * v
    sw += v
  }
  if (sw <= 0) return { point: { x: w / 2, y: h / 2 }, peak }
  return { point: { x: sx / sw, y: sy / sw }, peak }
}

/** 任意 4 点 → 左上/右上/右下/左下 */
/** 检测四角外扩 2%，防止边缘刚好切到纸边 */
function expandQuad(q: Quad, src: RgbImage): Quad {
  let cx = 0,
    cy = 0
  for (const p of q) {
    cx += p.x
    cy += p.y
  }
  cx /= 4
  cy /= 4
  return q.map((p) => ({
    x: Math.min(src.width - 1, Math.max(0, cx + (p.x - cx) * 1.02)),
    y: Math.min(src.height - 1, Math.max(0, cy + (p.y - cy) * 1.02)),
  })) as Quad
}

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

/** 裁剪用的尺寸估计（与 homography.ts 保持一致，避免循环依赖） */
export function modelQuadSize(quad: Quad): { width: number; height: number } {
  const [tl, tr, br, bl] = quad
  const d = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y)
  return {
    width: Math.max(1, Math.round(Math.max(d(tl, tr), d(bl, br)))),
    height: Math.max(1, Math.round(Math.max(d(tl, bl), d(tr, br)))),
  }
}

let shared: DocumentCornerModel | null = null

function ensureShared(onProgress?: (p: number) => void): DocumentCornerModel {
  if (!shared) {
    shared = new DocumentCornerModel({
      modelUrl: `${import.meta.env.BASE_URL}models/fastvit_t8_h_e_bifpn_256_fp32.onnx`,
      providers: ['webgpu', 'wasm'],
      onProgress: (loaded, total) => onProgress?.(total > 0 ? loaded / total : 0),
    })
  }
  return shared
}

export function isModelReady(): boolean {
  return shared?.ready ?? false
}

export async function warmupModel(): Promise<boolean> {
  try {
    await ensureShared().init()
    return true
  } catch {
    return false
  }
}

/** 包一层，失败时返回 null（由调用方回退到经典检测） */
export async function detectModel(
  src: RgbImage,
  onProgress?: (p: number) => void,
): Promise<Quad | null> {
  try {
    const model = ensureShared(onProgress)
    onProgress?.(1)
    const d = await model.detect(src)
    return d.quad
  } catch {
    return null
  }
}
