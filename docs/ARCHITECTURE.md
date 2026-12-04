# ARCHITECTURE — OCS

## 系统概述

- **整体结构**：单页纯前端应用。主线程负责 React 渲染与状态管理；所有 CPU 密集的图像处理在 Web Worker 中运行，两者通过结构化消息协议通信。构建产物部署到 GitHub Pages。

```
┌─────────────────────────────────────────────┐   ┌───────────────────────────────────────────────┐
│             Main Thread (React)             │   │             scan.worker.ts (Web Worker)       │
│                                             │   │                                               │
│  TopBar / DropZone / PageStrip / PageView  │   │  ┌────────────────────────┐                   │
│       ↘                       ↙            │   │  │ sources: Map<srcId,Rgb>│                   │
│         useScanner (状态机)                │   │  └────────────────────────┘                   │
│              ↓                              │   │        操作入口         │                     │
│       useScanWorker                         │   │   ① analyze (解码+检测) │                     │
│         (Promise 封装)                      │   │   ② detect (重识别)     │                     │
│              ↓   postMessage                │   │   ③ preview (实时效果)  │                     │
│    ┌──────────────────────┐                 │   │   ④ render (保存/导出)  │                     │
│    │  Crops / Filters /   │                 │   │   ⑤ pdf  (PDF 合成)     │                     │
│    │  Preview / Export    │                 │   │   ⑥ release (释放内存)  │                     │
│    └──────────────────────┘                 │   │         ↓               │                     │
│                                             │   │  lib/scan/*             │                     │
└─────────────────────────────────────────────┘   │  lib/pdf/*              │                     │
                                                  └───────────────────────────────────────────────┘
```

## 核心模块

| 模块                         | 职责                                                                                                                                                                                                                                                       |
| ---------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/lib/scan/`              | 纯函数图像处理算法库：色彩转换、面积重采样、模糊、形态学、Canny、连通域/凸包/简化、CLAHE、文档增强、Sauvola 二值化、单应性、边缘检测、管线编排、滤镜参数映射。                                                                                             |
| `src/workers/scan.worker.ts` | Worker 入口：解码 ImageBitmap → 缩放 → 边缘检测 → 透视/增强/编码 → PDF 合成。内部维护 `sources` Map 缓存解码后的原图。                                                                                                                                     |
| `src/hooks/useScanWorker.ts` | Worker 的 Promise 封装：自动分配请求 ID，分发 done / progress / error 回包到对应 Promise。                                                                                                                                                                 |
| `src/hooks/useScanner.ts`    | 核心状态机：页面列表、导入队列、自动扫描、编辑器状态、导出。负责页面生命周期和 UI 状态。                                                                                                                                                                   |
| `src/components/*`           | React UI 组件：TopBar（文档名/主题/导出入口）、DropZone（空白态）、PageStrip（缩略图列表+拖拽排序）、PageView（单页+旋转+删除）、ScanEditor（裁边+滤镜+保存）、CropCanvas（SVG 四角拖拽+放大镜）、FilterPanel（滤镜网格+滑杆）、ExportDialog（PDF 选项）。 |
| `src/lib/pdf.ts`             | PDF 导出：pdf-lib 封装，支持 A4/A5/A3/Letter/Legal/自动尺寸、自动/纵向/横向、页边距、JPEG/PNG 压缩。                                                                                                                                                       |

## 模块关系

- 组件不直接调用 Worker；一律通过 `useScannerContext()` 获取 `useScanner` 暴露的操作。
- `useScanner` 是组件的唯一状态来源；它内部持有 `useScanWorker` 的 request 函数。
- `src/lib/scan/` 的每个文件只依赖 `types.ts` 和少量同层辅助函数（如 `color`、`blur`），不依赖 React 或 DOM。
- `scan.worker.ts` 是 `src/lib/scan/` 与主线程之间的边界：主线程只传 ImageBitmap/Blob 和参数，Worker 只回传结果 Blob 和四角坐标。

## 数据流

**导入 → 自动扫描（每页排队串行执行）：**

```
[用户选图/粘贴/拖拽]
       ↓ File[]
importFiles() → 创建 PageItem（status=queued）→ queueRef
       ↓
pump() 逐页调用 autoScan()
       ↓
createImageBitmap → postMessage(analyze, srcId, bitmap, rotation)
       ↓ (Worker)
decode() → 旋转 → 缩放到 ≤4000px → 缓存到 sources[srcId]
detectDocument()：缩图(600px) → Canny → 闭运算/膨胀 → 连通域 → 凸包 → DP 简化 → 四边形打分
       ↓ 返回四角 + 尺寸
postMessage(render)：processScan(src, quad, filter='magic', params, maxSize)
       ↓ (Worker)
warpPerspective(quad → 目标矩形，双线性 + 超采样)
enhanceDocument()：背景估计(闭运算) → 除法归一化 → 纸面白平衡 → 黑白点拉伸 → CLAHE → USM
encode：PNG（主图）+ JPEG 缩略图
       ↓ 返回 Blob + 尺寸 + 缩略图
updatePage(status=ready) → 页面列表可显示、可编辑
```

**编辑器 → 实时预览：**

```
CropCanvas 拖动四角 → setQuad(quad) → 160ms 防抖 → runPreview()
       ↓ postMessage(preview, srcId, quad, filter, params, maxSize=1000)
Worker → processScan → encode(JPEG) → 返回 Blob
       ↓
FilterPanel 展示 <img src={URL.createObjectURL(blob)}>
```

**保存编辑器：**

```
saveEditor() → postMessage(render, maxSize=settings.renderSize)
Worker → processScan → encode(PNG) + encode(JPEG thumb)
       ↓
updatePage(master, thumb, width, height, quad, filter, params)
```

**导出 PDF：**

```
[导出按钮] → ExportDialog（选择尺寸/方向/边距/压缩）
       ↓
exportPagesPdf() → postMessage(pdf, [页面Blob+尺寸], options)
       ↓ (Worker)
逐页：JPEG 重编码（如需要）→ 嵌入 PDF → 按纸张尺寸等比居中
pdf-lib PDFDocument.save() → Blob
       ↓
downloadBlob(blob, 文档名.pdf)
```

## 外部系统

- 无。全部处理运行在浏览器内，不发起任何网络请求（除页面本身和静态资源加载）。
- GitHub Pages 托管；GitHub Actions 注入 `PAGES_BASE_PATH` 并执行 `vp check` / `vp test` / `vp build`。

## 重要技术边界

- **内存**：原始图解码后上限 4000px，每页的 PNG 主图最大约 10–15 MB。大数量页面（>20页）建议分批导出，避免 Worker 内存溢出。
- **浏览器兼容**：依赖 `createImageBitmap`、`OffscreenCanvas`、`Web Worker ES modules`。Safari 16.4 及以上支持；不支持时 `<input type="file">` 仍可用，但预览不可用。
- **Worker 不支持 `HTMLCanvasElement`**：只能使用 `OffscreenCanvas`，所有坐标计算来自 `getImageData` 和数值数组。
- **`vite.config.ts` 的类型检查被有意关掉**：vp 的 `plugins` 类型与 `@vitejs/plugin-react` 不互通，开着会报 TS2322。配置正确性由 `vp build` 兜底（详见 SKILL.md 的「依赖版本自检」）。
