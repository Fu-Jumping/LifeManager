# LifeManager

LifeManager 是一款基于 Electron + React 的桌面应用，面向个人生活与成长管理场景，提供任务管理、专注计时、每日总结与数据统计等核心能力。

## 核心功能

- 每日总结：记录当日复盘与明日计划，支持补录遗漏的专注记录
- 任务管理：创建、编辑、分类与状态流转，支持拖拽排序
- 专注时钟：番茄钟/自定义计时，沉淀专注记录并参与统计
- 数据统计：以图表形式展示任务、习惯与专注等多维度数据

## 技术栈与版本要求

- Node.js：建议 18+（推荐使用当前 LTS）
- 桌面框架：Electron ^40.1.0
- 前端框架：React ^19.2.0 + TypeScript ~5.9.3
- 构建工具：Vite ^7.2.4（集成 vite-plugin-electron / vite-plugin-electron-renderer）
- UI：Ant Design ^6.2.2 + @ant-design/icons ^6.1.0
- 本地数据：LowDB ^7.0.1
- 测试：Vitest ^4.0.18 + Testing Library

## 安装与本地开发

在仓库根目录执行：

```bash
npm install
```

启动开发环境（Vite Dev Server + Electron）：

```bash
npm run dev
```

## 测试与构建

运行测试：

```bash
npm test
```

生产构建与打包（TypeScript 编译 + Vite 构建 + electron-builder 打包）：

```bash
npm run build
```

构建产物：

- Web 资源：dist/
- Electron 主进程编译产物：dist-electron/
- 安装包与发布产物：release/`<version>`/
