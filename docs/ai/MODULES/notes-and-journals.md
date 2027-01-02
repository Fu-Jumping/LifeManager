# Notes 与 JournalLibrary 模块

适用范围：修改 Notes 工作区、JournalLibrary、Markdown 编辑器、文件树、日记镜像链路

最后更新时间：2026-12-28

> **温室拆除标注（2026-11-27）**：温室系统已整体拆除，Notes / JournalLibrary 现为纸面工作台（暖白底、白卡、近黑文字、暖灰线）。下文历史收口点中的温室视觉叙述为当时记录；旧 `.notes-greenhouse` 类名已于 2026-11-28 收口改名为 `.notes-paper-scene`。

## 1. 模块边界

### Notes

Notes 是独立文件系统工作区，主要围绕：

- 目录树
- Markdown 编辑
- 文件操作
- 导入 / 导出
- 搜索

核心入口：

- `src/pages/Notes/index.tsx`
- `src/services/notes.ts`
- `electron/notes.ts`

### JournalLibrary

JournalLibrary 是 `DBData.journals` 的文件化镜像与浏览器。

核心入口：

- `src/pages/JournalLibrary/JournalLibraryWorkspace.tsx`（当前唯一工作区入口；旧 `index.tsx` 外壳已于 2026-12-10 清理）
- `src/services/journalLibrary.ts`
- `electron/journalLibrary.ts`

## 2. 关键文件

### 页面与工作区

- `src/pages/Notes/index.tsx`
- `src/pages/JournalLibrary/JournalLibraryWorkspace.tsx`（当前唯一工作区入口；旧 `index.tsx` 外壳已于 2026-12-10 清理）

### 组件

- `src/pages/Notes/components/FileSidebar/PrototypeFileTree.tsx`（当前生产文件树；旧 `FileTree.tsx` 已于 2026-12-10 清理）
- `src/pages/Notes/components/Editor/MdxEditorWrapper.tsx`
- `src/pages/Notes/components/Editor/NotesEditableMdxSurface.tsx`
- `src/pages/Notes/components/Editor/NotesReaderSurface.tsx`
- `src/pages/Notes/components/Editor/NotesEditorTitlebar.tsx`
- `src/pages/Notes/components/Editor/NotesEditorStatusbar.tsx`

### 服务层

- `src/services/notes.ts`
- `src/services/journalLibrary.ts`

### 主进程

- `electron/notes.ts`
- `electron/journalLibrary.ts`
- `electron/preload.ts`

## 3. 当前实现心智模型

### 3.1 Notes 页面是双模式入口

`src/pages/Notes/index.tsx` 当前不仅管理普通笔记，也负责切换到 journal 模式。

关键点：

- `LibraryMode = 'notes' | 'journals'`
- `requestedLibraryMode`
- `enableInternalLibrarySwitch`
- journal 模式下会切换到 `JournalLibraryWorkspace`

### 3.2 JournalLibrary 主数据不是文件

不要把 JournalLibrary 理解成“和 Notes 一样的文件系统工作区”。

它的主数据是：

- `DBData.journals[date]`

Markdown 文件只是镜像层，由 `electron/journalLibrary.ts` 负责：

- 生成镜像路径
- 建树
- 搜索
- 读写镜像
- 将变更回写主进程存储层（SQLite `journals` 表）

### 3.3 Notes 与 JournalLibrary 的 UI 复用

两者复用部分 Notes UI 心智，但可执行操作不同：

- Notes 支持新建、重命名、删除、移动、导入、切换根目录
- JournalLibrary 以浏览、搜索、编辑、定位文件为主

### 3.4 近期 UI 收口点

- Notes 工作区侧栏三点菜单改为不受侧栏 `overflow` 裁切的弹层实现（优先 portal 容器）
- JournalLibrary “清空正文但保留入口”提示卡在浅色主题下使用主题 token，避免白字不可见
- 2026-05-24 后 Notes / JournalLibrary 共享 `.figma/35_183` 工作台视觉（历史为温室稿：浅色双边框与共享 greenhouse 背景；2026-11-27 温室拆除后为纸面工作台）：顶部搜索/动作横条、左侧文件树卡、右侧编辑器卡保持既有布局
- Notes 侧栏保留折叠和拖拽宽度，默认宽度范围调整为 `248-420px`；JournalLibrary 复用视觉壳层但仍然保持主进程存储层 journals（SQLite）镜像边界，不与 Notes 文件系统主数据合并
- 2026-12-05 Batch B：Notes / JournalLibrary 按原型 `#page-notes` 1:1 重建：
  - 使用 `notes-shell` / `wb-workbench` / `notes-left-rail` / `notes-center-stage` / `notes-right-rail`，样式由 `src/pages/Notes/notes-prototype.css` 从原型抽取；
  - 中栏 `notes-stage-head` 承担标题编辑、收藏与更多菜单，高度 `52px`，左右内边距恢复对称 `14px`（窗口按钮已上移至全局 `38px` 顶栏）；
  - 左栏默认 `248px`，可收起，可在 `248-420px` 拖拽 / 键盘调宽；主文件树为 `PrototypeFileTree`，保留右键菜单、拖拽移动与只读模式；
  - 右栏按需大纲解析当前 Markdown 的 1–4 级标题，点击滚动当前编辑器；大纲顶部恢复对称 `14px` 内边距；
  - MDXEditor 继续承载真实编辑 / 阅读，通过 `showTitlebar={false}` 隐藏旧标题栏，避免与 `notes-stage-head` 重复；
  - 2026-12-27 模板与 Markdown 全链路修复升级（2027-01-02 二次全面重构）：
  - 日记库彻底接入共享 `useDailyJournalTemplates()`（SQLite `settings.dailySummary.journalTemplates`，`version: 3` 默认空白开始），顶栏下拉取消 6 条截断并与首页统一展示全部可见模板、「（默认）」标识与「新的一天自动套用」一键开关；左侧文件树右键「套用日记模板」升级为可选模板子菜单（含「管理模板库…」）；套用模板后顶部展示真实「一键撤销」提示条；点击「回到今天」时若 `db.journals[today]` 已存在（如用户在首页刻意清空）则不再重灌模板；「存为模板」通过模板库待确认草稿条保存。
  - `@mdxeditor/editor@3.52.4` 补齐空语言及全部常用别名 + 低优先级 fallback `CodeBlockEditorDescriptor`、`escapeUnknownTextDirectives: true`、`normalizeMarkdownForMdxEditor` / `restoreMarkdownAfterMdxSerialize`（保护代码块/行内代码、裸尖括号、HTML5 void 标签、注释与畸形 Frontmatter，防止往返转义污染 URL/LaTeX/双链/待办）、`ErrorBoundary` 兜底与 KaTeX 数学公式。
  - DOM 净化器停止截断未闭合普通标签，放行 `codeMirrorToolbar`、表格 `tfoot` 添加行与 `.cm-search`。
  - CSP `img-src` 放行 `https: http:`；主进程支持 `.avif` 魔数校验并对 `.svg` 附加 `Content-Security-Policy: sandbox`；新增受控图片上传通道 `notes:save-image-asset`（写入笔记同级 `assets/`）与 `media:save-managed-bytes`（`category: 'journal'`，写入 `userData/media/journal/`）。
  - 提升 `.mdxeditor-popup-container` 样式优先级，补齐 CodeMirror 亮/暗高亮、暗色 Admonition 对比度、表格 wrapper 横滚与跨页表头、`@media print` 分页重置及 PDF 等待 CodeMirror 挂载。
  - 2026-12-28 审计第二批第一组（Group 2A）修复：
  - 日记并发冲突保护（`LM-025`）：`journal-library:write-file`、`journal-library:upsert-entry` 新增可选乐观并发版本校验（优先 `expectedSha256`，其次 `expectedBaseLifeLog`，最后 `expectedUpdatedAt`，以及 `forceOverwrite`）；检测到并发修改时返回 `JOURNAL_CONFLICT` 并将外部新版备份至 `.conflicts/`；新增 `journal-library:save-conflict-backup` 通道供放弃本地草稿时留存备份；`JournalLibraryWorkspace` 与 `DailySummary`（卡片及宽弹窗）统一展示「保留外部新版 / 覆盖为当前草稿」冲突提示条，避免静默覆盖。
  - 笔记外部删除待恢复保护（`LM-026`）：`useFileSystem` 在 `NOTE_TARGET_MISSING` 状态下保持 `notes-editor` 脏标记，未显式传入 `discardMissingTarget: true` 时阻止 `openFile` 直接切走；`Notes/index.tsx` 在切换其他笔记前弹出 `PaperModal` 供用户选择「取消 / 放弃草稿并切换 / 重建并保存，再切换」。
  - Markdown 往返安全增强（`LM-027`）：HTML 注释保护改用私用区无碰撞哨兵并预转义字面哨兵字符；隔离数学公式片段，保护合法 LaTeX 转义（`\{`、`\}`, `\_`, `\&`, `\[`, `\]`, `\*`, `\^` 等），仅折叠序列化库的双重反斜杠；保留用户刻意转义的 HTML 标签（如 `\<script\>`、`\<img src=x\>`），避免往返保存后被净化器误删。


## 4. 高频修改场景

### 4.1 改 Notes 工具栏或编辑器

先看：

- `src/pages/Notes/components/Editor/MdxEditorWrapper.tsx`
- `src/pages/Notes/components/Editor/NotesEditableMdxSurface.tsx`
- `src/pages/Notes/components/Editor/NotesReaderSurface.tsx`
- `src/pages/Notes/components/Editor/NotesEditorTitlebar.tsx`
- `src/pages/Notes/components/Editor/NotesEditorStatusbar.tsx`
- `src/pages/Notes/components/Editor/notesEditorDisplayMode.ts`
- `src/components/markdown/markdownPastePolicy.ts`
- `src/components/markdown/markdownPasteFixtures.ts`
- `src/pages/Notes/notes-prototype.css`
- `src/pages/Notes/notes.css`

注意：

- `MdxEditorWrapper` 仍是 Notes / JournalLibrary 共用的外部入口，调用方不要绕过它直接写编辑器保存逻辑。
- 编辑态 surface 只负责 MDXEditor、toolbar、CodeMirror 和 paste 捕获；阅读态 surface 只包装 `MarkdownReadRenderer`，不接收 `onChange` 或 paste handler。
- 工作台相关覆盖在 `notes.css` 的 `.notes-paper-scene` 范围内（2026-11-28 收口改名，现为纸面样式），不要把编辑器内部主题变量改成全局硬编码
- 编辑器 toolbar 需要保持单行可达；空间不足时优先横向滚动或折叠菜单，不要撑破右侧编辑器卡
- Notes / JournalLibrary 的粘贴合同现在由 `markdownPastePolicy` 统一管理；只拦截 `text/markdown` 和可识别的 Markdown-like `text/plain`，HTML 路径默认放行，不要把富 HTML 转 Markdown 静默塞回编辑态
- **XSS 安全清洗（`T10-01`）**：`src/utils/htmlSanitize.ts`（`sanitizeMarkdownHtml`、`sanitizeHtmlDomTree`）统一剥除 `script/iframe/object/embed/style/form/input` 等高危节点、全部 `on*` 事件属性及危险协议链接；`NotesEditableMdxSurface.tsx` 与 `MarkdownReadRenderer.tsx` 均在挂载/编辑/导出渲染前强制清洗，同时 `index.html` 对 `notes-export=1` 导出窗口收紧 CSP；MDX 解析报错时自动切回兼容源码/可编辑视图防止画布冻结（`T10-05`）。

### 4.2 改 Markdown 兼容性 fixture / 只读阅读器

先看：

- `src/components/markdown/markdownFixtures.ts`
- `src/components/markdown/MarkdownReadRenderer.tsx`
- `src/components/markdown/__tests__/MarkdownReadRenderer.test.tsx`

注意：

- `markdownFixtures` 用来覆盖标题、列表、表格、长文本、Obsidian / Typora / VS Code / ChatGPT / Claude 常见样例。
- `MarkdownReadRenderer` 继续只读，不负责 paste、normalize 或保存。
- `MarkdownReadRenderer` 会在渲染后净化链接和图片 DOM 属性：危险协议不会保留可点击 / 可加载属性，外部 http(s) 链接使用 `target="_blank"` 与 `rel="noopener noreferrer"`，远程图片使用 lazy / no-referrer；该处理不修改原始 Markdown，也不扩展本地文件图片解析能力。
- `markdownUtils` 与旧 `BlockEditor` 只作为历史边界哨兵，不要把它们升级成新的粘贴合同。

### 4.3 改文件树交互

先看：

- `src/pages/Notes/components/FileSidebar/PrototypeFileTree.tsx`
- `src/pages/Notes/index.tsx`

### 4.4 改日记库默认打开逻辑 / 搜索 / 保存

先看：

- `src/pages/JournalLibrary/JournalLibraryWorkspace.tsx`
- `src/services/journalLibrary.ts`
- `electron/journalLibrary.ts`

### 4.5 改 DailySummary 与日记库联动

先看：

- `src/pages/DailySummary.tsx`
- `src/pages/DailySummary.JournalLibrary.test.tsx`
- `src/services/journalLibrary.ts`

## 5. 高频测试入口

- `src/pages/Notes/__tests__/*`
- `src/pages/JournalLibrary/index.test.tsx`
- `src/services/journalLibrary.test.ts`
- `electron/journalLibrary.test.ts`

## 6. 搜索关键词

- `notesAPI`
- `journalLibraryAPI`
- `requestedLibraryMode`
- `notesLibraryMode`
- `journal-library:`
- `showInLibrary`

### 3.5 2026-12-05 第二轮 1:1 补齐

- 搜索改为过滤左侧文件树：搜索结果路径命中树节点时保留文件夹层级，不再整块替换成独立结果列表。
- 文件树支持内联重命名、空白区域右键新建、右键“移动到”子菜单，并保留拖拽移动与只读日记库模式。
- 状态栏固定显示“字符 / 阅读分钟 / 保存状态”，右侧菜单提供实时排版、Markdown 源码、实时预览与栏宽切换。
- Notes 标签写入根目录 `.lifemanager/note-meta.json` 侧车；标签栏可增删，重命名 / 移动 / 删除时同步迁移或清理。
  - **`note-meta.json` 键名分隔符契约（`R3-1-02`）**：本地 Windows 磁盘上的 `.lifemanager/note-meta.json` 键名维持按 `path.sep`（`\`）写入；备份 `.zip` 内统一转换为 POSIX `/`（还原时按本机 `path.sep` 恢复）；所有读取端统一归一化兼容 `/` 与 `\`。
- JournalLibrary 使用 `DailyJournal.mood` 与 `DailyJournal.starred`：头部心情菜单、树内心情圆点、心情筛选条、收藏星标；模板菜单读写 `dailyJournalTemplate`。
- 新建今日日记改为直接创建，创建失败时才回退到缺失提示弹窗。
- 大纲支持 5–6 级标题收口到 4 级；点击标题通过 `scrollToOutlineHeading` 滚动真实 `.notes-editor-pane`。

### 3.6 2026-12-05 第三轮侧栏收口与原型拉齐

- 共享偏好唯一模块 `src/pages/Notes/utils/workspacePreferences.ts`：Notes 与 JournalLibrary 完全共用 `notesWorkspaceSidebarWidth`（248–420px，默认 248px）、`notesWorkspaceSidebarCollapsed`、`notesWorkspaceOutlineOpen`、`notesWorkspaceFontFamily`、`notesWorkspaceFontSize`，首次读取兼容迁移旧键；各自通过 `notesWorkspaceLastActiveFile` / `journalWorkspaceLastActiveFile` 记住上次打开文档并安全恢复。
- 日记库操作条搜索按钮显式固定 `flex: none; inline-size: 28px;`，不挤压今日日记按钮；移除左侧栏顶部 `.notes-journal-notice` 占位块，改为点击「更多 → 删除」或清空日记正文时弹出轻提示。
- `#page-notes .notes-mdxeditor` 高特殊度覆写 `@mdxeditor/editor/style.css` 默认蓝球与 32px 胶囊按钮：工具栏固定 41px 单行扁平、按钮 `28×28px` / `6px` 圆角、激活态使用 `--n-accent-soft` / `--n-accent-strong`、隐藏横向滚动条与孤立下拉三角，并通过 `:not(:has(.mdxeditor-toolbar))` 收口单线分割。
- `#page-notes` 表单/按钮显式继承 `--lm-paper-font`，空态按钮使用 `8px` 纸面圆角；`App.tsx` 在 `'9'` / `'10'` 隐藏右下角全局 AI 悬浮球，主左栏 `.sidebar-item.active` 改为柔和浅底高亮条。

### 3.7 Batch 1–4 镜像冲突保护、并发写锁与安全边界（2026-12-25 更新）

- **日记库镜像冲突检测与 `.conflicts/` 备份（`T10-04`）**：`electron/journalLibrary.ts` 通过 `.lifemanager-mirror-meta.json`（`JOURNAL_MIRROR_META_FILE`）记录各镜像文件的 SHA-256 指纹；当 `reconcileJournalLibraryMirror` / 读写对账检测到外部手动改写镜像 `.md` 时，先将冲突副本备份至 `.conflicts/`（`JOURNAL_CONFLICTS_DIR`）再按内置主数据刷新，并对未受管外部 `.md` 文件保持原样不静默删除。前端 `JournalLibraryWorkspace.tsx` 与 `useJournalLibrary.ts` 展示只读镜像说明与冲突提示横幅（`journal-mirror-conflict-banner`）；`DBData.journals` 唯一主数据源地位与 `showInLibrary` 语义保持不变。
- **外部写锁与切换文件草稿防丢（`T10-02`、`T10-03`、`T10-10`）**：`src/pages/Notes/hooks/useFileSystem.ts` 与 `src/pages/JournalLibrary/hooks/useJournalLibrary.ts` 在外部代理持有写锁期间阻断切换覆盖并回填草稿队列，切换文件等待冲洗成功后才推进 `openingTargetPathRef`，且仅在写盘彻底完成后调用 `clearRendererDirty`。
- **锁内广播/索引与编码/路径校验（`T10-06`~`T10-09`、`T10-11`、`T10-12`）**：`electron/journalLibrary.ts` 将 `notifyJournalsUpdated` 与 `syncJournalsFtsSafely`（`getSharedFtsIndexRepository`）移入 `runSerializedDBWrite` 写锁内；`Notes/index.tsx` 与 `electron/shared/notesFsCore.ts` 在删/改名前排空 `note-meta.json` 写队列并在全目录扫描后清理孤立条目；`src/pages/Notes/utils/path.ts` 与 `electron/notes.ts` 对齐 Windows 保留文件名校验、UTF-16 `decodeMarkdownBuffer`、基准目录 `realpath` 防符号链接逃逸与相对图片安全解析；`MarkdownReadRenderer.tsx` 修正标题末尾 `#` 正则（保留 `C#` 等写法）。

### 3.8 2026-12-28 审计第三批第三组（Group 3C）加固

- **根目录边界、大小上限与元数据锁（`LM-087`–`LM-093`、`LM-114`、`LM-115`）**：
  - `localMediaSourceToFilePath`（`requireRootDir: true`）与 `electron/notes.ts` `resolveNoteImageFilePath` 统一收口至根目录内并排除内部点号目录；`isSafeImageSrc` 对 `data:image/*` 增加 `7_000_000` 字符上限。
  - `notes:write-file`、`journal-library:write-file`、`journal-library:upsert-entry` 增加字符串类型与 20 MB 写入上限校验；`notes:set-root` 阻断驱动器根、敏感系统目录及与日记库互相嵌套并广播变更；`onMirrorConflicts` 主动向日记库前端推送备份恢复/启动期产生的镜像冲突提醒。
  - `electron/shared/notesFsCore.ts` 增加按规范化 `rootPath` 隔离的元数据串行队列，供 `notes.ts`、`notesTools.ts`、`notesUndo.ts` 共用；`notesUndo.ts` 全部改为 `writeMergedNotesMetaToRoot` 局部合并，并移除多处 `cleanupNotesMetaOnDelete` / `migrateNotesMetaOnPathChange` 之后的冗余全量重写；受控回收目录 `.lifemanager/trash` 在建目录与移动前执行 `assertNoSymlinkSegments` + `isWithinRealRoot` 真实路径校验。
  - `src/utils/htmlSanitize.ts` 抽取并导出 O(N) `transformMarkdownOutsideCode` 供 `markdownRendererPlugins.ts` 复用，消除二次扫描与嵌套 HTML 卡顿。

### 2026-12-28 审计第四批（`LM-147`–`LM-151`）加固

- **元数据标签去重顺序（`LM-147`）**：`electron/shared/notesFsCore.ts` 的 `mergeNotesMeta` 改用 `dedupeNormalizedTags`，避免重复标签提前挤占 20 个名额。
- **路径越界段边界匹配（`LM-148`）**：导出 `isRelativePathOutside` 并在 `electron/notes.ts` 全部 5 处 `startsWith('..')` 校验统一复用。
- **HTML 净化分层与编辑态闭包（`LM-149`）**：`'noembed'`, `'noframes'`, `'xmp'`, `'plaintext'` 移入/加入 `DANGEROUS_DROP_ELEMENT_TAGS`；`'svg'`, `'math'` 仅放入 `MARKDOWN_DROP_ELEMENT_TAGS` 供 `sanitizeNonCodeMarkdownSegment` 使用，不破坏 Mermaid/KaTeX/工具栏图标；`Notes/index.tsx` 的 `onChange` 改读 `activeFileRef.current`。
- **日记过滤、导出与清理一致性（`LM-150`）**：`JournalLibraryWorkspace.tsx` 的 `filterTreeByPaths` 统一走 `normalizePathKey`；笔记顶部 `export-md` 复用 `handleExportMarkdownNode`；`deleteFolderKeepNotes` 无条件调用 `clearSelectionForPrefix(folderPath)`。
- **锚点解码保护（`LM-151`）**：`BlockItem.tsx` 的 `decodeURIComponent` 包裹 `try/catch` 回退原始锚点文本。
