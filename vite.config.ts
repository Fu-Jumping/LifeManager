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
    return 'vendor-antd'
  }

  if (
    normalizedId.includes('/antd/') ||
    normalizedId.includes('/@ant-design/') ||
    normalizedId.includes('/rc-')
  ) {
    return 'vendor-antd'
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

  if (normalizedId.includes('/lucide-react/')) {
    return 'vendor-lucide'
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
  },
  plugins: [
    react(),
    {
      name: 'lm-remove-mdxeditor-entry-preload',
      transformIndexHtml(html) {
        return html.replace(
          /<link rel="stylesheet"[^>]*vendor-mdxeditor-[^>]*>\s*/g,
          '',
        );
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
      'apps/server/**',
      '.claude/**',
      '.trae/**',
      '.codex/**',
    ],
    testTimeout: 30000,
    hookTimeout: 30000,
  },
})
