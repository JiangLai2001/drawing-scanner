import type { Plane } from './types'

/**
 * 面积重采样（box filter）横向核：dest 下标 d 对应 src 范围 [d*scale, (d+1)*scale)，
 * 每个源像素的权重 = 它与该范围的交集长度，任意比例缩放都无混叠。
 */
function hPass(
  src: ArrayLike<number>,
  dst: Float32Array,
  srcLen: number,
  lines: number,
  dstLen: number,
  channels: number,
): void {
  const scale = srcLen / dstLen
  const inv = 1 / scale
  const acc = new Float64Array(channels)
  for (let line = 0; line < lines; line++) {
    const rowIn = line * srcLen * channels
    const rowOut = line * dstLen * channels
    for (let d = 0; d < dstLen; d++) {
      const s0 = d * scale
      const s1 = s0 + scale
      const i0 = Math.floor(s0)
      const i1 = Math.min(srcLen, Math.ceil(s1))
      acc.fill(0)
      for (let i = i0; i < i1; i++) {
        const w = Math.min(i + 1, s1) - Math.max(i, s0)
        const base = rowIn + i * channels
        for (let c = 0; c < channels; c++) acc[c]! += src[base + c]! * w
      }
      for (let c = 0; c < channels; c++) dst[rowOut + d * channels + c] = acc[c]! * inv
    }
  }
}

/** 单通道浮点平面缩放（面积平均） */
export function resizePlane(src: Plane, sw: number, sh: number, dw: number, dh: number): Plane {
  if (sw === dw && sh === dh) return src
  const mid = new Float32Array(dw * sh)
  hPass(src, mid, sw, sh, dw, 1)
  const out = new Float32Array(dw * dh)
  const scale = sh / dh
  const inv = 1 / scale
  for (let y = 0; y < dh; y++) {
    const s0 = y * scale
    const s1 = s0 + scale
    const j0 = Math.floor(s0)
    const j1 = Math.min(sh, Math.ceil(s1))
    const rowOut = y * dw
    for (let x = 0; x < dw; x++) {
      let acc = 0
      for (let j = j0; j < j1; j++) {
        acc += mid[j * dw + x]! * (Math.min(j + 1, s1) - Math.max(j, s0))
      }
      out[rowOut + x] = acc * inv
    }
  }
  return out
}

/** RGBA 8 位图缩放（面积平均） */
export function resizeRgba(
  src: ArrayLike<number>,
  sw: number,
  sh: number,
  dw: number,
  dh: number,
): Uint8ClampedArray {
  const mid = new Float32Array(dw * sh * 4)
  hPass(src, mid, sw, sh, dw, 4)
  const out = new Float32Array(dw * dh * 4)
  const scale = sh / dh
  const inv = 1 / scale
  for (let y = 0; y < dh; y++) {
    const s0 = y * scale
    const s1 = s0 + scale
    const j0 = Math.floor(s0)
    const j1 = Math.min(sh, Math.ceil(s1))
    const rowOut = y * dw * 4
    for (let x = 0; x < dw * 4; x += 4) {
      let a0 = 0
      let a1 = 0
      let a2 = 0
      let a3 = 0
      for (let j = j0; j < j1; j++) {
        const w = Math.min(j + 1, s1) - Math.max(j, s0)
        const base = j * dw * 4 + x
        a0 += mid[base]! * w
        a1 += mid[base + 1]! * w
        a2 += mid[base + 2]! * w
        a3 += mid[base + 3]! * w
      }
      out[rowOut + x] = a0 * inv
      out[rowOut + x + 1] = a1 * inv
      out[rowOut + x + 2] = a2 * inv
      out[rowOut + x + 3] = a3 * inv
    }
  }
  const res = new Uint8ClampedArray(out.length)
  for (let i = 0; i < out.length; i++) res[i] = Math.round(out[i]!)
  return res
}

/** 按最长边等比缩放到 maxSide 以内，返回新尺寸 */
export function fitSize(w: number, h: number, maxSide: number): { width: number; height: number } {
  const longSide = Math.max(w, h)
  if (longSide <= maxSide) return { width: w, height: h }
  const s = maxSide / longSide
  return {
    width: Math.max(1, Math.round(w * s)),
    height: Math.max(1, Math.round(h * s)),
  }
}
