import { describe, expect, it } from 'vitest'
import { encodePng } from './helpers/png'
import { makeDocumentScene } from './helpers/scene'
import { detectDocument } from '@/lib/scan/detect'
import { detectLiveFallback } from '@/lib/scan/detect-live'
import { warpPerspective, quadOutputSize } from '@/lib/scan/homography'
import { processScan } from '@/lib/scan/pipeline'
import { FILTERS, getFilter } from '@/lib/scan/filters'
import { exportPdf } from '@/lib/pdf'
import { PDFDocument } from 'pdf-lib'

const scene = makeDocumentScene()

function stats(
  img: { width: number; height: number; data: Uint8ClampedArray },
  region: { x0: number; y0: number; x1: number; y1: number },
) {
  let sum = 0
  let sum2 = 0
  let n = 0
  let dark = 0
  for (let y = region.y0; y < region.y1; y++) {
    for (let x = region.x0; x < region.x1; x++) {
      const i = (y * img.width + x) * 4
      const l = 0.299 * img.data[i]! + 0.587 * img.data[i + 1]! + 0.114 * img.data[i + 2]!
      sum += l
      sum2 += l * l
      n++
      if (l < 80) dark++
    }
  }
  const mean = sum / n
  return { mean, std: Math.sqrt(Math.max(0, sum2 / n - mean * mean)), darkRatio: dark / n }
}

describe('文档边缘检测', () => {
  it('检出四角与真实四角误差小于图面 5%', () => {
    const quad = detectDocument(scene.image)
    expect(quad).not.toBeNull()
    let maxErr = 0
    for (let i = 0; i < 4; i++) {
      maxErr = Math.max(
        maxErr,
        Math.hypot(quad![i]!.x - scene.quad[i]!.x, quad![i]!.y - scene.quad[i]!.y),
      )
    }
    expect(maxErr).toBeLessThan(0.05 * 1200)
  })

  it('无文档的平滑渐变图返回 null（不误切画面）', () => {
    const w = 240
    const h = 160
    const data = new Uint8ClampedArray(w * h * 4)
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const i = (y * w + x) * 4
        const v = 40 + (x / w) * 80 + (y / h) * 40
        data[i] = v
        data[i + 1] = v * 0.8
        data[i + 2] = v * 0.6
        data[i + 3] = 255
      }
    }
    expect(detectDocument({ width: w, height: h, data })).toBeNull()
  })

  it('实时取景快速回退检测在复杂场景下准确锁定四角', () => {
    const quad = detectLiveFallback(scene.image)
    expect(quad).not.toBeNull()
    let maxErr = 0
    for (let i = 0; i < 4; i++) {
      maxErr = Math.max(
        maxErr,
        Math.hypot(quad![i]!.x - scene.quad[i]!.x, quad![i]!.y - scene.quad[i]!.y),
      )
    }
    expect(maxErr).toBeLessThan(0.06 * 1200)
  })
})

describe('透视校正', () => {
  it('输出尺寸与纸张纵横比一致，且纸张区域变亮、文字保留', () => {
    const size = quadOutputSize(scene.quad)
    expect(size.width / size.height).toBeCloseTo(scene.paper.width / scene.paper.height, 1)
    const out = warpPerspective(scene.image, scene.quad, size.width, size.height)
    const top = stats(out, { x0: 10, y0: 5, x1: size.width - 10, y1: 20 })
    expect(top.mean).toBeGreaterThan(180)
    const body = stats(out, { x0: 60, y0: 100, x1: size.width - 60, y1: 360 })
    expect(body.darkRatio).toBeGreaterThan(0.15)
  })
})

describe('智能高清增强', () => {
  const magic = processScan(scene.image, scene.quad, {
    filter: 'magic',
    params: getFilter('magic').defaults,
    maxSize: 1200,
  })
  const raw = processScan(scene.image, scene.quad, {
    filter: 'original',
    params: getFilter('original').defaults,
    maxSize: 1200,
  })

  it('纸张变白、阴影被抹平、文字保留', () => {
    const w = magic.width
    const h = magic.height
    const top = stats(magic, { x0: 10, y0: 4, x1: w - 10, y1: 14 })
    const bottom = stats(magic, { x0: 10, y0: h - 14, x1: w - 10, y1: h - 4 })
    const rawBottom = stats(raw, { x0: 10, y0: h - 14, x1: w - 10, y1: h - 4 })
    expect(top.mean).toBeGreaterThan(235)
    expect(bottom.mean).toBeGreaterThan(225)
    expect(Math.abs(top.mean - bottom.mean)).toBeLessThan(15)
    expect(rawBottom.mean).toBeLessThan(170)
    const body = stats(magic, { x0: 60, y0: 100, x1: w - 60, y1: 360 })
    expect(body.darkRatio).toBeGreaterThan(0.15)
  })

  it('其余滤镜都能跑通且输出合理', () => {
    for (const f of FILTERS) {
      if (f.id === 'original' || f.id === 'magic') continue
      const out = processScan(scene.image, scene.quad, {
        filter: f.id,
        params: f.defaults,
        maxSize: 1200,
      })
      expect(out.width).toBeLessThanOrEqual(1200)
      expect(out.height).toBeLessThanOrEqual(1200)
      if (f.id === 'bw') {
        const vals = new Set<number>()
        for (let i = 0; i < out.data.length; i += 4) vals.add(out.data[i]!)
        expect([...vals].every((v) => v === 0 || v === 255)).toBe(true)
        const body = stats(out, { x0: 60, y0: 100, x1: out.width - 60, y1: 360 })
        expect(body.darkRatio).toBeGreaterThan(0.1)
        expect(body.darkRatio).toBeLessThan(0.5)
      }
    }
  })
})

describe('导出 PDF', () => {
  const png = encodePng({
    width: 4,
    height: 2,
    data: new Uint8ClampedArray([
      255, 0, 0, 255, 0, 255, 0, 255, 0, 0, 255, 255, 0, 0, 0, 255, 255, 255, 255, 255, 0, 0, 0,
      255, 128, 128, 128, 255, 10, 200, 30, 255,
    ]),
  })
  const bytes = new Uint8Array(png)

  it('生成合法多页 PDF，A4 纵向', async () => {
    const out = await exportPdf(
      [
        { bytes, mime: 'image/png', width: 1000, height: 1400 },
        { bytes, mime: 'image/png', width: 1400, height: 1000 },
      ],
      { pageSize: 'a4', orientation: 'portrait', margin: 24, title: '测试' },
    )
    const doc = await PDFDocument.load(out)
    expect(doc.getPageCount()).toBe(2)
    const p0 = doc.getPage(0).getSize()
    expect(p0.width).toBeCloseTo(595.28, 1)
    expect(p0.height).toBeCloseTo(841.89, 1)
    const p1 = doc.getPage(1).getSize()
    expect(p1.width).toBeLessThan(p1.height)
  })

  it('自动方向时横向图片得到横向页', async () => {
    const out = await exportPdf([{ bytes, mime: 'image/png', width: 1400, height: 1000 }], {
      pageSize: 'a4',
      orientation: 'auto',
      margin: 0,
      title: 't',
    })
    const doc = await PDFDocument.load(out)
    const size = doc.getPage(0).getSize()
    expect(size.width).toBeGreaterThan(size.height)
  })
})
