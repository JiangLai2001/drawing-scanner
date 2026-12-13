import { useEffect, useRef, useState } from 'react'
import { ImagePlus, Sparkles, X, ZapOff } from 'lucide-react'
import { useObjectUrl } from '@/hooks/useObjectUrl'

interface LaserScanStageProps {
  /** 抓拍原图（作为暗化背景底图，还原图2视觉层次） */
  sourceBlob: Blob | null
  /** 透视拉正后的未增强底图 */
  rawBlob: Blob | null
  /** 智能高清增强后的结果图（就绪后随扫描光束实时显影） */
  enhancedBlob: Blob | null
  width: number
  height: number
  /** 图像处理是否已完成 */
  ready: boolean
  /** 扫描动画结束回调 → 进入图3审阅台 */
  onComplete: () => void
}

export function LaserScanStage({
  sourceBlob,
  rawBlob,
  enhancedBlob,
  width,
  height,
  ready,
  onComplete,
}: LaserScanStageProps) {
  const sourceUrl = useObjectUrl(sourceBlob)
  const rawUrl = useObjectUrl(rawBlob)
  const enhancedUrl = useObjectUrl(enhancedBlob)

  const [pct, setPct] = useState(4)
  const [entered, setEntered] = useState(false)
  const readyRef = useRef(ready)
  const doneCalledRef = useRef(false)

  useEffect(() => {
    readyRef.current = ready
  }, [ready])

  useEffect(() => {
    const id = requestAnimationFrame(() => setEntered(true))
    return () => cancelAnimationFrame(id)
  }, [])

  useEffect(() => {
    let raf = 0
    let last = performance.now()
    let cur = 4

    const tick = (now: number) => {
      const dt = Math.min(64, now - last)
      last = now

      if (!readyRef.current) {
        // 后台还在做高精度裁边与去阴影增强时，扫描线平缓推进至 82%
        const remaining = Math.max(0, 82 - cur)
        cur += remaining * (dt / 520)
      } else {
        // 增强结果已就绪，激光束匀速扫到底部 100% 完成显影
        cur = Math.min(100, cur + dt * 0.19)
      }

      setPct(cur)

      if (cur >= 100 && readyRef.current) {
        if (!doneCalledRef.current) {
          doneCalledRef.current = true
          setTimeout(() => onComplete(), 90)
        }
        return
      }
      raf = requestAnimationFrame(tick)
    }

    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [onComplete])

  const aspect = width > 0 && height > 0 ? `${width} / ${height}` : '210 / 297'
  const baseDocUrl = rawUrl ?? enhancedUrl ?? sourceUrl

  return (
    <div
      className="fixed inset-0 z-50 flex flex-col bg-black text-white select-none"
      style={{
        paddingTop: 'env(safe-area-inset-top)',
        paddingBottom: 'env(safe-area-inset-bottom)',
      }}
    >
      {/* 保持与图1/图2一致的顶部相机栏外观 */}
      <header className="flex h-12 shrink-0 items-center justify-between bg-black px-4 opacity-80">
        <X className="h-6 w-6 text-white/80" />
        <div className="flex items-center gap-5">
          <ZapOff className="h-5 w-5 text-white/40" />
          <Sparkles className="h-5 w-5 text-white/80" />
          <span className="rounded bg-white px-1.5 py-0.5 text-[11px] font-bold text-black">
            HD
          </span>
        </div>
      </header>

      {/* 中间透视拉正纸张 + 青绿激光束从上至下扫描（1:1 还原图2） */}
      <div className="relative flex min-h-0 flex-1 items-center justify-center overflow-hidden bg-[#0c1012] p-5">
        {sourceUrl && (
          <img
            src={sourceUrl}
            alt=""
            className="pointer-events-none absolute inset-0 h-full w-full object-cover opacity-45"
          />
        )}
        <div className="pointer-events-none absolute inset-0 bg-black/35" />

        {/* 拉正后的文档卡片 */}
        <div
          style={{ aspectRatio: aspect }}
          className={`relative z-10 max-h-[88%] max-w-[88%] overflow-hidden rounded-[3px] bg-white shadow-2xl transition-all duration-300 ease-out ${
            entered ? 'scale-100 opacity-100' : 'scale-90 opacity-70'
          }`}
        >
          {/* 下层：拉正但尚未去阴影的原稿 */}
          {baseDocUrl && (
            <img
              src={baseDocUrl}
              alt="正在拉正"
              className="block h-full w-full object-contain brightness-90"
            />
          )}

          {/* 上层：随激光线向下扫过实时显影出纯白「智能高清」效果 */}
          {enhancedUrl && (
            <img
              src={enhancedUrl}
              alt="智能高清显影"
              style={{ clipPath: `inset(0 0 ${Math.max(0, 100 - pct)}% 0)` }}
              className="absolute inset-0 block h-full w-full object-contain"
            />
          )}

          {/* 扫描全能王标志性青绿色渐变光幕 + 亮青扫描横线 */}
          <div style={{ top: `${pct}%` }} className="pointer-events-none absolute inset-x-0 z-20">
            <div
              className="h-20 w-full -translate-y-full"
              style={{
                background:
                  'linear-gradient(to bottom, rgba(45, 212, 191, 0) 0%, rgba(45, 212, 191, 0.14) 55%, rgba(45, 212, 191, 0.42) 100%)',
              }}
            />
            <div
              className="h-[3.5px] w-full bg-[#2dd4bf]"
              style={{
                boxShadow:
                  '0 0 14px 3px rgba(45, 212, 191, 0.9), 0 0 4px 1px rgba(255, 255, 255, 0.85)',
              }}
            />
          </div>
        </div>

        {/* 底部胶囊提示 */}
        <div className="pointer-events-none absolute inset-x-0 bottom-4 flex justify-center">
          <span className="rounded-full bg-black/65 px-4 py-1.5 text-xs font-medium text-[#2dd4bf] backdrop-blur-md">
            正在自动裁边与智能高清增强…
          </span>
        </div>
      </div>

      {/* 底部快门栏置灰过渡（同图2） */}
      <footer className="shrink-0 bg-black px-6 pb-5 pt-2.5 opacity-75">
        <div className="mb-3 flex items-center justify-center text-xs font-semibold text-[#2dd4bf]">
          扫描
        </div>
        <div className="mx-auto flex max-w-md items-center justify-between">
          <div className="w-20" />
          <div className="flex h-[74px] w-[74px] items-center justify-center rounded-full border-[3.5px] border-[#2dd4bf]/70 p-1">
            <span className="h-full w-full rounded-full bg-white/85" />
          </div>
          <div className="flex w-20 justify-end">
            <div className="flex flex-col items-center gap-1 text-white/60">
              <ImagePlus className="h-6 w-6" />
              <span className="text-[11px]">导入图片</span>
            </div>
          </div>
        </div>
      </footer>
    </div>
  )
}
