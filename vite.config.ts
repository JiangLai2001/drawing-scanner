import { defineConfig } from 'vite-plus'
import react from '@vitejs/plugin-react'
import path from 'node:path'

// 本地开发与预览恒为根路径；
// CI 注入 PAGES_BASE_PATH 决定线上前缀：项目页 /<repo>/，自定义域或用户页 /
// 代码不做任何域名或仓库名推断
const base = process.env.PAGES_BASE_PATH || '/'

export default defineConfig({
  base,
  plugins: [react()],
  resolve: {
    alias: { '@': path.resolve(import.meta.dirname, 'src') },
  },
  optimizeDeps: {
    // onnxruntime-web 内部用 import() 动态加载 wasm 运行时代码，预打包会破坏路径
    exclude: ['onnxruntime-web'],
  },

  server: { host: '0.0.0.0', port: 5173 },
  preview: { host: '0.0.0.0', port: 4173 },
  worker: { format: 'es' },
  build: {
    // PDF 生成库（pdf-lib）让主包超过 500 kB，属预期体积
    chunkSizeWarningLimit: 1200,
  },
  test: {
    include: ['tests/**/*.test.ts'],
  },
  fmt: { semi: false, singleQuote: true },
  lint: {
    // 必须显式排除，否则 vp lint 会扫描 node_modules
    ignorePatterns: ['node_modules/**', 'dist/**'],
    // typeCheck 关闭：vp 的 plugins 类型与 @vitejs/plugin-react 不互通，
    // 开着会让 vite.config.ts 报 TS2322；业务代码类型仍由 tsc 覆盖
    options: { typeAware: true, typeCheck: false },
  },
})
