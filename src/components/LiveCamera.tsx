import { useCallback, useEffect, useRef, useState } from 'react'
import { Camera, FileStack, ImagePlus, Sparkles, X, Zap, ZapOff } from 'lucide-react'
import { useObjectUrl } from '@/hooks/useObjectUrl'
import type { Quad } from '@/lib/scan/types'
import { cn } from '@/lib/utils'

export interface CapturedShot {
  blob: Blob
  /** 抓拍瞬间画面的 DataURL / ObjectURL，用于即时过渡到图2激光扫描 */
  width: number
  height: number
  /** 归一化 0..1 四角坐标；若实时未框中则为 null（交由后台全图精检） */
  normQuad: Quad | null
}

interface LiveCameraProps {
  /** 实时帧检测函数（调用 Worker 的 live-detect） */
  onDetectFrame: (bitmap: ImageBitmap) => Promise<{ normQuad: Quad | null; byModel: boolean }>
  /** 预热模型 */
  onWarmup: () => void
  /** 拍下一张照片 */
  onCapture: (shot: CapturedShot, multiMode: boolean) => void
  /** 从相册导入文件 */
  onImportFiles: (files: FileList) => void
  /** 已拍摄页数（用于多页模式缩略图角标与返回审阅台） */
  pageCount: number
  /** 最新一页缩略图 */
  latestThumb: Blob | null
  /** 点击关闭或点击多页缩略图进入图3审阅台 */
  onOpenReview: () => void
  /** 当前输出分辨率档位 */
  hdMode: boolean
  onToggleHd: () => void
  /** 默认单页还是多页 */
  initialMultiMode?: boolean
}

/** 保持四角顺序与上一帧最接近，防止旋转手机时四角跳变翻转 */
function alignQuadOrder(next: Quad, prev: Quad | null): Quad {
  if (!prev) return next
  let bestShift = 0
  let bestDist = Infinity
  for (let shift = 0; shift < 4; shift++) {
    let d = 0
    for (let i = 0; i < 4; i++) {
      const a = next[(i + shift) % 4]!
      const b = prev[i]!
      d += Math.hypot(a.x - b.x, a.y - b.y)
    }
    if (d < bestDist) {
      bestDist = d
      bestShift = shift
    }
  }
  return [
    next[bestShift % 4]!,
    next[(bestShift + 1) % 4]!,
    next[(bestShift + 2) % 4]!,
    next[(bestShift + 3) % 4]!,
  ]
}

function maxCornerDelta(a: Quad, b: Quad): number {
  let m = 0
  for (let i = 0; i < 4; i++) {
    m = Math.max(m, Math.hypot(a[i]!.x - b[i]!.x, a[i]!.y - b[i]!.y))
  }
  return m
}

function computeVideoRect(boxW: number, boxH: number, vidW: number, vidH: number) {
  if (!boxW || !boxH || !vidW || !vidH) {
    return { x: 0, y: 0, w: boxW, h: boxH }
  }
  const containScale = Math.min(boxW / vidW, boxH / vidH)
  const coverScale = Math.max(boxW / vidW, boxH / vidH)
  // 手机竖屏 3:4 画面裁切极小时铺满取景区（同图1）；宽屏电脑使用 contain 防止纸角被裁出视野
  const scale = coverScale / containScale <= 1.22 ? coverScale : containScale
  const w = vidW * scale
  const h = vidH * scale
  return {
    x: (boxW - w) / 2,
    y: (boxH - h) / 2,
    w,
    h,
  }
}

export function LiveCamera({
  onDetectFrame,
  onWarmup,
  onCapture,
  onImportFiles,
  pageCount,
  latestThumb,
  onOpenReview,
  hdMode,
  onToggleHd,
  initialMultiMode = false,
}: LiveCameraProps) {
  const stageRef = useRef<HTMLDivElement>(null)
  const videoRef = useRef<HTMLVideoElement>(null)
  const overlayRef = useRef<HTMLCanvasElement>(null)
  const fileInputRef = useRef<HTMLInputElement>(null)
  const sysCameraInputRef = useRef<HTMLInputElement>(null)

  const [multiMode, setMultiMode] = useState(initialMultiMode)
  const [autoSnap, setAutoSnap] = useState(false)
  const [torchOn, setTorchOn] = useState(false)
  const [torchSupported, setTorchSupported] = useState(false)
  const [cameraState, setCameraState] = useState<'starting' | 'live' | 'denied' | 'unavailable'>(
    'starting',
  )
  const [hint, setHint] = useState('将文档平放，自动框选四角')
  const [shutterFlash, setShutterFlash] = useState(false)
  const [videoLayout, setVideoLayout] = useState<{
    x: number
    y: number
    w: number
    h: number
  } | null>(null)

  const thumbUrl = useObjectUrl(latestThumb)

  const streamRef = useRef<MediaStream | null>(null)
  const targetQuadRef = useRef<Quad | null>(null)
  const displayQuadRef = useRef<Quad | null>(null)
  const lastSeenAtRef = useRef(0)
  const stableSinceRef = useRef(0)
  const autoCooldownUntilRef = useRef(0)
  const detectBusyRef = useRef(false)
  const snappingRef = useRef(false)
  const autoSnapRef = useRef(autoSnap)
  const multiModeRef = useRef(multiMode)

  useEffect(() => {
    autoSnapRef.current = autoSnap
  }, [autoSnap])

  useEffect(() => {
    multiModeRef.current = multiMode
  }, [multiMode])

  const updateLayout = useCallback(() => {
    const stage = stageRef.current
    const video = videoRef.current
    if (!stage || !video || !video.videoWidth || !video.videoHeight) return
    setVideoLayout(
      computeVideoRect(stage.clientWidth, stage.clientHeight, video.videoWidth, video.videoHeight),
    )
  }, [])

  const stopStream = useCallback(() => {
    streamRef.current?.getTracks().forEach((t) => t.stop())
    streamRef.current = null
    setTorchOn(false)
    setTorchSupported(false)
  }, [])

  const startCamera = useCallback(async () => {
    if (!navigator.mediaDevices?.getUserMedia) {
      setCameraState('unavailable')
      return
    }
    setCameraState('starting')
    stopStream()
    try {
      let stream: MediaStream
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          audio: false,
          video: {
            facingMode: { ideal: 'environment' },
            width: { ideal: hdMode ? 3200 : 2560 },
            height: { ideal: hdMode ? 2400 : 1920 },
          },
        })
      } catch {
        stream = await navigator.mediaDevices.getUserMedia({
          audio: false,
          video: { facingMode: 'environment' },
        })
      }
      streamRef.current = stream
      const track = stream.getVideoTracks()[0]
      if (track && 'getCapabilities' in track) {
        const caps = track.getCapabilities() as MediaTrackCapabilities & { torch?: boolean }
        setTorchSupported(Boolean(caps.torch))
      }
      const video = videoRef.current
      if (!video) {
        stream.getTracks().forEach((t) => t.stop())
        return
      }
      video.srcObject = stream
      await video.play()
      updateLayout()
      setCameraState('live')
      onWarmup()
    } catch (err) {
      const name = err instanceof DOMException ? err.name : ''
      setCameraState(name === 'NotAllowedError' ? 'denied' : 'unavailable')
    }
  }, [hdMode, onWarmup, stopStream, updateLayout])

  useEffect(() => {
    void startCamera()
    return () => stopStream()
  }, [startCamera, stopStream])

  useEffect(() => {
    const stage = stageRef.current
    if (!stage) return
    const ro = new ResizeObserver(() => updateLayout())
    ro.observe(stage)
    return () => ro.disconnect()
  }, [updateLayout])

  const toggleTorch = async () => {
    const track = streamRef.current?.getVideoTracks()[0]
    if (!track || !torchSupported) return
    const next = !torchOn
    try {
      await track.applyConstraints({
        advanced: [{ torch: next } as MediaTrackConstraintSet],
      })
      setTorchOn(next)
    } catch {
      /* 部分机型不支持动态切换 */
    }
  }

  const triggerCapture = useCallback(async () => {
    if (snappingRef.current) return
    const video = videoRef.current
    if (!video || video.readyState < 2 || !video.videoWidth || !video.videoHeight) return
    snappingRef.current = true
    setShutterFlash(true)
    setTimeout(() => setShutterFlash(false), 140)

    try {
      const maxCap = hdMode ? 3000 : 2400
      const vw = video.videoWidth
      const vh = video.videoHeight
      const scale = Math.min(1, maxCap / Math.max(vw, vh))
      const cw = Math.round(vw * scale)
      const ch = Math.round(vh * scale)

      const canvas = document.createElement('canvas')
      canvas.width = cw
      canvas.height = ch
      const ctx = canvas.getContext('2d')
      if (!ctx) throw new Error('画布初始化失败')
      ctx.drawImage(video, 0, 0, cw, ch)

      const activeQuad =
        performance.now() - lastSeenAtRef.current < 650
          ? (displayQuadRef.current ?? targetQuadRef.current)
          : null

      const blob = await new Promise<Blob>((resolve, reject) => {
        canvas.toBlob(
          (b) => (b ? resolve(b) : reject(new Error('拍照编码失败'))),
          'image/jpeg',
          0.93,
        )
      })

      autoCooldownUntilRef.current = performance.now() + 1600
      stableSinceRef.current = 0
      onCapture(
        {
          blob,
          width: cw,
          height: ch,
          normQuad: activeQuad ? (activeQuad.map((p) => ({ ...p })) as Quad) : null,
        },
        multiModeRef.current,
      )
    } finally {
      snappingRef.current = false
    }
  }, [hdMode, onCapture])

  // 实时检测与 60fps 平滑绘制青绿边框循环
  useEffect(() => {
    if (cameraState !== 'live') return
    let raf = 0
    let lastDetectAt = 0
    const sampleCanvas = document.createElement('canvas')
    const sampleCtx = sampleCanvas.getContext('2d', { willReadFrequently: true })

    const loop = (now: number) => {
      raf = requestAnimationFrame(loop)
      const video = videoRef.current
      const stage = stageRef.current
      const overlay = overlayRef.current
      if (!video || !stage || !overlay || video.readyState < 2 || !video.videoWidth) return

      // 1. 后台节流触发实时纸张四角检测（无排队积压）
      if (!detectBusyRef.current && now - lastDetectAt >= 95 && sampleCtx) {
        lastDetectAt = now
        const s = Math.min(1, 360 / Math.max(video.videoWidth, video.videoHeight))
        const sw = Math.max(2, Math.round(video.videoWidth * s))
        const sh = Math.max(2, Math.round(video.videoHeight * s))
        sampleCanvas.width = sw
        sampleCanvas.height = sh
        sampleCtx.drawImage(video, 0, 0, sw, sh)
        detectBusyRef.current = true
        createImageBitmap(sampleCanvas)
          .then((bitmap) => onDetectFrame(bitmap))
          .then(({ normQuad }) => {
            const tNow = performance.now()
            if (normQuad) {
              const aligned = alignQuadOrder(normQuad, targetQuadRef.current)
              const delta = targetQuadRef.current
                ? maxCornerDelta(aligned, targetQuadRef.current)
                : Infinity
              targetQuadRef.current = aligned
              lastSeenAtRef.current = tNow
              if (delta < 0.028) {
                if (!stableSinceRef.current) stableSinceRef.current = tNow
              } else {
                stableSinceRef.current = tNow
              }
              setHint(
                tNow - stableSinceRef.current > 350
                  ? autoSnapRef.current
                    ? '已锁定边框，保持稳定自动拍摄…'
                    : '已锁定纸张边框，点击快门拍摄'
                  : '请保持手机稳定',
              )
            } else if (tNow - lastSeenAtRef.current > 420) {
              targetQuadRef.current = null
              stableSinceRef.current = 0
              setHint('将文档平放，让纸张四角进入取景画面')
            }
          })
          .catch(() => {
            /* 忽略单帧异常 */
          })
          .finally(() => {
            detectBusyRef.current = false
          })
      }

      // 2. 平滑插值四角坐标，获得丝滑吸附动画
      const target = targetQuadRef.current
      const alive = target && now - lastSeenAtRef.current < 450
      if (alive && target) {
        const cur = displayQuadRef.current
        if (!cur) {
          displayQuadRef.current = target.map((p) => ({ ...p })) as Quad
        } else {
          const alpha = 0.34
          displayQuadRef.current = cur.map((p, i) => ({
            x: p.x + (target[i]!.x - p.x) * alpha,
            y: p.y + (target[i]!.y - p.y) * alpha,
          })) as Quad
        }
      } else {
        displayQuadRef.current = null
      }

      // 3. 自动快门触发判定
      if (
        autoSnapRef.current &&
        alive &&
        stableSinceRef.current > 0 &&
        now - stableSinceRef.current >= 780 &&
        now > autoCooldownUntilRef.current
      ) {
        void triggerCapture()
      }

      // 4. 在覆盖层画布绘制扫描全能王同款青绿色实时贴合边框（#2dd4bf）
      const boxW = stage.clientWidth
      const boxH = stage.clientHeight
      const dpr = Math.min(window.devicePixelRatio || 1, 2)
      const targetW = Math.max(1, Math.round(boxW * dpr))
      const targetH = Math.max(1, Math.round(boxH * dpr))
      if (overlay.width !== targetW || overlay.height !== targetH) {
        overlay.width = targetW
        overlay.height = targetH
      }
      const ctx = overlay.getContext('2d')
      if (!ctx) return
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
      ctx.clearRect(0, 0, boxW, boxH)

      const q = displayQuadRef.current
      if (q) {
        const rect = computeVideoRect(boxW, boxH, video.videoWidth, video.videoHeight)
        const pts = q.map((p) => ({
          x: rect.x + p.x * rect.w,
          y: rect.y + p.y * rect.h,
        }))

        ctx.save()
        ctx.beginPath()
        ctx.moveTo(pts[0]!.x, pts[0]!.y)
        ctx.lineTo(pts[1]!.x, pts[1]!.y)
        ctx.lineTo(pts[2]!.x, pts[2]!.y)
        ctx.lineTo(pts[3]!.x, pts[3]!.y)
        ctx.closePath()

        ctx.fillStyle = 'rgba(45, 212, 191, 0.16)'
        ctx.fill()

        ctx.shadowColor = 'rgba(45, 212, 191, 0.55)'
        ctx.shadowBlur = 10
        ctx.strokeStyle = '#2dd4bf'
        ctx.lineWidth = 3
        ctx.lineJoin = 'round'
        ctx.stroke()

        // 四角锚点高亮圆点
        ctx.shadowBlur = 0
        for (const pt of pts) {
          ctx.beginPath()
          ctx.arc(pt.x, pt.y, 4.5, 0, Math.PI * 2)
          ctx.fillStyle = '#2dd4bf'
          ctx.fill()
          ctx.lineWidth = 1.5
          ctx.strokeStyle = '#ffffff'
          ctx.stroke()
        }
        ctx.restore()
      }
    }

    raf = requestAnimationFrame(loop)
    return () => cancelAnimationFrame(raf)
  }, [cameraState, onDetectFrame, triggerCapture])

  return (
    <div
      className="fixed inset-0 z-40 flex flex-col bg-black text-white select-none"
      style={{
        paddingTop: 'env(safe-area-inset-top)',
        paddingBottom: 'env(safe-area-inset-bottom)',
      }}
    >
      {/* 顶部相机控制栏（同图1） */}
      <header className="flex h-12 shrink-0 items-center justify-between bg-black px-4">
        <button
          type="button"
          onClick={() => {
            if (pageCount > 0) onOpenReview()
            else void startCamera()
          }}
          className="flex h-9 w-9 items-center justify-center rounded-full text-white/90 active:bg-white/10"
          aria-label={pageCount > 0 ? '返回预览' : '刷新相机'}
        >
          <X className="h-6 w-6" />
        </button>

        <div className="flex items-center gap-5">
          <button
            type="button"
            onClick={() => void toggleTorch()}
            disabled={!torchSupported}
            className={cn(
              'flex h-9 w-9 items-center justify-center rounded-full transition-opacity',
              torchSupported ? 'text-white active:bg-white/10' : 'opacity-35',
              torchOn && 'text-[#2dd4bf]',
            )}
            title={torchSupported ? '闪光灯' : '当前浏览器不支持控制闪光灯'}
            aria-label="闪光灯"
          >
            {torchOn ? <Zap className="h-5 w-5 fill-current" /> : <ZapOff className="h-5 w-5" />}
          </button>

          <button
            type="button"
            onClick={() => setAutoSnap((v) => !v)}
            className={cn(
              'flex items-center gap-1 rounded-full px-2.5 py-1 text-xs font-medium transition-colors',
              autoSnap ? 'bg-[#2dd4bf]/20 text-[#2dd4bf] ring-1 ring-[#2dd4bf]' : 'text-white/85',
            )}
            title="稳定后自动拍照"
          >
            <Sparkles className="h-4 w-4" />
            <span>{autoSnap ? '自动拍' : '手动'}</span>
          </button>

          <button
            type="button"
            onClick={onToggleHd}
            className={cn(
              'rounded border px-1.5 py-0.5 text-[11px] font-bold tracking-tight transition-colors',
              hdMode
                ? 'border-[#2dd4bf] bg-[#2dd4bf] text-black'
                : 'border-white/80 bg-white text-black',
            )}
            title="切换输出清晰度"
          >
            {hdMode ? '超清' : 'HD'}
          </button>
        </div>
      </header>

      {/* 中间实时取景与青绿边框画布（同图1） */}
      <div ref={stageRef} className="relative min-h-0 flex-1 overflow-hidden bg-[#0c1012]">
        <video
          ref={videoRef}
          playsInline
          muted
          autoPlay
          onLoadedMetadata={updateLayout}
          style={
            videoLayout
              ? {
                  position: 'absolute',
                  left: `${videoLayout.x}px`,
                  top: `${videoLayout.y}px`,
                  width: `${videoLayout.w}px`,
                  height: `${videoLayout.h}px`,
                }
              : undefined
          }
          className={cn(
            ' max-w-none object-fill',
            !videoLayout && 'h-full w-full object-cover',
            cameraState !== 'live' && 'opacity-0',
          )}
        />

        <canvas ref={overlayRef} className="pointer-events-none absolute inset-0 h-full w-full" />

        {/* 快门闪白反馈 */}
        {shutterFlash && <div className="pointer-events-none absolute inset-0 bg-white/60" />}

        {/* 相机未授权或设备无摄像头时的引导回退 */}
        {cameraState !== 'live' && (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-4 px-6 text-center">
            {cameraState === 'starting' ? (
              <>
                <div className="h-10 w-10 animate-spin rounded-full border-2 border-white/20 border-t-[#2dd4bf]" />
                <p className="text-sm text-white/75">正在开启高清后置相机…</p>
              </>
            ) : (
              <>
                <div className="flex h-16 w-16 items-center justify-center rounded-full bg-white/10 text-[#2dd4bf]">
                  <Camera className="h-8 w-8" />
                </div>
                <div className="space-y-1.5">
                  <p className="text-base font-medium">
                    {cameraState === 'denied'
                      ? '需要开启相机权限以实时框选文档'
                      : '未能打开实时取景相机'}
                  </p>
                  <p className="max-w-xs text-xs text-white/60">
                    请在浏览器地址栏允许访问摄像头，或直接使用下方系统拍照 /
                    导入相册图片，同样自动裁边输出 A4 PDF。
                  </p>
                </div>
                <div className="flex flex-wrap justify-center gap-3 pt-1">
                  <button
                    type="button"
                    onClick={() => void startCamera()}
                    className="rounded-full bg-[#14b8a6] px-5 py-2 text-sm font-medium text-white active:opacity-90"
                  >
                    重新开启实时相机
                  </button>
                  <button
                    type="button"
                    onClick={() => sysCameraInputRef.current?.click()}
                    className="rounded-full border border-white/25 bg-white/10 px-5 py-2 text-sm font-medium text-white active:bg-white/20"
                  >
                    调用系统相机拍照
                  </button>
                </div>
              </>
            )}
          </div>
        )}

        {/* 顶部轻提示胶囊 */}
        {cameraState === 'live' && (
          <div className="pointer-events-none absolute inset-x-0 top-3 flex justify-center px-4">
            <span className="rounded-full bg-black/55 px-3.5 py-1 text-xs text-white/90 backdrop-blur-md">
              {hint}
            </span>
          </div>
        )}

        {/* 底部「单页 | 多页」胶囊切换器（同图1） */}
        <div className="absolute inset-x-0 bottom-4 flex justify-center">
          <div className="flex items-center rounded-full bg-black/60 p-1 backdrop-blur-md">
            <button
              type="button"
              onClick={() => setMultiMode(false)}
              className={cn(
                'rounded-full px-5 py-1.5 text-xs font-medium transition-colors',
                !multiMode ? 'bg-white/25 text-white' : 'text-white/70',
              )}
            >
              单页
            </button>
            <button
              type="button"
              onClick={() => setMultiMode(true)}
              className={cn(
                'rounded-full px-5 py-1.5 text-xs font-medium transition-colors',
                multiMode ? 'bg-white/25 text-white' : 'text-white/70',
              )}
            >
              多页
            </button>
          </div>
        </div>
      </div>

      {/* 底部快门操作台（同图1） */}
      <footer className="shrink-0 bg-black px-6 pb-5 pt-2.5">
        <div className="mb-3 flex items-center justify-center gap-6 text-xs">
          <span className="text-white/45">拍图转 PDF</span>
          <span className="relative font-semibold text-[#2dd4bf]">
            扫描
            <span className="absolute -top-1.5 left-1/2 h-1 w-1 -translate-x-1/2 rounded-full bg-[#2dd4bf]" />
          </span>
          <span className="text-white/45">A4 高清</span>
        </div>

        <div className="mx-auto flex max-w-md items-center justify-between">
          {/* 左侧：已拍缩略图栈（进入图3导出 A4 PDF）或模式切换 */}
          <div className="flex w-20 justify-start">
            {pageCount > 0 ? (
              <button
                type="button"
                onClick={onOpenReview}
                className="relative flex flex-col items-center gap-1"
              >
                <div className="relative h-12 w-10 overflow-hidden rounded-md border border-white/40 bg-white/10">
                  {thumbUrl ? (
                    <img src={thumbUrl} alt="已拍页" className="h-full w-full object-cover" />
                  ) : (
                    <FileStack className="m-auto h-5 w-5 text-white/70" />
                  )}
                  <span className="absolute -right-1 -top-1 flex h-5 min-w-5 items-center justify-center rounded-full bg-[#14b8a6] px-1 text-[11px] font-bold text-white">
                    {pageCount}
                  </span>
                </div>
                <span className="text-[11px] text-[#2dd4bf]">完成 ({pageCount})</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={() => sysCameraInputRef.current?.click()}
                className="flex flex-col items-center gap-1 text-white/80 active:text-white"
              >
                <Camera className="h-6 w-6" />
                <span className="text-[11px]">系统相机</span>
              </button>
            )}
          </div>

          {/* 中间：扫描全能王标志性青绿外环大圆快门 */}
          <button
            type="button"
            onClick={() => {
              if (cameraState === 'live') void triggerCapture()
              else sysCameraInputRef.current?.click()
            }}
            aria-label="拍照扫描"
            className="group flex h-[74px] w-[74px] items-center justify-center rounded-full border-[3.5px] border-[#2dd4bf] p-1 transition-transform active:scale-95"
          >
            <span className="h-full w-full rounded-full bg-white transition-transform group-active:scale-90" />
          </button>

          {/* 右侧：导入图片（同图1） */}
          <div className="flex w-20 justify-end">
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="flex flex-col items-center gap-1 text-white/85 active:text-white"
            >
              <ImagePlus className="h-6 w-6" />
              <span className="text-[11px]">导入图片</span>
            </button>
          </div>
        </div>
      </footer>

      <input
        ref={fileInputRef}
        type="file"
        accept="image/*"
        multiple
        className="hidden"
        onChange={(e) => {
          if (e.target.files?.length) onImportFiles(e.target.files)
          e.target.value = ''
        }}
      />
      <input
        ref={sysCameraInputRef}
        type="file"
        accept="image/*"
        capture="environment"
        className="hidden"
        onChange={(e) => {
          if (e.target.files?.length) onImportFiles(e.target.files)
          e.target.value = ''
        }}
      />
    </div>
  )
}
