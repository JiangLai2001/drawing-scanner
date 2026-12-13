/// <reference lib="webworker" />
import { exportPdf, type PdfPageInput } from '@/lib/pdf'
import { FILTERS, type FilterId } from '@/lib/scan/filters'
import { processScan, type Stage } from '@/lib/scan/pipeline'
import { detectModel, isModelReady, warmupModel } from '@/lib/scan/detect-model'
import { detectClassic } from '@/lib/scan/detect-classic'
import { detectLiveFallback } from '@/lib/scan/detect-live'
import { fitSize, resizeRgba } from '@/lib/scan/resize'
import type { Quad, RgbImage } from '@/lib/scan/types'
import type { WorkerRequest, WorkerResponse } from '@/lib/worker-protocol'

/** 解码后的原图最长边上限：再大对 3000px 输出没有可见收益，却成倍占用内存 */
const MAX_SOURCE_SIDE = 4000

type Source = RgbImage

const sources = new Map<string, Source>()

const post = (msg: WorkerResponse) => self.postMessage(msg)

function decode(bitmap: ImageBitmap, rotation: number, maxSide = MAX_SOURCE_SIDE): RgbImage {
  const swap = rotation % 180 !== 0
  const w = swap ? bitmap.height : bitmap.width
  const h = swap ? bitmap.width : bitmap.height
  const canvas = new OffscreenCanvas(w, h)
  const ctx = canvas.getContext('2d', { willReadFrequently: true })
  if (!ctx) throw new Error('当前浏览器不支持 OffscreenCanvas')
  ctx.translate(w / 2, h / 2)
  ctx.rotate((rotation * Math.PI) / 180)
  ctx.drawImage(bitmap, -bitmap.width / 2, -bitmap.height / 2)
  bitmap.close()
  const img: RgbImage = { width: w, height: h, data: ctx.getImageData(0, 0, w, h).data }
  if (Math.max(w, h) > maxSide) {
    const size = fitSize(w, h, maxSide)
    return {
      width: size.width,
      height: size.height,
      data: resizeRgba(img.data, w, h, size.width, size.height),
    }
  }
  return img
}

function encode(img: RgbImage, type: 'image/png' | 'image/jpeg', quality?: number): Promise<Blob> {
  const canvas = new OffscreenCanvas(img.width, img.height)
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('当前浏览器不支持 OffscreenCanvas')
  ctx.putImageData(new ImageData(new Uint8ClampedArray(img.data), img.width, img.height), 0, 0)
  return canvas.convertToBlob({ type, quality })
}

function progress(id: number, stage: string, progressVal: number) {
  post({ id, type: 'progress', stage, progress: progressVal })
}

const STAGE_PROGRESS: Record<Stage, number> = { warp: 0.15, enhance: 0.45, binarize: 0.75 }

/**
 * 纸张检测：优先使用端侧模型（DocAligner 四角热力图），模型不可用或置信度不足时
 * 回退到多线索检测。返回原图坐标系的四角；都失败时返回 null。
 */
async function detect(src: RgbImage, onModelProgress?: (p: number) => void): Promise<Quad | null> {
  const model = await detectModel(src, onModelProgress)
  if (model) return model
  return detectLiveFallback(src) ?? detectClassic(src)
}

async function handle(req: WorkerRequest): Promise<void> {
  switch (req.type) {
    case 'release': {
      sources.delete(req.sourceId)
      return
    }
    case 'warmup': {
      const ready = await warmupModel()
      post({ id: req.id, type: 'done', kind: 'warmup', ready })
      return
    }
    case 'live-detect': {
      const img = decode(req.bitmap, 0, 384)
      let quad: Quad | null = null
      let byModel = false
      if (isModelReady()) {
        quad = await detectModel(img)
        if (quad) byModel = true
      }
      if (!quad) {
        quad = detectLiveFallback(img)
      }
      const normQuad = quad
        ? (quad.map((p) => ({
            x: p.x / Math.max(1, img.width),
            y: p.y / Math.max(1, img.height),
          })) as Quad)
        : null
      post({ id: req.id, type: 'done', kind: 'live-detect', normQuad, byModel })
      return
    }
    case 'analyze': {
      const img = decode(req.bitmap, req.rotation)
      sources.set(req.sourceId, img)
      progress(req.id, 'detect', 0.05)
      let quad: Quad | null = null
      if (req.detect) {
        try {
          quad = await detect(img, (p) => progress(req.id, 'detect', 0.05 + p * 0.75))
        } catch {
          quad = detectLiveFallback(img) ?? detectClassic(img)
        }
      }
      let preview: Blob | null = null
      let previewWidth = 0
      let previewHeight = 0
      if (req.previewSize > 0) {
        const size = fitSize(img.width, img.height, req.previewSize)
        const small: RgbImage = {
          width: size.width,
          height: size.height,
          data: resizeRgba(img.data, img.width, img.height, size.width, size.height),
        }
        preview = await encode(small, 'image/jpeg', 0.9)
        previewWidth = size.width
        previewHeight = size.height
      }
      post({
        id: req.id,
        type: 'done',
        kind: 'analyze',
        width: img.width,
        height: img.height,
        quad,
        preview,
        previewWidth,
        previewHeight,
      })
      return
    }
    case 'detect': {
      const src = sources.get(req.sourceId)
      if (!src) throw new Error('原图已释放，请重新打开')
      let quad: Quad | null = null
      try {
        quad = await detect(src)
      } catch {
        quad = detectLiveFallback(src) ?? detectClassic(src)
      }
      post({ id: req.id, type: 'done', kind: 'detect', quad })
      return
    }
    case 'thumbs': {
      const src = sources.get(req.sourceId)
      if (!src) throw new Error('原图已释放，请重新打开')
      const thumbMax = req.maxSize ?? 180
      // 先一次性把透视拉正缩到小图，再在其上快速生成 6 个滤镜缩略卡（总耗时 <30ms）
      const warpedSmall = processScan(src, req.quad, {
        filter: 'original',
        params: { enhance: 0, deshadow: 0, sharpen: 0 },
        maxSize: thumbMax,
      })
      const entries = await Promise.all(
        FILTERS.map(async (f) => {
          const out =
            f.id === 'original'
              ? warpedSmall
              : processScan(warpedSmall, null, {
                  filter: f.id,
                  params: f.defaults,
                  maxSize: thumbMax,
                })
          const blob = await encode(out, 'image/jpeg', 0.82)
          return [f.id, blob] as const
        }),
      )
      const thumbs = Object.fromEntries(entries) as Record<FilterId, Blob>
      post({ id: req.id, type: 'done', kind: 'thumbs', thumbs })
      return
    }
    case 'preview':
    case 'render': {
      const src = sources.get(req.sourceId)
      if (!src) throw new Error('原图已释放，请重新打开')
      progress(req.id, 'warp', STAGE_PROGRESS.warp)
      const out = processScan(
        src,
        req.quad,
        { filter: req.filter, params: req.params, maxSize: req.maxSize },
        (stage) => progress(req.id, stage, STAGE_PROGRESS[stage]),
      )
      if (req.type === 'preview') {
        const blob = await encode(out, 'image/jpeg', 0.88)
        post({
          id: req.id,
          type: 'done',
          kind: 'preview',
          blob,
          width: out.width,
          height: out.height,
        })
        return
      }
      progress(req.id, 'encode', 0.9)
      const rawImg = processScan(src, req.quad, {
        filter: 'original',
        params: { enhance: 0, deshadow: 0, sharpen: 0 },
        maxSize: Math.min(req.maxSize, 1400),
      })
      const [blob, thumb, rawPreview] = await Promise.all([
        encode(out, 'image/jpeg', 0.92),
        encode(scaledThumb(out), 'image/jpeg', 0.85),
        encode(rawImg, 'image/jpeg', 0.86),
      ])
      post({
        id: req.id,
        type: 'done',
        kind: 'render',
        blob,
        thumb,
        rawPreview,
        width: out.width,
        height: out.height,
      })
      return
    }
    case 'pdf': {
      const inputs: PdfPageInput[] = []
      for (let i = 0; i < req.pages.length; i++) {
        const page = req.pages[i]!
        if (req.format === 'jpeg' && page.blob.type !== 'image/jpeg') {
          const bitmap = await createImageBitmap(page.blob)
          const canvas = new OffscreenCanvas(bitmap.width, bitmap.height)
          const ctx = canvas.getContext('2d')
          if (!ctx) throw new Error('当前浏览器不支持 OffscreenCanvas')
          ctx.drawImage(bitmap, 0, 0)
          bitmap.close()
          const jpg = await canvas.convertToBlob({ type: 'image/jpeg', quality: req.jpegQuality })
          inputs.push({
            bytes: new Uint8Array(await jpg.arrayBuffer()),
            mime: 'image/jpeg',
            width: page.width,
            height: page.height,
          })
        } else if (page.blob.type === 'image/jpeg') {
          inputs.push({
            bytes: new Uint8Array(await page.blob.arrayBuffer()),
            mime: 'image/jpeg',
            width: page.width,
            height: page.height,
          })
        } else {
          inputs.push({
            bytes: new Uint8Array(await page.blob.arrayBuffer()),
            mime: 'image/png',
            width: page.width,
            height: page.height,
          })
        }
        progress(req.id, 'pdf', (i + 1) / (req.pages.length + 1))
      }
      const bytes = await exportPdf(inputs, req.options, (done, total) => {
        progress(req.id, 'pdf', (req.pages.length + done / total) / (req.pages.length + 1))
      })
      post({
        id: req.id,
        type: 'done',
        kind: 'pdf',
        blob: new Blob([bytes as BlobPart], { type: 'application/pdf' }),
      })
      return
    }
  }
}

function scaledThumb(img: RgbImage): RgbImage {
  const size = fitSize(img.width, img.height, 320)
  return {
    width: size.width,
    height: size.height,
    data: resizeRgba(img.data, img.width, img.height, size.width, size.height),
  }
}

self.onmessage = (event: MessageEvent<WorkerRequest>) => {
  const req = event.data
  if (req.type === 'release') {
    void handle(req)
    return
  }
  handle(req).catch((err: unknown) => {
    post({ id: req.id, type: 'error', message: err instanceof Error ? err.message : String(err) })
  })
}
