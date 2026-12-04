# Spec — PDF 导出

## 要构建什么

- **目标**：把页面上已处理后的多张页面图片，按用户选择的纸张尺寸、方向、边距和压缩选项，合成为一个可下载的 PDF 文件。

## 架构与代码对应

- **对应 ARCHITECTURE 模块职责**：`src/lib/pdf.ts` —— PDF 导出（pdf-lib 封装）；Worker 的 `pdf` 消息类型。
- **对应源码入口（文件 / 路径）**：
  - `src/lib/pdf.ts` — `exportPdf()` 主函数、`PAGE_SIZES`、`AUTO_DPI`
  - `src/workers/scan.worker.ts` — `case 'pdf'` 分支（JPEG 重编码 + 调用 `exportPdf`）
  - `src/components/ExportDialog.tsx` — UI 选项
  - `src/hooks/useScanner.ts` — `exportPagesPdf()` 协调调用

## 行为

- **预期行为**：
  1. 从 `pages` 中筛出 `status === 'ready'` 的页面（有 master Blob）。
  2. 若压缩选项为 JPEG，先在 Worker 中用 OffscreenCanvas 将 PNG 重编码为指定质量（0.75/0.9）的 JPEG。
  3. 使用 pdf-lib `PDFDocument.create()` 创建 PDF，逐页 `embedJpg` 或 `embedPng`。
  4. 页面尺寸：`auto` → 图片宽度 × 72/150（AUTO_DPI=150）像素转 pt；其他 → 预定义的纸张尺寸。方向 `auto` 会根据图片宽高自动判断横竖；`portrait`/`landscape` 强制。最后根据纸张方向统一翻转宽高。
  5. 图片按等比缩放填充可用区域（纸张尺寸 − 2×边距），居中放置。
  6. 逐个页面添加进度回包：`pdf` 阶段的进度从 0 到 1。
  7. 调用 `doc.save()` 得到 Uint8Array，封装为 `application/pdf` Blob 返回给主线程。

## 输入 / 输出

- **输入**：`PdfPageInput[]`（每页：`bytes`、`mime`、`width`、`height`）、`PdfOptions { pageSize, orientation, margin, title }`、`format: 'jpeg' | 'png'`、`jpegQuality: number`。
- **输出**：`Blob`（类型 `application/pdf`）。

## 约束

- 页面尺寸单位是 pt（1pt = 1/72 inch）。
- `PAGE_SIZES` 包含 A4、A3、A5、Letter、Legal（标准 ISO/US 尺寸）。
- `auto` 尺寸不适合批量打印，但作为导出原始分辨率的选项提供。
- 进度必须保证 `(done + 1) / (total + 1)` 到 `1.0` 的单调递增。
- PDF 不包含加密或权限设置。

## 边界条件

- 页码 0 页时，`exportPagesPdf` 不调用 Worker，直接 toast「还没有可导出的页面」。
- 非图片 mime 不支持（会抛错，但 UI 层不会触发该情况）。
- 页面尺寸很大而边距很小时，图片比例可能被裁切（但按 `Math.min` 比例计算，不会超过页面）。
- 单向导出（纵向/横向）对横向图片会按宽度缩放而不是强行旋转。

## 验收标准

- [ ] 2 张图片 + A4 纵向 → PDF 页数 2，每页宽 595.28pt × 高 841.89pt（至少 1pt 精度）。
- [ ] 1 张 1400×1000 横向图片 + A4 auto 方向 → 页面宽 > 高（自动横向）。
- [ ] `format=jpeg` 时，页面内容可被 `PDFDocument.load()` 解析。
- [ ] Worker `pdf` 分支的进度回包会到达主线程（通过 ExportDialog 的进度条可见）。

## 完成定义

- **如何判定已完成**：以上 3 项已通过 `vp test`，第 4 项在 `vp dev` 中手动验证（导出进度条）。
- **双向对齐自检**：
  - 上对齐：ARCHITECTURE 核心模块表中 `src/lib/pdf.ts` 的职责描述与 spec 一致；无额外模块。
  - 下对齐：测试「导出 PDF > 生成合法多页 PDF，A4 纵向」和「导出 PDF > 自动方向时横向图片得到横向页」分别验证了第 1、2 条；第 3 条由 `PDFDocument.load(out)` 在测试中覆盖。
