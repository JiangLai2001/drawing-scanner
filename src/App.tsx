import { useEffect, useRef, useState, type DragEvent } from 'react'
import { ImagePlus } from 'lucide-react'
import { DropZone } from '@/components/DropZone'
import { ExportDialog } from '@/components/ExportDialog'
import { PageStrip } from '@/components/PageStrip'
import { PageView } from '@/components/PageView'
import { ScanEditor } from '@/components/ScanEditor'
import { Toaster } from '@/components/Toaster'
import { TopBar } from '@/components/TopBar'
import { ScannerContext, useScanner, useScannerContext } from '@/hooks/useScanner'
import { TooltipProvider } from '@/components/ui/tooltip'

function Workspace() {
  const scanner = useScannerContext()
  const [exportOpen, setExportOpen] = useState(false)
  const [dragging, setDragging] = useState(false)
  const dragDepth = useRef(0)
  const fileRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      const files = e.clipboardData?.files
      if (files?.length) {
        e.preventDefault()
        scanner.importFiles(files)
      }
    }
    window.addEventListener('paste', onPaste)
    return () => window.removeEventListener('paste', onPaste)
  }, [scanner])

  // 开发期调试入口：控制台可调用 window.__ocs.importFiles(files) 或 .pages()
  useEffect(() => {
    if (!import.meta.env.DEV) return
    const api = {
      importFiles: scanner.importFiles,
      pages: () =>
        scanner.pages.map((p) => ({
          id: p.id,
          status: p.status,
          progress: p.progress,
          error: p.error,
        })),
    }
    ;(window as unknown as { __ocs: typeof api }).__ocs = api
  }, [scanner])

  const onDragEnter = (e: DragEvent) => {
    e.preventDefault()
    dragDepth.current++
    setDragging(true)
  }
  const onDragLeave = (e: DragEvent) => {
    e.preventDefault()
    dragDepth.current = Math.max(0, dragDepth.current - 1)
    if (dragDepth.current === 0) setDragging(false)
  }
  const onDrop = (e: DragEvent) => {
    e.preventDefault()
    dragDepth.current = 0
    setDragging(false)
    if (e.dataTransfer.files.length) scanner.importFiles(e.dataTransfer.files)
  }

  const pages = scanner.pages
  const selected = pages.find((p) => p.id === scanner.selectedId) ?? pages[0]
  const selectedIndex = selected ? pages.indexOf(selected) : -1
  const editorIndex = scanner.editor ? pages.findIndex((p) => p.id === scanner.editor!.pageId) : -1

  return (
    <div
      className="flex h-full flex-col"
      onDragEnter={onDragEnter}
      onDragOver={(e) => e.preventDefault()}
      onDragLeave={onDragLeave}
      onDrop={onDrop}
    >
      <TopBar onImport={() => fileRef.current?.click()} onExport={() => setExportOpen(true)} />

      {pages.length === 0 ? (
        <DropZone dragging={dragging} />
      ) : (
        <div className="flex min-h-0 flex-1 flex-col lg:flex-row">
          <PageStrip onAdd={() => fileRef.current?.click()} />
          <section className="relative min-h-0 min-w-0 flex-1">
            {scanner.editor && editorIndex >= 0 ? (
              <ScanEditor index={editorIndex} />
            ) : selected ? (
              <PageView page={selected} index={selectedIndex} />
            ) : null}
            {dragging && (
              <div className="pointer-events-none absolute inset-0 z-30 flex items-center justify-center bg-primary/10 backdrop-blur-[1px]">
                <div className="flex items-center gap-3 rounded-xl border-2 border-dashed border-primary bg-background px-6 py-4 text-sm font-medium text-primary shadow-lg">
                  <ImagePlus className="h-5 w-5" />
                  松开以导入图片
                </div>
              </div>
            )}
          </section>
        </div>
      )}

      <input
        ref={fileRef}
        type="file"
        accept="image/*"
        multiple
        className="hidden"
        onChange={(e) => {
          if (e.target.files?.length) scanner.importFiles(e.target.files)
          e.target.value = ''
        }}
      />
      <ExportDialog open={exportOpen} onOpenChange={setExportOpen} />
    </div>
  )
}

export function App() {
  const scanner = useScanner()
  return (
    <TooltipProvider delayDuration={300}>
      <Toaster>
        <ScannerContext.Provider value={scanner}>
          <Workspace />
        </ScannerContext.Provider>
      </Toaster>
    </TooltipProvider>
  )
}
