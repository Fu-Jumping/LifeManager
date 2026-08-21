# 笔记/日记界面侧栏工具栏重构实施计划

日期：2026-08-21

## 1. 目标与范围

将 Notes / JournalLibrary 当前“顶部标题栏卡片 + 下方双主卡”的信息结构改为“单层双主卡”结构：

1. 删除 `NotesTopBar` 顶部标题栏卡片，主卡直接贴到共享温室页面内容区顶部。
2. 将原顶栏的核心操作迁移到左侧边卡片标题栏。
3. 左侧边卡片标题栏不再显示 `笔记工作区`、工作区 basename 和旧的“工作区详情”三点按钮。
4. 左侧边卡片标题栏提供：
   - 笔记/日记滑动互斥切换控件
   - 后退 / 前进导航
   - 一个“新建”下拉按钮（内含 `新建笔记` / `新建文件夹`）
   - 一个仅保留放大镜图标的搜索按钮
   - 原顶栏右上角迁移过来的三点菜单
   - 侧栏折叠按钮
5. 点击搜索按钮后，左侧边卡片进入独立搜索界面：
   - 标题栏替换为搜索框
   - 内容区替换为搜索结果区
   - 搜索期间隐藏笔记导入区
6. JournalLibrary 复用同一套侧栏头部结构，`打开笔记` 由切换控件承担，`回到今天` 保留为头部主操作，`打开日记库根目录` 进入三点菜单。

不改动：

- Notes 文件系统工作区与 JournalLibrary lowdb `journals` 镜像的数据边界。
- 编辑器、保存、搜索、导入导出、日记回写逻辑。
- 主进程与 preload API。

## 2. 架构取舍

### 方案 A：局部补丁

直接删除两个 workspace 中的 `<NotesTopBar>`，在各 workspace 里分别拼一段新的 sidebar header JSX 和 CSS。

- 优点：改动文件少。
- 缺点：Notes 与 JournalLibrary 的头部、搜索模式、切换控件重复实现，后续继续调整会再次出现两份不一致。

### 方案 B（采用）：共享侧栏头部组件 + 保留双 workspace 数据边界

新增共享的 `NotesLibrarySidebarHeader` 组件，统一承载：

- 笔记/日记切换（复用 `GreenhouseSegmentedControl`）
- 后退 / 前进
- 新建下拉、搜索入口、三点菜单、折叠入口
- 搜索态的搜索框头部

Notes 与 JournalLibrary 仍各自持有数据 hook 和搜索状态，只共享壳层组件，不合并数据模型。

- 优点：交互和视觉只维护一份，符合后续设计迭代需要；不破坏 `useFileSystem` / `useJournalLibrary` 数据边界。
- 缺点：比纯删 DOM 多一点抽取成本，但改动仍是渲染层局部重构。

### Source of truth

- 笔记工作区状态：`src/pages/Notes/hooks/useFileSystem.ts`。
- 日记库状态：`src/pages/JournalLibrary/hooks/useJournalLibrary.ts`。
- 笔记/日记互斥入口状态：`src/pages/Notes/index.tsx` 的 `currentLibraryMode`，并通过 `onNavigate` 继续与 `App.tsx` 的 `notesEntryMode` 对齐。

## 3. 涉及文件与职责

### 新增文件

- `src/pages/Notes/components/NotesLibrarySidebarHeader.tsx`
  - 渲染模式切换、普通态工具栏和搜索态搜索框。
- `docs/plans/2026-08-21-notes-journal-library-sidebar-toolbar-plan.md`
  - 本计划。

### 修改文件

- `src/pages/Notes/index.tsx`
  - 删除 `NotesTopBar` 使用、工作区详情浮层和旧侧栏标题文本。
  - 新增 `isSearchOpen` 搜索态。
  - 重组普通态与搜索态侧栏渲染。
  - 新建菜单与三点菜单项重组。
- `src/pages/JournalLibrary/JournalLibraryWorkspace.tsx`
  - 删除 `NotesTopBar` 使用。
  - 接入共享侧栏头部、搜索态与三点菜单。
  - 将删除提示条从旧 header 迁到内容区顶部。
- `src/pages/Notes/notes.css`
  - 场景根顶部 padding 归零。
  - 新增侧栏头部工具栏、搜索态、模式切换样式。
  - 修正 `.notes-figma-sidebar .notes-sidebar-content` 的高度规则，改为 flex 自适应当前 header 高度。
- `src/pages/Notes/notes.css.snapshot.txt`
  - 与 `notes.css` 同步。
- `src/pages/Notes/__tests__/notesPage.test.tsx`
  - 改为新信息结构契约。
- `src/pages/Notes/__tests__/notesFigmaScene.test.tsx`
  - 改为无顶栏、侧栏工具栏、搜索态与场景底部对齐契约。
- `src/pages/Notes/__tests__/exportPdfMenu.test.tsx`
  - 从 mock 顶栏 props 改为真实三点菜单交互。
- `src/pages/Notes/__tests__/task6Checklist.test.tsx`
  - 从 `.notes-topbar-right` 改为新“新建”下拉。
- `src/pages/JournalLibrary/index.test.tsx`
  - 适配搜索入口、三点菜单与模式切换。
- `src/pages/JournalLibrary/JournalLibrary.figmaScene.test.tsx`
  - 适配无顶栏的新场景契约。
- `scripts/visual-qa/figma-greenhouse-parity.mjs`
  - Notes/Journal 视觉 QA 不再要求 `.notes-topbar` 和顶栏植物资产，改为检查侧栏头部、搜索态、双卡顶部对齐与底部石墙间隙。
- `docs/ai/MODULES/notes-and-journals.md`
  - 更新当前实现心智模型。
- `docs/product/modules/notes-and-journal-library.md`
  - 更新界面结构和入口描述。
- `docs/ai/GUARDRAILS.md`
  - 回填本轮关键交互修改记录。

### 保留但不再运行时使用的文件

- `src/pages/Notes/components/TopBar/NotesTopBar.tsx`
  - 保留为历史组件边界，避免影响其他可能的静态引用；不再被页面渲染。

## 4. 原子实施步骤

1. 新建 `NotesLibrarySidebarHeader.tsx`，props 覆盖：
   - `mode`、`onModeChange`
   - `canBack`、`canForward`、`onBack`、`onForward`
   - `isSearchOpen`、`onOpenSearch`、`onCloseSearch`
   - `searchValue`、`onSearchChange`、`searchInputRef`
   - `searchAriaLabel`、`searchPlaceholder`
   - `showCreateButton`、`createMenuItems`、`onCreateMenuClick`
   - `primaryAction`
   - `moreMenuItems`、`onMoreMenuClick`
   - `onCollapse`
2. 组件普通态结构：
   - 第一行：`GreenhouseSegmentedControl`，options 为 `笔记` / `日记`。
   - 第二行：后退 / 前进图标组、右侧动作组（新建、primaryAction、搜索、更多、折叠）。
3. 组件搜索态结构：
   - 退出搜索按钮 + 自动聚焦搜索框。
4. 修改 `Notes/index.tsx`：
   - 删除 `NotesTopBar` import 与渲染。
   - 删除 `isWorkspacePanelOpen`、`workspacePanelStyle`、相关 refs/effect 与 portal JSX。
   - 增加 `isSearchOpen` 状态，`handleOpenSearch` 清空旧结果并展开侧栏，`handleCloseSearch` 清空查询并回到文件树。
   - `moreMenuItems` 去掉 `new-file` / `new-folder`，并入分享菜单项、`复制工作区路径` 与原有刷新 / 根目录 / 导出项。
   - 新增 `createMenuItems` 与 `handleCreateMenuClick`。
   - 侧栏 header 换成共享组件，普通态保留底部导入区，搜索态隐藏导入区。
5. 修改 `JournalLibrary/JournalLibraryWorkspace.tsx`：
   - 删除 `NotesTopBar` 使用。
   - 增加 `isSearchOpen` 与 `searchInputRef`。
   - 三点菜单包含分享项、刷新、打开根目录。
   - `回到今天` 作为 primaryAction；切换控件负责回到笔记。
   - 删除旧 header 标题文本与路径，把删除提示条迁到内容区顶部。
6. 修改 `notes.css`：
   - `.notes-root.notes-figma-scene` 顶部 padding 从 `10px` 改为 `0`。
   - 增加 `.notes-library-mode-switch`、`.notes-library-header-toolbar`、`.notes-library-header-nav`、`.notes-library-header-actions`、`.notes-library-search-toolbar`、`.notes-journal-readonly-note` 规则。
   - `.notes-figma-sidebar .notes-sidebar-content` 改为 flex 自适应高度。
   - 补充窄屏下侧栏头部不换行、可横向收缩的规则。
7. 更新 `notes.css.snapshot.txt`。
8. 更新 `notesPage.test.tsx`、`notesFigmaScene.test.tsx`、`exportPdfMenu.test.tsx`、`task6Checklist.test.tsx`、`JournalLibrary/index.test.tsx`、`JournalLibrary.figmaScene.test.tsx`。
9. 更新 `scripts/visual-qa/figma-greenhouse-parity.mjs` 的 Notes/Journal 检查：
   - 删除 `topbar` 存在、`topbar` blur、`topbar` 背景、`topbarPlantCount >= 1` 检查。
   - 增加 `.notes-library-mode-switch` 存在、`.notes-sidebar-header` 存在、场景顶部与 shell 顶部间隙接近 0、双主卡底部仍贴合石墙偏移。
10. 更新 `docs/ai/MODULES/notes-and-journals.md` 与 `docs/product/modules/notes-and-journal-library.md`。
11. 在 `docs/ai/GUARDRAILS.md` 台账追加本轮关键对话记录。

## 5. 测试与验证命令

定向测试：

```bash
npx vitest run src/pages/Notes/__tests__/notesPage.test.tsx src/pages/Notes/__tests__/notesFigmaScene.test.tsx src/pages/Notes/__tests__/exportPdfMenu.test.tsx src/pages/Notes/__tests__/task6Checklist.test.tsx src/pages/JournalLibrary/index.test.tsx src/pages/JournalLibrary/JournalLibrary.figmaScene.test.tsx
```

完整验证：

```bash
npm run lint
npm run test:renderer
npm run build
npm run dev
```

`npm run dev` 必须在所有收尾命令之后最后再运行一次。

## 6. 提交切片

单个完整交互重构，一次提交：

```text
feat: 重构笔记日记侧栏工具栏与搜索界面

- 移除笔记日记顶部标题栏卡片，双主卡直接顶到内容区顶部
- 将后退、前进、新建、搜索、更多、折叠和模式切换迁入左侧边卡片标题栏
- 新建笔记与新建文件夹收敛为单个新建下拉按钮，搜索按钮仅保留放大镜图标
- 点击搜索后左侧边卡片切换为搜索框加搜索结果区
- 笔记与日记改用 GreenhouseSegmentedControl 滑动互斥切换
- 同步更新组件测试、视觉 QA 检查、AI 模块文档与产品文档
```

## 7. 最终验收清单

- [ ] 页面不再渲染 `.notes-topbar` / `.notes-figma-topbar`。
- [ ] Notes 侧栏标题栏不再出现 `笔记工作区`、工作区 basename、`工作区详情` 三点按钮。
- [ ] Notes 侧栏标题栏包含笔记/日记滑动互斥切换、后退、前进、新建、搜索、更多、折叠。
- [ ] 新建按钮下拉包含 `新建笔记` 和 `新建文件夹`。
- [ ] 搜索按钮仅有放大镜图标；点击后侧栏标题栏变成搜索框，内容区变成搜索结果。
- [ ] 搜索期间笔记导入区隐藏；退出搜索后文件树和导入区恢复。
- [ ] JournalLibrary 标题栏包含笔记/日记切换、后退、前进、回到今天、搜索、更多。
- [ ] `打开日记库根目录` 可从日记更多菜单触发。
- [ ] 两个主卡片顶部对齐且贴近共享温室内容区顶部，底部仍与石墙偏移一致；JournalLibrary 无障碍标记不得参与 flex 布局。
- [ ] Notes / JournalLibrary 数据边界和保存、搜索、导入、日记回写逻辑不变。
- [ ] 定向测试、lint、renderer 测试、build 全部通过。
- [ ] 最后额外运行一次 `npm run dev` 启动验证。
