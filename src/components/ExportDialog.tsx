import { useEffect, useState } from 'react'
import { FileDown, Loader2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { useScannerContext } from '@/hooks/useScanner'
import {
  MARGIN_OPTIONS,
  ORIENTATION_OPTIONS,
  PAGE_SIZE_OPTIONS,
  type Orientation,
  type PageSizeId,
} from '@/lib/pdf'

const QUALITIES = [
  { id: 'high', label: '高质量 · JPEG 90%', format: 'jpeg', quality: 0.9 },
  { id: 'standard', label: '标准 · JPEG 75%', format: 'jpeg', quality: 0.75 },
  { id: 'lossless', label: '无损 · PNG', format: 'png', quality: 1 },
] as const

interface ExportDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
}

export function ExportDialog({ open, onOpenChange }: ExportDialogProps) {
  const scanner = useScannerContext()
  const [pageSize, setPageSize] = useState<PageSizeId>('a4')
  const [orientation, setOrientation] = useState<Orientation>('auto')
  const [margin, setMargin] = useState<string>('normal')
  const [quality, setQuality] = useState<string>('high')
  const [filename, setFilename] = useState('')

  useEffect(() => {
    if (open) setFilename(scanner.docName)
  }, [open, scanner.docName])

  const exporting = scanner.exportState !== null
  const progress = scanner.exportState ? Math.round(scanner.exportState.progress * 100) : 0

  const onExport = async () => {
    const q = QUALITIES.find((x) => x.id === quality) ?? QUALITIES[0]
    const m = MARGIN_OPTIONS.find((x) => x.id === margin) ?? { value: 24 }
    scanner.setDocName(filename)
    const ok = await scanner.exportPagesPdf(
      { pageSize, orientation, margin: m.value, title: filename },
      q.format,
      q.quality,
    )
    if (ok) onOpenChange(false)
  }

  return (
    <Dialog open={open} onOpenChange={(o) => !exporting && onOpenChange(o)}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>导出 PDF</DialogTitle>
          <DialogDescription>
            共 {scanner.readyCount} 页{exporting ? `，正在生成 ${progress}%` : ''}
          </DialogDescription>
        </DialogHeader>

        <div className="grid gap-4">
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label>页面尺寸</Label>
              <Select value={pageSize} onValueChange={(v) => setPageSize(v as PageSizeId)}>
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {PAGE_SIZE_OPTIONS.map((o) => (
                    <SelectItem key={o.id} value={o.id}>
                      {o.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label>方向</Label>
              <Select value={orientation} onValueChange={(v) => setOrientation(v as Orientation)}>
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {ORIENTATION_OPTIONS.map((o) => (
                    <SelectItem key={o.id} value={o.id}>
                      {o.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label>页边距</Label>
              <Select value={margin} onValueChange={setMargin}>
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {MARGIN_OPTIONS.map((o) => (
                    <SelectItem key={o.id} value={o.id}>
                      {o.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label>图片压缩</Label>
              <Select value={quality} onValueChange={setQuality}>
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {QUALITIES.map((q) => (
                    <SelectItem key={q.id} value={q.id}>
                      {q.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="export-name">文件名</Label>
            <div className="flex items-center gap-1 text-sm">
              <Input
                id="export-name"
                value={filename}
                onChange={(e) => setFilename(e.target.value)}
                disabled={exporting}
                autoComplete="off"
              />
              <span className="text-muted-foreground">.pdf</span>
            </div>
          </div>

          {exporting && (
            <div className="h-1.5 overflow-hidden rounded-full bg-muted">
              <div className="h-full bg-primary transition-all" style={{ width: `${progress}%` }} />
            </div>
          )}
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={exporting}>
            取消
          </Button>
          <Button
            onClick={() => void onExport()}
            disabled={exporting || scanner.readyCount === 0 || !filename.trim()}
          >
            {exporting ? <Loader2 className="animate-spin" /> : <FileDown />}
            导出
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
