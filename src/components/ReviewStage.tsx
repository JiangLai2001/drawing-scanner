import { useEffect, useState } from 'react'
import {
  ArrowLeft,
  Camera,
  Check,
  ChevronLeft,
  ChevronRight,
  Columns2,
  Crop,
  FileCheck2,
  FileDown,
  ImageDown,
  Loader2,
  PencilLine,
  RotateCcw,
  Share2,
  SlidersHorizontal,
  Trash2,
} from 'lucide-react'
import { useObjectUrl } from '@/hooks/useObjectUrl'
import type { ExportResult, PageItem, Scanner } from '@/hooks/useScanner'
import { FILTERS, SLIDER_LABELS, getFilter, type FilterId } from '@/lib/scan/filters'
import { cn } from '@/lib/utils'

function FilterThumbCard({
  label,
  hot,
  active,
  blob,
  fallbackBlob,
  onClick,
}: {
  id: FilterId
  label: string
  hot?: boolean
  active: boolean
  blob: Blob | undefined
  fallbackBlob: Blob | null
  onClick: () => void
}) {
  const url = useObjectUrl(blob ?? fallbackBlob)
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        'relative flex h-[84px] w-[66px] shrink-0 flex-col overflow-hidden rounded-lg border transition-all',
        active
          ? 'border-[#2dd4bf] ring-2 ring-[#2dd4bf]/70'
          : 'border-white/15 opacity-90 hover:opacity-100',
      )}
    >
      <div className="relative min-h-0 flex-1 w-full bg-[#262a31]">
        {url && (
          <img
            src={url}
            alt={label}
            className="h-full w-full object-cover object-top"
            draggable={false}
          />
        )}
        {hot && (
          <span className="absolute right-0 top-0 rounded-bl-md bg-[#ff5733] px-1.5 py-[1px] text-[9px] font-extrabold tracking-tight text-white shadow">
            HOT
          </span>
        )}
      </div>
      <div
        className={cn(
          'w-full truncate py-1 text-center text-[11px] leading-none',
          active
            ? 'bg-gradient-to-r from-[#0ea5e9] to-[#14b8a6] font-semibold text-white'
            : 'bg-[#22262c] text-white/85',
        )}
      >
        {label}
      </div>
    </button>
  )
}

interface ReviewStageProps {
  scanner: Scanner
  page: PageItem
  index: number
  onContinueShoot: () => void
  onRetakeCurrent: () => void
}

export function ReviewStage({
  scanner,
  page,
  index,
  onContinueShoot,
  onRetakeCurrent,
}: ReviewStageProps) {
  const masterUrl = useObjectUrl(page.master)
  const rawUrl = useObjectUrl(page.rawPreview ?? page.thumb)

  const [comparing, setComparing] = useState(false)
  const [showSliders, setShowSliders] = useState(false)
  const [editingTitle, setEditingTitle] = useState(false)
  const [exportedPdf, setExportedPdf] = useState<ExportResult | null>(null)

  const total = scanner.pages.length
  const filterDef = getFilter(page.filter)
  const busy = page.status === 'processing' || page.status === 'queued'
  const exporting = scanner.exportState !== null

  // 切换页面时关闭原图对比态
  useEffect(() => {
    setComparing(false)
  }, [page.id])

  const handleFinishA4Pdf = async () => {
    const res = await scanner.quickExportA4Pdf()
    if (res) setExportedPdf(res)
  }

  const handleSharePdf = async () => {
    if (!exportedPdf) return
    const file = new File([exportedPdf.blob], exportedPdf.filename, {
      type: 'application/pdf',
    })
    if (navigator.canShare?.({ files: [file] })) {
      try {
        await navigator.share({
          files: [file],
          title: exportedPdf.filename,
        })
        return
      } catch {
        /* 用户取消分享时忽略 */
      }
    }
    scanner.redownloadExport(exportedPdf)
  }

  const canNativeShare =
    typeof navigator !== 'undefined' && typeof navigator.canShare === 'function'

  const displayUrl = comparing && rawUrl ? rawUrl : masterUrl

  return (
    <div
      className="fixed inset-0 z-40 flex flex-col bg-[#121417] text-white select-none"
      style={{
        paddingTop: 'env(safe-area-inset-top)',
        paddingBottom: 'env(safe-area-inset-bottom)',
      }}
    >
      {/* 顶部标题栏（1:1 还原图3：返回 | 文档名编辑 | 继续拍） */}
      <header className="flex h-12 shrink-0 items-center gap-2 bg-[#121417] px-3">
        <button
          type="button"
          onClick={onContinueShoot}
          className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-white/90 active:bg-white/10"
          aria-label="返回相机"
        >
          <ArrowLeft className="h-5 w-5" />
        </button>

        <div className="flex min-w-0 flex-1 items-center gap-1.5">
          <input
            value={scanner.docName}
            onChange={(e) => scanner.setDocName(e.target.value)}
            onFocus={() => setEditingTitle(true)}
            onBlur={() => setEditingTitle(false)}
            aria-label="文档名称"
            className={cn(
              'min-w-0 flex-1 truncate border-b border-dashed bg-transparent py-0.5 text-[15px] font-medium text-white focus:outline-none',
              editingTitle ? 'border-[#2dd4bf]' : 'border-white/35',
            )}
          />
          <PencilLine className="h-4 w-4 shrink-0 text-white/65" />
        </div>

        <button
          type="button"
          onClick={onContinueShoot}
          className="shrink-0 rounded-md px-2.5 py-1.5 text-sm font-medium text-[#2dd4bf] active:bg-[#2dd4bf]/15"
        >
          继续拍
        </button>
      </header>

      {/* 中间 A4 白底文档预览区（同图3） */}
      <div className="relative flex min-h-0 flex-1 flex-col items-center justify-between bg-[#171a1e] px-5 pb-2.5 pt-3">
        <div className="relative flex min-h-0 w-full flex-1 items-center justify-center">
          {/* A4 纸张卡片容器 */}
          <div className="relative flex max-h-full max-w-full items-center justify-center overflow-hidden rounded-[2px] bg-white shadow-2xl">
            {displayUrl ? (
              <img
                src={displayUrl}
                alt={`第 ${index + 1} 页`}
                className={cn(
                  'max-h-[calc(100dvh-295px)] max-w-full object-contain transition-opacity',
                  busy && 'opacity-65',
                )}
                draggable={false}
              />
            ) : (
              <div className="flex aspect-[210/297] h-72 items-center justify-center bg-white">
                <Loader2 className="h-7 w-7 animate-spin text-[#14b8a6]" />
              </div>
            )}

            {/* 左上角半透明删除圆钮（同图3） */}
            <button
              type="button"
              onClick={() => {
                if (total <= 1) {
                  scanner.removePage(page.id)
                  onContinueShoot()
                } else {
                  scanner.removePage(page.id)
                }
              }}
              className="absolute left-2.5 top-2.5 flex h-8 w-8 items-center justify-center rounded-full bg-black/45 text-white backdrop-blur-sm transition-colors hover:bg-red-500/85 active:scale-95"
              aria-label="删除此页"
            >
              <Trash2 className="h-4 w-4" />
            </button>

            {/* 原图对比状态标签 */}
            {comparing && (
              <span className="pointer-events-none absolute right-2.5 top-2.5 rounded bg-black/70 px-2 py-0.5 text-[11px] text-white">
                原图
              </span>
            )}

            {/* 切换滤镜/旋转时的加载指示 */}
            {busy && (
              <div className="absolute inset-0 flex items-center justify-center bg-black/20">
                <div className="flex h-10 w-10 items-center justify-center rounded-full bg-black/70 text-[#2dd4bf] shadow-lg">
                  <Loader2 className="h-5 w-5 animate-spin" />
                </div>
              </div>
            )}
          </div>
        </div>

        {/* 纸张下方：页码切换胶囊 + 按住「对比」按钮 + 强度微调开关（同图3） */}
        <div className="mt-2.5 grid w-full max-w-md grid-cols-3 items-center">
          <div className="flex justify-start">
            {filterDef.sliders.length > 0 && (
              <button
                type="button"
                onClick={() => setShowSliders((v) => !v)}
                className={cn(
                  'flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs transition-colors',
                  showSliders
                    ? 'bg-[#2dd4bf]/20 text-[#2dd4bf] ring-1 ring-[#2dd4bf]/60'
                    : 'bg-[#252930] text-white/80',
                )}
              >
                <SlidersHorizontal className="h-3.5 w-3.5" />
                <span>微调</span>
              </button>
            )}
          </div>

          <div className="flex justify-center">
            <div className="flex items-center gap-3 rounded-lg bg-[#252930] px-3 py-1.5 text-xs tabular-nums text-white/90">
              <button
                type="button"
                disabled={index <= 0}
                onClick={() => {
                  const prev = scanner.pages[index - 1]
                  if (prev) scanner.setSelectedId(prev.id)
                }}
                className="disabled:opacity-30"
                aria-label="上一页"
              >
                <ChevronLeft className="h-4 w-4" />
              </button>
              <span>
                {index + 1}/{total}
              </span>
              <button
                type="button"
                disabled={index >= total - 1}
                onClick={() => {
                  const next = scanner.pages[index + 1]
                  if (next) scanner.setSelectedId(next.id)
                }}
                className="disabled:opacity-30"
                aria-label="下一页"
              >
                <ChevronRight className="h-4 w-4" />
              </button>
            </div>
          </div>

          <div className="flex justify-end">
            <button
              type="button"
              onPointerDown={() => setComparing(true)}
              onPointerUp={() => setComparing(false)}
              onPointerLeave={() => setComparing(false)}
              onPointerCancel={() => setComparing(false)}
              className={cn(
                'flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs transition-colors',
                comparing
                  ? 'bg-[#2dd4bf] font-medium text-black'
                  : 'bg-[#252930] text-white/90 active:bg-white/20',
              )}
            >
              <Columns2 className="h-3.5 w-3.5" />
              <span>对比</span>
            </button>
          </div>
        </div>

        {/* 可选展开的增强/去阴影/锐化滑杆抽屉 */}
        {showSliders && filterDef.sliders.length > 0 && (
          <div className="absolute inset-x-4 bottom-12 z-20 rounded-xl border border-white/15 bg-[#1d2127]/95 p-3.5 shadow-2xl backdrop-blur-md">
            <div className="space-y-2.5">
              {filterDef.sliders.map((key) => (
                <div key={key} className="flex items-center gap-3 text-xs">
                  <span className="w-12 shrink-0 text-white/75">{SLIDER_LABELS[key]}</span>
                  <input
                    type="range"
                    min={0}
                    max={100}
                    value={page.params[key]}
                    onChange={(e) =>
                      scanner.applyPageParams(page.id, { [key]: Number(e.target.value) })
                    }
                    className="h-1.5 flex-1 accent-[#2dd4bf]"
                  />
                  <span className="w-7 text-right tabular-nums text-white/75">
                    {page.params[key]}
                  </span>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* 横向滤镜缩略预览卡列表（1:1 还原图3：智能高清 HOT / 去阴影 / 增亮 / 黑白 / 灰度 / 原图） */}
      <div className="shrink-0 border-t border-white/5 bg-[#14171b] px-3 py-2.5">
        <div className="mx-auto flex max-w-lg items-center gap-2.5 overflow-x-auto pb-0.5">
          {FILTERS.map((f) => (
            <FilterThumbCard
              key={f.id}
              id={f.id}
              label={f.label}
              hot={f.hot}
              active={page.filter === f.id}
              blob={page.filterThumbs?.[f.id]}
              fallbackBlob={page.thumb}
              onClick={() => void scanner.applyPageFilter(page.id, f.id)}
            />
          ))}
        </div>
      </div>

      {/* 底部操作栏（1:1 还原图3：重拍这张 | 左转 | 裁剪 | 存单图 | 青绿 ✓ 一键输出 A4 PDF） */}
      <footer className="shrink-0 border-t border-white/10 bg-[#101215] px-4 py-2.5">
        <div className="mx-auto flex max-w-lg items-center justify-between">
          <div className="flex items-center gap-5 sm:gap-7">
            <button
              type="button"
              onClick={onRetakeCurrent}
              disabled={busy || exporting}
              className="flex flex-col items-center gap-1 text-white/85 active:text-[#2dd4bf] disabled:opacity-40"
            >
              <Camera className="h-5 w-5" />
              <span className="text-[11px]">重拍这张</span>
            </button>

            <button
              type="button"
              onClick={() => void scanner.rotatePage(page.id, -90)}
              disabled={busy || exporting}
              className="flex flex-col items-center gap-1 text-white/85 active:text-[#2dd4bf] disabled:opacity-40"
            >
              <RotateCcw className="h-5 w-5" />
              <span className="text-[11px]">左转</span>
            </button>

            <button
              type="button"
              onClick={() => void scanner.openEditor(page.id)}
              disabled={busy || exporting}
              className="flex flex-col items-center gap-1 text-white/85 active:text-[#2dd4bf] disabled:opacity-40"
            >
              <Crop className="h-5 w-5" />
              <span className="text-[11px]">裁剪</span>
            </button>

            <button
              type="button"
              onClick={() => scanner.exportImage(page)}
              disabled={busy || exporting}
              className="flex flex-col items-center gap-1 text-white/85 active:text-[#2dd4bf] disabled:opacity-40"
            >
              <ImageDown className="h-5 w-5" />
              <span className="text-[11px]">存图片</span>
            </button>
          </div>

          {/* 右下角青绿色对勾按钮：一键生成并输出标准 A4 PDF */}
          <button
            type="button"
            onClick={() => void handleFinishA4Pdf()}
            disabled={busy || exporting || scanner.readyCount === 0}
            className="flex h-11 min-w-[76px] items-center justify-center gap-1.5 rounded-lg bg-[#14b8a6] px-4 font-semibold text-white shadow-lg shadow-[#14b8a6]/25 transition-transform active:scale-95 disabled:opacity-50"
            aria-label="生成并下载 A4 PDF"
          >
            {exporting ? (
              <>
                <Loader2 className="h-5 w-5 animate-spin" />
                <span className="text-xs">生成中</span>
              </>
            ) : (
              <>
                <Check className="h-6 w-6 stroke-[2.7]" />
                <span className="text-xs">A4 PDF</span>
              </>
            )}
          </button>
        </div>
      </footer>

      {/* A4 PDF 生成完成底部面板：支持微信/系统分享或再次下载 */}
      {exportedPdf && (
        <div
          className="fixed inset-0 z-50 flex items-end justify-center bg-black/65 p-4 backdrop-blur-[2px]"
          onClick={() => setExportedPdf(null)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md space-y-4 rounded-2xl border border-white/15 bg-[#1b1f26] p-5 text-white shadow-2xl"
          >
            <div className="flex items-center gap-3">
              <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-[#14b8a6]/20 text-[#2dd4bf]">
                <FileCheck2 className="h-6 w-6" />
              </div>
              <div className="min-w-0 flex-1">
                <h3 className="text-base font-semibold">标准 A4 PDF 已生成</h3>
                <p className="truncate text-xs text-white/65">
                  {exportedPdf.filename}（共 {exportedPdf.pageCount} 页 · A4 规格）
                </p>
              </div>
            </div>

            <div className="grid gap-2.5">
              {canNativeShare && (
                <button
                  type="button"
                  onClick={() => void handleSharePdf()}
                  className="flex h-11 w-full items-center justify-center gap-2 rounded-xl bg-[#14b8a6] text-sm font-semibold text-white active:opacity-90"
                >
                  <Share2 className="h-4 w-4" />
                  <span>发送 / 分享 PDF（微信、文件）</span>
                </button>
              )}

              <button
                type="button"
                onClick={() => scanner.redownloadExport(exportedPdf)}
                className={cn(
                  'flex h-11 w-full items-center justify-center gap-2 rounded-xl text-sm font-medium',
                  canNativeShare
                    ? 'border border-white/15 bg-white/10 text-white active:bg-white/15'
                    : 'bg-[#14b8a6] font-semibold text-white',
                )}
              >
                <FileDown className="h-4 w-4" />
                <span>下载保存 A4 PDF</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setExportedPdf(null)
                  scanner.resetAll()
                }}
                className="flex h-10 w-full items-center justify-center rounded-xl text-xs text-white/70 hover:text-white"
              >
                清空并扫描下一份文档
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
