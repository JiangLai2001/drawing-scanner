import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent as RPointerEvent,
} from 'react'
import type { Point, Quad } from '@/lib/scan/types'
import { cn } from '@/lib/utils'

const LOUPE = 120
const LOUPE_RADIUS = 26 // 放大镜取原图半径（像素），约 2.3× 放大
const HANDLE_PX = 9

interface CropCanvasProps {
  previewUrl: string | null
  srcWidth: number
  srcHeight: number
  previewWidth: number
  previewHeight: number
  quad: Quad | null
  disabled?: boolean
  onChange: (quad: Quad) => void
}

function fullQuad(w: number, h: number): Quad {
  return [
    { x: 0, y: 0 },
    { x: w, y: 0 },
    { x: w, y: h },
    { x: 0, y: h },
  ]
}

const CORNER_OFFSET: Array<[number, number]> = [
  [1, 1],
  [-1, 1],
  [-1, -1],
  [1, -1],
]

export function CropCanvas({
  previewUrl,
  srcWidth,
  srcHeight,
  previewWidth,
  previewHeight,
  quad,
  disabled,
  onChange,
}: CropCanvasProps) {
  const containerRef = useRef<HTMLDivElement>(null)
  const svgRef = useRef<SVGSVGElement>(null)
  const imgRef = useRef<HTMLImageElement>(null)
  const loupeRef = useRef<HTMLCanvasElement>(null)
  const [box, setBox] = useState({ width: 0, height: 0 })
  const [drag, setDrag] = useState<{ index: number; x: number; y: number } | null>(null)

  const sw = srcWidth || previewWidth || 1
  const sh = srcHeight || previewHeight || 1
  const pw = previewWidth || sw
  const ph = previewHeight || sh
  const q = quad ?? fullQuad(sw, sh)

  useEffect(() => {
    const el = containerRef.current
    if (!el) return
    const ro = new ResizeObserver((entries) => {
      const r = entries[0]?.contentRect
      if (r) setBox({ width: r.width, height: r.height })
    })
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  const scale = Math.min(box.width / sw, box.height / sh)
  const dw = sw * scale
  const dh = sh * scale

  const toImage = useCallback(
    (clientX: number, clientY: number): Point => {
      const rect = svgRef.current?.getBoundingClientRect()
      const left = rect?.left ?? 0
      const top = rect?.top ?? 0
      return {
        x: Math.min(sw, Math.max(0, (clientX - left) / scale)),
        y: Math.min(sh, Math.max(0, (clientY - top) / scale)),
      }
    },
    [scale, sh, sw],
  )

  const drawLoupe = useCallback(
    (pt: Point, clientX: number, clientY: number, index: number) => {
      const canvas = loupeRef.current
      const img = imgRef.current
      if (!canvas || !img || !img.complete) return
      const ctx = canvas.getContext('2d')
      if (!ctx) return
      const ix = (pt.x / sw) * pw
      const iy = (pt.y / sh) * ph
      ctx.clearRect(0, 0, LOUPE, LOUPE)
      ctx.save()
      ctx.beginPath()
      ctx.arc(LOUPE / 2, LOUPE / 2, LOUPE / 2 - 2, 0, Math.PI * 2)
      ctx.clip()
      ctx.drawImage(
        img,
        ix - LOUPE_RADIUS,
        iy - LOUPE_RADIUS,
        LOUPE_RADIUS * 2,
        LOUPE_RADIUS * 2,
        0,
        0,
        LOUPE,
        LOUPE,
      )
      ctx.restore()
      ctx.strokeStyle = 'rgba(56, 189, 248, 0.9)'
      ctx.lineWidth = 1
      ctx.beginPath()
      ctx.moveTo(LOUPE / 2 - 12, LOUPE / 2)
      ctx.lineTo(LOUPE / 2 + 12, LOUPE / 2)
      ctx.moveTo(LOUPE / 2, LOUPE / 2 - 12)
      ctx.lineTo(LOUPE / 2, LOUPE / 2 + 12)
      ctx.stroke()
      const [sx, sy] = CORNER_OFFSET[index]!
      const gap = 28
      const x = clientX + sx * gap - (sx < 0 ? LOUPE : 0)
      const y = clientY + sy * gap - (sy < 0 ? LOUPE : 0)
      canvas.style.transform = `translate(${x}px, ${y}px)`
    },
    [ph, pw, sh, sw],
  )

  const onPointerDown = (e: RPointerEvent<SVGSVGElement>) => {
    if (disabled) return
    e.preventDefault()
    const pt = toImage(e.clientX, e.clientY)
    let best = 0
    let bestD = Infinity
    q.forEach((c, i) => {
      const d = Math.hypot(c.x - pt.x, c.y - pt.y)
      if (d < bestD) {
        bestD = d
        best = i
      }
    })
    setDrag({ index: best, x: pt.x, y: pt.y })
    svgRef.current?.setPointerCapture(e.pointerId)
    drawLoupe(pt, e.clientX, e.clientY, best)
  }

  const onPointerMove = (e: RPointerEvent<SVGSVGElement>) => {
    if (!drag) return
    const pt = toImage(e.clientX, e.clientY)
    const next = q.map((c, i) => (i === drag.index ? pt : c)) as Quad
    onChange(next)
    drawLoupe(pt, e.clientX, e.clientY, drag.index)
  }

  const onPointerUp = () => setDrag(null)

  const outside = useMemo(() => `M0 0 H${sw} V${sh} H0 Z`, [sh, sw])
  const inside = useMemo(
    () => `M${q[0].x} ${q[0].y} L${q[1].x} ${q[1].y} L${q[2].x} ${q[2].y} L${q[3].x} ${q[3].y} Z`,
    [q],
  )
  const handleR = HANDLE_PX / Math.max(scale, 1e-6)
  const stroke = 1.5 / Math.max(scale, 1e-6)

  return (
    <div
      ref={containerRef}
      className="relative flex h-full w-full items-center justify-center overflow-hidden"
    >
      {previewUrl && scale > 0 && (
        <div className="relative" style={{ width: dw, height: dh }}>
          <img
            ref={imgRef}
            src={previewUrl}
            alt="原图"
            className="block h-full w-full select-none"
            draggable={false}
          />
          <svg
            ref={svgRef}
            viewBox={`0 0 ${sw} ${sh}`}
            className={cn(
              'absolute inset-0 h-full w-full touch-none select-none',
              drag ? 'cursor-grabbing' : 'cursor-crosshair',
              disabled && 'pointer-events-none',
            )}
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={onPointerUp}
            onPointerCancel={onPointerUp}
          >
            <path d={`${outside} ${inside}`} fillRule="evenodd" fill="rgba(15, 23, 42, 0.55)" />
            <polygon
              points={q.map((p) => `${p.x},${p.y}`).join(' ')}
              fill="none"
              stroke="#0ea5e9"
              strokeWidth={stroke * 2}
              strokeLinejoin="round"
            />
            {q.map((p, i) => (
              <circle
                key={i}
                cx={p.x}
                cy={p.y}
                r={handleR}
                fill="#ffffff"
                stroke="#0ea5e9"
                strokeWidth={stroke * 2}
                className="cursor-grab"
              />
            ))}
          </svg>
        </div>
      )}
      <canvas
        ref={loupeRef}
        width={LOUPE}
        height={LOUPE}
        className={cn(
          'pointer-events-none fixed left-0 top-0 z-20 rounded-full shadow-xl ring-2 ring-sky-400',
          drag ? 'opacity-100' : 'opacity-0',
        )}
      />
    </div>
  )
}
