import type { EnhanceParams } from './enhance'

export type FilterId = 'original' | 'magic' | 'lighten' | 'gray' | 'bw'

/** 三个可调维度，取值 0..100 */
export interface ScanParams {
  enhance: number
  deshadow: number
  sharpen: number
}

export interface FilterDef {
  id: FilterId
  label: string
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
  { id: 'original', label: '原图', defaults: { enhance: 0, deshadow: 0, sharpen: 0 }, sliders: [] },
  {
    id: 'magic',
    label: '智能高清',
    defaults: { enhance: 60, deshadow: 90, sharpen: 50 },
    sliders: ['enhance', 'deshadow', 'sharpen'],
  },
  {
    id: 'lighten',
    label: '增亮',
    defaults: { enhance: 40, deshadow: 70, sharpen: 20 },
    sliders: ['enhance', 'deshadow', 'sharpen'],
  },
  {
    id: 'gray',
    label: '灰度',
    defaults: { enhance: 60, deshadow: 90, sharpen: 40 },
    sliders: ['enhance', 'deshadow', 'sharpen'],
  },
  {
    id: 'bw',
    label: '黑白',
    defaults: { enhance: 40, deshadow: 90, sharpen: 0 },
    sliders: ['enhance', 'deshadow'],
  },
]

export function getFilter(id: FilterId): FilterDef {
  return FILTERS.find((f) => f.id === id) ?? FILTERS[1]!
}

const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v)
const t = (v: number) => clamp01(v / 100)

/** 滤镜 + 滑杆 → 增强参数 */
export function toEnhanceParams(filter: FilterId, params: ScanParams): EnhanceParams {
  const e = t(params.enhance)
  const d = t(params.deshadow)
  const s = t(params.sharpen)
  switch (filter) {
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
  // 小窗口 + 低 k：细笔画和蓝笔迹能还原出来
  let window = Math.round(width / 80)
  if (window % 2 === 0) window++
  window = Math.min(31, Math.max(9, window))
  const k = 0.05 + 0.15 * t(params.enhance)
  return { window, k }
}
