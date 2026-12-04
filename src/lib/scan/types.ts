/** 平面点（像素坐标） */
export interface Point {
  x: number
  y: number
}

/** 文档四角，顺序固定为 左上、右上、右下、左下 */
export type Quad = [Point, Point, Point, Point]

/** RGBA 8 位图，与 ImageData 同构 */
export interface RgbImage {
  width: number
  height: number
  data: Uint8ClampedArray
}

/** 单通道浮点平面，取值范围 0..255 */
export type Plane = Float32Array

export function createRgb(width: number, height: number): RgbImage {
  return { width, height, data: new Uint8ClampedArray(width * height * 4) }
}
