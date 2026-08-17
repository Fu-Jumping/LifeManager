# 导出全链路问题修复实施计划

创建日期：2026-08-17
状态：待实施
对应核实结论：`docs/plans/2026-08-17-export-chain-verified-issues.md`（12 项问题全部属实）

## 1. 目标与范围

### 1.1 目标

修复图片导出全链路（三条入口：每日总结 `DailySummary`、数据统计 `Statistics`、周历周报 `WeeklyReviewModal`）经人工核实存在的 12 项问题中的 11 项：

- P0：协议 CORS 缺失导致本地图片导出空白/失败；每日总结入口缺少图片授权；导出产物无 QA 回归防线；超长导出无上限保护。
- P1：Statistics 成功路径泄漏导出 host；默认路径失效无补救通道；文件夹选择取消时 Modal 卡住；html2canvas 参数三入口不一致；main.ts 死代码与 IPC 无大小上限。
- P2：保存对话框 filters 不完整；文件名日期格式不一致；导出过程无 loading 反馈。

### 1.2 明确不做（记录为已知差异）

- `DailySummaryExport.css:204` 的 `backdrop-filter: blur(2px)` 不被 html2canvas 1.4.1 支持，导出 PNG 中无毛玻璃效果。该差异为视觉轻微差异，且是 html2canvas 能力边界，本轮不引入替代实现，在台账与交付说明中记录。
- Notes PDF 导出链路（`electron/notes.ts`）独立且稳定，不在本轮范围。
- 导出组件视觉结构、资产清单、full-bleed 布局不做改动（GUARDRAILS 2.8 导出长图合同已满足：宽 1600 固定、高度随内容拉伸）。

## 2. 架构取舍与 source of truth

### 2.1 CORS 修复：受限回显 Origin（选定） vs 图片 data URL 内联（放弃）

- 选定方案：在 `electron/main.ts` 的 `lifemanager-file` 协议处理器所有响应分支，仅当请求 `Origin` 属于白名单（`null`，即生产 `file://` 页面的 opaque origin；`http://localhost:*` / `http://127.0.0.1:*`，即 dev server）时回显该 Origin，并附加 `Vary: Origin`。
- 理由：
  - 一处修复三条入口及未来所有经此协议加载图片的 canvas 场景；内存开销低（不复制图片字节）。
  - 不做 `Access-Control-Allow-Origin: *`：会让任意外部网页以 canvas 读取授权目录内图片像素（userData 内还有 lowdb 数据文件），是安全回退。
  - 放弃 data URL 内联方案：需要新增"主进程读文件→base64 回传"IPC，权限校验面扩大；长 journal 多图时内存翻倍；且协议侧一行修复即可覆盖，无必要。
- source of truth：协议响应的 403/404/缩略图缓存/缩略图生成/Range/普通文件六个分支统一走同一个 header 构造 helper，避免漏分支。

### 2.2 图片授权：共享 helper（选定） vs 三入口各自复制（放弃）

- 在 `src/services/mediaAuthorization.ts` 新增 `authorizeLocalMarkdownMedia(markdown: string)`：内部用现有 `extractMarkdownImageSources`（`src/utils/markdownUtils.ts`）提取图片源 → `localMediaSourceToFilePath` 过滤本地文件 → `ensureLocalMediaAuthorized` 授权。
- 调用点仅两处：`DailySummary.handleExport`（新增）与 `Statistics.handleExport` 的 daily 分支（现有逻辑改用 helper 简化）。`WeeklySummaryExport`/`MonthlySummaryExport`/`RangeSummaryExport` 不渲染 markdown 图片，不调用。
- source of truth：授权只解决 403 白名单（`media:authorize-paths` → extra roots），CORS 由 2.1 解决，两者缺一不可。

### 2.3 超长导出防护：像素预算自动降 scale（选定）

- 在 `captureElementToPngDataUrl` 内实现：预估 `width × height × scale²`，超过预算 `MAX_EXPORT_PIXELS = 2^26`（约 6700 万像素）时自动把 scale 降到 `min(scale, floor(sqrt(MAX/(w×h))))` 并保持 >= 1；若 scale=1 仍超限，抛 `ExportTooLargeError`（带可读 message "导出内容过长"）。
- 三入口 catch 中 `instanceof ExportTooLargeError` 分类提示，其余错误保持"导出失败"。
- 理由：Chromium canvas 面积上限约 2^28 像素（3200 宽时高约 8.4 万 px），预算取 2^26 留出安全余量；自动降 scale 优于直接报错，仅在无法降时失败。

### 2.4 html2canvas 参数统一：共享 builder（选定）

- `src/utils/exportCapture.ts` 导出 `buildExportHtml2CanvasOptions(element, { scale = 2, backgroundColor = null })`：width 取 `getBoundingClientRect().width || 1600`（**不用 scrollWidth**，遵守 GUARDRAILS 7.1 台账 1118 行的防复犯结论），height 取 `scrollHeight || rect.height`，输出 `useCORS/scale/backgroundColor/width/height/windowWidth/windowHeight/scrollX/scrollY`。
- 三入口全部改用它，删除各自手写参数（DailySummary/Statistics-daily 行为等价，WeeklyReview/Statistics 非 daily 从"缺省"变为"显式"）。

### 2.5 默认路径流程：降级补救 + 取消不再 throw（选定）

- `runExportWithDefaultPath` 重构：
  - 有默认路径但 `saveImage` 返回 `error` 时，不再直接结束，降级进入"设置默认导出路径"确认框（内容带上失败原因），用户可重选文件夹或"本次仅导出"。
  - 确认框 `onOk` 中文件夹选择被取消时：`notify('info', '已取消选择')` 后正常 return（不再 `throw new Error('exportPathNotSelected')`），Modal 正常关闭。
  - 依赖注入签名（`confirm/selectFolder/persistExportPath/saveImage/notify`）不变，三个页面调用点零改动。
- 理由：throw 会被 AntD 消费导致 Modal 卡住（已核实）；取消选择不是错误，关 Modal 最符合直觉；错误降级让用户无需离开导出流程即可修复路径。

### 2.6 其余行为修复

- `Statistics`：`setActiveExportRequest(null)` 从 catch 移入 `finally`（对齐 DailySummary/WeeklyReview）。
- `electron/main.ts` `dialog:save-image`：删除 `if (!filePath)` 恒真分支与不可达的 `explicitDefaultPath` spread；新增 `data` 字符串长度上限（`MAX_SAVE_IMAGE_BASE64 = 70 * 1024 * 1024`，约 50MB 图片）；filters 增加 `All Files`；对话框返回路径扩展名非 `.png` 时自动改为 `.png` 再写入。
- 文件名日期统一为 `YYYY-MM-DD`：`src/pages/Statistics/exportLogic.ts` 的 `YYYYMMDD`（today 与 `formatRangeToken`）改为 `YYYY-MM-DD`；DailySummary/WeeklyReview 已是该格式。
- loading 反馈：三入口 `handleExport` 开头 `message.loading('正在生成导出图片…', 0)`，`finally` 中关闭；对测试环境的 mock 用可选链兼容（`const hide = message.loading?.(...)`）。

## 3. 涉及文件与职责

| 文件 | 职责 |
| --- | --- |
| `electron/main.ts` | 协议响应 CORS header helper 并应用到六个分支；`dialog:save-image` 重构（死代码、大小上限、filters、扩展名） |
| `src/utils/exportCapture.ts` | `ExportTooLargeError`、像素预算降 scale、`buildExportHtml2CanvasOptions` |
| `src/utils/exportCapture.test.ts` | 新增降 scale 与超限抛错测试 |
| `src/services/mediaAuthorization.ts` | 新增 `authorizeLocalMarkdownMedia` |
| `src/services/mediaAuthorization.test.ts` | 新增 helper 测试 |
| `src/utils/defaultExportPathFlow.ts` | 错误降级 + onOk 取消不 throw |
| `src/utils/defaultExportPathFlow.test.ts` | 更新/新增行为断言 |
| `src/pages/DailySummary.tsx` | handleExport：授权、参数统一、loading、错误分类 |
| `src/pages/Statistics/index.tsx` | finally 清理、授权复用 helper、参数统一、loading、错误分类 |
| `src/pages/Calendar/components/WeeklyReviewModal.tsx` | 参数统一、loading、错误分类 |
| `src/pages/Statistics/exportLogic.ts` | 日期 token 格式 |
| `src/pages/Statistics/exportLogic.test.ts` | 断言更新 |
| `scripts/visual-qa/figma-greenhouse-parity.mjs` | 新增 `--check-export` 模式：真实 html2canvas 导出校验 |
| `src/pages/DailySummary.ExportPath.test.tsx`、`src/pages/Calendar/components/WeeklyReviewModal.defaultExportFlow.test.tsx` | 视行为断言受影响程度同步更新 |
| `docs/ai/*` | 收尾时同步导出链路相关描述（LOCATIONS/FEATURE_MAP/TESTING 如涉及） |

## 4. 原子步骤（每步含验证）

### Step 0：工作树提交隔离
- 当前工作树 8 个未提交文件均为上一阶段"温室材质"收尾改动，与本轮无关；其中 `src/pages/DailySummary.tsx`、`scripts/visual-qa/figma-greenhouse-parity.mjs` 与本轮改动同文件。
- 执行：`git stash push -- src/pages/DailySummary.tsx scripts/visual-qa/figma-greenhouse-parity.mjs` 将遗留改动暂存；本轮提交后再 `git stash pop` 恢复并 diff 确认两段改动共存。
- 验证：`git status --short` 只剩其余 6 个文件；stash pop 后 `git diff` 显示两段改动均在。

### Step 1：协议 CORS（electron/main.ts）
- 在 `protocol.handle('lifemanager-file', ...)` 内新增顶层 helper：
  - `const isAllowedExportOrigin = (origin) => origin === 'null' || /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin)`
  - `const withCorsHeaders = (request, headers) => { const origin = request.headers.get('origin'); if (origin && isAllowedExportOrigin(origin)) { headers['Access-Control-Allow-Origin'] = origin; headers['Vary'] = 'Origin'; } return headers; }`
- 六个响应分支（403、404、缩略图缓存、缩略图生成、Range 206、普通 200）的 headers 对象全部经 `withCorsHeaders` 构造。
- 验证：`npm run build`（主进程编译）；`npm run dev` 后用浏览器 devtools 检查 `lifemanager-file://` 图片响应头。

### Step 2：save-image 重构（electron/main.ts）
- `dialog:save-image` handler 重写为：有 `explicitDefaultPath` → `saveImageToDefaultPath`；否则走保存对话框（filters 增加 All Files），路径扩展名非 `.png` 时替换为 `.png`，写文件并 `store.set('lastExportPath', ...)`；入口处校验 `data` 长度超上限抛明确错误。
- 验证：`npm run build`；`npm run dev` 手动导出验证。

### Step 3：exportCapture 增强（src/utils/exportCapture.ts）
- 新增 `export class ExportTooLargeError extends Error`；`captureElementToPngDataUrl` 内计算像素面积并降 scale/抛错；导出 `buildExportHtml2CanvasOptions`。
- 同步 `exportCapture.test.ts`：新增"超预算自动降 scale""scale=1 仍超限抛 ExportTooLargeError""builder 宽度取 rect 不取 scrollWidth"三个用例。
- 验证：`npx vitest run src/utils/exportCapture.test.ts`。

### Step 4：授权 helper（src/services/mediaAuthorization.ts）
- 新增 `authorizeLocalMarkdownMedia(markdown)`；`mediaAuthorization.test.ts` 补测试（mock `extractMarkdownImageSources` 与 `ensureLocalMediaAuthorized` 的调用链）。
- 验证：`npx vitest run src/services/mediaAuthorization.test.ts`。

### Step 5：默认路径流程（src/utils/defaultExportPathFlow.ts）
- 重构 `runExportWithDefaultPath`（见 2.5）；`defaultExportPathFlow.test.ts` 更新：原"onOk 取消选择 throw"相关断言改为"resolve 且 notify info"；新增"默认路径 error 时降级进入确认框"。
- 验证：`npx vitest run src/utils/defaultExportPathFlow.test.ts src/utils/exportPath.test.ts`。

### Step 6：三入口接入
- `DailySummary.tsx`：handleExport 开头 `authorizeLocalMarkdownMedia(journal)`（journal 取 `data.journals[currentDate]?.lifeLog`，无则跳过）；改用 `buildExportHtml2CanvasOptions`；loading 与 `ExportTooLargeError` 分类；finally 保持不变。
- `Statistics/index.tsx`：catch 中 `setTimeout` 清理移入 finally；daily 授权改调 helper；改用 builder；loading 与错误分类。
- `WeeklyReviewModal.tsx`：改用 builder；loading 与错误分类。
- 验证：`npx vitest run src/pages/DailySummary.ExportPath.test.tsx src/pages/Statistics/Statistics.mediaAuthorization.test.tsx src/pages/Calendar/components/WeeklyReviewModal.defaultExportFlow.test.tsx`。

### Step 7：文件名格式（src/pages/Statistics/exportLogic.ts + test）
- `YYYYMMDD` → `YYYY-MM-DD`（today 与 `formatRangeToken`）；`exportLogic.test.ts` 断言同步。
- 验证：`npx vitest run src/pages/Statistics/exportLogic.test.ts`。

### Step 8：QA 脚本导出校验（scripts/visual-qa/figma-greenhouse-parity.mjs）
- 新增 `--check-export` 模式：连 dev server 打开 daily-summary 预览页 → 点击导出按钮 → 等待 `[data-export-capture-host]` 内 `#daily-summary-export` 渲染 → `page.evaluate` 内动态 `import('/src/utils/exportCapture.ts')` 调用 `captureElementToPngDataUrl` 对导出节点执行真实捕获 → 断言：不抛错、data URL 可解码 PNG、宽 3200（1600×2）、非全空白（抽样像素通道存在非零值）→ 落盘 `artifacts/visual-qa/figma-greenhouse/export-daily-summary.png` 供人工对比。
- 验证：起 dev server 后 `node scripts/visual-qa/figma-greenhouse-parity.mjs --check-export`。

### Step 9：全量验证
- `npm run lint`、`npm run test`、`npm run build` 依次通过。
- 手动清单（dev）：带本地图片 journal 的每日总结导出 PNG 图片完整；统计页 today/week 导出正常；默认路径删除后导出出现补救框并可重设；文件夹取消后 Modal 可关闭；超长内容提示明确；三入口均有 loading 反馈。
- 最终 `npm run dev` 启动验证（AGENTS.md 3.3）。

### Step 10：提交切片
- commit 1（docs）：本计划文档 + `2026-08-17-export-chain-verified-issues.md`（若未提交）。
- commit 2（fix）：Step 1-7 全部代码与测试。
- commit 3（test/chore）：Step 8 QA 脚本。
- 提交前 `git stash pop` 恢复遗留改动并确认共存；`git status` 确认不卷入其余 6 个遗留文件。

## 5. 验收清单

- [ ] 协议六个响应分支均带受限 CORS 头（Origin 白名单回显 + Vary）
- [ ] 三入口导出不再因本地图片空白/报错（手动验证带图 journal）
- [ ] DailySummary 导出前完成图片授权（403 场景）
- [ ] 超长导出：自动降 scale；scale=1 仍超限时给出明确提示而非笼统"导出失败"
- [ ] Statistics 成功路径不再残留导出 host（finally 清理）
- [ ] 默认路径失效可在导出流程内补救；文件夹取消后 Modal 正常关闭
- [ ] 三入口 html2canvas 参数统一（含 WeeklyReview/统计非 daily）
- [ ] main.ts 无死代码；IPC 数据大小有上限；对话框扩展名强制 `.png`
- [ ] 文件名日期统一 `YYYY-MM-DD`
- [ ] 三入口导出有 loading 反馈
- [ ] QA `--check-export` 模式产出真实捕获 PNG 且校验通过
- [ ] lint/test/build 全绿；`npm run dev` 最终启动验证通过
- [ ] Gate 自检：计划无 TBD/占位/不存在路径；UI 修改 Gate（loading 文案中文正常）；命名一致 Gate（文件名统一）；文档更新 Gate（docs/ai 同步）；架构演进 Gate（2.1-2.5 方案比较已落）；中文渲染 Gate；提交信息符合格式
- [ ] 台账评估：CORS 根因与修复方向回填关键对话记录（避免与工作树遗留 GUARDRAILS 改动冲突，先评估后回填）
