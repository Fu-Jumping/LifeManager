import { defineConfig } from 'vitest/config';

// 隔离直连真模型评测专用配置（使用 .runner.ts 后缀，与 npm run test:electron 的 *.test.ts 完全物理隔离）
export default defineConfig({
  test: {
    environment: 'node',
    globals: true,
    include: [
      'electron/ai/eval/liveAgentDirect.runner.ts',
      'electron/ai/eval/v6MemoryReflection.runner.ts',
      'electron/ai/eval/v8LargeDbStress.runner.ts',
      'electron/ai/eval/realUser/realUserAdversarial.runner.ts',
      'electron/ai/eval/realUser/dynamicPersona.runner.ts',
      'electron/ai/eval/realUser/wildBlind.runner.ts',
    ],
    testTimeout: 1_800_000,
    hookTimeout: 120_000,
  },
});
