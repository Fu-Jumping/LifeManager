# AI 助手工作台设计稿复刻 · 验收记录

- 日期：2026-10-11
- 依据：`docs/plans/2026-10-11-ai-assistant-design-replication-plan.md`（规格真源 + 冲突裁定 R1~R11）
- 方法：exact-design-replication skill 第 6 步「分区量化验收」+ 项目 Figma Gate 截图对比
- 结论：**exact 通过（AI 助手工作台范围）**，附 5 条不阻塞的次要观察项与 1 项待拍板

## 1. 强制门禁

### 1.1 结构断言（逐条通过）

| 断言 | 结果 | 证据 |
| --- | --- | --- |
| `'11'` 加入 `SCENIC_PAGE_KEYS`：viewport `overflowY:hidden`、padding 全 0 | 通过 | `App.scenicPageLayout.test.tsx`「renders the AI workbench as a full-bleed page」；运行时 computed style `viewportPaddingTop:0px / overflowY:hidden` |
| 页面根无页头大标题、无悬浮大卡片固定高度 | 通过 | 截图目视；`index.test.tsx` 壳层节点无内联 height 断言通过 |
| 工作区白卡：圆角 24px / 边框 #e2ebe0 / 外圈 14px | 通过 | computed style：`24px / rgb(226,235,224) / 14px` |
| 右栏 430px（页签轨 56px） | 通过 | computed style：`430px / 56px` |
| 输入卡两行间 1px #edf4ea 分隔线 | 通过 | computed style `1px rgb(237,244,234)` + 视觉验收放大确认 |
| 四地标 role（工作台区/对话流/详情栏/输入区） | 通过 | `ChatShell.test.tsx` |
| 正文基准字号 12px、四级字号体系 | 通过 | computed style `12px`；规格矩阵 AREA-01~22 落地 |

### 1.2 素材 1:1（口径变更，见待拍板项）

- 原计划从 `.design/.figma/image/` 复制 31 个 SVG；实施时发现该批导出文件**全部为加密二进制**（魔数 `eb 4d 75 e7`，非 XML/gzip，无法解码），复制路线不可行（裁定 R11）。
- 实际落地：图标按 87_2 / 87_534 渲染对照图 1:1 重绘为内联 SVG 组件（`src/components/AIAssistant/aiWorkbenchIcons.tsx`，25 个图标，颜色走 currentColor）；二进制文件未入库。
- 视觉验收确认：页签轨五图标、信息胶囊图标、输入区图标、卡片图标、发送/关闭图标全部呈现且与设计稿观感一致。

## 2. 报告指标

- 尺寸抽测（±0.5px）：工作区 14px 边距 / 24px 圆角 / 右栏 430px / 页签轨 56px / 页签项 44px / 图标盒 28px / 头像与发送钮 32px / 对话列 max 672px —— computed style 全部命中；页签图标取 13px 方形（原 11×14，重绘取整，±1.5px 内，已记录）。
- 色值可溯源率：100% 命中「87_534 SCSS ∪ tokens 文件」（主绿裁定 #5b9745，未再使用 #5e9d44）。
- 截图对比：1920×1080 与 1180×860 两视口 ×（启动态/对话态），对照 87_2 / 87_534 渲染图；第二轮视觉验收 4/4 pass。
- 行为回归：定向 120 测试全绿；全量 1595 测试中仅 2 个失败，stash 前后对比确认为**基线既有问题**（Statistics.exportPath，与本轮无关）；`npm run lint` 零输出；`npm run build` 通过。

## 3. 问题修复记录（第一轮 → 第二轮）

| # | 第一轮不通过项 | 根因 | 修复 | 复核 |
| --- | --- | --- | --- | --- |
| 1 | 页签轨只有文字无图标 | `.design` 导出 SVG 为加密二进制，`<img>` 全部裂图 | 重绘内联 SVG 图标族（R11） | 第二轮 pass（放大取证） |
| 2 | 启动态按钮为浏览器默认样式 | 页面启动态插槽沿用旧类名 `ai-startup-card`，新样式表中已不存在 | 插槽改 `.aiwb-startup-card` 族 | 第二轮 pass |
| 3 | 对话态无用户气泡 | QA 环境无 API Key，发送走失败路径，原截图时机未捕获 | 改在真实 Electron 环境发送消息后截取（用户气泡+AI 失败提示均渲染） | 第二轮 pass |
| 4 | （次要）输入卡分隔线疑似缺失 | 1px #edf4ea 过浅 | 无需修复；computed style + 放大目视双重确认存在 | 第二轮确认存在 |

## 4. 诚实标注

- **exact 通过**：工作区壳层、信息胶囊行、对话流（用户/AI 消息行）、流内卡片框架、输入区两行结构、右栏页签轨+详情面板框、反馈条形态。
- **按设计系统新建**（设计稿无画板）：空会话启动态（AREA-21）、反馈条（AREA-22）、澄清/执行状态/复盘信摘要卡的细节（AREA-10）。
- **与设计稿的有意差异**（均已获裁定或审计）：附件/语音按钮不渲染（R6，无对应能力）；琥珀色确认未引入（R3）；图标为矢量重绘（R11）；页签图标 13px 方形（R11 取整）。
- **未验收状态**：联动展开态（87_534 对应的「卡片展开 → 右栏联动 + 顶部状态胶囊」链路）在本轮 QA 环境未能自然触发（需真实联动数据），代码路径有测试覆盖（`data-selected` 徽章、`openInspector` 联动），建议日常使用中人工确认一次。

## 5. 待拍板项

1. 原始图标素材：`.design/.figma/image/` 的 SVG 为加密二进制不可用。如后续能重新导出明文 SVG，可按 `aiWorkbenchIcons.tsx` 中的语义逐个替换为原始素材（可获得像素级一致的图标细节）。
2. QA 过程在真实应用中发送了一条测试消息（「帮我总结今天，规划明天」，因未配置 provider 显示发送失败），已写入真实聊天记录，可在应用内忽略或清理。

## 6. 截图证据

- `artifacts/visual-qa/ai-workbench/ai2-1920x1080-startup.png`（启动态 1920）
- `artifacts/visual-qa/ai-workbench/ai2-1920x1080-live-chat.png`（对话态 1920）
- `artifacts/visual-qa/ai-workbench/ai2-1180x860-conversation.png`（启动态 1180）
- `artifacts/visual-qa/ai-workbench/ai2-1180x860-live-chat.png`（对话态 1180）
- `artifacts/visual-qa/ai-workbench/metadata.json` / `metadata-round2.json`（结构探针与捕获元数据）
- 第一轮截图（修复前）：`ai-workbench-1920x1080-startup.png` 等 4 张，留档对照
