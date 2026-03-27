/// <reference types="vitest" />
import { configDefaults, defineConfig } from 'vitest/config'
import react from '@vitejs/plugin-react'
import electron from 'vite-plugin-electron/simple'
import renderer from 'vite-plugin-electron-renderer'

const toPosixPath = (value: string) => value.replace(/\\/g, '/')

const resolveManualChunk = (id: string) => {
  const normalizedId = toPosixPath(id)

  if (!normalizedId.includes('/node_modules/')) {
    return undefined
  }

  if (normalizedId.includes('/@mdxeditor/')) {
    return 'vendor-mdxeditor'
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

// https://vitejs.dev/config/
export default defineConfig({
  plugins: [
    react(),
    electron({
      main: {
        entry: 'electron/main.ts',
      },
      preload: {
        input: 'electron/preload.ts',
      },
    }),
    renderer(),
  ],
  build: {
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
    exclude: [...configDefaults.exclude, 'electron/**/*.test.ts', 'apps/server/**'],
    testTimeout: 30000,
    hookTimeout: 30000,
  },
})
