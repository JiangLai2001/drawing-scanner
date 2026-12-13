import {
  CircleDashed,
  Contrast,
  Image as ImageIcon,
  Loader2,
  Sparkles,
  SunMedium,
} from 'lucide-react'
import { Label } from '@/components/ui/label'
import { Slider } from '@/components/ui/slider'
import { useObjectUrl } from '@/hooks/useObjectUrl'
import { useScannerContext } from '@/hooks/useScanner'
import { FILTERS, SLIDER_LABELS, type FilterId } from '@/lib/scan/filters'
import { cn } from '@/lib/utils'

const ICONS: Record<FilterId, typeof Sparkles> = {
  original: ImageIcon,
  magic: Sparkles,
  deshadow: SunMedium,
  lighten: SunMedium,
  gray: Contrast,
  bw: CircleDashed,
}

export function FilterPanel() {
  const scanner = useScannerContext()
  const ed = scanner.editor
  const resultUrl = useObjectUrl(ed?.result)
  if (!ed) return null
  const filter = FILTERS.find((f) => f.id === ed.filter) ?? FILTERS[1]!

  return (
    <div className="flex h-full min-h-0 flex-col gap-4 overflow-y-auto p-4">
      <div className="relative flex aspect-[3/4] items-center justify-center overflow-hidden rounded-lg border bg-muted/60 sm:aspect-[4/3] lg:aspect-auto lg:min-h-0 lg:flex-1">
        {resultUrl ? (
          <img
            src={resultUrl}
            alt="效果预览"
            className={cn(
              'max-h-full max-w-full object-contain transition-opacity',
              ed.processing && 'opacity-60',
            )}
            style={{
              aspectRatio:
                ed.resultWidth && ed.resultHeight
                  ? `${ed.resultWidth} / ${ed.resultHeight}`
                  : undefined,
            }}
          />
        ) : (
          <div className="h-full w-full animate-pulse bg-muted" />
        )}
        {ed.processing && (
          <div className="absolute inset-0 flex items-center justify-center">
            <span className="flex h-9 w-9 items-center justify-center rounded-full bg-background/90 shadow">
              <Loader2 className="h-4 w-4 animate-spin" />
            </span>
          </div>
        )}
      </div>

      <div className="grid grid-cols-5 gap-1.5">
        {FILTERS.map((f) => {
          const Icon = ICONS[f.id]
          const active = f.id === ed.filter
          return (
            <button
              key={f.id}
              type="button"
              onClick={() => scanner.setFilter(f.id)}
              className={cn(
                'flex flex-col items-center gap-1.5 rounded-lg border py-2.5 text-[11px] transition-colors',
                active
                  ? 'border-primary bg-primary text-primary-foreground'
                  : 'border-border hover:bg-accent',
              )}
            >
              <Icon className="h-4 w-4" />
              {f.label}
            </button>
          )
        })}
      </div>

      {filter.sliders.length > 0 && (
        <div className="space-y-4 rounded-lg border p-4">
          {filter.sliders.map((key) => (
            <div key={key} className="space-y-2">
              <div className="flex items-center justify-between">
                <Label className="text-xs text-muted-foreground">{SLIDER_LABELS[key]}</Label>
                <span className="w-7 text-right text-xs tabular-nums text-muted-foreground">
                  {ed.params[key]}
                </span>
              </div>
              <Slider
                value={[ed.params[key]]}
                min={0}
                max={100}
                step={1}
                onValueChange={([v]) => scanner.setParams({ [key]: v })}
              />
            </div>
          ))}
        </div>
      )}
    </div>
  )
}
