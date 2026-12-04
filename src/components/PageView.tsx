import { useEffect, useState } from 'react'
import { Download, Pencil, RotateCw, Trash2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { useObjectUrl } from '@/hooks/useObjectUrl'
import { useScannerContext, type PageItem } from '@/hooks/useScanner'
import { getFilter } from '@/lib/scan/filters'

export function PageView({ page, index }: { page: PageItem; index: number }) {
  const scanner = useScannerContext()
  const url = useObjectUrl(page.master)
  const [confirmDelete, setConfirmDelete] = useState(false)

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA')) return
      if (e.key === 'Delete' || e.key === 'Backspace') {
        e.preventDefault()
        setConfirmDelete(true)
      }
      if (e.key === 'ArrowLeft') {
        const prev = scanner.pages[index - 1]
        if (prev) scanner.setSelectedId(prev.id)
      }
      if (e.key === 'ArrowRight') {
        const next = scanner.pages[index + 1]
        if (next) scanner.setSelectedId(next.id)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [index, scanner])

  if (page.status !== 'ready' || !page.master) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-3 text-muted-foreground">
        {page.status === 'error' ? (
          <>
            <p className="text-sm">此页处理失败：{page.error}</p>
            <Button variant="outline" onClick={() => scanner.retryPage(page.id)}>
              重试
            </Button>
          </>
        ) : (
          <>
            <div className="h-10 w-10 animate-spin rounded-full border-2 border-muted border-t-primary" />
            <p className="text-sm">{page.progress > 0.8 ? '正在生成预览…' : '正在识别纸张边缘…'}</p>
            <div className="h-1 w-40 overflow-hidden rounded-full bg-muted">
              <div
                className="h-full bg-primary transition-all"
                style={{ width: `${Math.max(3, Math.round(page.progress * 100))}%` }}
              />
            </div>
            <p className="text-xs tabular-nums text-muted-foreground">
              {Math.round(page.progress * 100)}%
            </p>
          </>
        )}
      </div>
    )
  }

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex flex-1 min-h-0 items-center justify-center overflow-hidden bg-muted/60 p-4 sm:p-6">
        {url && (
          <img
            src={url}
            alt={`第 ${index + 1} 页`}
            className="max-h-full max-w-full rounded-md bg-white object-contain shadow-lg ring-1 ring-black/5"
            draggable={false}
          />
        )}
      </div>

      <div className="flex shrink-0 items-center justify-between gap-3 border-t bg-background px-4 py-2">
        <div className="flex items-center gap-2 text-xs text-muted-foreground tabular-nums">
          <span className="font-medium text-foreground">第 {index + 1} 页</span>
          <span>·</span>
          <span>
            {page.width} × {page.height}
          </span>
          <span>·</span>
          <span>{getFilter(page.filter).label}</span>
        </div>
        <div className="flex items-center gap-1.5">
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                variant="ghost"
                size="icon"
                onClick={() => void scanner.rotatePage(page.id)}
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
                size="icon"
                onClick={() => scanner.exportImage(page)}
                aria-label="下载图片"
              >
                <Download />
              </Button>
            </TooltipTrigger>
            <TooltipContent>下载 PNG</TooltipContent>
          </Tooltip>
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                variant="ghost"
                size="icon"
                className="text-destructive hover:bg-destructive/10 hover:text-destructive"
                onClick={() => setConfirmDelete(true)}
                aria-label="删除此页"
              >
                <Trash2 />
              </Button>
            </TooltipTrigger>
            <TooltipContent>删除</TooltipContent>
          </Tooltip>
          <Button size="sm" className="ml-2" onClick={() => void scanner.openEditor(page.id)}>
            <Pencil />
            编辑
          </Button>
        </div>
      </div>

      <Dialog open={confirmDelete} onOpenChange={setConfirmDelete}>
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle>删除第 {index + 1} 页？</DialogTitle>
            <DialogDescription>此操作不可撤销。</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setConfirmDelete(false)}>
              取消
            </Button>
            <Button
              variant="destructive"
              onClick={() => {
                scanner.removePage(page.id)
                setConfirmDelete(false)
              }}
            >
              删除
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}
