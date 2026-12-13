import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'
import { useScanWorker, type ProgressHandler } from './useScanWorker'
import { useToast } from '@/components/Toaster'
import type { CapturedShot } from '@/components/LiveCamera'
import { getFilter, type FilterId, type ScanParams } from '@/lib/scan/filters'
import type { Quad } from '@/lib/scan/types'
import type { PdfOptions } from '@/lib/pdf'
import { uid } from '@/lib/id'
import { downloadBlob, sanitizeFilename } from '@/lib/download'

/** 输出分辨率选项（最长边像素） */
export const RENDER_SIZES = [
  { value: 1400, label: '快速 · 1400px' },
  { value: 2200, label: '标准 · 2200px' },
  { value: 3000, label: '高清 · 3000px' },
] as const

const PREVIEW_SIZE = 1000
const CANVAS_PREVIEW_SIZE = 1600
const DEFAULT_FILTER: FilterId = 'magic'

export type PageStatus = 'queued' | 'processing' | 'ready' | 'error'

export interface PageItem {
  id: string
  name: string
  /** 拍摄或导入的原图 */
  source: Blob
  srcWidth: number
  srcHeight: number
  /** 增强后的主图 */
  master: Blob | null
  /** 未增强但已透视拉正的对比图（用于图2显影与图3按住对比） */
  rawPreview: Blob | null
  thumb: Blob | null
  /** 6 种滤镜的实时小缩略图（用于图3底部滤镜卡片条） */
  filterThumbs?: Record<FilterId, Blob>
  width: number
  height: number
  quad: Quad | null
  /** 实时取景已锁定的归一化四角（作为高清精检的兜底） */
  hintNormQuad?: Quad | null
  filter: FilterId
  params: ScanParams
  rotation: number
  status: PageStatus
  progress: number
  error?: string
}

export interface EditorState {
  pageId: string
  sourceId: string
  source: Blob
  rotation: number
  srcWidth: number
  srcHeight: number
  preview: Blob
  previewWidth: number
  previewHeight: number
  quad: Quad | null
  filter: FilterId
  params: ScanParams
  result: Blob | null
  resultWidth: number
  resultHeight: number
  processing: boolean
  loading: boolean
  saving: boolean
}

export interface ExportState {
  stage: string
  progress: number
}

export interface ExportResult {
  blob: Blob
  filename: string
  pageCount: number
}

export interface Settings {
  renderSize: number
}

function defaultDocTitle(): string {
  const d = new Date()
  const pad = (n: number) => String(n).padStart(2, '0')
  return `扫描全能_${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}.${pad(d.getMinutes())}`
}

function loadSettings(): Settings {
  try {
    const raw = localStorage.getItem('ocs:settings')
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<Settings>
      if (RENDER_SIZES.some((s) => s.value === parsed.renderSize)) {
        return { renderSize: parsed.renderSize! }
      }
    }
  } catch {
    /* 忽略损坏的设置 */
  }
  return { renderSize: 2200 }
}

function rotateQuad90(quad: Quad, oldW: number, oldH: number, delta: 90 | -90): Quad {
  const clampX = (v: number) => Math.min(oldH - 1, Math.max(0, v))
  const clampY = (v: number) => Math.min(oldW - 1, Math.max(0, v))
  if (delta === -90) {
    const mapPt = (p: { x: number; y: number }) => ({
      x: clampX(p.y),
      y: clampY(oldW - 1 - p.x),
    })
    return [mapPt(quad[1]), mapPt(quad[2]), mapPt(quad[3]), mapPt(quad[0])]
  }
  const mapPt = (p: { x: number; y: number }) => ({
    x: clampX(oldH - 1 - p.y),
    y: clampY(p.x),
  })
  return [mapPt(quad[3]), mapPt(quad[0]), mapPt(quad[1]), mapPt(quad[2])]
}

export interface Scanner {
  pages: PageItem[]
  selectedId: string | null
  setSelectedId: (id: string | null) => void
  docName: string
  setDocName: (name: string) => void
  editor: EditorState | null
  exportState: ExportState | null
  settings: Settings
  setSettings: (patch: Partial<Settings>) => void
  readyCount: number
  warmupModel: () => void
  detectLiveFrame: (bitmap: ImageBitmap) => Promise<{ normQuad: Quad | null; byModel: boolean }>
  captureShot: (shot: CapturedShot, replacePageId?: string | null) => string
  importFiles: (files: FileList | File[], replacePageId?: string | null) => string | null
  applyPageFilter: (pageId: string, filter: FilterId) => Promise<void>
  applyPageParams: (pageId: string, patch: Partial<ScanParams>) => void
  removePage: (id: string) => void
  movePage: (id: string, direction: -1 | 1) => void
  reorderPages: (activeId: string, overId: string) => void
  exportImage: (page: PageItem) => void
  retryPage: (id: string) => void
  rotatePage: (id: string, delta?: 90 | -90) => Promise<void>
  openEditor: (pageId: string) => Promise<void>
  cancelEditor: () => void
  setQuad: (quad: Quad) => void
  setFilter: (filter: FilterId) => void
  setParams: (patch: Partial<ScanParams>) => void
  redetect: () => Promise<void>
  setFullQuad: () => void
  rotate: (delta: 90 | -90 | 180) => Promise<void>
  saveEditor: () => Promise<void>
  exportPagesPdf: (
    options: PdfOptions,
    format: 'jpeg' | 'png',
    jpegQuality: number,
  ) => Promise<boolean>
  quickExportA4Pdf: () => Promise<ExportResult | null>
  redownloadExport: (res: ExportResult) => void
  resetAll: () => void
}

export function useScanner(): Scanner {
  const { request, release } = useScanWorker()
  const toast = useToast()

  const [pages, setPages] = useState<PageItem[]>([])
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [editor, setEditor] = useState<EditorState | null>(null)
  const [docName, setDocName] = useState(defaultDocTitle)
  const [exportState, setExportState] = useState<ExportState | null>(null)
  const [settings, setSettingsState] = useState<Settings>(loadSettings)

  const pagesRef = useRef(pages)
  const editorRef = useRef(editor)
  const docNameRef = useRef(docName)
  const queueRef = useRef<string[]>([])
  const pumpingRef = useRef(false)
  const previewTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const paramTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const previewSeq = useRef(0)
  const pageRenderSeq = useRef(0)
  const mountedRef = useRef(true)

  useEffect(() => {
    pagesRef.current = pages
  }, [pages])
  useEffect(() => {
    editorRef.current = editor
  }, [editor])
  useEffect(() => {
    docNameRef.current = docName
  }, [docName])
  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
      if (previewTimer.current) clearTimeout(previewTimer.current)
      if (paramTimer.current) clearTimeout(paramTimer.current)
    }
  }, [])

  const setSettings = useCallback((patch: Partial<Settings>) => {
    setSettingsState((prev) => {
      const next = { ...prev, ...patch }
      try {
        localStorage.setItem('ocs:settings', JSON.stringify(next))
      } catch {
        /* 隐私模式下忽略 */
      }
      return next
    })
  }, [])

  const updatePage = useCallback((id: string, patch: Partial<PageItem>) => {
    if (!mountedRef.current) return
    pagesRef.current = pagesRef.current.map((p) => (p.id === id ? { ...p, ...patch } : p))
    setPages((list) => list.map((p) => (p.id === id ? { ...p, ...patch } : p)))
  }, [])

  const patchEditor = useCallback((patch: Partial<EditorState>) => {
    if (!mountedRef.current) return
    setEditor((e) => (e ? { ...e, ...patch } : e))
  }, [])

  // ---------- 实时取景接口 ----------

  const warmupModel = useCallback(() => {
    void request({ type: 'warmup' }).catch(() => {
      /* 模型预热失败时自动走经典检测回退 */
    })
  }, [request])

  const detectLiveFrame = useCallback(
    async (bitmap: ImageBitmap) => {
      const res = await request({ type: 'live-detect', bitmap })
      return { normQuad: res.normQuad, byModel: res.byModel }
    },
    [request],
  )

  // ---------- 自动裁边 + 拉正 + 智能高清增强队列 ----------

  const autoScan = useCallback(
    async (pageId: string) => {
      const page = pagesRef.current.find((p) => p.id === pageId)
      if (!page) return
      updatePage(pageId, { status: 'processing', progress: 0.04, error: undefined })
      const sourceId = uid('src-')
      const onProgress: ProgressHandler = (_stage, progress) => updatePage(pageId, { progress })
      try {
        const bitmap = await createImageBitmap(page.source)
        const analyzed = await request(
          {
            type: 'analyze',
            sourceId,
            bitmap,
            rotation: page.rotation,
            detect: true,
            previewSize: 0,
          },
          onProgress,
        )

        const fallbackQuad = page.hintNormQuad
          ? (page.hintNormQuad.map((pt) => ({
              x: pt.x * analyzed.width,
              y: pt.y * analyzed.height,
            })) as Quad)
          : null
        const quad = analyzed.quad ?? fallbackQuad

        // 先极速生成一张未增强的拉正预览，供图2激光扫描动画立即展示挺括纸面
        const fastRaw = await request({
          type: 'preview',
          sourceId,
          quad,
          filter: 'original',
          params: { enhance: 0, deshadow: 0, sharpen: 0 },
          maxSize: 1100,
        })
        updatePage(pageId, {
          srcWidth: analyzed.width,
          srcHeight: analyzed.height,
          quad,
          rawPreview: fastRaw.blob,
          width: fastRaw.width,
          height: fastRaw.height,
        })

        // 并行执行高清智能增强 + 6 种滤镜缩略卡生成
        const [rendered, thumbsRes] = await Promise.all([
          request(
            {
              type: 'render',
              sourceId,
              quad,
              filter: page.filter,
              params: page.params,
              maxSize: settings.renderSize,
            },
            onProgress,
          ),
          request({
            type: 'thumbs',
            sourceId,
            quad,
            maxSize: 170,
          }),
        ])

        updatePage(pageId, {
          status: 'ready',
          progress: 1,
          srcWidth: analyzed.width,
          srcHeight: analyzed.height,
          master: rendered.blob,
          rawPreview: rendered.rawPreview,
          thumb: rendered.thumb,
          filterThumbs: thumbsRes.thumbs,
          width: rendered.width,
          height: rendered.height,
          quad,
        })
      } catch (err) {
        updatePage(pageId, {
          status: 'error',
          error: err instanceof Error ? err.message : String(err),
        })
        toast(err instanceof Error ? err.message : '扫描处理失败', 'destructive')
      } finally {
        release(sourceId)
      }
    },
    [release, request, settings.renderSize, toast, updatePage],
  )

  const pump = useCallback(async () => {
    if (pumpingRef.current) return
    pumpingRef.current = true
    try {
      while (queueRef.current.length > 0 && mountedRef.current) {
        const next = queueRef.current.shift()!
        await autoScan(next)
      }
    } finally {
      pumpingRef.current = false
    }
  }, [autoScan])

  const captureShot = useCallback(
    (shot: CapturedShot, replacePageId?: string | null): string => {
      if (replacePageId && pagesRef.current.some((p) => p.id === replacePageId)) {
        updatePage(replacePageId, {
          source: shot.blob,
          srcWidth: shot.width,
          srcHeight: shot.height,
          master: null,
          rawPreview: null,
          thumb: null,
          filterThumbs: undefined,
          quad: null,
          hintNormQuad: shot.normQuad,
          rotation: 0,
          status: 'queued',
          progress: 0,
          error: undefined,
        })
        setSelectedId(replacePageId)
        queueRef.current.push(replacePageId)
        void pump()
        return replacePageId
      }

      const id = uid('page-')
      const item: PageItem = {
        id,
        name: `第 ${pagesRef.current.length + 1} 页`,
        source: shot.blob,
        srcWidth: shot.width,
        srcHeight: shot.height,
        master: null,
        rawPreview: null,
        thumb: null,
        width: 0,
        height: 0,
        quad: null,
        hintNormQuad: shot.normQuad,
        filter: DEFAULT_FILTER,
        params: getFilter(DEFAULT_FILTER).defaults,
        rotation: 0,
        status: 'queued',
        progress: 0,
      }
      pagesRef.current = [...pagesRef.current, item]
      setPages((list) => [...list, item])
      setSelectedId(id)
      queueRef.current.push(id)
      void pump()
      return id
    },
    [pump, updatePage],
  )

  const importFiles = useCallback(
    (files: FileList | File[], replacePageId?: string | null): string | null => {
      const list = Array.from(files)
      const validFiles: File[] = []
      for (const file of list) {
        const looksLikeImage =
          file.type.startsWith('image/') ||
          /\.(jpe?g|png|webp|gif|bmp|avif|heic|heif|tiff?)$/i.test(file.name)
        if (!looksLikeImage) {
          toast(`已跳过非图片文件：${file.name}`, 'destructive')
          continue
        }
        validFiles.push(file)
      }
      if (validFiles.length === 0) return null

      if (
        replacePageId &&
        validFiles.length === 1 &&
        pagesRef.current.some((p) => p.id === replacePageId)
      ) {
        const f = validFiles[0]!
        updatePage(replacePageId, {
          name: f.name.replace(/\.[^.]+$/, '') || '扫描页',
          source: f,
          srcWidth: 0,
          srcHeight: 0,
          master: null,
          rawPreview: null,
          thumb: null,
          filterThumbs: undefined,
          quad: null,
          hintNormQuad: null,
          rotation: 0,
          status: 'queued',
          progress: 0,
          error: undefined,
        })
        setSelectedId(replacePageId)
        queueRef.current.push(replacePageId)
        void pump()
        return replacePageId
      }

      const accepted: PageItem[] = validFiles.map((file, idx) => ({
        id: uid('page-'),
        name: file.name.replace(/\.[^.]+$/, '') || `第 ${pagesRef.current.length + idx + 1} 页`,
        source: file,
        srcWidth: 0,
        srcHeight: 0,
        master: null,
        rawPreview: null,
        thumb: null,
        width: 0,
        height: 0,
        quad: null,
        hintNormQuad: null,
        filter: DEFAULT_FILTER,
        params: getFilter(DEFAULT_FILTER).defaults,
        rotation: 0,
        status: 'queued',
        progress: 0,
      }))

      const firstNew = accepted[0]!.id
      queueRef.current.push(...accepted.map((p) => p.id))
      if (mountedRef.current) {
        pagesRef.current = [...pagesRef.current, ...accepted]
        setPages((list) => [...list, ...accepted])
        setSelectedId(firstNew)
      }
      void pump()
      return firstNew
    },
    [pump, toast, updatePage],
  )

  // ---------- 图3 审阅页即时切换滤镜 / 滑杆 / 左转 ----------

  const rerenderExistingPage = useCallback(
    async (pageId: string, filter: FilterId, params: ScanParams) => {
      const page = pagesRef.current.find((p) => p.id === pageId)
      if (!page) return
      const seq = ++pageRenderSeq.current
      const sourceId = uid('src-')
      updatePage(pageId, { status: 'processing', filter, params })
      try {
        const bitmap = await createImageBitmap(page.source)
        await request({
          type: 'analyze',
          sourceId,
          bitmap,
          rotation: page.rotation,
          detect: false,
          previewSize: 0,
        })
        const rendered = await request({
          type: 'render',
          sourceId,
          quad: page.quad,
          filter,
          params,
          maxSize: settings.renderSize,
        })
        if (pageRenderSeq.current !== seq) return
        updatePage(pageId, {
          status: 'ready',
          progress: 1,
          master: rendered.blob,
          rawPreview: rendered.rawPreview,
          thumb: rendered.thumb,
          width: rendered.width,
          height: rendered.height,
          filter,
          params,
        })
      } catch (err) {
        if (pageRenderSeq.current !== seq) return
        updatePage(pageId, { status: 'ready' })
        toast(err instanceof Error ? err.message : String(err), 'destructive')
      } finally {
        release(sourceId)
      }
    },
    [release, request, settings.renderSize, toast, updatePage],
  )

  const applyPageFilter = useCallback(
    async (pageId: string, filter: FilterId) => {
      const page = pagesRef.current.find((p) => p.id === pageId)
      if (!page || page.filter === filter) return
      const defaults = getFilter(filter).defaults
      await rerenderExistingPage(pageId, filter, defaults)
    },
    [rerenderExistingPage],
  )

  const applyPageParams = useCallback(
    (pageId: string, patch: Partial<ScanParams>) => {
      const page = pagesRef.current.find((p) => p.id === pageId)
      if (!page) return
      const nextParams = { ...page.params, ...patch }
      updatePage(pageId, { params: nextParams })
      if (paramTimer.current) clearTimeout(paramTimer.current)
      paramTimer.current = setTimeout(() => {
        paramTimer.current = null
        void rerenderExistingPage(pageId, page.filter, nextParams)
      }, 200)
    },
    [rerenderExistingPage, updatePage],
  )

  const rotatePage = useCallback(
    async (pageId: string, delta: 90 | -90 = -90) => {
      const page = pagesRef.current.find((p) => p.id === pageId)
      if (!page || page.status !== 'ready') return
      const rotation = (((page.rotation + delta) % 360) + 360) % 360
      const sourceId = uid('src-')
      updatePage(pageId, { status: 'processing', progress: 0 })
      try {
        const bitmap = await createImageBitmap(page.source)
        const needDetect = !page.quad || !page.srcWidth || !page.srcHeight
        const analyzed = await request({
          type: 'analyze',
          sourceId,
          bitmap,
          rotation,
          detect: needDetect,
          previewSize: 0,
        })
        const nextQuad =
          !needDetect && page.quad
            ? rotateQuad90(page.quad, page.srcWidth, page.srcHeight, delta)
            : analyzed.quad

        const [rendered, thumbsRes] = await Promise.all([
          request(
            {
              type: 'render',
              sourceId,
              quad: nextQuad,
              filter: page.filter,
              params: page.params,
              maxSize: settings.renderSize,
            },
            (_stage, progress) => updatePage(pageId, { progress }),
          ),
          request({
            type: 'thumbs',
            sourceId,
            quad: nextQuad,
            maxSize: 170,
          }),
        ])
        updatePage(pageId, {
          status: 'ready',
          progress: 1,
          rotation,
          srcWidth: analyzed.width,
          srcHeight: analyzed.height,
          quad: nextQuad,
          master: rendered.blob,
          rawPreview: rendered.rawPreview,
          thumb: rendered.thumb,
          filterThumbs: thumbsRes.thumbs,
          width: rendered.width,
          height: rendered.height,
        })
      } catch (err) {
        updatePage(pageId, {
          status: 'error',
          error: err instanceof Error ? err.message : String(err),
        })
      } finally {
        release(sourceId)
      }
    },
    [release, request, settings.renderSize, updatePage],
  )

  // ---------- 导出标准 A4 PDF ----------

  const exportPagesPdf = useCallback(
    async (options: PdfOptions, format: 'jpeg' | 'png', jpegQuality: number) => {
      const ready = pagesRef.current.filter((p) => p.status === 'ready' && p.master)
      if (ready.length === 0) {
        toast('还没有可导出的页面', 'destructive')
        return false
      }
      setExportState({ stage: 'pdf', progress: 0 })
      try {
        const res = await request(
          {
            type: 'pdf',
            pages: ready.map((p) => ({ blob: p.master!, width: p.width, height: p.height })),
            options,
            format,
            jpegQuality,
          },
          (stage, progress) => {
            if (mountedRef.current) setExportState({ stage, progress })
          },
        )
        downloadBlob(res.blob, `${sanitizeFilename(docNameRef.current, 'scan')}.pdf`)
        toast(`已导出 ${ready.length} 页 A4 PDF`, 'success')
        return true
      } catch (err) {
        toast(err instanceof Error ? err.message : String(err), 'destructive')
        return false
      } finally {
        if (mountedRef.current) setExportState(null)
      }
    },
    [request, toast],
  )

  const quickExportA4Pdf = useCallback(async (): Promise<ExportResult | null> => {
    const ready = pagesRef.current.filter((p) => p.status === 'ready' && p.master)
    if (ready.length === 0) {
      toast('图片正在处理中，请稍候', 'destructive')
      return null
    }
    setExportState({ stage: 'pdf', progress: 0.05 })
    try {
      const filename = `${sanitizeFilename(docNameRef.current, '扫描文档')}.pdf`
      const res = await request(
        {
          type: 'pdf',
          pages: ready.map((p) => ({ blob: p.master!, width: p.width, height: p.height })),
          options: {
            pageSize: 'a4',
            orientation: 'auto',
            margin: 12,
            title: docNameRef.current || '扫描文档',
          },
          format: 'jpeg',
          jpegQuality: 0.9,
        },
        (stage, progress) => {
          if (mountedRef.current) setExportState({ stage, progress })
        },
      )
      downloadBlob(res.blob, filename)
      return { blob: res.blob, filename, pageCount: ready.length }
    } catch (err) {
      toast(err instanceof Error ? err.message : String(err), 'destructive')
      return null
    } finally {
      if (mountedRef.current) setExportState(null)
    }
  }, [request, toast])

  const redownloadExport = useCallback((res: ExportResult) => {
    downloadBlob(res.blob, res.filename)
  }, [])

  const resetAll = useCallback(() => {
    queueRef.current = []
    pagesRef.current = []
    setPages([])
    setSelectedId(null)
    setDocName(defaultDocTitle())
  }, [])

  // ---------- 四角裁剪编辑器（带放大镜） ----------

  const runPreview = useCallback(async () => {
    const ed = editorRef.current
    if (!ed || ed.loading) return
    const mySeq = ++previewSeq.current
    patchEditor({ processing: true })
    try {
      const res = await request({
        type: 'preview',
        sourceId: ed.sourceId,
        quad: ed.quad,
        filter: ed.filter,
        params: ed.params,
        maxSize: PREVIEW_SIZE,
      })
      if (previewSeq.current !== mySeq) return
      patchEditor({
        result: res.blob,
        resultWidth: res.width,
        resultHeight: res.height,
        processing: false,
      })
    } catch (err) {
      if (previewSeq.current !== mySeq) return
      patchEditor({ processing: false })
      toast(err instanceof Error ? err.message : String(err), 'destructive')
    }
  }, [patchEditor, request, toast])

  const schedulePreview = useCallback(() => {
    if (previewTimer.current) clearTimeout(previewTimer.current)
    previewTimer.current = setTimeout(() => {
      previewTimer.current = null
      void runPreview()
    }, 160)
  }, [runPreview])

  const openEditor = useCallback(
    async (pageId: string) => {
      const page = pagesRef.current.find((p) => p.id === pageId)
      if (!page || page.status !== 'ready') return
      const sourceId = uid('src-')
      setEditor({
        pageId,
        sourceId,
        source: page.source,
        rotation: page.rotation,
        srcWidth: page.srcWidth,
        srcHeight: page.srcHeight,
        preview: page.thumb ?? page.source,
        previewWidth: 0,
        previewHeight: 0,
        quad: page.quad,
        filter: page.filter,
        params: { ...page.params },
        result: null,
        resultWidth: 0,
        resultHeight: 0,
        processing: false,
        loading: true,
        saving: false,
      })
      try {
        const bitmap = await createImageBitmap(page.source)
        const analyzed = await request({
          type: 'analyze',
          sourceId,
          bitmap,
          rotation: page.rotation,
          detect: false,
          previewSize: CANVAS_PREVIEW_SIZE,
        })
        if (editorRef.current?.sourceId !== sourceId) {
          release(sourceId)
          return
        }
        patchEditor({
          srcWidth: analyzed.width,
          srcHeight: analyzed.height,
          preview: analyzed.preview ?? page.thumb ?? page.source,
          previewWidth: analyzed.previewWidth,
          previewHeight: analyzed.previewHeight,
          loading: false,
        })
      } catch (err) {
        patchEditor({ loading: false })
        toast(err instanceof Error ? err.message : String(err), 'destructive')
      }
    },
    [patchEditor, release, request, toast],
  )

  const cancelEditor = useCallback(() => {
    const ed = editorRef.current
    if (ed) release(ed.sourceId)
    if (previewTimer.current) clearTimeout(previewTimer.current)
    previewSeq.current++
    if (mountedRef.current) setEditor(null)
  }, [release])

  const removePage = useCallback(
    (id: string) => {
      queueRef.current = queueRef.current.filter((q) => q !== id)
      if (editorRef.current?.pageId === id) cancelEditor()
      setPages((list) => {
        const idx = list.findIndex((p) => p.id === id)
        if (idx < 0) return list
        const next = list.filter((p) => p.id !== id)
        pagesRef.current = next
        setSelectedId((cur) =>
          cur === id ? (next[Math.min(idx, next.length - 1)]?.id ?? null) : cur,
        )
        return next
      })
    },
    [cancelEditor],
  )

  const movePage = useCallback((id: string, direction: -1 | 1) => {
    setPages((list) => {
      const idx = list.findIndex((p) => p.id === id)
      const target = idx + direction
      if (idx < 0 || target < 0 || target >= list.length) return list
      const next = list.slice()
      ;[next[idx], next[target]] = [next[target]!, next[idx]!]
      pagesRef.current = next
      return next
    })
  }, [])

  const reorderPages = useCallback((activeId: string, overId: string) => {
    if (activeId === overId) return
    setPages((list) => {
      const from = list.findIndex((p) => p.id === activeId)
      const to = list.findIndex((p) => p.id === overId)
      if (from < 0 || to < 0) return list
      const next = list.slice()
      const [moved] = next.splice(from, 1)
      next.splice(to, 0, moved!)
      pagesRef.current = next
      return next
    })
  }, [])

  const exportImage = useCallback((page: PageItem) => {
    if (!page.master) return
    const ext = page.master.type === 'image/jpeg' ? 'jpg' : 'png'
    downloadBlob(page.master, `${sanitizeFilename(page.name, 'scan')}.${ext}`)
  }, [])

  const retryPage = useCallback(
    (id: string) => {
      updatePage(id, { status: 'queued', error: undefined, progress: 0 })
      queueRef.current.push(id)
      void pump()
    },
    [pump, updatePage],
  )

  const setQuad = useCallback(
    (quad: Quad) => {
      patchEditor({ quad })
    },
    [patchEditor],
  )

  const setFullQuad = useCallback(() => {
    const ed = editorRef.current
    if (!ed || !ed.srcWidth || !ed.srcHeight) return
    const padX = Math.round(ed.srcWidth * 0.01)
    const padY = Math.round(ed.srcHeight * 0.01)
    patchEditor({
      quad: [
        { x: padX, y: padY },
        { x: ed.srcWidth - 1 - padX, y: padY },
        { x: ed.srcWidth - 1 - padX, y: ed.srcHeight - 1 - padY },
        { x: padX, y: ed.srcHeight - 1 - padY },
      ],
    })
  }, [patchEditor])

  const setFilter = useCallback(
    (filter: FilterId) => {
      patchEditor({ filter, params: getFilter(filter).defaults })
      schedulePreview()
    },
    [patchEditor, schedulePreview],
  )

  const setParams = useCallback(
    (patch: Partial<ScanParams>) => {
      const ed = editorRef.current
      if (!ed) return
      patchEditor({ params: { ...ed.params, ...patch } })
      schedulePreview()
    },
    [patchEditor, schedulePreview],
  )

  const redetect = useCallback(async () => {
    const ed = editorRef.current
    if (!ed || ed.loading) return
    patchEditor({ loading: true })
    try {
      const res = await request({ type: 'detect', sourceId: ed.sourceId })
      if (editorRef.current?.sourceId !== ed.sourceId) return
      patchEditor({ quad: res.quad, loading: false })
    } catch (err) {
      patchEditor({ loading: false })
      toast(err instanceof Error ? err.message : String(err), 'destructive')
    }
  }, [patchEditor, request, toast])

  const rotate = useCallback(
    async (delta: 90 | -90 | 180) => {
      const ed = editorRef.current
      if (!ed || ed.loading) return
      const rotation = (((ed.rotation + delta) % 360) + 360) % 360
      patchEditor({ loading: true })
      try {
        const bitmap = await createImageBitmap(ed.source)
        const analyzed = await request({
          type: 'analyze',
          sourceId: ed.sourceId,
          bitmap,
          rotation,
          detect: true,
          previewSize: CANVAS_PREVIEW_SIZE,
        })
        if (editorRef.current?.sourceId !== ed.sourceId) return
        patchEditor({
          rotation,
          srcWidth: analyzed.width,
          srcHeight: analyzed.height,
          preview: analyzed.preview ?? ed.preview,
          previewWidth: analyzed.previewWidth,
          previewHeight: analyzed.previewHeight,
          quad: analyzed.quad,
          loading: false,
        })
      } catch (err) {
        patchEditor({ loading: false })
        toast(err instanceof Error ? err.message : String(err), 'destructive')
      }
    },
    [patchEditor, request, toast],
  )

  const saveEditor = useCallback(async () => {
    const ed = editorRef.current
    if (!ed || ed.saving || ed.loading) return
    patchEditor({ saving: true })
    try {
      const [rendered, thumbsRes] = await Promise.all([
        request({
          type: 'render',
          sourceId: ed.sourceId,
          quad: ed.quad,
          filter: ed.filter,
          params: ed.params,
          maxSize: settings.renderSize,
        }),
        request({
          type: 'thumbs',
          sourceId: ed.sourceId,
          quad: ed.quad,
          maxSize: 170,
        }),
      ])
      updatePage(ed.pageId, {
        status: 'ready',
        progress: 1,
        srcWidth: ed.srcWidth,
        srcHeight: ed.srcHeight,
        master: rendered.blob,
        rawPreview: rendered.rawPreview,
        thumb: rendered.thumb,
        filterThumbs: thumbsRes.thumbs,
        width: rendered.width,
        height: rendered.height,
        quad: ed.quad,
        filter: ed.filter,
        params: ed.params,
        rotation: ed.rotation,
      })
      release(ed.sourceId)
      if (previewTimer.current) clearTimeout(previewTimer.current)
      previewSeq.current++
      if (mountedRef.current) setEditor(null)
    } catch (err) {
      patchEditor({ saving: false, processing: false })
      toast(err instanceof Error ? err.message : String(err), 'destructive')
    }
  }, [patchEditor, release, request, settings.renderSize, toast, updatePage])

  const readyCount = pages.filter((p) => p.status === 'ready').length

  return useMemo<Scanner>(
    () => ({
      pages,
      selectedId,
      setSelectedId,
      docName,
      setDocName,
      editor,
      exportState,
      settings,
      setSettings,
      readyCount,
      warmupModel,
      detectLiveFrame,
      captureShot,
      importFiles,
      applyPageFilter,
      applyPageParams,
      removePage,
      movePage,
      reorderPages,
      exportImage,
      retryPage,
      openEditor,
      cancelEditor,
      setQuad,
      setFullQuad,
      setFilter,
      setParams,
      redetect,
      rotate,
      rotatePage,
      saveEditor,
      exportPagesPdf,
      quickExportA4Pdf,
      redownloadExport,
      resetAll,
    }),
    [
      pages,
      selectedId,
      docName,
      editor,
      exportState,
      settings,
      setSettings,
      readyCount,
      warmupModel,
      detectLiveFrame,
      captureShot,
      importFiles,
      applyPageFilter,
      applyPageParams,
      removePage,
      movePage,
      reorderPages,
      exportImage,
      retryPage,
      openEditor,
      cancelEditor,
      setQuad,
      setFullQuad,
      setFilter,
      setParams,
      redetect,
      rotate,
      rotatePage,
      saveEditor,
      exportPagesPdf,
      quickExportA4Pdf,
      redownloadExport,
      resetAll,
    ],
  )
}

export type ScannerApi = Scanner

export const ScannerContext = createContext<Scanner | null>(null)

export function useScannerContext(): Scanner {
  const value = useContext(ScannerContext)
  if (!value) throw new Error('ScannerContext 尚未提供')
  return value
}
