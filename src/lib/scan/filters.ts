import type { EnhanceParams } from './enhance'

export type FilterId = 'magic' | 'deshadow' | 'lighten' | 'bw' | 'gray' | 'original'

/** 三个可调维度，取值 0..100 */
export interface ScanParams {
  enhance: number
  deshadow: number
  sharpen: number
}

export interface FilterDef {
  id: FilterId
  label: string
  hot?: boolean
  defaults: ScanParams
  /** 该滤镜展示哪些滑杆 */
  sliders: (keyof ScanParams)[]
}

export const SLIDER_LABELS: Record<keyof ScanParams, string> = {
  enhance: '增强',
  deshadow: '去阴影',
  sharpen: '锐化',
}

export const FILTERS: FilterDef[] = [
  {
    id: 'magic',
    label: '智能高清',
    hot: true,
    defaults: { enhance: 65, deshadow: 92, sharpen: 52 },
    sliders: ['enhance', 'deshadow', 'sharpen'],
  },
  {
    id: 'deshadow',
    label: '去阴影',
    defaults: { enhance: 42, deshadow: 100, sharpen: 32 },
    sliders: ['enhance', 'deshadow', 'sharpen'],
  },
  {
    id: 'lighten',
    label: '增亮',
    defaults: { enhance: 45, deshadow: 75, sharpen: 25 },
    sliders: ['enhance', 'deshadow', 'sharpen'],
  },
  {
    id: 'bw',
    label: '黑白',
    defaults: { enhance: 42, deshadow: 92, sharpen: 0 },
    sliders: ['enhance', 'deshadow'],
  },
  {
    id: 'gray',
    label: '灰度',
    defaults: { enhance: 60, deshadow: 90, sharpen: 40 },
    sliders: ['enhance', 'deshadow', 'sharpen'],
  },
  {
    id: 'original',
    label: '原图',
    defaults: { enhance: 0, deshadow: 0, sharpen: 0 },
    sliders: [],
  },
]

export function getFilter(id: FilterId): FilterDef {
  return FILTERS.find((f) => f.id === id) ?? FILTERS[0]!
}

const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v)
const t = (v: number) => clamp01(v / 100)

/** 滤镜 + 滑杆 → 增强参数 */
export function toEnhanceParams(filter: FilterId, params: ScanParams): EnhanceParams {
  const e = t(params.enhance)
  const d = t(params.deshadow)
  const s = t(params.sharpen)
  switch (filter) {
    case 'deshadow':
      return {
        normalize: d,
        contrast: 0.3 + 0.45 * e,
        clahe: 1.0 * e,
        sharpen: 0.7 * s,
        saturation: 1.04,
        gamma: 1.03,
      }
    case 'lighten':
      return {
        normalize: 0.85 * d,
        contrast: 0.2 + 0.4 * e,
        clahe: 0.8 * e,
        sharpen: 0.5 * s,
        saturation: 1.04,
        gamma: 1.08,
      }
    case 'gray':
    case 'bw':
      return {
        normalize: d,
        contrast: 0.4 + 0.6 * e,
        clahe: 1.2 * e,
        sharpen: 0,
        saturation: 0,
        gamma: 1,
      }
    case 'original':
      return { normalize: 0, contrast: 0, clahe: 0, sharpen: 0, saturation: 1, gamma: 1 }
    default:
      return {
        normalize: d,
        contrast: 0.4 + 0.6 * e,
        clahe: 2.2 * e,
        sharpen: s,
        saturation: 1.12,
        gamma: 1,
      }
  }
}

/** 黑白模式的 Sauvola 参数：增强越高 k 越大 → 背景更干净、笔画更细 */
export function binarizeParams(params: ScanParams, width: number): { window: number; k: number } {
  let window = Math.round(width / 80)
  if (window % 2 === 0) window++
  window = Math.min(31, Math.max(9, window))
  const k = 0.05 + 0.15 * t(params.enhance)
  return { window, k }
}
