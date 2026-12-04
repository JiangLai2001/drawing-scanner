import { it } from 'vitest'
import { mkdirSync, writeFileSync } from 'node:fs'
import { dump, encodePng } from '../helpers/png'
import { makeDocumentScene } from '../helpers/scene'
import { warpPerspective, quadOutputSize } from '@/lib/scan/homography'
import { processScan } from '@/lib/scan/pipeline'
import { FILTERS, getFilter } from '@/lib/scan/filters'
import { exportPdf } from '@/lib/pdf'
import { PDFDocument } from 'pdf-lib'

// 手动视觉核对：vp test tests/manual 之后查看 tmp/ 下的 PNG 与 PDF
const scene = makeDocumentScene()

it('透视校正与滤镜效果的视觉快照', () => {
  const size = quadOutputSize(scene.quad)
  dump('01-warp', warpPerspective(scene.image, scene.quad, size.width, size.height))
  for (const f of FILTERS) {
    const out = processScan(scene.image, scene.quad, {
      filter: f.id,
      params: f.defaults,
      maxSize: 1600,
    })
    dump(`03-${f.id}`, out)
  }
})

it('多页 PDF 样例', async () => {
  mkdirSync('tmp', { recursive: true })
  const bytes = new Uint8Array(
    encodePng(
      processScan(scene.image, scene.quad, {
        filter: 'magic',
        params: getFilter('magic').defaults,
        maxSize: 900,
      }),
    ),
  )
  const pdf = await exportPdf(
    [
      { bytes, mime: 'image/png', width: 700, height: 900 },
      { bytes, mime: 'image/png', width: 900, height: 700 },
      { bytes, mime: 'image/png', width: 700, height: 900 },
    ],
    { pageSize: 'a4', orientation: 'auto', margin: 24, title: 'OCS 测试文档' },
  )
  writeFileSync('tmp/sample.pdf', pdf)
  const doc = await PDFDocument.load(pdf)
  if (doc.getPageCount() !== 3) throw new Error('页数不正确')
})
