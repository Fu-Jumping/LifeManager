import { fileURLToPath } from 'node:url'
import { resolve } from 'node:path'

const root = fileURLToPath(new URL('.', import.meta.url))
const mobile = resolve(root, '../../../..')
export default {
  root,
  publicDir: false,
  cacheDir: resolve(root, process.env.QINGZHU_PREVIEW_CHECK === '1' ? '.checks/vite-cache' : '.cache'),
  oxc: { jsx: { runtime: 'automatic', importSource: 'react' } },
  resolve: { alias: {
    // Resolve before the broad @ alias, including during the cold dependency scan.
    '@/tracks/trackA/adapterBootstrap': resolve(root, 'previewBootstrap.ts'),
    '@': resolve(mobile, 'src'),
    '@desktop-core': resolve(mobile, '../src'),
    dayjs: resolve(mobile, 'node_modules/dayjs'),
    uuid: resolve(mobile, 'node_modules/uuid'),
  } },
  server: { host: '127.0.0.1', fs: { allow: [mobile, resolve(mobile, '../src')] } },
}
