import { PDFDocument } from 'pdf-lib'

export type PageSizeId = 'auto' | 'a4' | 'a3' | 'a5' | 'letter' | 'legal'
export type Orientation = 'auto' | 'portrait' | 'landscape'

/** 纸张尺寸（pt，1 pt = 1/72 inch） */
export const PAGE_SIZES: Record<Exclude<PageSizeId, 'auto'>, { width: number; height: number }> = {
  a4: { width: 595.28, height: 841.89 },
  a3: { width: 841.89, height: 1190.55 },
  a5: { width: 419.53, height: 595.28 },
  letter: { width: 612, height: 792 },
  legal: { width: 612, height: 1008 },
}

export const PAGE_SIZE_OPTIONS: { id: PageSizeId; label: string }[] = [
  { id: 'auto', label: '跟随图片' },
  { id: 'a4', label: 'A4' },
  { id: 'a5', label: 'A5' },
  { id: 'a3', label: 'A3' },
  { id: 'letter', label: 'Letter' },
  { id: 'legal', label: 'Legal' },
]

export const ORIENTATION_OPTIONS: { id: Orientation; label: string }[] = [
  { id: 'auto', label: '自动' },
  { id: 'portrait', label: '纵向' },
  { id: 'landscape', label: '横向' },
]

export const MARGIN_OPTIONS: { id: string; label: string; value: number }[] = [
  { id: 'none', label: '无', value: 0 },
  { id: 'small', label: '窄', value: 12 },
  { id: 'normal', label: '标准', value: 24 },
  { id: 'big', label: '宽', value: 48 },
]

/** “跟随图片”时把像素映射为物理尺寸所用的 DPI */
export const AUTO_DPI = 150

export interface PdfOptions {
  pageSize: PageSizeId
  orientation: Orientation
  /** 页边距（pt） */
  margin: number
  title: string
}

export interface PdfPageInput {
  bytes: Uint8Array
  mime: 'image/jpeg' | 'image/png'
  width: number
  height: number
}

/** 把若干已编码的页面图片合成一个 PDF；每页按纸张等比居中放置 */
export async function exportPdf(
  pages: PdfPageInput[],
  opts: PdfOptions,
  onProgress?: (done: number, total: number) => void,
): Promise<Uint8Array> {
  const doc = await PDFDocument.create()
  doc.setTitle(opts.title)
  doc.setProducer('Open CamScanner (OCS)')
  doc.setCreator('OCS')
  doc.setCreationDate(new Date())
  for (let i = 0; i < pages.length; i++) {
    const page = pages[i]!
    const img =
      page.mime === 'image/jpeg' ? await doc.embedJpg(page.bytes) : await doc.embedPng(page.bytes)
    let pw: number
    let ph: number
    if (opts.pageSize === 'auto') {
      const s = 72 / AUTO_DPI
      pw = page.width * s
      ph = page.height * s
    } else {
      pw = PAGE_SIZES[opts.pageSize].width
      ph = PAGE_SIZES[opts.pageSize].height
    }
    const landscape = page.width > page.height
    const wantLandscape =
      opts.orientation === 'landscape' || (opts.orientation === 'auto' && landscape)
    if (wantLandscape && pw < ph) [pw, ph] = [ph, pw]
    else if (!wantLandscape && pw > ph) [pw, ph] = [ph, pw]
    const p = doc.addPage([pw, ph])
    const availW = Math.max(1, pw - 2 * opts.margin)
    const availH = Math.max(1, ph - 2 * opts.margin)
    const scale = Math.min(availW / page.width, availH / page.height)
    const w = page.width * scale
    const h = page.height * scale
    p.drawImage(img, { x: (pw - w) / 2, y: (ph - h) / 2, width: w, height: h })
    onProgress?.(i + 1, pages.length)
  }
  return doc.save()
}
