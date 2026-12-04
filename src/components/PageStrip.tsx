import { useRef, useState, type DragEvent, type MouseEvent } from 'react'
import { AlertCircle, Loader2, Pencil, Plus, Trash2 } from 'lucide-react'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { useObjectUrl } from '@/hooks/useObjectUrl'
import { useScannerContext, type PageItem } from '@/hooks/useScanner'
import { cn } from '@/lib/utils'
import { getFilter } from '@/lib/scan/filters'

export function PageStrip({ onAdd }: { onAdd: () => void }) {
  const scanner = useScannerContext()
  const [dragId, setDragId] = useState<string | null>(null)
  const [overId, setOverId] = useState<string | null>(null)

  const onDragStart = (e: DragEvent, id: string) => {
    setDragId(id)
    e.dataTransfer.effectAllowed = 'move'
    e.dataTransfer.setData('text/plain', id)
  }
  const onDrop = (e: DragEvent, over: string) => {
    e.preventDefault()
    if (dragId) scanner.reorderPages(dragId, over)
    setDragId(null)
    setOverId(null)
  }

  return (
    <aside className="flex shrink-0 gap-2 border-b bg-muted/40 p-2 lg:h-full lg:w-48 lg:flex-col lg:overflow-y-auto lg:border-b-0 lg:border-r">
      {scanner.pages.map((page, index) => (
        <Thumb
          key={page.id}
          page={page}
          index={index}
          selected={page.id === scanner.selectedId}
          dragging={dragId === page.id}
          over={overId === page.id && dragId !== page.id}
          onDragStart={(e) => onDragStart(e, page.id)}
          onDragOver={(e) => {
            e.preventDefault()
            setOverId(page.id)
          }}
          onDragLeave={() => setOverId(null)}
          onDrop={(e) => onDrop(e, page.id)}
          onDragEnd={() => {
            setDragId(null)
            setOverId(null)
          }}
        />
      ))}
      <button
        type="button"
        onClick={onAdd}
        className="flex h-16 w-24 shrink-0 items-center justify-center rounded-lg border border-dashed border-muted-foreground/40 text-muted-foreground transition-colors hover:border-primary hover:bg-primary/5 hover:text-primary lg:h-20 lg:w-full"
        aria-label="添加页面"
      >
        <Plus className="h-5 w-5" />
      </button>
    </aside>
  )
}

interface ThumbProps {
  page: PageItem
  index: number
  selected: boolean
  dragging: boolean
  over: boolean
  onDragStart: (e: DragEvent) => void
  onDragOver: (e: DragEvent) => void
  onDragLeave: () => void
  onDrop: (e: DragEvent) => void
  onDragEnd: () => void
}

function Thumb({
  page,
  index,
  selected,
  dragging,
  over,
  onDragStart,
  onDragOver,
  onDragLeave,
  onDrop,
  onDragEnd,
}: ThumbProps) {
  const scanner = useScannerContext()
  const url = useObjectUrl(page.thumb)
  const filter = getFilter(page.filter)
  const editRef = useRef<HTMLButtonElement>(null)
  const processing = page.status === 'processing' || page.status === 'queued'

  const onClick = (e: MouseEvent) => {
    if (editRef.current?.contains(e.target as Node)) return
    scanner.setSelectedId(page.id)
  }

  return (
    <div
      draggable={page.status === 'ready'}
      onDragStart={onDragStart}
      onDragOver={onDragOver}
      onDragLeave={onDragLeave}
      onDrop={onDrop}
      onDragEnd={onDragEnd}
      onClick={onClick}
      onDoubleClick={() => page.status === 'ready' && scanner.openEditor(page.id)}
      className={cn(
        'group relative w-24 shrink-0 cursor-grab overflow-hidden rounded-lg border bg-background transition-shadow lg:w-full',
        selected ? 'ring-2 ring-primary ring-offset-2 ring-offset-muted' : 'border-border',
        over && 'ring-2 ring-primary/60',
        dragging && 'opacity-50',
      )}
    >
      <div className="flex aspect-[3/4] items-center justify-center bg-muted p-1">
        {url ? (
          <img
            src={url}
            alt={`第 ${index + 1} 页`}
            className="max-h-full max-w-full object-contain"
            draggable={false}
          />
        ) : (
          <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
        )}
      </div>

      <span className="absolute left-1 top-1 flex h-5 min-w-5 items-center justify-center rounded bg-black/70 px-1 text-[11px] font-medium tabular-nums text-white">
        {index + 1}
      </span>

      {page.status === 'error' ? (
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation()
            scanner.retryPage(page.id)
          }}
          className="absolute inset-0 flex flex-col items-center justify-center gap-1 bg-destructive/15 text-destructive"
          title={page.error}
        >
          <AlertCircle className="h-5 w-5" />
          <span className="text-[11px]">重试</span>
        </button>
      ) : processing ? (
        <>
          <div className="absolute inset-0 flex items-center justify-center bg-background/60">
            <Loader2 className="h-5 w-5 animate-spin text-primary" />
          </div>
          <div className="absolute inset-x-0 bottom-0 h-1 bg-muted">
            <div
              className="h-full bg-primary transition-all"
              style={{ width: `${Math.round(page.progress * 100)}%` }}
            />
          </div>
        </>
      ) : (
        <div
          className={cn(
            'absolute right-1 top-1 flex gap-1 transition-opacity',
            selected ? 'opacity-100' : 'opacity-0 group-hover:opacity-100',
          )}
        >
          <Tooltip>
            <TooltipTrigger asChild>
              <button
                ref={editRef}
                type="button"
                onClick={(e) => {
                  e.stopPropagation()
                  void scanner.openEditor(page.id)
                }}
                className="flex h-6 w-6 items-center justify-center rounded bg-black/70 text-white hover:bg-primary"
                aria-label="编辑此页"
              >
                <Pencil className="h-3 w-3" />
              </button>
            </TooltipTrigger>
            <TooltipContent>裁边与滤镜</TooltipContent>
          </Tooltip>
          <Tooltip>
            <TooltipTrigger asChild>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation()
                  scanner.removePage(page.id)
                }}
                className="flex h-6 w-6 items-center justify-center rounded bg-black/70 text-white hover:bg-destructive"
                aria-label="删除此页"
              >
                <Trash2 className="h-3 w-3" />
              </button>
            </TooltipTrigger>
            <TooltipContent>删除</TooltipContent>
          </Tooltip>
        </div>
      )}

      <div className="hidden truncate bg-background px-1.5 py-1 text-[11px] text-muted-foreground lg:block">
        {filter.label}
      </div>
    </div>
  )
}
