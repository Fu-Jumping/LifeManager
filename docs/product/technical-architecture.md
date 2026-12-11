# 技术架构

## 产品定位

本文件只解释桌面端产品架构，不展开服务端实现细节。  
目标不是做代码注释，而是解释桌面端产品是如何被组织出来的，以及这些边界为什么存在。

## 界面分层

```mermaid
graph TD
    A[Electron 主进程]
    B[预加载桥]
    C[React 应用外壳]
    D[页面层]
    E[组件层]
    F[命令 / 服务 / 仓储]
    G[本地数据库 SQLite]
    H[Notes 文件工作区]
    I[JournalLibrary 镜像工作区]
    J[AI 解析与提供商链路]

    A --> B
    B --> C
    C --> D
    D --> E
    D --> F
    F --> G
    F --> J
    D --> H
    D --> I
```

LifeManager 的桌面端不是单页脚本，而是按职责分成几层：

- `electron/*` 负责窗口、IPC、本地文件系统能力、安全存储、更新与桌面特性。
- `preload` 负责把允许暴露给渲染进程的能力挂到 `window.electronAPI`、`window.notesAPI`、`window.journalLibraryAPI`。
- `src/App.tsx` 负责应用外壳、导航、全局 AI 抽屉、用户选项入口、页面懒加载和全局浮层。
- `src/pages/*` 负责把单个产品页面装配出来。
- `src/components/*` 负责可复用卡片、弹层、编辑器、导出组件和设置分组。
- `src/commands/*`、`src/services/*`、`src/repositories/*` 负责把页面交互变成稳定的数据操作。

## 进程边界

### Electron 主进程

主进程负责：

- 创建桌面窗口
- 提供窗口控制
- 本地文件与目录选择
- 安全存储 API Key
- Notes / JournalLibrary 文件系统操作
- 本地数据读写（SQLite 单文件数据库）
- AI provider 调用与解析

它不负责页面展示。

### 预加载桥

预加载桥的职责是“只暴露允许页面使用的桌面能力”。  
这让渲染进程不需要直接拿 Node.js API，也让产品边界更稳定。

### 渲染进程

渲染进程负责：

- 页面布局
- 卡片与按钮交互
- 表单与输入
- 本地状态过渡
- 与命令层、服务层衔接

页面层默认不应该自己散落大量文件系统逻辑或低层同步协议逻辑。

## 应用装配关系

```mermaid
graph LR
    A[App.tsx]
    A --> B[侧边栏导航]
    A --> C[顶部栏]
    A --> D[内容区]
    A --> E[全局 AI 浮窗]
    A --> F[AI 抽屉]
    A --> G[用户选项]

    D --> H[每日总结]
    D --> I[周历面板]
    D --> J[笔记/日记]
    D --> K[AI 助手]
    D --> L[饮食记录]
    D --> M[任务管理]
    D --> N[项目陪跑]
    D --> P[专注时钟]
    D --> Q[数据统计]
```

应用外壳是产品层最重要的装配节点：

- 侧边栏维护主导航顺序与折叠状态。
- 顶部栏统一页面标题、日期和窗口控制。
- 内容区负责按页面切换懒加载具体页面。
- 全局 AI 浮窗与 AI 抽屉让多个页面都能进入同一套 AI 工作流。
- 底部用户卡片和 `用户选项` 把偏个性化的设置收口到全局壳层。

## 本地数据层

桌面端的结构化数据统一存进一个本地单文件数据库（SQLite 格式，位于系统用户数据目录，应用关闭后整个数据库就是这一个文件）。  
这意味着大多数页面都围绕同一份本地数据工作，例如：

- 任务
- 习惯
- 专注记录
- 每日总结相关记录
- 饮食、饮水、睡眠
- 课程、学期、周回顾
- 用户设置

页面不会各自维护独立数据库。

## 页面数据流

```mermaid
sequenceDiagram
    participant U as 用户
    participant P as 页面
    participant C as Command / Service
    participant E as Electron / DB
    participant D as 本地数据库

    U->>P: 点击按钮 / 提交表单
    P->>C: 调用命令或服务
    C->>E: 走桥接能力或本地命令
    E->>D: 读写数据
    D-->>E: 返回最新结果
    E-->>P: 结果回流
    E-->>P: DB_UPDATED_EVENT
    P->>P: 局部刷新卡片与列表
```

这条数据流背后的产品意图是：

- 页面只做交互，不做散乱持久化。
- 数据变更尽量回到统一命令层和服务层。
- 页面刷新尽量局部化，而不是整页重置。

## AI 解析链路

```mermaid
graph LR
    A[页面入口或 AI 工作台输入]
    B[上下文注入]
    C[electron/ai/parseInput.ts]
    D[结构化候选]
    E[候选确认写入]
    F[业务命令]
    G[本地数据更新]

    A --> B
    B --> C
    C --> D
    D --> E
    E --> F
    F --> G
```

AI 助手的产品架构特点是“先拆候选，再确认写入”：

- 页面可以把当前上下文注入给 AI。
- AI 先把自然语言拆成任务、记录、健康数据、周回顾、记忆草稿等候选。
- 用户确认后，才真正写入本地数据。

这让 AI 更像结构化输入助手，而不是直接替代业务层。

当前 AI 对话助手第一版已经在这条链路上方增加轻量聊天编排层；它仍是功能原型，但核心合同和安全边界已经独立出来：

```mermaid
graph LR
    A[单一 Chat Composer]
    B[AIChatOrchestrator]
    C[Read Tools]
    D[Parse / Candidate Tools]
    E[Action Proposal Builder]
    F[Risk Policy]
    G[Command Executor]
    H[Chat Message List]
    I[Inspector]

    A --> B
    B --> C
    B --> D
    B --> E
    E --> F
    F --> G
    B --> H
    H --> I
```

架构约束：

- `AIChatBlock` 是消息显示合同，承载文本、分析摘要、引用、候选、动作、执行状态、澄清和工具调用。
- `AIActionProposal` 是数据修改合同，真实写入仍走命令层。
- `AIActionRiskPolicy` 在本地判断自动执行、确认或阻断，不信任模型自报风险。
- `useAIChatController`、`ChatShell`、`ChatMessageList`、`InspectorPanel`、`ComposerBar` 属于 UI 原型边界，后续设计师可以替换视觉 renderer。
- 页面来源上下文由 `entryContextSummary / entrySourceUi` 统一生成，避免每个页面自己拼一套 AI 提示。
- 视觉方向（历史称“温室书房”；2026-11-27 温室拆除后为全站纸面）不进入业务合同；纸面视觉（暖白底、白卡、近黑文字、暖灰线、12px 圆角）只属于表现层。

## Notes 与 JournalLibrary 的双轨结构

Notes 与 JournalLibrary 使用了相似的编辑体验，但不是同一套数据源：

- Notes 是独立文件系统工作区，适合长期积累资料、草稿和 Markdown 文件。
- JournalLibrary 是 `journals` 的镜像式文件视图，服务每日记录与日记检索。

产品层这样拆分的价值在于：

- 笔记可以自由组织
- 日记仍然与每日总结逻辑对齐
- 两者既能共享编辑器体验，又不会把数据模型混在一起

## 强调色与视觉基础层

桌面端的视觉基础层并不只是一套颜色变量，它还承担：

- 固定浅色产品基底
- 强调色变量
- 全局背景与表面层次
- Tooltip / passive Popover 的统一气泡风格
- transient scrollbar 的显隐行为
- 页面级加载占位的统一居中

这意味着产品的视觉一致性不是由单页面自己维护，而是由全局样式和强调色系统托底。`general.theme` 仍是兼容字段名，但当前产品语义是 accent color。

## 本地备份与密钥隔离边界

LifeManager 为纯本地桌面端应用（历史云同步服务端已退役），数据备份与迁移通过本机完整备份完成：

- 桌面端在「数据设置」支持导出 `.zip` 完整备份包与 `.json` 整库快照，并支持校验与一键恢复
- 完整备份包含本地 SQLite 主库快照、Notes 工作区（含 `.lifemanager/note-meta.json`）及安全的界面与偏好设置，并在恢复前自动创建应急备份
- 加密存储的 AI 接口密钥与联网搜索密钥严格排除在备份包之外，不随导出离开本机设备

## 当前实现映射

- 应用外壳：`src/App.tsx`
- 主进程与预加载：`electron/main.ts`、`electron/preload.ts`
- 本地存储与本地 DB：`electron/db.ts`、`electron/storage/*`、`src/services/db.ts`
- AI 解析：`electron/ai/parseInput.ts`
- 页面主体：`src/pages/*`
- 用户选项与强调色：`src/components/UserOptionsModalContent.tsx`、`src/styles/themes.css`、`src/index.css`
