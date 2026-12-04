import { despeckle, sauvola } from './binarize'
import { toGray } from './color'
import { enhanceDocument } from './enhance'
import { binarizeParams, toEnhanceParams, type FilterId, type ScanParams } from './filters'
import { quadOutputSize, warpPerspective } from './homography'
import { fitSize, resizeRgba } from './resize'
import { createRgb, type Quad, type RgbImage } from './types'

export type { FilterId, ScanParams } from './filters'
export type { Quad }
export { detectDocument } from './detect'

export interface ProcessOptions {
  filter: FilterId
  params: ScanParams
  /** 输出最长边上限（像素） */
  maxSize: number
}

export type Stage = 'warp' | 'enhance' | 'binarize'

/**
 * 单页处理主流程：透视校正 → 缩放到目标分辨率 → 按滤镜增强。
 * 每个阶段开始前回调 onStage，供 Worker 上报进度。
 */
export function processScan(
  src: RgbImage,
  quad: Quad | null,
  opts: ProcessOptions,
  onStage?: (stage: Stage) => void,
): RgbImage {
  let img = src
  if (quad) {
    onStage?.('warp')
    const natural = quadOutputSize(quad)
    const target = fitSize(natural.width, natural.height, opts.maxSize)
    // 直接按大倍率缩小重采样会走样：先以 ≤1.4× 的中间尺寸透视变换，再面积重采样
    const mid = fitSize(natural.width, natural.height, Math.round(opts.maxSize * 1.4))
    const warped = warpPerspective(src, quad, mid.width, mid.height)
    img =
      mid.width === target.width && mid.height === target.height
        ? warped
        : {
            width: target.width,
            height: target.height,
            data: resizeRgba(warped.data, mid.width, mid.height, target.width, target.height),
          }
  } else if (Math.max(src.width, src.height) > opts.maxSize) {
    const target = fitSize(src.width, src.height, opts.maxSize)
    img = {
      width: target.width,
      height: target.height,
      data: resizeRgba(src.data, src.width, src.height, target.width, target.height),
    }
  }

  if (opts.filter === 'original') return img

  onStage?.('enhance')
  const ep = toEnhanceParams(opts.filter, opts.params)
  if (opts.filter === 'bw') {
    const flat = enhanceDocument(img, ep)
    const gray = toGray(flat)
    onStage?.('binarize')
    const { window, k } = binarizeParams(opts.params, flat.width)
    const bin = sauvola(gray, flat.width, flat.height, window, k)
    despeckle(bin, flat.width, flat.height, Math.max(8, Math.round(flat.width / 160)))
    const out = createRgb(flat.width, flat.height)
    for (let i = 0, j = 0; i < bin.length; i++, j += 4) {
      const v = bin[i]!
      out.data[j] = v
      out.data[j + 1] = v
      out.data[j + 2] = v
      out.data[j + 3] = 255
    }
    return out
  }

  const enhanced = enhanceDocument(img, ep)
  if (opts.filter !== 'gray') return enhanced
  const gray = toGray(enhanced)
  const out = createRgb(enhanced.width, enhanced.height)
  for (let i = 0, j = 0; i < gray.length; i++, j += 4) {
    const v = gray[i]!
    out.data[j] = v
    out.data[j + 1] = v
    out.data[j + 2] = v
    out.data[j + 3] = 255
  }
  return out
}
