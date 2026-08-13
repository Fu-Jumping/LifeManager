# 健康记录温室工作台细节打磨排查（Audit）

**日期：** 2026-07-27
**基线：** `feature/calendar-ui-audit-fix` @ `344469e feat: 重构健康记录温室工作台`
**范围：** `健康记录` 页面 `睡眠` 与 `饮食/饮水` 两个子界面的 UI 细节、响应式、交互 bug 与视觉 QA 收口。
**方法：**
- 阅读 `AGENTS.md`、`docs/ai/README.md`、`GUARDRAILS.md`、`WORKFLOWS.md`、`TESTING.md`、`docs/plans/2026-07-26-health-record-greenhouse-rebuild-plan.md` 与全部相关源码。
- 对照设计稿 `.figma/78_252`（睡眠）、`.figma/78_523`（饮食/饮水）的 JSX/SCSS 原始坐标与参考截图 `.figma/image/screenshot_78_252.png`、`.figma/image/screenshot_78_523.png`。
- 以 `LM_RENDERER_ONLY=1` + `npx vite --port 5180` 起 renderer-only 服务，跑 `scripts/visual-qa/figma-greenhouse-parity.mjs --target health-sleep / health-diet --skip-exports`，覆盖 `1920x1080`、`2048x1216`、`1180x860` 三档，并对截图关键区域做全分辨率裁剪核对。

**总体结论：** 三档下现有 QA 断言全部通过（场景根、背景资产、三栏盒子、滚动白名单、transient scrollbar、文档无溢出）。本文件列出的问题均为断言未覆盖的装饰错位、设计稿还原偏差和交互死点。

---

## 1. 已确认问题清单

### A. 睡眠子界面

#### A1 [P0 视觉] CSV 导入面板浇水壶装饰严重错位，遮挡"确认导入"按钮

- 现象（三档均复现）：`ms1yl0o3-y1np6x3.png` 以 `right: 14px; bottom: 4px; width: min(48%, 232px)` 渲染在导入面板右下，图片本身是倒挂姿态（未旋转），尺寸巨大，盖住"确认导入"按钮文字与面板右半区。
- 设计稿事实（`.figma/78_252/index.module.scss` `.image633`）：`top: 171px; left: 8px; width: 113px; height: 142px; rotate: -180deg;`，即旋转回正后位于面板左下方小尺寸装饰。
- 根因：`HealthRecordScene.css` `.health-sleep-import-panel__lower-decor` 位置/尺寸/旋转三者都与设计不符。

#### A2 [P0 视觉] 趋势卡底部装饰左右颠倒且尺寸失真，藤蔓遮挡图表

- 现象（三档均复现）：右侧藤蔓 `ms1yl0o3-59bztup.png` 以 96px 宽放在趋势卡右下，该素材本体为 29x95 细藤，等比拉高后超过 300px，遮挡右侧柱体与 `05/09`、`05/10` 日期标签；左下植物 `ms1yl0o3-wl6fbs2.png` 缩到 54px 与篱笆挤在一起。
- 设计稿事实：`.image635`（藤蔓）`left: 1px; top: 159px; width: 29px; height: 95px`（左下细藤）；`.image631`（篱笆）`left: 1px; width: 162px; height: 58px`（左下）；`.image630`（植物）`left: 684px; width: 131px; height: 120px`（右下）。
- 根因：实现把"植物"放到了左侧、"藤蔓"放大放到了右侧，与设计左右对调且尺寸错误。

#### A3 [P0 响应式] 1180x860 下趋势图横向溢出，日期标签互相重叠

- 现象：`1180x860` 下趋势面板 430px 宽，`.health-sleep-trend-body` 媒体查询仍为 `minmax(210px, 1fr) minmax(210px, 0.9fr)`，双列最小宽度和超过面板可用宽度（约 386px），柱图右缘被面板 `overflow: hidden` 裁切；柱底日期标签 `05/04` 形式过宽，7 个标签互相重叠不可读。
- 设计稿事实：标签为 `7/10` 形式（`M/D` 无前导零）。
- 附加：柱格 `minmax(18px, 1fr)` + gap `clamp(8px, 1vw, 14px)` 在窄栏同样超出。
- QA metadata 实测：趋势面板 `430x292`（1180 档）。

#### A4 [P1 设计还原] "确认导入"按钮样式与设计不符

- 设计稿：浅灰绿底 `#e5ecd6`、深绿文字 `#206236`、1px `#d8e1ca` 边框、12px 圆角（`.rectangle1372` / `.text20`）。
- 当前：复用 `.health-record-card-button.ant-btn-primary`，实色 `#65a77b` 底白字，与设计观感差异明显；且被 A1 装饰遮挡后几乎不可读。

#### A5 [P1 设计还原] "编辑睡眠"按钮位置与设计不符

- 设计稿：按钮位于床图卡底部居中区域（`.maskGroup` `padding: 233px 27px 16px 250px`），宽 162px、`#72a176` 底、2px `#fefffb` 边、12px 圆角、带铅笔图标 `ms1yl0ns-az7fkrm.svg`（`.rectangle139` / `.text16`）。
- 当前：按钮在面板头部右上角，无图标；在 2048 档紧贴面板圆角，观感拥挤。

#### A6 [P1 响应式] 1180x860 下历史条目"睡眠记录"文字被裁断

- 现象：历史面板 304px 宽，条目 grid 为 `22px minmax(90px, 1fr) 44px minmax(90px, auto)` + 3×10px gap，最小合计约 276px，超过条目内容可用宽度约 252px，第 4 列"睡眠记录"被右侧裁断（截图确认每条均缺字）。

#### A7 [P0 交互] 历史条目点击无响应，无法通过历史切换日期

- 现象：条目为纯 `<article>`，无 `onClick`；`SleepHealthSection` 只接收 `selectedDate`，页面未透传日期 setter。用户点击历史中的某天无法切换主记录/编辑目标日期，只能走顶部日期选择器。
- 设计语义：历史条目（含选中态高亮与右侧箭头）是日期选择列表。

#### A8 [P1 设计还原] 历史选中项缺右侧绿色箭头，未选中项缺交替图标

- 设计稿：选中条目右缘有 20x20 绿色箭头 `ms1yl0ns-z2o6crs.png`（`.frame15`，`rotate: -180deg`）；第 1 条未选中项用 `0x40qac/1jmv42r` 图标，其余未选中项用交替图标 `4gmh8bz/3vbf4xa`。
- 当前：无箭头；所有未选中项统一用 `inactiveMoon/inactiveRecordIcon`，交替素材已在 manifest 分组（`alternateMoon/alternateRecordIcon`/`panelDecoration`）但未使用。

#### A9 [P2 视觉] 左栏底部"查看全部记录"按钮与浇水壶装饰轻微重叠

- 现象：睡眠历史栏在 1180 档重叠约 47px、饮食时间线栏在 1920 档重叠约 23px；按钮居中 + 装饰绝对定位于右下，窄栏/中栏时装饰压在按钮右端上。
- 设计稿：水壶位于按钮右侧留白区，不压按钮。

#### A10 [P0 交互] 两个"查看全部记录"按钮为死按钮

- 现象：`SleepHealthSection.tsx:273` 与 `DietHealthSection.tsx:102` 的 `<button>` 均无 `onClick`，点击无任何反应。
- 重构前无此元素，是本轮 Figma 还原新增的设计元素，需要补上行为或明确处理。

### B. 饮食/饮水子界面

#### B1 [P0 视觉] 饮水卡蓝色笔触装饰与进度环错位，形成漂浮污迹

- 现象（三档均复现）：`ms1ylwks-mjh0q0p.png`（蓝色笔触小弧）以 `top: 13px; left: 14px; width: 96px` 绝对定位于卡片角落，而真实进度环（60px）在文档流中，两者不对齐，渲染为标题文字下方的漂浮蓝色污迹。
- 设计稿事实（`.figma/78_523` `.ellipse26`）：笔触与圆环同一个 72x72 盒子叠加（`top: 45px; left: 45px; width: 72px; height: 72px; rotate: -120deg`），即贴在环上作为弧端装饰。

#### B2 [P1 设计还原] 饮水圆环与加水按钮尺寸/颜色偏离设计

- 设计稿：圆环 72x72（8px 轨道 `#e4e7d8`）；两个加水按钮为统一 `#4c8fef` 的 40px 圆形（`.ellipse27/.ellipse28`）。
- 当前：环 60px；按钮为 antd 默认 32px 圆形，且一个用 `colorInfo`、一个用 `colorInfoActive`，两种蓝色不一致。

#### B3 [P0 交互] 饮食左栏"查看全部记录"为死按钮

- 同 A10，`DietHealthSection.tsx:102` 无 `onClick`。

#### B4 [P2 视觉] 饮食左栏底部按钮与浇水壶装饰轻微重叠

- 同 A9，1920 档约 23px、1180 档也有触碰。

### C. 三档核对后确认无问题的审查项

- `1180x860` hero 不挤压三栏：hero 高 126px，stage 567px，三栏 304/430/319，均高于 QA 最小阈值。
- 饮食"记录一餐"中栏底部按钮（保存到常吃/清空/保存记录）三档均完整可见，表单控件无过密、错位或文字换行。
- 常吃列表右栏使用 transient scrollbar，无静态轨道底、无占位宽（QA metadata 四档滚动容器 `resW/resH = 0`）。
- 三栏底部不被石墙遮挡（1920 档 stage 底边距视口底约 157px）。
- 中文无乱码；按钮文案三档未换行；无竖排文案。
- AI 助手入口仍带 `selectedDate` 与 `activeSection` 上下文（`HealthRecord/index.tsx` + `DietRecord.aiEntry.test.tsx`）。
- `lmVisualPage=health-sleep` 与 `lmVisualPage=health-diet` 三档均稳定进入对应子界面（QA `activeSection` 断言通过）。
- 页面根/workspace/stage/layout 未成为业务滚动容器，文档无纵向/横向溢出（QA 断言）。
- 之前低分辨率预览疑似的"编辑睡眠按钮被裁切"经全分辨率裁剪核对排除：按钮完整，仅 2048 档贴角偏挤（并入 A5 处理）。

---

## 2. 问题统计

- P0（真实视觉/交互 bug）：A1、A2、A3、A7、A10、B1、B3，共 7 项。
- P1（设计稿还原偏差/窄屏裁断）：A4、A5、A6、A8、B2，共 5 项。
- P2（轻微重叠）：A9、B4，共 2 项。

## 3. 证据位置

- 三档整页截图：`artifacts/visual-qa/figma-greenhouse/health-{sleep,diet}-{1180x860,1920x1080,2048x1216}.png`
- 关键区域裁剪：`artifacts/visual-qa/figma-greenhouse/crops/*.png`
- QA metadata：`artifacts/visual-qa/figma-greenhouse/metadata.json`
- 设计稿坐标：`.figma/78_252/index.module.scss`（`.image633/.image635/.image631/.image630/.image594/.rectangle1372/.maskGroup/.rectangle139/.frame15`）、`.figma/78_523/index.module.scss`（`.ellipse25/.ellipse26/.ellipse27/.ellipse28/.image591`）
