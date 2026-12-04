import { FileDown, ImagePlus, Moon, ScanLine, Sun } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { useTheme } from '@/hooks/useTheme'
import { RENDER_SIZES, useScannerContext } from '@/hooks/useScanner'

interface TopBarProps {
  onImport: () => void
  onExport: () => void
}

export function TopBar({ onImport, onExport }: TopBarProps) {
  const scanner = useScannerContext()
  const [theme, toggleTheme] = useTheme()
  const busy = scanner.exportState !== null

  return (
    <header className="flex h-14 shrink-0 items-center gap-3 border-b bg-background px-3 sm:px-4">
      <div className="flex items-center gap-2.5">
        <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-primary text-primary-foreground">
          <ScanLine className="h-4 w-4" />
        </span>
        <span className="hidden text-sm font-semibold tracking-tight sm:inline">OCS</span>
      </div>

      <input
        value={scanner.docName}
        onChange={(e) => scanner.setDocName(e.target.value)}
        aria-label="文档名称"
        className="h-8 w-40 min-w-0 truncate rounded-md border border-transparent bg-transparent px-2 text-sm font-medium hover:border-border focus:border-input focus:outline-none focus:ring-1 focus:ring-ring sm:w-64"
      />

      <div className="ml-auto flex items-center gap-2">
        {scanner.pages.length > 0 && (
          <span className="hidden rounded-full bg-muted px-2.5 py-0.5 text-xs tabular-nums text-muted-foreground sm:inline-block">
            {scanner.readyCount}/{scanner.pages.length} 页
          </span>
        )}

        <div className="hidden items-center gap-2 md:flex">
          <Label htmlFor="render-size" className="text-xs text-muted-foreground">
            输出
          </Label>
          <Select
            value={String(scanner.settings.renderSize)}
            onValueChange={(v) => scanner.setSettings({ renderSize: Number(v) })}
          >
            <SelectTrigger id="render-size" className="h-8 w-[132px] text-xs">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {RENDER_SIZES.map((s) => (
                <SelectItem key={s.value} value={String(s.value)}>
                  {s.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        <Tooltip>
          <TooltipTrigger asChild>
            <Button variant="ghost" size="icon" onClick={toggleTheme} aria-label="切换主题">
              {theme === 'dark' ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
            </Button>
          </TooltipTrigger>
          <TooltipContent>{theme === 'dark' ? '浅色模式' : '深色模式'}</TooltipContent>
        </Tooltip>

        <Button variant="outline" onClick={onImport} disabled={busy}>
          <ImagePlus />
          <span className="hidden sm:inline">导入图片</span>
        </Button>
        <Button onClick={onExport} disabled={scanner.readyCount === 0 || busy}>
          <FileDown />
          导出 PDF
        </Button>
      </div>
    </header>
  )
}
