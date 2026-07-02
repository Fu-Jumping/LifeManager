# Notes 阅读态与编辑态外壳拆分实施计划

> **For Codex:** REQUIRED SUB-SKILL: Use executing-plans to implement this plan task-by-task.

**Goal:** 在不改变 Notes / JournalLibrary 数据边界和保存链路的前提下，把 `MdxEditorWrapper` 中的编辑态、阅读态、标题栏、状态栏和显示模式工具拆成清晰组件，降低后续 prose 样式与阅读器重构的耦合风险。

**Architecture:** 继续保留 `MdxEditorWrapper` 作为 Notes / JournalLibrary 的唯一外部入口，调用方 props 不变；把内部纯 UI 外壳和编辑器 surface 拆到同目录小组件中。编辑态继续使用 `@mdxeditor/editor` 和既有 toolbar / paste 合同，阅读态继续只通过 `MarkdownReadRenderer` 渲染原文，不挂 `onChange` 或 paste 逻辑。

**Tech Stack:** React 19、TypeScript 5.9、`@mdxeditor/editor` 3.52.4、Vitest、Testing Library、Electron。

---

## 目标

- 拆清 `MdxEditorWrapper` 的职责：状态编排、标题栏、状态栏、编辑 surface、阅读 surface 分离。
- 保持 Notes 编辑能力不变：MDXEditor 插件、CodeMirror 语言映射、中文 toolbar、撤销重做、粘贴合同继续可用。
- 保持阅读态只读：预览 / 阅读切换不调用 `onChange`，不 normalize，不保存。
- 保持 Notes / JournalLibrary 外部调用合同不变，避免连带修改文件树、搜索、导入导出、保存队列或 IPC。
- 为下一轮 prose 样式体系拆分留下明确落点。

## 范围

### In

- `src/pages/Notes/components/Editor/MdxEditorWrapper.tsx` 内部职责拆分。
- 新增编辑器 shell 相关小组件和显示模式工具。
- 补充 wrapper 层回归测试，验证编辑态 / 阅读态边界、paste 只存在于编辑态、title/status chrome 仍稳定。
- 同步 Notes / JournalLibrary 模块文档，说明 shell 分层后的入口。

### Out

- 不重构 Notes 文件系统模型。
- 不重构 JournalLibrary 的 lowdb journals 镜像模型。
- 不改文件树、搜索、导入导出、保存队列、IPC 数据边界。
- 不改 Markdown renderer 插件能力，不新增数学公式正式支持。
- 不做 prose 样式文件拆分和视觉 QA 截图；本阶段无布局视觉目标，仅做结构拆分和回归验证。
- 不改旧 `MarkdownEditor` / `BlockEditor` 运行时合同。

## 架构取舍

- 选择“保留外部 wrapper，拆内部组件”，而不是让 Notes / JournalLibrary 分别组装标题栏、状态栏和编辑 surface。这样调用方不变，数据写入链路不扩散。
- 选择先拆 TSX 组件，不先拆 CSS。当前 CSS 已有大量合同测试，本阶段避免把结构拆分和样式重构混在一起。
- 选择让编辑态 paste 捕获继续在编辑 surface 内部挂载，不放到外层 pane。这样阅读态天然不接 paste 逻辑。
- 选择把 display mode localStorage 工具抽成纯函数文件，方便测试和后续 reader / editor 共用，但不改变 storage key。
- 选择继续让 `MarkdownReadRenderer` 是只读 renderer 的 source of truth；reader shell 只负责外壳类名和 aria label。

## Source of Truth

- Notes 主数据源仍是工作区中的 Markdown 文件。
- JournalLibrary 主数据源仍是 `DBData.journals[date].lifeLog`，镜像文件只是投影。
- 编辑态 source of truth 是传入 `MdxEditorWrapper.markdown` 与 MDXEditor `onChange` 输出。
- 阅读态 source of truth 是传入的 Markdown 原文，不做 normalize，不触发保存。
- 粘贴合同 source of truth 仍是 `markdownPastePolicy` 对 clipboard `text/markdown` / `text/plain` 的判断。
- 显示模式 source of truth 仍是 `localStorage.notesEditorDisplayMode`，合法值为 `narrow | wide`。

## 涉及文件

### 新增

- `src/pages/Notes/components/Editor/notesEditorDisplayMode.ts`
- `src/pages/Notes/components/Editor/NotesEditorTitlebar.tsx`
- `src/pages/Notes/components/Editor/NotesEditorStatusbar.tsx`
- `src/pages/Notes/components/Editor/NotesEditableMdxSurface.tsx`
- `src/pages/Notes/components/Editor/NotesReaderSurface.tsx`

### 修改

- `src/pages/Notes/components/Editor/MdxEditorWrapper.tsx`
- `src/pages/Notes/__tests__/MdxEditorWrapper.theme.test.tsx`
- `src/pages/Notes/__tests__/editorToolbarLayout.test.tsx`
- `src/pages/Notes/__tests__/mdxCodeBlockPipeline.test.tsx`
- `src/pages/JournalLibrary/index.test.tsx`
- `docs/ai/MODULES/notes-and-journals.md`

### 保持不改的边界文件

- `src/pages/Notes/index.tsx`
- `src/pages/JournalLibrary/JournalLibraryWorkspace.tsx`
- `src/services/notes.ts`
- `src/services/journalLibrary.ts`
- `electron/notes.ts`
- `electron/journalLibrary.ts`
- `src/components/markdown/MarkdownReadRenderer.tsx`
- `src/components/markdown/markdownPastePolicy.ts`
- `src/pages/Notes/notes.css`

## 原子步骤

1. 新增显示模式工具文件。
   - 抽出 `NotesEditorDisplayMode`、`NOTES_EDITOR_DISPLAY_MODE_KEY`、`readStoredDisplayMode`、`getDisplayModeLabel`。
   - 保持 storage key 和默认值不变。

2. 新增标题栏组件。
   - 从 `MdxEditorWrapper` 迁出 `NotesEditorTitlebar`。
   - 保持标题输入、路径展示、保存状态文案和 className 不变。
   - 不把 rename 逻辑移入标题栏，标题栏只接收回调。

3. 新增状态栏组件。
   - 从 `MdxEditorWrapper` 迁出 `NotesEditorStatusbar`。
   - 保持字符数、显示模式按钮、预览切换按钮和文案不变。
   - 继续使用 `Eye / EyeOff` 图标。

4. 新增编辑 surface 组件。
   - 从 `MdxEditorWrapper` 迁出 MDXEditor 编辑态渲染。
   - 保留所有编辑插件、toolbar 结构、CodeMirror 扩展、translation、contentEditableClassName。
   - paste 捕获由外部传入并仅挂在 `.notes-editor-surface-inner` 上。

5. 新增阅读 surface 组件。
   - 从 `MdxEditorWrapper` 迁出 `MarkdownReadRenderer` 包装层。
   - 只接收 `markdown` 与 `displayMode`。
   - 不接收 `onChange`、paste handler 或 editor ref。

6. 收敛 `MdxEditorWrapper`。
   - `MdxEditorWrapper` 只保留标题状态、字符数、预览态、显示模式、暗色 body class、rename 编排、paste 决策编排。
   - 外部 props、className、切换文件时退出预览态行为不变。
   - 阅读态继续渲染 `NotesReaderSurface`，编辑态继续渲染 `NotesEditableMdxSurface`。

7. 补充 / 调整测试。
   - 确认 MDXEditor 插件链仍完整。
   - 确认预览态渲染 `MarkdownReadRenderer` 且不渲染编辑 toolbar。
   - 确认 Markdown-like paste 命中编辑态插入，HTML 路径默认放行。
   - 新增或保留断言：预览态没有 `.notes-editor-surface-inner`，paste 逻辑无可挂载节点。
   - 确认 JournalLibrary 切换预览不写入 `journalLibraryAPI.writeFile`。

8. 更新模块文档。
   - 在 `docs/ai/MODULES/notes-and-journals.md` 记录 shell 拆分后的关键文件。
   - 明确 `MdxEditorWrapper` 仍是外部统一入口，数据边界不变。

9. 运行验证。
   - 先跑 Notes / JournalLibrary 定向 renderer 测试。
   - 再跑 electron Notes / JournalLibrary 定向测试。
   - 再跑 `npm run lint` 和 `npm run build`。
   - 最后跑 `npm run dev` 做启动验证。

## 测试 / 验证命令

```powershell
npx vitest run src/components/markdown/__tests__/MarkdownReadRenderer.test.tsx src/pages/Notes/__tests__/MdxEditorWrapper.theme.test.tsx src/pages/Notes/__tests__/mdxCodeBlockPipeline.test.tsx src/pages/Notes/__tests__/editorToolbarLayout.test.tsx src/pages/Notes/__tests__/editorScrollContrastRegression.test.ts src/pages/JournalLibrary/index.test.tsx src/services/journalLibrary.test.ts src/utils/markdownUtils.test.ts --reporter=verbose
npx vitest run --config vitest.electron.config.ts electron/notes.test.ts electron/journalLibrary.test.ts --reporter=verbose
npm run lint
npm run build
npm run dev
```

说明：

- 本阶段不做视觉 QA；没有布局 / 样式目标，也不改 `notes.css`。
- 如果测试或手工检查发现结构拆分影响布局类名，再补 renderer-only notes / journals 视觉检查。

## 提交切片

- `docs: 新建 Notes 阅读编辑外壳拆分计划`
- `refactor: 拆分 Notes 编辑态与阅读态外壳`
- `test: 固化 Notes 与 JournalLibrary 只读边界`
- `docs: 更新 Notes 日记模块渲染入口说明`

## 验收清单

- `MdxEditorWrapper` 外部 props 不变，Notes / JournalLibrary 调用方无需改数据写入逻辑。
- 编辑态仍渲染 MDXEditor、toolbar、CodeMirror 插件和 Markdown-like paste 合同。
- 阅读态只渲染 `MarkdownReadRenderer`，不挂 paste，不调用 `onChange`。
- 切换文件仍自动退出预览态。
- 显示模式仍使用 `localStorage.notesEditorDisplayMode`，标准宽度 / 全宽布局行为不变。
- JournalLibrary 预览态切换不调用 `journalLibraryAPI.writeFile`，`DBData.journals[date].lifeLog` 主数据边界不变。
- Notes 文件系统、搜索、导入导出、保存队列和 IPC 文件未被修改。
- 目标测试、lint、build、最终 `npm run dev` 通过。

## 自检

- 本计划没有 `TBD`、`TODO` 或“以后补”占位。
- 涉及文件均为当前仓库中存在的目录或明确新增文件。
- 验证命令均为当前项目已使用过的 Vitest / npm 命令。
- 本计划没有把数学公式、Obsidian wikilink、Mermaid、富 HTML 转 Markdown 误列为本阶段完成项。
- 本计划没有要求修改 Notes 文件系统模型或 JournalLibrary lowdb 镜像模型。
