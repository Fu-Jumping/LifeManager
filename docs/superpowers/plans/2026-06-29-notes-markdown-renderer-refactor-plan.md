# Notes Markdown 粘贴与格式解析分阶段实施计划

> 面向 Codex 执行。本计划只覆盖本轮粘贴与格式解析，不扩展到阅读器外壳、prose 样式重构或数据模型重构。

## 目标

- 统一 Notes / JournalLibrary 编辑态的 Markdown-like 文本粘贴行为。
- 让 Markdown-like 剪贴板内容按原语义进入编辑器，避免标题、列表、任务、表格、代码块、链接、长 URL、中文长段落被静默打散。
- 建立可回归的 Markdown 兼容 fixture，明确支持项、边界项和未支持项。
- 保住只读阅读边界：预览 / 阅读态不挂 paste 逻辑，不触发 `onChange`、normalize 或保存。
- 保住数据边界：Notes 只写文件系统 `.md`，JournalLibrary 只写 `DBData.journals[date].lifeLog`。

## 范围

### In

- `MdxEditorWrapper` 编辑态的 wrapper 级 `paste` 捕获。
- 纯函数粘贴政策：识别 `text/markdown` 和 Markdown-like `text/plain`。
- Markdown 兼容 fixture 与粘贴政策单测。
- Notes / JournalLibrary 的共享回归测试。
- 旧 `markdownUtils` / `BlockEditor` 的边界哨兵测试。

### Out

- 富 HTML 到 Markdown 的转换。
- 数学公式正式支持。
- 阅读器外壳重构。
- prose 样式体系拆分。
- Notes 文件树、搜索、导入导出、保存队列、IPC 数据边界调整。
- JournalLibrary lowdb 镜像模型调整。
- BlockEditor 运行时重写。

## 架构取舍

- 继续保留 `@mdxeditor/editor` 作为编辑内核，不替换编辑器主体。
- 只在 wrapper 层拦截明确可识别的 Markdown-like 剪贴板文本，优先用 `insertMarkdown`，不走 HTML 解析链。
- HTML 剪贴板路径默认放行，避免本轮引入新的 HTML→Markdown 转换器和语义漂移。
- 读态继续依赖现有 `MarkdownReadRenderer`，不让阅读态承担粘贴或保存职责。
- 新粘贴合同以 clipboard 的 `text/markdown` / `text/plain` 为 source of truth，不以 HTML 片段为 source of truth。

## Source of Truth

- Notes 主数据源：工作区中的 Markdown 文件。
- JournalLibrary 主数据源：`DBData.journals[date].lifeLog`。
- 只读阅读器 source of truth：Markdown 原文。
- 粘贴合同 source of truth：clipboard 的 `text/markdown` / `text/plain`。
- 读态 renderer：`MarkdownReadRenderer`，只负责渲染，不负责保存或 normalize。

## 涉及文件

### 新增

- `src/components/markdown/markdownPastePolicy.ts`
- `src/components/markdown/markdownPasteFixtures.ts`
- `src/components/markdown/__tests__/markdownPastePolicy.test.ts`

### 修改

- `src/pages/Notes/components/Editor/MdxEditorWrapper.tsx`
- `src/components/markdown/markdownFixtures.ts`
- `src/components/markdown/__tests__/MarkdownReadRenderer.test.tsx`
- `src/pages/Notes/__tests__/MdxEditorWrapper.theme.test.tsx`
- `src/pages/JournalLibrary/index.test.tsx`
- `src/services/journalLibrary.test.ts`
- `src/utils/markdownUtils.test.ts`

### 保持不改的边界文件

- `src/components/markdown/MarkdownReadRenderer.tsx`
- `src/pages/Notes/NotesExportRenderer.tsx`
- `src/pages/Notes/NotesExportApp.tsx`
- `src/pages/JournalLibrary/JournalLibraryWorkspace.tsx`
- `src/utils/markdownUtils.ts`

## 原子步骤

1. 补齐 Markdown 兼容 fixture。
   - 把标题、段落、软/硬换行、引用、列表、多级列表、任务列表、表格、行内代码、代码块、链接、图片、分隔线、中文长段落、英文长单词、长 URL、嵌套 Markdown、Obsidian / Typora / VS Code / ChatGPT / Claude 样例拆成可执行样例。
   - 明确每个 fixture 的状态：`supported`、`boundary`、`unsupported`。

2. 实现纯函数 `markdownPastePolicy`。
   - 仅识别 `text/markdown` 和 Markdown-like `text/plain`。
   - 返回是否拦截、如何插入、是否放行默认行为。
   - 不做 HTML→Markdown 转换。
   - 不修改原始 clipboard 文本的语义。

3. 在 `MdxEditorWrapper` 编辑态接入 wrapper 级 `paste` 捕获。
   - 仅编辑态挂载。
   - 命中政策时 `preventDefault()`。
   - 通过 `editorRef.current?.focus()` 和 `editorRef.current?.insertMarkdown(...)` 插入。
   - 读取不到 editor API 或剪贴板不符合规则时放行默认行为。

4. 明确读态不挂载 paste 逻辑。
   - 预览 / 阅读切换只影响渲染，不改变原文。
   - 预览态不触发 `onChange`、normalize 或保存。

5. 补回归测试。
   - `markdownPastePolicy` 单测覆盖 Markdown、Markdown-like plain text、HTML、空剪贴板和不支持格式。
   - `MdxEditorWrapper` 单测覆盖编辑态拦截、默认放行、预览态不拦截。
   - Notes / JournalLibrary 回归测试覆盖共享包装层和数据边界。
   - 旧 `markdownUtils` / `BlockEditor` 加边界哨兵测试，防止误认新合同。

6. 跑定向验证，再收尾。
   - 先跑目标 vitest。
   - 再跑 electron 定向测试。
   - 再跑 `npm run lint`、`npm run build`。
   - 最后跑 `npm run dev` 作为最终启动验证。

## 测试 / 验证命令

```powershell
npx vitest run src/components/markdown/__tests__/markdownPastePolicy.test.ts src/components/markdown/__tests__/MarkdownReadRenderer.test.tsx src/pages/Notes/__tests__/MdxEditorWrapper.theme.test.tsx src/pages/Notes/__tests__/mdxCodeBlockPipeline.test.tsx src/pages/JournalLibrary/index.test.tsx src/services/journalLibrary.test.ts src/utils/markdownUtils.test.ts --reporter=verbose
npx vitest run --config vitest.electron.config.ts electron/notes.test.ts electron/journalLibrary.test.ts --reporter=verbose
npm run lint
npm run build
npm run dev
```

## 提交切片

- `docs: 新建 Notes Markdown 粘贴与格式解析实施计划`
- `test: 建立 Markdown 粘贴 fixture 与分类规则`
- `feat: 在 Notes 编辑态接入 Markdown 粘贴合同`
- `test: 补 JournalLibrary 与只读边界回归`
- `test: 固化旧 BlockEditor / markdownUtils 边界`

## 验收清单

- Markdown-like clipboard 内容在 Notes / JournalLibrary 编辑态能按原语义插入。
- 富 HTML 粘贴默认放行，不引入新的 HTML 转 Markdown 转换器。
- 预览 / 阅读态不安装 paste 逻辑，不调用 `onChange`，不触发保存或 normalize。
- `MarkdownReadRenderer` 继续只读，不暴露编辑回调。
- JournalLibrary 仍只通过 `DBData.journals[date].lifeLog` 作为主数据源。
- 旧 `MarkdownEditor` / `BlockEditor` 仅被测试固化，不被改成新合同。
- 目标测试、lint、build、`npm run dev` 通过。

## 仍未覆盖项

- 数学公式正式支持。
- Obsidian wikilink / embed / callout 的正式语义支持。
- Mermaid。
- 富 HTML 到 Markdown 的完整转换。
- BlockEditor 现代化重构。

## 下一轮续接点

- 粘贴合同落地后，再拆 `MdxEditorWrapper` 的阅读态 / 编辑态外壳。
- 再把 prose 样式体系拆成阅读器、编辑器、页面壳三层。
- 最后再决定是否继续把旧 `MarkdownEditor` / `BlockEditor` 迁到同一阅读合同下。
