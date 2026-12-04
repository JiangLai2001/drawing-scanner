import { useEffect } from 'react'
import { Loader2, RotateCw, Save, ScanLine, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { CropCanvas } from '@/components/CropCanvas'
import { FilterPanel } from '@/components/FilterPanel'
import { useObjectUrl } from '@/hooks/useObjectUrl'
import { useScannerContext } from '@/hooks/useScanner'

export function ScanEditor({ index }: { index: number }) {
  const scanner = useScannerContext()
  const ed = scanner.editor
  const previewUrl = useObjectUrl(ed?.preview)

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault()
        scanner.cancelEditor()
      } else if (e.key === 'Enter' && !(e.target instanceof HTMLInputElement)) {
        e.preventDefault()
        void scanner.saveEditor()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [scanner])

  if (!ed) return null
  const busy = ed.loading || ed.saving

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex h-12 shrink-0 items-center gap-2 border-b bg-background px-3">
        <Button variant="ghost" size="sm" onClick={scanner.cancelEditor} disabled={ed.saving}>
          <X />
          取消
        </Button>
        <h2 className="text-sm font-medium">第 {index + 1} 页</h2>
        <div className="ml-auto flex items-center gap-1.5">
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                variant="ghost"
                size="icon"
                onClick={() => void scanner.rotate(90)}
                disabled={busy}
                aria-label="旋转 90°"
              >
                <RotateCw />
              </Button>
            </TooltipTrigger>
            <TooltipContent>旋转 90°</TooltipContent>
          </Tooltip>
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                variant="ghost"
                size="sm"
                onClick={() => void scanner.redetect()}
                disabled={busy}
              >
                <ScanLine />
                <span className="hidden sm:inline">重新识别边框</span>
              </Button>
            </TooltipTrigger>
            <TooltipContent>自动检测纸张边缘</TooltipContent>
          </Tooltip>
          <Button
            size="sm"
            className="ml-1"
            onClick={() => void scanner.saveEditor()}
            disabled={busy}
          >
            {ed.saving ? <Loader2 className="animate-spin" /> : <Save />}
            保存
          </Button>
        </div>
      </div>

      <div className="grid min-h-0 flex-1 grid-rows-[minmax(0,1fr)_auto] lg:grid-cols-[minmax(0,1fr)_360px] lg:grid-rows-1">
        <div className="relative min-h-0 bg-muted/80 lg:row-span-1">
          <CropCanvas
            previewUrl={previewUrl}
            srcWidth={ed.srcWidth}
            srcHeight={ed.srcHeight}
            previewWidth={ed.previewWidth}
            previewHeight={ed.previewHeight}
            quad={ed.quad}
            disabled={ed.loading || ed.saving}
            onChange={scanner.setQuad}
          />
          {ed.loading && (
            <div className="absolute inset-0 flex items-center justify-center bg-background/60">
              <span className="flex items-center gap-2 rounded-lg bg-background px-3 py-2 text-sm shadow">
                <Loader2 className="h-4 w-4 animate-spin" />
                正在分析
              </span>
            </div>
          )}
        </div>
        <div className="min-h-0 max-h-[45vh] border-t lg:col-start-2 lg:row-start-1 lg:max-h-none lg:border-l lg:border-t-0">
          <FilterPanel />
        </div>
      </div>
    </div>
  )
}
