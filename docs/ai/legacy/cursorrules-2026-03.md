# LifeManager 项目开发规则

## 项目概述
这是一个基于 Electron + React + TypeScript + Vite 的桌面应用，用于个人成长和生活管理。

## 技术栈
- **前端框架**: React 19.2 + TypeScript 5.9
- **构建工具**: Vite 7.x + vite-plugin-electron
- **桌面框架**: Electron 40.x
- **UI 库**: Ant Design 6.x
- **动画**: Framer Motion 12.x
- **数据持久化**: lowdb 7.x (ESM-only)
- **测试框架**: Vitest 4.x + @testing-library/react
- **代码规范**: ESLint 9.x + TypeScript ESLint

## 核心功能模块
1. **任务管理** (TaskManager) - 四象限任务管理、今日行动、任务池
2. **习惯追踪** (HabitTracker) - 习惯养成与打卡记录
3. **专注计时** (FocusTimer) - 番茄钟与专注时长统计
4. **每日总结** (DailySummary) - 日志、统计与数据可视化
5. **课程表** (WeeklyCalendar) - 学期课程管理
6. **周回顾** (WeeklyReview) - 周总结与计划
7. **倒计时** (Countdown) - 重要日期倒计时
8. **饮食记录** (DietRecord) - 饮食与饮水追踪
9. **睡眠记录** (SleepRecord) - 睡眠质量追踪

## 开发规范

### 1. 代码风格
- 使用 TypeScript 严格模式
- 组件使用函数式组件 + Hooks
- 遵循 ESLint 配置，无警告无错误
- 使用 Prettier 格式化（如已配置）

### 2. 文件组织
```
src/
├── components/     # 可复用组件
├── pages/          # 页面级组件
├── services/       # 业务逻辑（如 db 操作）
├── utils/          # 工具函数
├── hooks/          # 自定义 Hooks
├── types/          # TypeScript 类型定义
├── constants/      # 常量定义
└── styles/         # 全局样式

electron/
├── main.ts         # Electron 主进程
├── preload.ts      # 预加载脚本
└── db.ts           # 数据库操作
```

### 3. 数据库操作
- 所有数据通过 `window.electronAPI` 访问
- 使用 `db:read`, `db:write`, `db:update` IPC 通道
- 数据结构定义在 `electron/db.ts`
- 保持数据不可变性，使用扩展运算符更新

### 4. 测试要求
- **必须编写测试** - 遵循 TDD 原则
- 使用 Vitest + @testing-library/react
- 测试文件命名: `*.test.tsx` 或 `*.test.ts`
- E2E 测试命名: `*.e2e.test.tsx`
- 运行测试: `npm run test`
- 确保所有测试通过后再提交代码

### 5. Git 提交规范
- 使用语义化提交信息
- 格式: `<type>(<scope>): <subject>`
- 类型: feat, fix, docs, style, refactor, test, chore
- 示例: `feat(TaskManager): add recurring task support`

### 6. Electron 特定注意事项
- 主进程和渲染进程分离
- 使用 contextBridge 安全暴露 API
- 避免在渲染进程直接使用 Node.js API
- 处理好窗口生命周期

### 7. 性能优化
- 使用 React.memo 避免不必要的重渲染
- 大列表使用虚拟滚动
- 图片懒加载
- 合理使用 useMemo 和 useCallback

### 8. 错误处理
- 所有异步操作必须有错误处理
- 用户友好的错误提示
- 记录关键错误日志

## Skills 使用指南

### 开发工作流
1. **brainstorming** - 开始任何新功能前，先头脑风暴和设计
2. **writing-plans** - 将设计拆分为可执行的任务计划
3. **test-driven-development** - 严格遵循 TDD：先写测试，再实现
4. **systematic-debugging** - 遇到 bug 时系统化调试
5. **requesting-code-review** - 完成功能后自我审查
6. **git-commit-helper** - 编写规范的提交信息

### 协作模式
- **subagent-driven-development** - 复杂任务可使用子代理并行开发
- **executing-plans** - 批量执行任务计划
- **using-git-worktrees** - 并行开发多个分支

## 常用命令
```bash
npm run dev      # 启动开发环境（Vite + Electron）
npm run build    # 构建生产版本
npm run lint     # 代码检查
npm run test     # 运行测试
npm run migrate  # 数据库迁移
```

## 重要提醒
- [注意] 空的 catch 块必须添加注释
- [注意] 所有新功能必须有测试覆盖
- [注意] 提交前运行 `npm run lint` 和 `npm run test`
- [注意] lowdb 是 ESM-only，确保正确配置
- [注意] 用户数据存储在 AppData，不在项目目录
