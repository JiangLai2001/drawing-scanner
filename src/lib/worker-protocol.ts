import type { PdfOptions } from '@/lib/pdf'
import type { FilterId, ScanParams } from '@/lib/scan/filters'
import type { Quad } from '@/lib/scan/types'

/** 主线程 → Worker 的请求；带 id 的请求会收到同 id 的 done / error 回包 */
export type WorkerRequest =
  | { id: number; type: 'warmup' }
  | {
      id: number
      type: 'live-detect'
      bitmap: ImageBitmap
    }
  | {
      id: number
      type: 'analyze'
      sourceId: string
      bitmap: ImageBitmap
      rotation: number
      /** 是否顺带做边缘检测 */
      detect: boolean
      /** 返回给裁边画布用的缩略图最长边，0 = 不生成 */
      previewSize: number
    }
  | { id: number; type: 'detect'; sourceId: string }
  | {
      id: number
      type: 'preview'
      sourceId: string
      quad: Quad | null
      filter: FilterId
      params: ScanParams
      maxSize: number
    }
  | {
      id: number
      type: 'thumbs'
      sourceId: string
      quad: Quad | null
      maxSize?: number
    }
  | {
      id: number
      type: 'render'
      sourceId: string
      quad: Quad | null
      filter: FilterId
      params: ScanParams
      maxSize: number
    }
  | {
      id: number
      type: 'pdf'
      pages: { blob: Blob; width: number; height: number }[]
      options: PdfOptions
      format: 'jpeg' | 'png'
      jpegQuality: number
    }
  | { type: 'release'; sourceId: string }

export interface PdfPageBlob {
  blob: Blob
  width: number
  height: number
}

export type WorkerResponse =
  | { id: number; type: 'done'; kind: 'warmup'; ready: boolean }
  | {
      id: number
      type: 'done'
      kind: 'live-detect'
      /** 归一化到 0..1 的四角坐标（左上、右上、右下、左下） */
      normQuad: Quad | null
      byModel: boolean
    }
  | {
      id: number
      type: 'done'
      kind: 'analyze'
      width: number
      height: number
      quad: Quad | null
      preview: Blob | null
      previewWidth: number
      previewHeight: number
    }
  | { id: number; type: 'done'; kind: 'detect'; quad: Quad | null }
  | {
      id: number
      type: 'done'
      kind: 'preview'
      blob: Blob
      width: number
      height: number
    }
  | {
      id: number
      type: 'done'
      kind: 'thumbs'
      thumbs: Record<FilterId, Blob>
    }
  | {
      id: number
      type: 'done'
      kind: 'render'
      blob: Blob
      thumb: Blob
      rawPreview: Blob
      width: number
      height: number
    }
  | { id: number; type: 'done'; kind: 'pdf'; blob: Blob }
  | { id: number; type: 'progress'; stage: string; progress: number }
  | { id: number; type: 'error'; message: string }
