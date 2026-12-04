/**
 * CLAHE（限制对比度自适应直方图均衡）。
 * 图像切成 tilesX × tilesY 块，每块做直方图裁剪 + 重分配得到映射表，
 * 像素值由周围 4 块映射表双线性插值得到，避免块边界。
 * clipLimit 为相对均匀分布的倍率（1 = 不裁剪）。
 */
export function clahe(
  gray: Uint8Array,
  w: number,
  h: number,
  tilesX = 8,
  tilesY = 8,
  clipLimit = 2,
): Uint8Array {
  const out = new Uint8Array(gray.length)
  if (clipLimit <= 1) {
    out.set(gray)
    return out
  }
  const tileW = Math.ceil(w / tilesX)
  const tileH = Math.ceil(h / tilesY)
  const luts = new Uint8Array(tilesX * tilesY * 256)
  const hist = new Float64Array(256)
  const limit = (clipLimit * (tileW * tileH)) / 256

  for (let ty = 0; ty < tilesY; ty++) {
    for (let tx = 0; tx < tilesX; tx++) {
      const x0 = tx * tileW
      const y0 = ty * tileH
      const x1 = Math.min(w, x0 + tileW)
      const y1 = Math.min(h, y0 + tileH)
      hist.fill(0)
      let total = 0
      for (let y = y0; y < y1; y++) {
        const row = y * w
        for (let x = x0; x < x1; x++) {
          hist[gray[row + x]!]!++
        }
      }
      total = (x1 - x0) * (y1 - y0)
      // 裁剪并把超出部分平均分回所有灰度级
      let excess = 0
      for (let i = 0; i < 256; i++) {
        if (hist[i]! > limit) {
          excess += hist[i]! - limit
          hist[i] = limit
        }
      }
      const bonus = excess / 256
      const lut = luts.subarray((ty * tilesX + tx) * 256, (ty * tilesX + tx + 1) * 256)
      let cdf = 0
      for (let i = 0; i < 256; i++) {
        cdf += hist[i]! + bonus
        lut[i] = Math.min(255, Math.round((cdf / total) * 255))
      }
    }
  }

  for (let ty = 0; ty < tilesY; ty++) {
    const y0 = ty * tileH
    const y1 = Math.min(h, y0 + tileH)
    for (let tx = 0; tx < tilesX; tx++) {
      const x0 = tx * tileW
      const x1 = Math.min(w, x0 + tileW)
      const base = (ty * tilesX + tx) * 256
      const baseR = (ty * tilesX + Math.min(tilesX - 1, tx + 1)) * 256
      const baseB = (Math.min(tilesY - 1, ty + 1) * tilesX + tx) * 256
      const baseBR = (Math.min(tilesY - 1, ty + 1) * tilesX + Math.min(tilesX - 1, tx + 1)) * 256
      for (let y = y0; y < y1; y++) {
        // 以块中心为锚点的插值权重
        const fy = (y + 0.5) / tileH - 0.5 - ty
        const ay = fy < 0 ? 0 : fy > 1 ? 1 : fy
        const row = y * w
        for (let x = x0; x < x1; x++) {
          const fx = (x + 0.5) / tileW - 0.5 - tx
          const ax = fx < 0 ? 0 : fx > 1 ? 1 : fx
          const v = gray[row + x]!
          const top = luts[base + v]! * (1 - ax) + luts[baseR + v]! * ax
          const bot = luts[baseB + v]! * (1 - ax) + luts[baseBR + v]! * ax
          out[row + x] = top * (1 - ay) + bot * ay
        }
      }
    }
  }
  return out
}
