# 导出全链路问题核实记录

创建日期：2026-08-17
状态：已核实（12 项全部属实），修复方向见 `docs/plans/2026-08-17-export-chain-fix-plan.md`

## 核实范围

三条图片导出入口共享同一链路：

- 每日总结 `src/pages/DailySummary.tsx`（handleExport）
- 数据统计 `src/pages/Statistics/index.tsx`（today/week/month/custom 四模板）
- 周历周报 `src/pages/Calendar/components/WeeklyReviewModal.tsx`

链路：懒加载导出组件 → flushSync 渲染隐藏 host（`data-export-capture-host`，`src/pages/DailySummary.tsx:2177-2182` 等）→ `waitForExportContainerReady`（`src/utils/exportRender.ts`）→ `captureElementToPngDataUrl`（`src/utils/exportCapture.ts`，html2canvas 1.4.1，useCORS: true，scale 2）→ `runExportWithDefaultPath`（`src/utils/defaultExportPathFlow.ts`）→ `electron/saveImage.ts` 或 `electron/main.ts` `dialog:save-image`。

## 核实结论（12 项全部属实）

| # | 问题 | 证据位置 |
| --- | --- | --- |
| 1 | `lifemanager-file://` 协议响应无 CORS 头；html2canvas useCORS 重载失败 → 本地图片空白或 SecurityError；DailySummary 导出无图片授权；相对路径无基准 URL 规范化（实际编辑器插入的是绝对 `lifemanager-file://` URL，`src/components/BlockEditor/BlockEditor.tsx:372-394`） | `electron/main.ts:179-190`（scheme 注册 standard+corsEnabled）、`electron/main.ts:722-888`（六分支均无 ACAO）、`src/components/DailySummaryExport.tsx:228`、`src/services/mediaAuthorization.ts`（仅 403 白名单） |
| 2 | 导出产物无 QA 回归防线；QA 脚本直接截 DOM 节点；`backdrop-filter`（`src/components/DailySummaryExport.css:204`）被 html2canvas 忽略 | `scripts/visual-qa/figma-greenhouse-parity.mjs:3473,3843` |
| 3 | 超长导出无上限保护；Chromium canvas 面积上限约 2^28 像素，3200 宽时高约 8.4 万 px 即抛错；只显示笼统"导出失败" | `src/utils/exportCapture.ts`（无面积防护） |
| 4 | Statistics 成功路径泄漏导出 host（仅 catch 清理）；DailySummary/WeeklyReview 均为 finally | `src/pages/Statistics/index.tsx:255-263` vs `src/pages/DailySummary.tsx:746-750` |
| 5 | 默认路径失效（目录删除/不可写）无补救通道 | `electron/saveImage.ts:59-76`、`src/utils/defaultExportPathFlow.ts:69-74` |
| 6 | 文件夹选择取消时 `throw`，AntD Modal 因 rejected promise 不关闭 | `src/utils/defaultExportPathFlow.ts:89` |
| 7 | html2canvas 参数三入口不一致（WeeklyReview/统计非 daily 缺 width/height/windowWidth） | `src/pages/DailySummary.tsx:696-708`、`src/pages/Statistics/index.tsx:206-222`、`src/pages/Calendar/components/WeeklyReviewModal.tsx:599-605` |
| 8 | `dialog:save-image` 死代码：`if (!filePath)` 恒真、`explicitDefaultPath` spread 不可达 | `electron/main.ts:664-700` |
| 9 | 保存对话框 filters 仅 png，手输 `.jpg` 扩展名导致格式不符 | `electron/main.ts:682` |
| 10 | 文件名日期格式不一致（DailySummary/WeeklyReview `YYYY-MM-DD` vs Statistics `YYYYMMDD`） | `src/pages/Statistics/exportLogic.ts:119`、`formatRangeToken` |
| 11 | 大 base64 走 IPC 无大小校验 | `electron/main.ts:664-700` |
| 12 | flushSync + html2canvas 同步绘制，长内容 UI 冻结且无 loading | 三入口 handleExport 结构 |

## 已核实无问题

- Notes PDF 导出链路（`electron/notes.ts`：超时保护 + finally 关窗）
- exportPath 属 deviceSettings 不参与同步（无隐私外泄）
- 默认路径同名冲突自动递增（`electron/saveImage.ts:28-43`）

## 根因与修复方向（摘要）

1. CORS：协议响应按 Origin 白名单（`null` + localhost）回显 `Access-Control-Allow-Origin` + `Vary`；禁止 `ACAO: *`（外部网页可 canvas 读取授权目录图片）。
2. 授权：抽 `authorizeLocalMarkdownMedia` helper，覆盖 DailySummary 与 Statistics-daily 两处渲染 markdown 图片的入口。
3. 防护：`captureElementToPngDataUrl` 像素预算（2^26）自动降 scale，仍超限抛 `ExportTooLargeError` 分类提示。
4. 行为：Statistics finally 清理；默认路径错误降级补救；文件夹取消不 throw；html2canvas 参数统一 builder；main.ts 清理死代码 + 大小上限 + 扩展名强制 `.png`；文件名日期统一 `YYYY-MM-DD`；三入口 loading 反馈。
5. QA：`figma-greenhouse-parity.mjs` 新增 `--check-export` 真实导出校验。

详细原子步骤、验证命令与提交切片见 `docs/plans/2026-08-17-export-chain-fix-plan.md`。
