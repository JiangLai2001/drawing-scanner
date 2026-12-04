# Spec — 页面管理与编辑器

## 要构建什么

- **目标**：用户导入多张图片后，可以查看缩略图、调整顺序、删除、旋转、进入编辑器调整裁边和滤镜、保存后回到列表，并最终导出 PDF。

## 架构与代码对应

- **对应 ARCHITECTURE 模块职责**：`src/hooks/useScanner.ts` —— 核心状态机；`src/components/*` —— React UI 组件。
- **对应源码入口（文件 / 路径）**：
  - `src/hooks/useScanner.ts` — `useScanner()`、`PageItem`、`EditorState`、`importFiles`、`pump`、`autoScan`、`openEditor`、`saveEditor`、`removePage`、`reorderPages`、`exportPagesPdf`
  - `src/components/TopBar.tsx` — 文档名 + 主题切换
  - `src/components/DropZone.tsx` — 空白状态下的导入区
  - `src/components/PageStrip.tsx` — 缩略图列表，拖拽排序
  - `src/components/PageView.tsx` — 单页预览，旋转/删除/下载
  - `src/components/ScanEditor.tsx` — 编辑器布局
  - `src/components/CropCanvas.tsx` — SVG 四角拖拽+放大镜
  - `src/components/FilterPanel.tsx` — 滤镜网格+滑杆+实时预览
  - `src/components/ExportDialog.tsx` — PDF 选项
  - `src/lib/worker-protocol.ts` — Worker 消息定义

## 行为

- **预期行为**：
  1. **导入**：支持 `<input type="file" accept="image/*" multiple>`、`window paste`、`drop`。每个文件创建一个状态为 `queued` 的 `PageItem`，入队并串行执行 `autoScan`。
  2. **自动扫描**：每页依次调用 `analyze` + `render`，期间状态为 `processing`，进度条显示；失败进入 `error` 状态，可重试。
  3. **缩略图列表**：每页显示缩略图、页码、滤镜标签；支持拖拽排序（更新 `pages` 数组顺序）；`Delete` 删除；`↑↓` 上下移动。
  4. **编辑器**：点击缩略图的编辑按钮或双击缩略图，进入编辑器。底部工具栏有「旋转 90°」「重新识别边框」「保存」。
  5. **CropCanvas**：拖动四角实时更新 `quad`，每次更新后 160ms 防抖调用 `preview`；拖动时显示放大镜。
  6. **FilterPanel**：5 种滤镜网格；每个滤镜有自己的默认参数和可调滑杆（增强/去阴影/锐化）；每次滑杆变化 160ms 防抖触发 `preview`。
  7. **保存编辑器**：调用 `render`，按 `settings.renderSize` 输出；更新页面缩略图/尺寸/四角/滤镜/参数，回到 PageView。
  8. **导出 PDF**：页面列表为空时不可点；导出进度在对话框中显示。
  9. **键盘快捷键**：`Esc` 取消编辑；`Enter` 保存编辑；`Delete` 删除页面（带对话框确认）；`←/→` 切换页面。

## 输入 / 输出

- **输入**：用户操作（点击/键盘/拖拽）、选中的文件列表、滑块值、文档名。
- **输出**：更新后的页面列表 UI、已处理图片预览、PDF 下载文件。

## 约束

- 页面元数据不持久化：刷新页面丢失所有本地状态。
- 每次导入最多约 50 个页面；超出后处理速度受限于 Worker 串行队列。
- 编辑器只能同时打开一页；切换页面时未保存的修改丢失。
- 旋转（`rotatePage`）会重新检测四角，用户手动调整过的四角会丢失。
- `PAGES_BASE_PATH` 注入只影响构建资源路径，不影响运行时行为。

## 边界条件

- 点击「导出 PDF」但没有任何页面就绪 → 被 button `disabled` 阻止。
- 非图片文件被拖入 → toast 提示并跳过，不中断其余处理。
- 图片完全无法解码 → 该页进入 `error` 状态，不影响其他页面。
- 页面处理中删除 → 从队列中剔除，避免处理已删除的页面。
- 空文档名 → 不允许（按钮 disabled），若强行导出会用 fallback 名 `scan`。
- 拖拽到空白区域 → `DropZone` 显示高亮提示。
- 移动端：PageStrip 变为水平滚动，编辑器的网格列变为单列。

## 验收标准

- [ ] 导入 JPG/PNG → 自动生成页面并显示「智能高清」处理后缩略图。
- [ ] 页面处理中显示进度条，完成后显示缩略图。
- [ ] 删除页面 → 页面列表更新，选中页切换到相邻页。
- [ ] 拖动缩略图排序 → 导出 PDF 页序与拖拽后一致。
- [ ] 编辑器修改滤镜/滑杆 → 预览实时更新（无卡顿）。
- [ ] 点击「保存」→ 页面变回 PageView，缩略图更新。
- [ ] 错误处理时，点击「重试」重新处理该页。
- [ ] 按删除键 → 弹出确认对话框。

## 完成定义

- **如何判定已完成**：`vp dev` 中完整走完「导入 → 查看缩略图 → 编辑 → 保存 → 导出 PDF」流程，没有报错。
- **双向对齐自检**：
  - 上对齐：ARCHITECTURE 模块表中的「核心状态机」和「React UI 组件」覆盖了 `src/hooks/useScanner.ts` 和 `src/components/*` 提供的功能。
  - 下对齐：每条验收标准都能找到对应的 UI 组件或 `useScanner` 方法。
