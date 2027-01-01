/// <reference types="vitest" />
import { configDefaults, defineConfig } from 'vitest/config'
import react from '@vitejs/plugin-react'
import electron from 'vite-plugin-electron/simple'
import renderer from 'vite-plugin-electron-renderer'
import {
  reloadOrStartElectronDevApp,
  startElectronDevApp,
} from './build/viteElectronDev'

const toPosixPath = (value: string) => value.replace(/\\/g, '/')

const resolveManualChunk = (id: string) => {
  const normalizedId = toPosixPath(id)

  if (
    normalizedId.includes('vite/modulepreload-polyfill')
    || normalizedId.includes('vite/preload-helper')
  ) {
    return 'vendor-runtime'
  }

  if (normalizedId.includes('/src/assets/figma-icons/iconRegistry')) {
    return 'figma-icons'
  }

  // 品牌常量与青竹动态 Logo 同时被开屏页（SplashScreen）与主应用（App）静态引用：
  // 单独拆成零依赖轻量块，避免 Rollup 将其并入 App 块导致开屏页被动加载整个 App 入口。
  if (
    normalizedId.includes('/src/shared/brand')
    || normalizedId.includes('/src/components/motion/')
  ) {
    return 'shared-brand'
  }

  if (!normalizedId.includes('/node_modules/')) {
    return undefined
  }

  if (normalizedId.includes('/@mdxeditor/')) {
    return 'vendor-mdxeditor'
  }

  if (
    normalizedId.includes('/node_modules/react/') ||
    normalizedId.includes('/node_modules/react-dom/') ||
    normalizedId.includes('/node_modules/scheduler/')
  ) {
    return 'vendor-react'
  }

  if (
    normalizedId.includes('/antd/') ||
    normalizedId.includes('/@ant-design/') ||
    normalizedId.includes('/rc-')
  ) {
    return 'vendor-antd'
  }

  if (
    normalizedId.includes('/node_modules/redux/') ||
    normalizedId.includes('/node_modules/react-redux/') ||
    normalizedId.includes('/node_modules/tiny-invariant/')
  ) {
    return 'vendor-state'
  }

  if (
    normalizedId.includes('/recharts/') ||
    normalizedId.includes('/victory-vendor/') ||
    normalizedId.includes('/d3-')
  ) {
    return 'vendor-charts'
  }

  if (normalizedId.includes('/html2canvas/')) {
    return 'vendor-export-capture'
  }

  // uuid / dayjs 被应用与 mermaid 同时依赖：必须显式钉出 mermaid 动态大块，
  // 否则默认分块会把它们卷进 vendor-mermaid，App 主块会被迫静态加载整块
  // mermaid（gzip 1.4MB），破坏按需加载。并入 vendor-antd（antd 本就静态
  // 依赖 dayjs、App 必加载该块），避免独立分块与 vendor-antd 形成循环引用。
  if (
    normalizedId.includes('/node_modules/uuid/')
    || normalizedId.includes('/node_modules/dayjs/')
  ) {
    return 'vendor-antd'
  }

  // 只圈 mermaid 入口 core；mermaid/dist/chunks 下的各图谱子块保留其原生动态拆包，
  // 避免 5 MB 全量图谱被强行并成单块；共享的 uuid/dayjs 已钉入 vendor-antd。
  if (
    (
      normalizedId.includes('/node_modules/mermaid/')
      && !normalizedId.includes('/node_modules/mermaid/dist/chunks/')
    )
    || normalizedId.includes('/node_modules/@mermaid-js/')
  ) {
    return 'vendor-mermaid'
  }

  if (
    normalizedId.includes('/node_modules/highlight.js/')
    || normalizedId.includes('/node_modules/@highlightjs/')
  ) {
    return 'vendor-hljs'
  }

  return undefined
}

const rendererOnly = process.env.LM_RENDERER_ONLY === '1'

// https://vitejs.dev/config/
export default defineConfig({
  // 固定绑 IPv4 回环：Vite 7 的 host:'localhost' 在本机会只绑 ::1（IPv6），
  // 而 Electron/Chromium 加载 localhost 时走 127.0.0.1（IPv4）被拒，
  // 表现为 dev 窗口空白 + ERR_CONNECTION_REFUSED。固定 127.0.0.1 后
  // vite-plugin-electron 注入的 VITE_DEV_SERVER_URL 也是同一字面地址。
  server: {
    host: '127.0.0.1',
    watch: {
      // 忽略 QA 隔离运行时产物、设计原稿与打包输出目录，防止 Windows 下监听 Electron 锁定的 Cookies 等文件触发 EBUSY
      ignored: ['**/artifacts/**', '**/.design/**', '**/.figma/**', '**/release/**'],
    },
  },
  plugins: [
    react(),
    {
      name: 'lm-remove-mdxeditor-entry-preload',
      transformIndexHtml(html, ctx) {
        let nextHtml = html.replace(
          /<link rel="stylesheet"[^>]*vendor-mdxeditor-[^>]*>\s*/g,
          '',
        );
        if (ctx?.server) {
          // 唯一开发态 CSP 放宽点：运行时主文档响应头由 electron/main.ts buildDocumentCspPolicy 统一覆写，
          // index.html 仅作生产 file:// 首帧静态兜底并由 scripts/verify-startup-build.mjs 校验。
          nextHtml = nextHtml.replace(
            /(<meta\s+http-equiv="Content-Security-Policy"\s+content=")([^"]*)(")/i,
            (_match, prefix: string, content: string, suffix: string) => {
              const relaxed = content
                .replace(/script-src\s+[^;]+;/i, "script-src 'self' 'unsafe-inline';")
                .replace(
                  /connect-src\s+([^;]+);/i,
                  (_m, connectSources: string) =>
                    `connect-src ${connectSources.trim()} ws://127.0.0.1:* ws://localhost:*;`,
                );
              return `${prefix}${relaxed}${suffix}`;
            },
          );
        }
        return nextHtml;
      },
    },
    ...(
      rendererOnly
        ? []
        : [
          electron({
            main: {
              entry: 'electron/main.ts',
              onstart({ startup }) {
                return startElectronDevApp(startup)
              },
              vite: {
                build: {
                  rollupOptions: {
                    // better-sqlite3 与 koffi 均含原生 .node 的 CJS 包，必须外置：
                    // 内联进 ESM 主进程包会因裸引用 require 在加载时崩溃
                    external: ['better-sqlite3', 'koffi'],
                  },
                },
              },
            },
            preload: {
              input: 'electron/preload.ts',
              onstart(args) {
                return reloadOrStartElectronDevApp(args, {
                  electronApp: (process as NodeJS.Process & { electronApp?: unknown }).electronApp,
                })
              },
            },
          }),
          renderer(),
        ]
    ),
  ],
  build: {
    modulePreload: {
      resolveDependencies: (filename, deps) => {
        void filename;
        return deps.filter((dependency) => !toPosixPath(dependency).includes('/vendor-mdxeditor-'));
      },
    },
    rollupOptions: {
      output: {
        manualChunks: resolveManualChunk,
      },
    },
  },
  test: {
    environment: 'jsdom',
    globals: true,
    setupFiles: ['src/test/setup.ts'],
    exclude: [
      ...configDefaults.exclude,
      'electron/**/*.test.ts',
      'artifacts/**',
      '.claude/**',
      '.trae/**',
      '.codex/**',
    ],
    testTimeout: 30000,
    hookTimeout: 30000,
  },
})
