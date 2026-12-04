import { useRef, useState, type DragEvent } from 'react'
import { Camera, ImagePlus, ScanLine } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import { useScannerContext } from '@/hooks/useScanner'

export function DropZone({ dragging }: { dragging: boolean }) {
  const scanner = useScannerContext()
  const fileRef = useRef<HTMLInputElement>(null)
  const cameraRef = useRef<HTMLInputElement>(null)
  const [over, setOver] = useState(false)

  const onDragOver = (e: DragEvent) => {
    e.preventDefault()
    setOver(true)
  }
  const onDragLeave = () => setOver(false)
  const onDrop = (e: DragEvent) => {
    e.preventDefault()
    setOver(false)
    if (e.dataTransfer.files.length) scanner.importFiles(e.dataTransfer.files)
  }

  return (
    <div className="flex flex-1 items-center justify-center p-6">
      <div
        onDragOver={onDragOver}
        onDragLeave={onDragLeave}
        onDrop={onDrop}
        className={cn(
          'flex w-full max-w-xl flex-col items-center gap-6 rounded-2xl border-2 border-dashed p-12 text-center transition-colors ',
          over || dragging
            ? 'border-primary bg-primary/5'
            : 'border-border bg-card hover:border-muted-foreground/40',
        )}
      >
        <span
          className={cn(
            'flex h-20 w-20 items-center justify-center rounded-full bg-muted text-muted-foreground transition-colors',
            over && 'bg-primary/10 text-primary',
          )}
        >
          <ScanLine className="h-10 w-10" />
        </span>
        <div className="space-y-1.5">
          <h1 className="text-xl font-semibold tracking-tight">导入图片，自动裁边并增强</h1>
          <p className="text-sm text-muted-foreground">拖拽到此处或粘贴，支持 JPG / PNG / WebP</p>
        </div>
        <div className="flex flex-wrap justify-center gap-3">
          <Button size="lg" onClick={() => fileRef.current?.click()}>
            <ImagePlus />
            选择图片
          </Button>
          <Button size="lg" variant="outline" onClick={() => cameraRef.current?.click()}>
            <Camera />
            拍照
          </Button>
        </div>
      </div>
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
      <input
        ref={cameraRef}
        type="file"
        accept="image/*"
        capture="environment"
        className="hidden"
        onChange={(e) => {
          if (e.target.files?.length) scanner.importFiles(e.target.files)
          e.target.value = ''
        }}
      />
    </div>
  )
}
