# 测试与验证

适用范围：运行自动化测试、选择定向测试入口、完成前验证

最后更新时间：2026-03-22

## 1. 常用命令

```bash
npm run lint
npm run test
npm run test:renderer
npm run test:electron
```

含义：

- `test:renderer`：Vitest + jsdom，覆盖绝大多数 `src/*` 测试
- `test:electron`：Electron 侧测试，使用 `vitest.electron.config.ts`
- `test`：依次执行 renderer 和 electron 测试

## 2. 测试目录分布

### 2.1 页面测试

- `src/pages/*.test.tsx`
- `src/pages/<Feature>/*.test.tsx`
- `src/e2e/*.e2e.test.tsx`

### 2.2 组件测试

- `src/components/*.test.tsx`
- `src/components/__tests__/*.test.tsx`

### 2.3 服务与工具测试

- `src/services/*.test.ts`
- `src/utils/*.test.ts`
- `electron/*.test.ts`

## 3. 高频验证入口

### 3.1 DailySummary / Journal

优先看：

- `src/pages/DailySummary.JournalLibrary.test.tsx`
- `src/pages/DailySummary.TomorrowPlanSync.test.tsx`
- `src/pages/DailySummary.FocusEmptyState.test.tsx`
- `electron/journalLibrary.test.ts`

### 3.2 Notes / JournalLibrary

优先看：

- `src/pages/Notes/__tests__/*`
- `src/pages/JournalLibrary/index.test.tsx`
- `src/services/journalLibrary.test.ts`

### 3.3 Task / Progress

优先看：

- `src/pages/TaskManager.*.test.tsx`
- `src/services/projectRules.test.ts`
- `src/services/progressRecords.test.ts`
- `src/components/ProgressTask*.test.tsx`

### 3.4 Theme / Settings

优先看：

- `src/components/UserOptionsModal*.test.tsx`
- Notes 主题绑定测试
- 主题相关 snapshot / regression 测试

## 4. 建议验证策略

### 4.1 改局部功能时

优先跑定向测试，再决定是否补全量：

- 目标模块测试
- 相邻高风险模块测试
- 如改到 IPC 或 DB，再补 electron 测试

### 4.2 改跨页面数据流时

推荐至少跑：

- 相关 renderer 测试
- 对应 electron 测试
- `npm run lint`

### 4.3 只改文档和规则入口时

通常不需要跑应用测试，但至少应验证：

- 文件已创建
- 入口文件互相指向正确
- legacy 声明清晰

## 5. 完成前检查

如果你要声称“任务已完成”“修复已生效”“入口已统一”，至少要提供新鲜证据：

- 跑过的命令
- 成功或失败的真实结果
- 若没跑测试，明确说明为什么没跑

不要用“应该没问题”“理论上可以”替代验证。
