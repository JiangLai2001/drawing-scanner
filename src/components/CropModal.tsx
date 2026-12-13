import { Check, Loader2, Maximize2, RotateCw, ScanLine, X } from 'lucide-react'
import { CropCanvas } from '@/components/CropCanvas'
import { useObjectUrl } from '@/hooks/useObjectUrl'
import type { EditorState } from '@/hooks/useScanner'
import type { Quad } from '@/lib/scan/types'

interface CropModalProps {
  editor: EditorState
  onChangeQuad: (quad: Quad) => void
  onRedetect: () => void
  onFullImage: () => void
  onRotate90: () => void
  onCancel: () => void
  onSave: () => void
}

export function CropModal({
  editor,
  onChangeQuad,
  onRedetect,
  onFullImage,
  onRotate90,
  onCancel,
  onSave,
}: CropModalProps) {
  const previewUrl = useObjectUrl(editor.preview)
  const busy = editor.loading || editor.saving

  return (
    <div
      className="fixed inset-0 z-50 flex flex-col bg-[#0e1013] text-white select-none"
      style={{
        paddingTop: 'env(safe-area-inset-top)',
        paddingBottom: 'env(safe-area-inset-bottom)',
      }}
    >
      <header className="flex h-12 shrink-0 items-center justify-between border-b border-white/10 bg-[#121519] px-3">
        <button
          type="button"
          onClick={onCancel}
          disabled={editor.saving}
          className="flex items-center gap-1 rounded-lg px-2 py-1.5 text-sm text-white/85 active:bg-white/10"
        >
          <X className="h-5 w-5" />
          <span>取消</span>
        </button>
        <span className="text-sm font-medium">拖动四角微调（带放大镜）</span>
        <div className="w-14" />
      </header>

      <div className="relative min-h-0 flex-1 bg-[#16191e] p-3">
        <CropCanvas
          previewUrl={previewUrl}
          srcWidth={editor.srcWidth}
          srcHeight={editor.srcHeight}
          previewWidth={editor.previewWidth}
          previewHeight={editor.previewHeight}
          quad={editor.quad}
          disabled={busy}
          onChange={onChangeQuad}
        />
        {(editor.loading || editor.saving) && (
          <div className="absolute inset-0 flex items-center justify-center bg-black/55">
            <div className="flex items-center gap-2 rounded-full bg-[#1e2229] px-4 py-2 text-xs text-white shadow-lg">
              <Loader2 className="h-4 w-4 animate-spin text-[#2dd4bf]" />
              <span>{editor.saving ? '正在重新拉正增强…' : '正在识别纸张边框…'}</span>
            </div>
          </div>
        )}
      </div>

      <footer className="flex shrink-0 items-center justify-between border-t border-white/10 bg-[#121519] px-4 py-3">
        <div className="flex items-center gap-5">
          <button
            type="button"
            onClick={onRedetect}
            disabled={busy}
            className="flex flex-col items-center gap-1 text-white/85 active:text-[#2dd4bf] disabled:opacity-40"
          >
            <ScanLine className="h-5 w-5" />
            <span className="text-[11px]">自动框选</span>
          </button>
          <button
            type="button"
            onClick={onFullImage}
            disabled={busy}
            className="flex flex-col items-center gap-1 text-white/85 active:text-[#2dd4bf] disabled:opacity-40"
          >
            <Maximize2 className="h-5 w-5" />
            <span className="text-[11px]">全图</span>
          </button>
          <button
            type="button"
            onClick={onRotate90}
            disabled={busy}
            className="flex flex-col items-center gap-1 text-white/85 active:text-[#2dd4bf] disabled:opacity-40"
          >
            <RotateCw className="h-5 w-5" />
            <span className="text-[11px]">右转</span>
          </button>
        </div>

        <button
          type="button"
          onClick={onSave}
          disabled={busy}
          className="flex h-10 items-center justify-center rounded-lg bg-[#14b8a6] px-6 text-white shadow-lg shadow-[#14b8a6]/20 active:scale-95 disabled:opacity-50"
          aria-label="确认裁剪"
        >
          {editor.saving ? (
            <Loader2 className="h-5 w-5 animate-spin" />
          ) : (
            <Check className="h-6 w-6 stroke-[2.5]" />
          )}
        </button>
      </footer>
    </div>
  )
}
