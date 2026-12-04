# AGENTS.md

OCS（Open CamScanner）是一个纯前端文档扫描器 —— 导入照片、自动裁边、高清增强、导出 PDF，全部在浏览器内完成。

## 概述

- **本项目是什么**：React 19 + Tailwind 3.4 的纯前端 SPA，无服务端、无数据库、无需注册。图像处理管线（Canny → 凸包 → 单应性 → 背景估计 → 除法归一化 → CLAHE → USM）在 Web Worker 中运行，输出结果为 PNG 和 PDF。
- **部署方式**：GitHub Pages（`node-page` 路线），`base` 由 CI 注入的 `PAGES_BASE_PATH` 决定。

## 边界与范围

- **范围内**：图片导入（文件选择 / 粘贴 / 拖拽）、自动边缘检测与裁边、手动四角调整、五种滤镜（原图 / 智能高清 / 增亮 / 灰度 / 黑白）、可调增强参数、A4 等多尺寸 PDF 导出。
- **非目标（明确排除）**：服务端处理、数据库、用户系统、OCR、多页自动拼合、扫描历史。

## Agent 操作指南

- **如何理解本项目**：从 `处理管线文档`（`docs/ARCHITECTURE.md#数据流`）开始，它描述了图片从导入到输出的完整路径。
- **全局规则 / 约定**：
  - 仅做用户要求的事；未经授意不得自行扩展范围。
  - 首选中国境内 npm 镜像（`registry.npmmirror.com`）。
  - 设计 UI 时优先通过视觉层级、空间关系、图标、颜色、状态和交互 affordance 传达信息，不归滥用 subtitle/hint。
  - git commit msg 遵循 Conventional Commits：type 与 scope 用英文，描述用中文。

## 目录速查

- `src/lib/scan/` — 图像处理算法库（types / color / resize / blur / morphology / edge / contour / clahe / enhance / binarize / homography / detect / pipeline / filters）
- `src/workers/scan.worker.ts` — Web Worker 入口（解码 → 裁边 → 增强 → 编码 → PDF 合成）
- `src/hooks/useScanner.ts` — 核心状态机（页面列表 / 导入 / 队列 / 编辑器）
- `src/components/` — React 组件（TopBar / DropZone / PageStrip / PageView / ScanEditor / CropCanvas / FilterPanel / ExportDialog）
- `src/lib/pdf.ts` — PDF 导出（pdf-lib 封装，支持多种纸张尺寸和方向）
- `tests/scan.test.ts` — 算法单元测试（检测 / 单应性 / 增强 / PDF）
- `tests/manual/visual.test.ts` — 视觉核对快照（生成 tmp/*.png）
- `tests/helpers/` — 测试辅助（最小 PNG 编码器、合成文档场景生成器）
