# OCS · Open CamScanner

开源、纯前端的文档扫描：导入照片后自动裁边、透视校正、高清增强，一键导出为 PDF。

## 这是什么？

- **定位**：在浏览器里完成文档扫描的纯前端工具。文件始终留在本地，不上传任何服务端。
- **解决的核心问题**：手机拍了文档后，需要像扫描全能王一样自动裁边、抹平阴影、导出为 A4 规格的 PDF，但不想装一个会上传照片到云端的闭源 App。

## 为什么存在？

- 扫描全能王的拍照→裁边→增强→PDF 流程已经是公认的效率标杆，但几乎全部同类 App 都是闭源的，并且强制注册、广告和云端处理。
- 本项目把这条链路完整地用公开算法独立实现，所有处理在本地完成（Canvas + Web Worker），可以静态部署到 GitHub Pages 零费用运行。

## 如何安装和运行？

- **前置要求**：Node 26、pnpm（由 vp 自动代理）、现代浏览器（Chrome / Edge / Firefox 120+）
- **安装步骤**：
  ```bash
  git clone https://github.com/JiangLai2001/drawing-scanner.git
  cd drawing-scanner
  pnpm install
  ```
- **运行 / 启动**：
  ```bash
  pnpm dev              # 本地开发
  pnpm build            # 生产构建 → dist/
  pnpm test             # 单元测试与 PDF 导出验证
  ```

## 部署

- 仓库 Settings → Pages → Source 选择 **GitHub Actions**（只需一次；`actions/configure-pages` 的自动开通需要仓库管理员权限，若 CI 报权限错误请手动开启）。
- 之后 push 到 `main` 即自动构建并发布到 `https://<用户>.github.io/<仓库名>/`；自定义域或用户页时把仓库变量 `PAGES_BASE_PATH` 设为 `/`。

## 当前状态

- **阶段**：原型 — 核心算法与 UI 骨架可运行，已通过合成场景的完整测试。
- **已知限制**：
  - 纸张折痕、胶带反光在「智能高清」下仍会留下灰纹（需要用去阴影模型，见 docs/DECISIONS.md）。
  - 浏览器端到端自动化无法覆盖「选文件 → 导出 PDF」全流程（无头浏览器无法注入真实文件），只能人工验证。
  - 首次导入图片时需按需下载约 14.8 MB 的推理运行时与 4.8 MB 模型。

## 核心技术

- **语言 / 框架**：TypeScript（strict）、React 19、Tailwind 3.4、shadcn/ui（Radix + CVA + CSS 变量）
- **构建 / 检查**：vp（Vite+）—— `vp dev` / `vp build` / `vp check`
- **图像处理**：Canvas ImageData + Web Worker；纸张四角检测使用端侧 ONNX 模型（DocAligner，Apache-2.0），经典亮度分割作为回退
- **推理**：onnxruntime-web（wasm 后端）
- **PDF 生成**：pdf-lib（纯浏览器端）
- **部署**：GitHub Pages + GitHub Actions（`PAGES_BASE_PATH` 由 CI 注入）
