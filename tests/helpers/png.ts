import { deflateSync } from 'node:zlib'
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import type { RgbImage } from '@/lib/scan/types'

const CRC_TABLE = new Int32Array(256).map((_, n) => {
  let c = n
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
  return c
})

function crc32(buf: Uint8Array): number {
  let c = -1
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]!) & 0xff]! ^ (c >>> 8)
  return (c ^ -1) >>> 0
}

function chunk(type: string, data: Uint8Array): Buffer {
  const len = Buffer.alloc(4)
  len.writeUInt32BE(data.length)
  const typeBuf = Buffer.from(type, 'ascii')
  const crcBuf = Buffer.alloc(4)
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, Buffer.from(data)])))
  return Buffer.concat([len, typeBuf, Buffer.from(data), crcBuf])
}

/** 最小 PNG 编码器（8 位 RGB，无滤波），仅用于测试里的视觉核对 */
export function encodePng(img: RgbImage): Buffer {
  const { width, height, data } = img
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(width, 0)
  ihdr.writeUInt32BE(height, 4)
  ihdr[8] = 8 // bit depth
  ihdr[9] = 2 // color type RGB
  const raw = Buffer.alloc((width * 3 + 1) * height)
  for (let y = 0; y < height; y++) {
    raw[y * (width * 3 + 1)] = 0 // filter none
    for (let x = 0; x < width; x++) {
      const s = (y * width + x) * 4
      const d = y * (width * 3 + 1) + 1 + x * 3
      raw[d] = data[s]!
      raw[d + 1] = data[s + 1]!
      raw[d + 2] = data[s + 2]!
    }
  }
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw)),
    chunk('IEND', new Uint8Array(0)),
  ])
}

/** 设置 OCS_DUMP=1 时把图写到 tmp/，便于人工查看算法效果 */
export function dump(name: string, img: RgbImage): void {
  if (!process.env.OCS_DUMP) return
  const file = `tmp/${name}.png`
  mkdirSync(dirname(file), { recursive: true })
  writeFileSync(file, encodePng(img))
}

/** 确定性伪随机（mulberry32） */
export function rng(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}
