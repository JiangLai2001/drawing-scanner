# 模型文件

## fastvit_t8_h_e_bifpn_256_fp32.onnx

- **来源**：[DocAligner](https://github.com/DocsaidLab/DocAligner) v1.1.1
- **许可**：Apache-2.0（https://github.com/DocsaidLab/DocAligner/blob/main/LICENSE）
- **用途**：文档四角热力图检测。输入 `(1, 3, 256, 256)` 的 0..1 归一化 RGB，
  输出 `(1, 4, H, W)`：4 个通道分别对应左上 / 右上 / 右下 / 左下四角。
- **大小**：13.2 MB。只在用户导入图片时由 Worker 按需下载，不阻塞首屏。
- **选型**：同系列的 `lcnet100`（4.8 MB）更快，但在实测的 6 张手机照片中有 3 张
  四角明显偏移；`fastvit_t8` 明显更贴合纸边，且四角热力图峰值更高。
  另有更准的 `fastvit_sa24`（79 MB），体积不适合前端默认加载。
