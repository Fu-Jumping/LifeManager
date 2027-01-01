import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export default defineConfig({
  oxc: {
    jsx: {
      runtime: 'automatic',
      importSource: 'react',
    },
  },
  resolve: {
    alias: {
      '@': path.resolve(__dirname, 'src'),
      '@desktop-core': path.resolve(__dirname, '../src'),
      dayjs: path.resolve(__dirname, 'node_modules/dayjs'),
      uuid: path.resolve(__dirname, 'node_modules/uuid'),
      'react-native': path.resolve(__dirname, 'src/test/reactNativeMock.tsx'),
      'react-native-svg': path.resolve(__dirname, 'src/test/reactNativeSvgMock.tsx'),
      'react-native-safe-area-context': path.resolve(__dirname, 'src/test/safeAreaMock.tsx'),
      'expo-router': path.resolve(__dirname, 'src/test/expoRouterMock.tsx'),
      'expo-status-bar': path.resolve(__dirname, 'src/test/expoStatusBarMock.tsx'),
    },
  },
  test: {
    environment: 'jsdom',
    globals: true,
    setupFiles: [path.resolve(__dirname, 'src/test/setup.ts')],
    include: ['src/**/*.{test,spec}.{ts,tsx}'],
    css: false,
  },
});
