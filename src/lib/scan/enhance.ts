import { clahe } from './clahe'
import { blurApprox, gaussianBlur } from './blur'
import { closeRect } from './morphology'
import { histogram, percentile, toGray } from './color'
import { createRgb, type RgbImage } from './types'

export interface EnhanceParams {
  /** 除法归一化强度 0..1（去阴影、白纸） */
  normalize: number
  /** 黑白点拉伸强度 0..1 */
  contrast: number
  /** CLAHE 裁剪倍率，≤0 关闭 */
  clahe: number
  /** USM 锐化量 0..1 */
  sharpen: number
  /** 色彩饱和度倍率 */
  saturation: number
  /** 伽马，>1 提亮中间调 */
  gamma: number
}

const clamp = (v: number, lo: number, hi: number) => (v < lo ? lo : v > hi ? hi : v)

/**
 * 文档增强（“智能高清”滤镜的公开等价方法）：
 * 1. 形态学闭运算估计纸张背景（大结构元填掉文字等暗细节，只留下光照/阴影的低频分布）
 * 2. 除法归一化 src / bg：抹平阴影、纸张变白，同时保留文字对比
 * 3. 纸面白平衡：用亮部均值做灰世界校正，去除色偏
 * 4. 黑白点拉伸 + CLAHE 提升局部对比
 * 5. 亮度通道 USM 锐化，不产生彩色边缘
 */
export function enhanceDocument(src: RgbImage, p: EnhanceParams): RgbImage {
  const { width: w, height: h, data } = src
  const n = w * h

  // ---- 背景估计 ----
  let gray = toGray(src)
  const hist = histogram(gray)
  const brightCut = percentile(hist, 0.6)
  let k = Math.round(w / 60)
  if (k % 2 === 0) k++
  k = clamp(k, 15, 51)
  const r = (k - 1) / 2
  let bg = closeRect(gray, w, h, r, r)
  bg = blurApprox(bg, w, h, Math.max(2, r / 2))

  // ---- 纸面白平衡增益 ----
  let sr = 0
  let sg = 0
  let sb = 0
  let cnt = 0
  for (let i = 0, j = 0; i < n; i++, j += 4) {
    if (gray[i]! >= brightCut) {
      sr += data[j]!
      sg += data[j + 1]!
      sb += data[j + 2]!
      cnt++
    }
  }
  gray = new Float32Array(0)
  const meanL = cnt > 0 ? (sr + sg + sb) / (3 * cnt) : 255
  const gr = cnt > 0 ? clamp(meanL / (sr / cnt), 0.8, 1.25) : 1
  const gg = cnt > 0 ? clamp(meanL / (sg / cnt), 0.8, 1.25) : 1
  const gb = cnt > 0 ? clamp(meanL / (sb / cnt), 0.8, 1.25) : 1

  // ---- 除法归一化 ----
  const rgb = new Uint8ClampedArray(n * 3)
  const nL = new Float32Array(n)
  const m = clamp(p.normalize, 0, 1)
  for (let i = 0, j = 0; i < n; i++, j += 4) {
    const f = 255 / Math.max(1, bg[i]!)
    const gain = 1 + (f - 1) * m
    const rr = data[j]! * gr * gain
    const gg2 = data[j + 1]! * gg * gain
    const bb = data[j + 2]! * gb * gain
    rgb[i * 3] = rr
    rgb[i * 3 + 1] = gg2
    rgb[i * 3 + 2] = bb
    nL[i] = 0.299 * rr + 0.587 * gg2 + 0.114 * bb
  }
  bg = new Float32Array(0)

  // ---- 黑白点拉伸 ----
  const h2 = histogram(nL)
  const white = Math.max(100, percentile(h2, 0.92))
  let black = percentile(h2, 0.005)
  if (white - black < 64) black = white - 64
  const inv = 255 / (white - black)
  const cs = clamp(p.contrast, 0, 1)
  const l8 = new Uint8Array(n)
  for (let i = 0; i < n; i++) {
    const v = nL[i]!
    const stretched = (v - black) * inv
    l8[i] = clamp(Math.round(v + (stretched - v) * cs), 0, 255)
  }

  // ---- 局部对比（CLAHE）----
  let l: Uint8Array = p.clahe > 0 ? clahe(l8, w, h, 8, 8, p.clahe) : l8

  // ---- USM 锐化 ----
  if (p.sharpen > 0) {
    const lp = gaussianBlur(Float32Array.from(l), w, h, 1.0)
    const amount = p.sharpen * 1.6
    for (let i = 0; i < n; i++) {
      const d = l[i]! - lp[i]!
      if (d > 3 || d < -3) l[i] = clamp(Math.round(l[i]! + amount * d), 0, 255)
    }
  }

  // ---- 合成颜色 ----
  const out = createRgb(w, h)
  const od = out.data
  const sat = p.saturation
  const gamma = p.gamma
  const invGamma = 1 / gamma
  for (let i = 0, j = 0; i < n; i++, j += 4) {
    const lum = l[i]!
    const delta = lum - nL[i]!
    const base = i * 3
    let rr = rgb[base]! + delta
    let gg2 = rgb[base + 1]! + delta
    let bb = rgb[base + 2]! + delta
    if (sat !== 1) {
      rr = lum + (rr - lum) * sat
      gg2 = lum + (gg2 - lum) * sat
      bb = lum + (bb - lum) * sat
    }
    if (gamma !== 1) {
      rr = 255 * Math.pow(clamp(rr, 0, 255) / 255, invGamma)
      gg2 = 255 * Math.pow(clamp(gg2, 0, 255) / 255, invGamma)
      bb = 255 * Math.pow(clamp(bb, 0, 255) / 255, invGamma)
    }
    od[j] = rr
    od[j + 1] = gg2
    od[j + 2] = bb
    od[j + 3] = 255
  }
  return out
}
