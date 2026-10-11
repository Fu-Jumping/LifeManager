# AI 助手工作台按设计稿精确复刻 · 实施计划（exact-design-replication 情景 A）

- 日期：2026-10-11
- 状态：已获用户批准方向（只做 AI 助手页；Figma 导出为唯一数值真源），本文档为编码前最终规格
- 方法：`exact-design-replication` skill 六步产线（情景 A：结构化导出全流程）
- 范围：AI 助手页（pageKey `'11'`，workbench surface）；抽屉模式复用同一页面组件不单独重画
- 硬边界：消息合同（AIChatBlock）、动作合同、风险策略、执行器、编排器、`useAIChatController` 对外交接一概不改；仅壳层与卡片 renderer + 样式重写

---

## 1. 背景与病根（用户三点反馈）

1. **整页被包裹在大卡片里**：`.ai-chat-shell` 用 `height: calc(100vh - 190px)` + 20px 圆角 + 阴影做悬浮卡；页面根还有 `Title "AI 助手" + Paragraph` 普通内容页页头；`'11'` 不在 `SCENIC_PAGE_KEYS`，外层 viewport 滚动且带 padding。→ 修法：满屏容器 + 按设计稿工作区直接铺满。
2. **与设计稿差异过大**：上一轮混用 Figma/Stitch 两套数值（两者主绿 #5E9D44 vs #3E7B4C 等不一致）。→ 本轮 Figma SCSS 为唯一数值真源，Stitch 仅作结构语义参考；缺失组件（滚动条）才允许以 Stitch 补充并标注。
3. **流程不对**：→ 本轮按 skill 执行：真源通读（已完成）→ 冲突裁定 → 素材清单先行 → 逐区规格矩阵 → 装配（注释回引 AREA 编号）→ 量化验收。

## 2. 真源与基准

### 2.1 页面 ↔ 设计稿映射表

| 页面状态 | Figma 画板 | 渲染对照图 | 备注 |
| --- | --- | --- | --- |
| 工作台默认态（右栏=候选表单） | `.design/.figma/87_2`（1280×1024） | `.design/.figma/image/5750eed2-*.png` | 候选表单字段规格唯一来源 |
| 联动展开态（卡片展开徽章 + 详情面板） | `.design/.figma/87_534`（1280×1024，导出晚 1 分钟，更晚迭代） | `.design/.figma/image/e34977ce-*.png` | 共有区域以此板为准 |
| 每日总结两画板（87_852 / 87_241） | 不在本轮范围 | — | 用户已拍板仅作参考 |
| Stitch ai_1~ai_4 | 结构语义参考 | — | 不取数值；仅滚动条样式补充（Figma 未覆盖） |

### 2.2 冲突裁定规则（第 1 步产出，编码与验收均以此为准）

| # | 冲突情形 | 裁定 |
| --- | --- | --- |
| R1 | 87_2 与 87_534 共有区域数值不一致（主绿、流区内边距、气泡底色、chips 行边框、页签激活态等） | **以 87_534 为准**（更晚节点、细节更完整）；87_2 仅提供 87_534 未覆盖的候选表单区与收起箭头 |
| R2 | 主绿色 #5e9d44（87_2 按钮）vs #5b9745（87_534 按钮 + 两板导航激活态） | 主色统一 **#5b9745**，tokens 单一来源；#5e9d44 不再使用 |
| R3 | 琥珀色确认按钮（仅每日总结画板 87_241 出现） | 不引入（该板不在范围；87_534 中睡眠修改确认同为绿色） |
| R4 | 导出字体栈（Noto Sans SC → …）vs 运行环境 | 沿用设计稿系统栈，不引入外部字体文件；仅作用于 `.aiwb-root` 作用域 |
| R5 | 令牌块 vs 散文色值 | 以导出 SCSS 实际取值为准 |
| R6 | 设计稿含附件（回形针）/语音（麦克风）按钮，应用无对应能力 | 不渲染无行为控件（全控件点击审计：每个可点控件必须有真实行为）；验收记录标注该处差异 |
| R7 | 滚动条样式 Figma 未覆盖 | 取 Stitch ai_2：6px、thumb #cdd9c7、radius 9999，标注来源为补充 |
| R8 | 画板 1280×1024 vs 实际窗口 | 列宽体系固定（右栏 430 / 页签轨 56 / 对话列 max 672），工作区 flex-grow 吸收余量；不设中间断点 |
| R9 | 实现与规格 | 实现是规格的超集（更精细不算偏差）；缺基础内容才算偏差 |
| R10 | 详情面板头（drawerHeader）上下间距 SCSS 未给 | 派生 min-height 48px + 上下 10px（标注派生值） |
| R11 | `.design/.figma/image/` 导出的图标 SVG 全部为加密二进制（魔数 `eb 4d 75 e7`，非 XML/gzip，无法解码），素材复制路线不可行 | 图标按 87_2 / 87_534 渲染对照图 **1:1 重绘为内联 SVG 组件**（`src/components/AIAssistant/aiWorkbenchIcons.tsx`），线宽/圆角对齐设计稿观感，颜色走 currentColor；二进制文件不入库。页签轨图标尺寸取 13px 方形（原规格 11×14，重绘取整，±1.5px 内）。**待拍板项**：如后续能重新导出原始 SVG，可按语义名逐个替换 |

## 3. 设计令牌（落位 `src/styles/ai-workbench-tokens.css`，作用域 `.aiwb-root`）

```
--awb-bg: #eef4eb;            /* 画板窗口底 */
--awb-surface: #ffffff;       /* 工作区白 */
--awb-surface-soft: #fafdf8;  /* 页签轨底 */
--awb-field: #f4f8f2;         /* 输入字段/胶囊底 */
--awb-card-soft: #fafcf9;     /* 次级按钮/滑杆卡底 */
--awb-primary: #5b9745;       /* 主绿（R2） */
--awb-primary-deep: #467b36;  /* 强调文字/徽章 */
--awb-text: #2f3e30;          /* 主文字 */
--awb-text-body: #3a4e36;     /* AI 正文 */
--awb-text-label: #374937;    /* 表单标签 */
--awb-text-muted: #698267;    /* 次要 */
--awb-text-faint: #9db099;    /* 时间戳 */
--awb-border: #e5efe2;        /* 卡片边 */
--awb-border-strong: #deeade; /* 字段边 */
--awb-divider: #edf4ea;       /* 区块分隔线 */
--awb-rail-divider: #e8efe5;  /* 页签轨/中缝 */
--awb-danger: #d35050;        /* 必填星号/错误 */
--awb-radius-card: 16px;      /* 流内卡/输入卡 */
--awb-radius-workspace: 24px; /* 工作区 */
--awb-radius-btn: 8px;        /* 小按钮 */
--awb-radius-panel: 12px;     /* 面板卡/字段/大按钮 */
--awb-radius-pill: 9999px;    /* 胶囊/头像 */
--awb-shadow-1: 0 1px 2px 0 #0000000d;
--awb-font: "Noto Sans SC","PingFang SC","Hiragino Sans GB","Microsoft YaHei",SimHei,Arial,Helvetica,sans-serif;
字号档：14/700 标题 · 12 正文 · 11 次要 · 10 时间戳
```

## 4. 素材清单（六列；提取方式均为「复制原 SVG 文件，不改内容」；落位 `src/assets/ai-workbench/`）

| 原图层标识 | 语义名 | 来源板 | 像素尺寸 | 对应区域 | 口径 |
| --- | --- | --- | --- | --- | --- |
| mv3pndpl-obrf0h0.svg | brand-leaf | 87_534 | 16×14 | AI 头像/品牌 | 在用 |
| mv3pndpl-i6wcf1q.svg | info-source | 87_534 | 11×11 | AREA-03 信息胶囊 | 在用 |
| mv3pndpl-e3uy802.svg | info-date | 87_534 | 10×11 | AREA-03 信息胶囊 | 在用 |
| mv3pndpl-jsuwo28.svg | rail-candidates | 87_534 | 11×14 | AREA-16 页签轨 | 在用 |
| mv3pndpl-wmr9d18.svg | rail-actions | 87_534 | 11×14 | AREA-16 页签轨 | 在用 |
| mv3pndpl-v481t5b.svg | rail-evidence | 87_534 | 11×14 | AREA-16 页签轨 | 在用 |
| mv3pndpl-d15wrmm.svg | rail-tools | 87_534 | 14×12 | AREA-16 页签轨 | 在用 |
| mv3pndpl-ow4n0yp.svg | rail-history | 87_534 | 14×14 | AREA-16 页签轨 | 在用 |
| mv3pndpl-bbn3wj7.svg | ai-avatar | 87_534 | 14×12 | AREA-06 AI 头像 | 在用 |
| mv3pndpl-ezr6c0c.svg | user-avatar | 87_534 | 11×12 | AREA-05 用户头像 | 在用 |
| mv3pndpl-qb5hokq.svg | card-candidates | 87_534 | 14×11 | AREA-07 候选卡图标 | 在用 |
| mv3pndpl-kez7a8e.svg | card-sleep | 87_534 | 9×11 | AREA-08 联动卡图标 | 在用 |
| mv3pndpl-lao0a2e.svg | card-proposal | 87_534 | 9×11 | AREA-09 提案卡图标 | 在用 |
| mv3pndpl-fvddlb6.svg | arrow-right | 87_534 | 9×8 | AREA-08 变更箭头 | 在用 |
| mv3pndpl-m54umix.svg | chevron-right | 87_534 | 6×10 | AREA-08 展开面板 | 在用 |
| mv3pndpl-9k9egwz.svg | chip-model | 87_534 | 8×10 | AREA-14 模型胶囊 | 在用 |
| mv3pndpl-62b1tb2.svg | chevron-down-sm | 87_534 | 4×7 | AREA-14 模型胶囊 | 在用 |
| mv3pndpl-kl3iqth.svg | chip-web | 87_534 | 10×10 | AREA-14 联网增强 | 在用 |
| mv3pndpl-r87uywg.svg | chip-knowledge | 87_534 | 8×10 | AREA-14 本地知识库 | 在用 |
| mv3pndpl-on3b23y.svg | chip-clear | 87_534 | 10×10 | AREA-14 清空上下文 | 在用 |
| mv3pndpl-tv4ljg1.svg | composer-attach | 87_534 | 14×12 | AREA-15 附件（占位不渲染，R6） | 遗留备用 |
| mv3pndpl-163yrie.svg | composer-mic | 87_534 | 8×12 | AREA-15 语音（占位不渲染，R6） | 遗留备用 |
| mv3pndpl-c9bxjr2.svg | composer-send | 87_534 | 11×9 | AREA-15 发送 | 在用 |
| mv3pndpl-q7bwuqv.svg | detail-wake | 87_534 | 12×12 | AREA-18 详情图标 | 在用 |
| mv3pndpl-e5dmvpw.svg | detail-sensor | 87_534 | 12×12 | AREA-18 证据卡 | 在用 |
| mv3pndpl-lydteni.svg | detail-phone | 87_534 | 8×13 | AREA-18 证据行 | 在用 |
| mv3pndpl-hv6gdsg.svg | detail-heart | 87_534 | 11×11 | AREA-18 证据行 | 在用 |
| mv3pndpl-vy83zq0.svg | detail-impact | 87_534 | 13×12 | AREA-18 影响卡 | 在用 |
| mv3pndpl-i2u15ss.svg | panel-close | 87_534 | 8×8 | AREA-17 面板关闭 | 在用 |
| mv3pndpl-fjgmi0z.svg | btn-check | 87_534 | 10×7 | AREA-19 主按钮对勾 | 在用 |
| mv3pn9xc-qvhs69l.svg | chevron-up | 87_2 | 11×6 | AREA-07 候选组收起 | 在用 |

说明：manifest 语义名 → 原文件名映射落位 `src/assets/ai-workbench/aiWorkbenchAssetManifest.ts`（沿用 `figmaAssetManifest.ts` 模式，`new URL(..., import.meta.url)` 导出 URL）。运行时禁止引用 `.design/*`。R6 占位素材复制入库但暂不渲染，口径标「遗留备用」。

## 5. 逐区规格矩阵（数值真源：`.design/.figma/87_534/index.module.scss`，87_2 仅补候选表单区）

> 三列：字段契约与默认值 / 交互与状态跃迁 / 异常边界与兜底。实现代码对应位置以 `/* 规格 AREA-xx */` 注释回引。

**AREA-01 页面根（`.aiwb-root`）**
- 契约：`height:100%; display:flex; background:var(--awb-bg); font-family:var(--awb-font);` 无页头文案。'11' 加入 `SCENIC_PAGE_KEYS` → viewport `overflow:hidden`、padding 0；页面自铺底色遮住共享温室背景层（该层保留供页面过渡动画）。
- 交互：无。异常：抽屉模式下由 Drawer body 约束高度，同样成立。

**AREA-02 工作区面层（`.aiwb-workspace`）**
- 契约：flex-grow 铺满 AREA-01（外圈 margin 14px 14px 14px，R1 取 87_534）；`border:1px solid #e2ebe0; border-radius:24px; box-shadow:var(--awb-shadow-1); background:#fff; overflow:hidden;` 内部横向 flex：左列（对话侧）+ 1px 中缝（#e8efe5）+ 右栏 430px。
- 交互：无。异常：窗口 <约900px 内容区时右栏压缩对话列，对话列 min-width 320。

**AREA-03 信息胶囊行（`.aiwb-header`）**
- 契约：`padding:12px 24px 11px; border-bottom:1px solid #edf4ea;` 左胶囊：`border:1px solid #e4eee1; radius:9999; bg:#f4f8f2; padding:5px 11px; gap:12px`，内部「来源 icon+label | 分隔符 | 日期 icon+label | 模型 label+值」，label 12px/500 `#527949`，模型值 `#416936`，分隔符 `#d0ded0`。右状态胶囊：`bg:#f2f7ef; border:#e4eee1; padding:3px 9px;` 文本 11px/500 `#5b9745`（如「已展开联动修改 · 睡眠数据」）。
- 交互：有联动展开态时右侧胶囊出现，点击滚动到对应卡片并高亮；默认隐藏。
- 异常：sourceLabel 缺省「全局对话」；mode 徽章并入模型值显示（`模式 X` 保留 data-testid `ai-chat-info-mode`）。

**AREA-04 对话流（`.aiwb-stream`）**
- 契约：`flex:1; padding:24px 28px; row-gap:24px; overflow-y:auto;` 消息列容器 max-width 672 居中（R8）。
- 交互：滚动；新消息自动滚底（保留现有行为）。异常：空会话走 AREA-21 启动态。

**AREA-05 用户消息（右对齐）**
- 契约：行内 `justify-content:flex-end; gap:12px`：气泡 + 32px 圆头像（bg #e8f1e4，user-avatar 图标）；气泡 `border:1px solid #e3ede0; radius:16px 6px 16px 16px; bg:#f0f6ed; padding:9px 15px;` 文本 12px `#33462f` lh16；时间 10px `#9db099`，气泡右下对齐 `padding:4px 4px 0 0`。
- 交互：无。异常：长文本 max-width 448px 换行。

**AREA-06 AI 消息（左对齐）**
- 契约：32px 圆头像（`border:1px solid #d9ebd4; bg:#eef6ec;` ai-avatar 图标）+ 内容列 `max-width:672; row-gap:16px`（卡片区 row-gap:10px）；正文 12px `#3a4e36` lh20 `white-space:pre-wrap`；时间 10px `#9db099` 在正文下方 `padding-top:2px`。
- 交互：无。异常：streaming 时正文下加「生成中」11px `#5b9745` 徽标（派生）；failed 显示 12px `#d35050` 错误行（保留 role=alert）。

**AREA-07 候选组卡（structuredProposalSt 卡1）**
- 契约：`border:1px solid #e5efe2; radius:16px; bg:#fff; padding:14px;` 行内：图标盒 28px（radius 8，bg #f0f6ed，card-candidates 图标）+ 标题列（标题 12px/700 `#1e293b`「N 条候选待确认」+ 副行 11px `#71866e` 摘要）；右侧按钮组 gap 8：「确认全部」主绿 `bg:#5b9745; radius:8px; padding:4px 12px;` 白字 12px/500；「忽略」`bg:#fafcf9; border:1px solid #e1ece0; radius:8px; padding:3px 9px;` 文字 12px `#6b8067`。
- 交互：确认全部=现有 onConfirmAllCandidates；忽略=onIgnoreAllCandidates；含中高风险时主按钮变「去确认」并跳详情（保留现有逻辑）；展开明细列表用 chevron-up 收起（87_2 唯一补充件）。
- 异常：空任务列表不渲染确认按钮（保留现有 canConfirmAll 判定）。

**AREA-08 联动修改卡（展开态卡片）**
- 契约：同 AREA-07 框架但 `border:1px solid #5b974580; bg:#f7faf5;` 图标盒 bg #e7f2e2；标题行 =「修改睡眠记录」12px/700 + 徽章胶囊（`border:#d2e6cb; bg:#e8f3e3; padding:1px 7px;` 文本 10px/500 `#467b36`「已在右侧展开」）；变更行 =「变更前」12px `#8ca188` + 值 12px `#5f745c` + arrow-right 图标 + 「建议后」12px `#8ca188` + 值 12px/700 `#3d6e2c`；按钮组：确认（主绿）+ 撤回（`border:#dce8d9; bg:#fff; radius:8px; padding:3px 9px;`）+ 20px 圆角 6 chevron-right 按钮（联动打开详情）。
- 交互：确认/撤回=现有 proposal confirm/undo；chevron 按钮=onInspect 联动展开右栏并置 AREA-03 状态胶囊。
- 异常：本卡渲染类型为现有 ActionProposalCards 的 proposal（kind=update 类），按 proposal 数据映射变更前后字段，无数据时降级为 AREA-07 样式。

**AREA-09 行动提案卡**
- 契约：AREA-07 框架；图标盒 card-proposal；副行 11px `#71866e`；按钮：「确认行动」=描边绿（`bg:#fafcf9; border:#e1ece0; radius:8px; padding:3px 11px;` 文本 12px/500 `#4f883a`）+「改写」=AREA-07 次按钮。
- 交互：确认=onConfirmProposal；改写/拒绝=onRejectProposal；复盘信变体（reflectionVariant）副行显示复盘信摘要并保留 data-testid。
- 异常：执行中/已执行状态复用 ExecutionCard 行内状态文案。

**AREA-10 澄清卡 / 执行状态卡 / 复盘信摘要卡 / 引用行 / 警告（派生区）**
- 契约：设计稿无画板 → 按设计系统派生：同 AREA-07 卡框（border #e5efe2 radius 16 padding 14）；澄清选项 = 胶囊 chip（`radius:9999; border:#deeade; bg:#fff;` 文本 12px `#557152`）；执行状态标题带 btn-check 图标 + 撤销次按钮；引用行「依据：」11px `#698267` + 同款 chip；警告文本 12px `#b3591f`→改 `#d35050` 族（语义红仅错误，R3/R5）。
- 交互：保持现有回调不变。异常：自由输入回车提交保留。

**AREA-12 输入区外层（`.aiwb-composer-zone`）**
- 契约：`border-top:1px solid #edf4ea; bg:#fff; padding:15px 16px 16px;`
- 交互：无。异常：无。

**AREA-13 输入卡**
- 契约：`border:1px solid #e5efe2; radius:16px; box-shadow:var(--awb-shadow-1); bg:#fff; padding:11px; row-gap:8px;` max-width 672 居中。
- 交互：无。异常：无。

**AREA-14 胶囊行**
- 契约：`border-bottom:1px solid #edf4ea; padding-bottom:7px;` 左组 gap 6：模型胶囊（`border:#e4eee1; bg:#f4f8f2; radius:9999; padding:4px 11px 4px 10px; w:112px; h:27px;` chip-model 图标 8×10 + 文本 11px/500 `#4f7047` + chevron-down-sm 4×7）；联网增强 / 本地知识库 = 无边框文字态（icon + 11px `#6d8a65`，gap 4，padding 4 8）。右：「清空上下文」icon 10×10 + 11px `#8aa386`。
- 交互：模型=原生 select（保留 aria-label「模型」与 onChange）；两个开关点击切 on 态 → 加胶囊高亮（`bg:#f4f8f2; border:#e4eee1; radius:9999;` 文本 `#4f7047`），aria-pressed/data-on 保留；quick phrases（本周复盘/学业陪跑）以同款 on 态胶囊排在开关后（用户已拍板保留入口）。
- 异常：busy 时发送禁用。

**AREA-15 输入行**
- 契约：横向 flex `align-items:center; gap:8px`：输入框 `flex:1; border:1px solid #6b7280; padding:3px 12px;` 内文本 12px，placeholder `#9bb098`（两画板一致取 #6b7280 描边）；发送钮 32px（`radius:12px; bg:#5b9745; box-shadow:var(--awb-shadow-1);` composer-send 图标 11×9）。
- 交互：textarea 保留 aria-label「AI 输入」与 onChange/onSend；Enter 发送（现有行为）；附件/语音不渲染（R6）。
- 异常：多行输入 textarea 高度自适应 min 32 max 140（派生）。

**AREA-16 右栏页签轨（56px）**
- 契约：`w:56px; bg:#fafdf8; border-right:1px solid #e8efe5; padding:16px 0; row-gap:16px;` 页签项 `w:44px; radius:12px; padding:10px 0; row-gap:6px;` 图标 11×14（工具 14×12 / 历史 14×14）+ 文本 11px；未选中：文本 11px/500 `#789372`；选中：`bg:#eef4eb; border:1px solid #d6ebd0; box-shadow:var(--awb-shadow-1);` 文本 11px/700 `#305a22`。
- 交互：role=tab + aria-selected；点击切换详情面板 tab；面板关闭态点击任一页签先开门再切 tab。
- 异常：五页签键位（candidates/actions/evidence/tools/history）与文案不变。

**AREA-17 详情面板（374px = 430-56）**
- 契约：头（派生 min-height 48，R10）：`padding:0 20px; border-bottom:1px solid #edf4ea;` 绿点 6px `#5b9745` + 面板标题 14px/700 `#1e293b`（=当前页签名）+ 关闭钮 28px（radius 8，panel-close 图标 8×8，aria-label「收起详情」）；体 `padding:20px; row-gap:16px; overflow-y:auto;`。
- 交互：inspectorOpen=false 时整个面板隐藏（保留页签轨）；关闭钮置 false；复用 data-testid `ai-chat-inspector`。
- 异常：slot 内容（candidatesContent 等）原样注入。

**AREA-18 面板内容卡片（详情字段族）**
- 契约：横幅条 `border:#e6efe3; radius:12px; bg:#f8fbf6; padding:7px 11px;`（左 12px `#55774e` / 右 12px/700 `#324f2b`）；对比双卡：原值卡（`border:#e4ede1; bg:#f7faf5; radius:12px; padding:13px 13px 15px;` 标签 10px/500 `#7a9375`、值 16px/700 `#334155`、注 11px `#869b82`）/ 建议卡（`border:#d7e9d0; bg:#f1f8ee;` 标签 `#467735`、值 `#356b23`、注 11px/500 `#4f883a`）；信息面板卡（`border:#e5efe2; radius:16px; bg:#fafcf9; padding:15px;`）；强调结果卡（`border:#d9ebd4; bg:#f3f9f0; radius:16px; padding:13px;` 标题 12px/700 `#305a22` + 文本 11px/18px `#4d7340`）；徽章胶囊族（10px/500 `#467b36` 族：`border:#d6ebd0; bg:#edf6ea; padding:1px 7px;`）。
- 交互：由 slot 内容按现有逻辑驱动。异常：映射不到的数据不渲染对应卡（实现是规格超集）。

**AREA-19 面板页脚（主行动区）**
- 契约：`border-top:1px solid #edf4ea; padding:15px 16px 16px; gap:10px;` 主按钮 `flex:1; radius:12px; bg:#5b9745; padding:10px 0;` 白字 12px/500（+btn-check 图标）；次按钮 `radius:12px; border:#e0ece0; bg:#fafcf9; padding:9px 15px;` 文本 12px/500 `#60795c`。
- 交互：挂在 candidatesContent / proposal 详情的现有主行动上（确认写入=confirmTaskCandidate 链路）。异常：无候选时页脚不渲染。

**AREA-20 候选表单字段（87_2 唯一来源）**
- 契约：面板体内边距 `16px 20px; row-gap:16px;` 节标题 14px/700 `#2a3b2b`（下 padding 4）；字段标签 12px/500 `#374937` + 必填 `*` `#d35050` + 计数 10px `#93a991`；输入类 `border:1px solid #deeade; radius:12px; bg:#f4f8f2; padding:8px 12px;` 文本 12px/500 `#2f3e30`；日期/时间双列 gap 12 各 flex:1；textarea placeholder `#6b7280`。
- 交互：CandidateCards 内部编辑逻辑全部保留。异常：以 CSS 作用域覆盖（`.aiwb-panel__body` 内 antd 控件外观），不改该组件内部结构。

**AREA-21 启动态（派生区，验收标注「按设计系统新建」）**
- 契约：流区居中列（问候 14px/700 `#2f3e30` + 提示 12px `#71866e` + 引导卡=AREA-07 卡框）+ 输入卡（AREA-13）居中 max-width 672；右栏页签轨照常。
- 交互：引导卡点击=handleQuickPhrase（保留）。异常：保留 data-testid `ai-chat-startup`。

**AREA-22 反馈形态（派生区）**
- 契约：statusError / writeFeedback(error) → 卡框红变体（`border:#eecfcf; bg:#fdf6f5;` 标题 12px/700 `#a0442f`，正文 11px）；撤销成功 → 强调绿变体（AREA-18 强调卡样式 + 「立即撤销」次按钮）。移除 antd Alert。
- 交互：保留现有回调与文案。异常：断言 `.ant-alert` 数量的测试改为断言新类。

## 6. 装配计划（第 5 步；涉及文件与顺序）

| 步骤 | 文件 | 动作 |
| --- | --- | --- |
| A1 | `src/styles/ai-workbench-tokens.css`（新建） | 第 3 节令牌 + 滚动条（R7） |
| A2 | `src/assets/ai-workbench/*`（新建）+ `aiWorkbenchAssetManifest.ts` | 第 4 节清单复制 + manifest |
| A3 | `src/App.tsx:182` | SCENIC_PAGE_KEYS 增 `'11'`（同步 `App.scenicPageLayout.test.tsx:696` 源码断言） |
| A4 | `src/pages/AIAssistant/index.tsx` | 根节点改 `.aiwb-root`（去 Title/Paragraph/Space 包裹，3822-3968 行区域重排；Alert→AREA-22）；其余逻辑不动 |
| A5 | `src/pages/AIAssistant/index.css` | 全量重写为 `.aiwb-*` 规格样式（AREA 注释回引） |
| A6 | `src/components/AIAssistant/ChatShell.tsx` | 重写为 AREA-01/02/04/16/17 结构；删除 useInspectorResize 引用；保留四地标 role 与 data-testid |
| A7 | `ChatInfoBar.tsx` | 重写为 AREA-03（保留 `ai-chat-info-mode` testid） |
| A8 | `ChatMessageList.tsx` + `chatCards.tsx` + `ActionProposalCards.tsx` | 按 AREA-05~10 重排结构与类名；回调不动 |
| A9 | `ComposerBar.tsx` | 按 AREA-12~15 重写（保留全部 aria 与回调） |
| A10 | `InspectorPanel.tsx` | 按 AREA-16~19 重写（页签轨 + 面板头/体）；slot 机制不变 |
| A11 | `useAIChatController.ts` | 仅 inspectorOpen 初始值改 true（设计稿常开）；其余不动 |

## 7. 测试与回归

- 定向：`npx vitest run src/pages/AIAssistant src/components/AIAssistant src/App.aiAssistantSurface.test.tsx src/App.scenicPageLayout.test.tsx`
- 需同步修改的断言（其余不动）：`index.test.tsx`/`index.integration.test.tsx` 中 13 处 `展开详情` 按钮点击 → 改为点击页签轨 `role=tab`；`index.test.tsx:1413-1416` 壳层类名选择器 → `.aiwb-stream/.aiwb-composer-zone`；`ChatShell.test.tsx` 折叠断言 → 面板关闭钮「收起详情」；`App.scenicPageLayout.test.tsx:696` 源码串。
- 收尾：`npm run lint` → `npm run test` → `npm run build`。

## 8. 验收清单（第 6 步；强制门禁先行）

强制门禁（零误报项）：
1. 结构断言：`.aiwb-root` 满屏（viewport padding=0、无页头节点）；工作区 24px 圆角白卡 + 1px #e2ebe0；右栏 430px + 56px 页签轨；地标四件套 role 存在。
2. 素材 1:1：清单 31 项与 `src/assets/ai-workbench/` 逐张比对；运行时代码 grep 无 `.design/` 引用。

报告指标：
3. 尺寸抽测 ±0.5px：14px 外圈 / 24px 圆角 / 430px / 56px / 44px 页签 / 28px 图标盒 / 32px 头像与发送钮 / 672px 对话列 / 四级字号。
4. 色值可溯源率：第 3 节 tokens ∪ 87_534 SCSS 命中率 100%。
5. 截图对比：真实应用截图 1920×1080 与 1180×860，对照 87_2/87_534 渲染图（等比换算），差异清单归零或用户确认。
6. 行为回归：AI 助手全部测试绿；抽屉模式开合正常；中文渲染无乱码。
7. 诚实标注：AREA-10/21/22 为「按设计系统新建」；R6 附件/语音缺失记差异；结论只有达标后可写「exact 通过（AI 助手工作台范围）」。

验收记录落盘：`docs/plans/2026-10-11-ai-assistant-design-replication-acceptance.md`（skill 模板）。

## 9. 提交切片

1. `feat: AI 助手工作台按设计稿满屏重构`——步骤 A1~A6 + 定向测试修正。
2. `feat: AI 助手对话流输入区详情栏按设计稿重绘`——步骤 A7~A11 + 全量验证 + 文档同步（`docs/ai/MODULES/ai-assistant.md`、GUARDRAILS 台账回填、验收记录）。
