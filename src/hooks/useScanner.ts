import { createContext, useContext } from 'react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useScanWorker, type ProgressHandler } from './useScanWorker'
import { useToast } from '@/components/Toaster'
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

/** 编辑器实时预览的最长边 */
const PREVIEW_SIZE = 1000
/** 裁边画布底图的最长边 */
const CANVAS_PREVIEW_SIZE = 1600
const DEFAULT_FILTER: FilterId = 'magic'

export type PageStatus = 'queued' | 'processing' | 'ready' | 'error'

export interface PageItem {
  id: string
  name: string
  /** 原图，重新编辑时再次解码 */
  source: Blob
  master: Blob | null
  thumb: Blob | null
  width: number
  height: number
  quad: Quad | null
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

export interface Settings {
  renderSize: number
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

/** 扫描仪的状态与操作集合 */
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
  importFiles: (files: FileList | File[]) => void
  removePage: (id: string) => void
  movePage: (id: string, direction: -1 | 1) => void
  reorderPages: (activeId: string, overId: string) => void
  exportImage: (page: PageItem) => void
  retryPage: (id: string) => void
  rotatePage: (id: string) => Promise<void>
  openEditor: (pageId: string) => Promise<void>
  cancelEditor: () => void
  setQuad: (quad: Quad) => void
  setFilter: (filter: FilterId) => void
  setParams: (patch: Partial<ScanParams>) => void
  redetect: () => Promise<void>
  rotate: (delta: 90 | -90 | 180) => Promise<void>
  saveEditor: () => Promise<void>
  exportPagesPdf: (
    options: PdfOptions,
    format: 'jpeg' | 'png',
    jpegQuality: number,
  ) => Promise<boolean>
}

export function useScanner(): Scanner {
  const { request, release } = useScanWorker()
  const toast = useToast()

  const [pages, setPages] = useState<PageItem[]>([])
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [editor, setEditor] = useState<EditorState | null>(null)
  const [docName, setDocName] = useState('扫描文档')
  const [exportState, setExportState] = useState<ExportState | null>(null)
  const [settings, setSettingsState] = useState<Settings>(loadSettings)

  const pagesRef = useRef(pages)
  const editorRef = useRef(editor)
  const docNameRef = useRef(docName)
  const queueRef = useRef<string[]>([])
  const pumpingRef = useRef(false)
  const previewTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const previewSeq = useRef(0)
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
    // 开发环境下 Strict Mode / HMR 会「挂载 → 清理 → 重新挂载」，
    // 必须在每次挂载时重置，否则清理函数留下的 false 会让后续导入全部静默失效
    mountedRef.current = true
    return () => {
      mountedRef.current = false
      if (previewTimer.current) clearTimeout(previewTimer.current)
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
    setPages((list) => list.map((p) => (p.id === id ? { ...p, ...patch } : p)))
  }, [])

  const patchEditor = useCallback((patch: Partial<EditorState>) => {
    if (!mountedRef.current) return
    setEditor((e) => (e ? { ...e, ...patch } : e))
  }, [])

  // ---------- 导入与自动扫描队列 ----------

  const autoScan = useCallback(
    async (pageId: string) => {
      const page = pagesRef.current.find((p) => p.id === pageId)
      if (!page) return
      updatePage(pageId, { status: 'processing', progress: 0.02, error: undefined })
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
        const rendered = await request(
          {
            type: 'render',
            sourceId,
            quad: analyzed.quad,
            filter: DEFAULT_FILTER,
            params: getFilter(DEFAULT_FILTER).defaults,
            maxSize: settings.renderSize,
          },
          onProgress,
        )
        updatePage(pageId, {
          status: 'ready',
          progress: 1,
          master: rendered.blob,
          thumb: rendered.thumb,
          width: rendered.width,
          height: rendered.height,
          quad: analyzed.quad,
          filter: DEFAULT_FILTER,
          params: getFilter(DEFAULT_FILTER).defaults,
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
    [request, release, settings.renderSize, updatePage],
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

  const importFiles = useCallback(
    (files: FileList | File[]) => {
      const list = Array.from(files)
      const accepted: PageItem[] = []
      for (const file of list) {
        const looksLikeImage =
          file.type.startsWith('image/') ||
          /\.(jpe?g|png|webp|gif|bmp|avif|heic|heif|tiff?)$/i.test(file.name)
        if (!looksLikeImage) {
          toast(`已跳过非图片文件：${file.name}`, 'destructive')
          continue
        }
        accepted.push({
          id: uid('page-'),
          name: file.name.replace(/\.[^.]+$/, ''),
          source: file,
          master: null,
          thumb: null,
          width: 0,
          height: 0,
          quad: null,
          filter: DEFAULT_FILTER,
          params: getFilter(DEFAULT_FILTER).defaults,
          rotation: 0,
          status: 'queued',
          progress: 0,
        })
      }
      if (accepted.length === 0) return
      const firstNew = accepted[0]!.id
      queueRef.current.push(...accepted.map((p) => p.id))
      if (mountedRef.current) {
        // pagesRef 由效果在渲染后同步；这里主动更新，保证紧接着调用的 pump 能看到新页面
        pagesRef.current = [...pagesRef.current, ...accepted]
        setPages((list) => [...list, ...accepted])
        setSelectedId((cur) => cur ?? firstNew)
      }
      void pump()
    },
    [pump, toast],
  )

  /** 不进编辑器直接顺时针转 90°：按原图重新解码、重新裁边并渲染 */
  const rotatePage = useCallback(
    async (pageId: string) => {
      const page = pagesRef.current.find((p) => p.id === pageId)
      if (!page || page.status !== 'ready') return
      const rotation = (page.rotation + 90) % 360
      const sourceId = uid('src-')
      updatePage(pageId, { status: 'processing', progress: 0 })
      try {
        const bitmap = await createImageBitmap(page.source)
        const analyzed = await request({
          type: 'analyze',
          sourceId,
          bitmap,
          rotation,
          detect: true,
          previewSize: 0,
        })
        const rendered = await request(
          {
            type: 'render',
            sourceId,
            quad: analyzed.quad,
            filter: page.filter,
            params: page.params,
            maxSize: settings.renderSize,
          },
          (_stage, progress) => updatePage(pageId, { progress }),
        )
        updatePage(pageId, {
          status: 'ready',
          progress: 1,
          rotation,
          quad: analyzed.quad,
          master: rendered.blob,
          thumb: rendered.thumb,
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
        toast(`已导出 ${ready.length} 页 PDF`, 'success')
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

  // ---------- 编辑器 ----------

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
        srcWidth: 0,
        srcHeight: 0,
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
        schedulePreview()
      } catch (err) {
        patchEditor({ loading: false })
        toast(err instanceof Error ? err.message : String(err), 'destructive')
      }
    },
    [patchEditor, release, request, schedulePreview, toast],
  )

  const cancelEditor = useCallback(() => {
    const ed = editorRef.current
    if (ed) release(ed.sourceId)
    if (previewTimer.current) clearTimeout(previewTimer.current)
    previewSeq.current++
    if (mountedRef.current) setEditor(null)
  }, [release])

  // ---------- 页面操作 ----------

  const removePage = useCallback(
    (id: string) => {
      queueRef.current = queueRef.current.filter((q) => q !== id)
      if (editorRef.current?.pageId === id) cancelEditor()
      setPages((list) => {
        const idx = list.findIndex((p) => p.id === id)
        if (idx < 0) return list
        const next = list.filter((p) => p.id !== id)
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
      return next
    })
  }, [])

  const exportImage = useCallback((page: PageItem) => {
    if (!page.master) return
    downloadBlob(page.master, `${sanitizeFilename(page.name, 'page')}.png`)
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
      schedulePreview()
    },
    [patchEditor, schedulePreview],
  )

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
      schedulePreview()
    } catch (err) {
      patchEditor({ loading: false })
      toast(err instanceof Error ? err.message : String(err), 'destructive')
    }
  }, [patchEditor, request, schedulePreview, toast])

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
        schedulePreview()
      } catch (err) {
        patchEditor({ loading: false })
        toast(err instanceof Error ? err.message : String(err), 'destructive')
      }
    },
    [patchEditor, request, schedulePreview, toast],
  )

  const saveEditor = useCallback(async () => {
    const ed = editorRef.current
    if (!ed || ed.saving || ed.loading) return
    patchEditor({ saving: true })
    try {
      const rendered = await request({
        type: 'render',
        sourceId: ed.sourceId,
        quad: ed.quad,
        filter: ed.filter,
        params: ed.params,
        maxSize: settings.renderSize,
      })
      updatePage(ed.pageId, {
        status: 'ready',
        progress: 1,
        master: rendered.blob,
        thumb: rendered.thumb,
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

  // ---------- 导出 ----------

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
      importFiles,
      removePage,
      movePage,
      reorderPages,
      exportImage,
      retryPage,
      openEditor,
      cancelEditor,
      setQuad,
      setFilter,
      setParams,
      redetect,
      rotate,
      rotatePage,
      saveEditor,
      exportPagesPdf,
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
      importFiles,
      removePage,
      movePage,
      reorderPages,
      exportImage,
      retryPage,
      openEditor,
      cancelEditor,
      setQuad,
      setFilter,
      setParams,
      redetect,
      rotate,
      rotatePage,
      saveEditor,
      exportPagesPdf,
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
