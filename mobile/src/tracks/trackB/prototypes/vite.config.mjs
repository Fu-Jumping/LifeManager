import { fileURLToPath } from 'node:url'
import { resolve } from 'node:path'

const root = fileURLToPath(new URL('.', import.meta.url))
const mobile = resolve(root, '../../../..')
export default {
  root,
  publicDir: false,
  cacheDir: resolve(root, '.cache'),
  oxc: { jsx: { runtime: 'automatic', importSource: 'react' } },
  plugins: [{
    // Even when Track A ships, its real storage, native imports and AI stay out of this browser build.
    name: 'demo-only', enforce: 'pre',
    resolveId(id) {
      if (id === '@/tracks/trackA/adapterBootstrap') return '\0demo-only'
    },
    load(id) {
      if (id === '\0demo-only') return 'export const createTrackAPlatformAdapter = () => null'
    },
  }],
  resolve: { alias: {
    '@': resolve(mobile, 'src'),
    '@desktop-core': resolve(mobile, '../src'),
    dayjs: resolve(mobile, 'node_modules/dayjs'),
    uuid: resolve(mobile, 'node_modules/uuid'),
  } },
  server: { host: '127.0.0.1', fs: { allow: [mobile, resolve(mobile, '../src')] } },
}
