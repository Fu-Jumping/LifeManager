# 健康记录温室工作台细节打磨修复计划

**日期：** 2026-07-27
**基线：** `feature/calendar-ui-audit-fix` @ `344469e feat: 重构健康记录温室工作台`
**排查文档：** `docs/plans/2026-07-27-health-record-greenhouse-polish-audit.md`（问题编号 A1-A10、B1-B4 与本计划一一对应）
**范围：** 只打磨 `睡眠` 与 `饮食/饮水` 两个子界面的渲染层、装饰定位、窄屏响应式与交互死点；不重写已通过 QA 验证的场景结构。

---

## 1. 目标与范围

- 修复排查文档中 7 项 P0（装饰遮挡、1180 趋势图溢出、死按钮、历史不可点）、5 项 P1（设计还原偏差）、2 项 P2（底部按钮与水壶重叠）。
- 保持全部不可变边界：
  - 不改 lowdb schema；不改 sync contract；不改 `apps/server`。
  - 饮食、饮水、睡眠写入继续走 `src/commands/wellness.ts` 与 `src/commands/settings.ts`，不把写入逻辑散回页面组件。
  - 健康页 key `8` 维持 scenic/full-bleed，且不使用 shared greenhouse background。
  - 运行时代码不直接引用 `.figma/*`；运行时素材继续走 `src/assets/figma-greenhouse/health/` 与 `figmaAssetManifest.ts`。
  - 复用当前 App 侧栏与标题栏。
  - 页面根、scene、hero、主舞台外壳不成为业务滚动容器；业务滚动容器继续使用 `useTransientScrollbar` / `transient-scrollbars`。
  - 不把两个子界面改成长页面普通滚动布局；不回退 AntD Card 堆叠、半透明通用卡壳、纯 CSS 近似贴图或通用渐变背景。

## 2. 方案级取舍

### 2.1 局部补丁路线

- 只改 CSS 位置/尺寸，不动组件结构与 manifest 键名。
- 优点：改动面最小。
- 风险：A2 需要交换左右装饰素材，键名 `leftPlant/rightPlant` 与实际语义相反，留下长期误导读者的死角；A7/A10 是交互缺失，纯 CSS 无法解决。

### 2.2 针对性渲染层修正路线（采用）

- CSS 负责装饰位置/尺寸/旋转与窄屏压缩；组件层只补交互（历史选日期、查看全部切换、编辑按钮归位、饮水环装饰对齐）；manifest 仅对两个语义颠倒的键改名（`trend.leftPlant→trend.leftVine`、`importPanel.topPlant→importPanel.bottomGarden`），资产文件与总数不变。
- 优点：每个问题都有对应根因修复，不留语义误导；manifest parity 测试（runtime+excluded=46/49）不受影响；测试可按问题逐个补断言。
- 风险：需要同步更新少量测试断言；改动集中在 6 个源码文件 + 3 个测试文件，可控。

**选择：** 采用 2.2。A7/A10 的交互缺口无法靠补丁式 CSS 解决，且键名语义颠倒属于长期可维护性问题，一并修正成本很低。

### 2.3 "查看全部记录"行为定义（A10/B3）

- 睡眠历史：按钮在"最近 14 天"与"全部记录"两种视图间切换；展开时面板标题从 `历史记录(最近14天)` 变为 `历史记录(全部)`，按钮文案变为 `只看近14天`。数据来自组件内已有 `records`，不新增读取链路。
- 饮食时间线：按钮在"当天时间线"与"最近饮食记录"两种视图间切换；展开时在左栏滚动容器内按日期倒序渲染最近 14 个有记录的日期，每日一个日期小标题 + 现有 `DietTimeline` 实例（复用其编辑/收藏/删除能力与 `DB_UPDATED_EVENT` 刷新，不改 `DietTimeline` 自身）；按钮文案变为 `只看当天`。日期列表在 `DietHealthSection` 内通过 `getDB()` 计算，并监听 `dietRecords` 更新。
- 两按钮均保持设计稿视觉（描边胶囊 + ☰），只补行为与文案切换。

## 3. 涉及文件与职责

### 3.1 修改源码

- `src/assets/figma-greenhouse/figmaAssetManifest.ts`
  - `health.sleep.trend.leftPlant` 改名 `leftVine`（值 `ms1yl0o3-59bztup.png` 不变）；`trend.rightPlant` 值改为 `ms1yl0o3-wl6fbs2.png`。
  - `health.sleep.importPanel.topPlant` 改名 `bottomGarden`（值 `ms1yl0o3-5175bgt.png` 不变）。
  - 资产名单、总数、excluded 清单全部不变。
- `src/pages/HealthRecord/HealthRecordScene.css`
  - 修 A1/A2/A3/A4/A5/A6/A8/A9/B1/B2/B4 的全部样式（装饰定位、窄屏压缩、按钮样式、条目网格、饮水环容器、底部行布局）。
- `src/pages/HealthRecord/components/SleepHealthSection.tsx`
  - 趋势装饰改用 `leftVine/rightPlant`；日期标签改 `dayjs(record.date).format('M/D')`。
  - "编辑睡眠/记录睡眠"按钮从面板头部移入 `health-sleep-main-card` 底部，带铅笔图标（`sleepAssets.mainRecord.editIcon`）。
  - 历史条目改 `<button type="button">`，新增 `onSelectDate` prop 回传日期；选中项追加右缘箭头（`sleepAssets.panelDecoration`）；未选中项第 1 条用 inactive 图标、其余用 alternate 图标。
  - "确认导入"按钮加专用类 `health-sleep-import-confirm`。
  - "查看全部记录"加 14 天/全部切换。
- `src/pages/HealthRecord/index.tsx`
  - 向 `SleepHealthSection` 透传 `onSelectDate={setSelectedDate}`。
- `src/pages/HealthRecord/components/DietHealthSection.tsx`
  - "查看全部记录"加当天/最近 14 天切换；展开时按日期分组渲染多个 `DietTimeline`。
  - 左栏底部按钮与浇水壶改为同一 flex 行（不再绝对定位）。
- `src/pages/DietRecord/components/WaterTracker.tsx`
  - 进度环外包 `water-tracker-card__ring` 相对容器，笔触装饰移入环盒内对齐；环 60→72；加水按钮 40px 且统一 `#4c8fef`；环 `strokeColor` 改 `#4c8fef`、轨道贴近 `#e4e7d8`。

### 3.2 修改测试

- `src/pages/HealthRecord/components/SleepHealthSection.layout.test.tsx`
  - 新增：编辑按钮位于 `health-sleep-main-card` 内；历史条目点击调用 `onSelectDate`；选中项含箭头 img、未选中项图标交替规则；查看全部/收起切换；趋势标签为 `M/D` 形式。
- `src/pages/HealthRecord/components/DietHealthSection.layout.test.tsx`
  - 新增：点击"查看全部记录"后按日期渲染多个 `DietTimeline`，点击"只看当天"恢复单时间线。
- `src/pages/DietRecord/__tests__/WaterTracker.test.tsx`
  - 新增：笔触装饰位于 `water-tracker-card__ring` 容器内（按 `data-asset-name` 断言）。
- `src/pages/HealthRecord/components/SleepHealthSection.test.tsx`
  - 现有 `getByRole('button', { name: '记录睡眠' })` 断言在按钮移位后仍成立（按钮 role/name 不变），如有个别 DOM 层级断言随移位微调。

### 3.3 不改文件（明确边界）

- `scripts/visual-qa/figma-greenhouse-parity.mjs`：现有健康断言全部保留且不新增硬断言（本轮问题靠截图对比收口，避免把装饰像素坐标写死进脚本）。
- `src/pages/DietRecord/components/DietTimeline.tsx`、`DietQuickEntryCard.tsx`、`DietFavoritesPanel.tsx`、`src/commands/*`、`src/services/db.ts`、`src/test/figmaGreenhouseFixtures.ts`。
- `docs/product/modules/health-records.md`：A7/A10/B3 属于补上设计稿既有交互的行为补全，不改变信息结构；若实施中文案与本文一致（只看近14天/只看当天），在 Step 6 顺手补一句行为说明。

## 4. 原子实施步骤

### Step 1：趋势卡装饰归位 + 1180 溢出修复（A2、A3）

- manifest：`trend.leftPlant→trend.leftVine`、`trend.rightPlant` 值换为 `ms1yl0o3-wl6fbs2.png`。
- `SleepHealthSection.tsx`：left-decor 用 `trend.leftVine`，right-decor 用 `trend.rightPlant`；日期标签改 `format('M/D')`。
- CSS：
  - `__left-decor`：`left: 10px; bottom: 8px; width: clamp(18px, 2vw, 26px);`
  - `__fence-decor`：`left: 34px; bottom: 8px; width: clamp(84px, 9vw, 128px);`
  - `__right-decor`：`right: 10px; bottom: 8px; width: clamp(64px, 7.5vw, 118px);`
  - `@media (max-width: 1180px)`：`.health-sleep-trend-body` 改 `grid-template-columns: minmax(0, 1.02fr) minmax(0, 0.98fr); gap: 10px;`；`__left-decor/__fence-decor/__right-decor` 同步缩小（18/72/56px 级）。
  - `.health-sleep-trend-chart__bars`：`grid-template-columns: repeat(7, minmax(0, 1fr)); gap: clamp(4px, 0.8vw, 14px);`；`__bar` `max-width: 22px`；`__bar-cell small` 字号 11px、`white-space: nowrap`。
  - 1180 档 `.health-sleep-trend-chart` 左 padding 38px→28px，`::before` 轴线 left 35px→25px。
- 定向验证：
  ```powershell
  npx vitest run src/pages/HealthRecord/components/SleepHealthSection.layout.test.tsx src/assets/figma-greenhouse/figmaAssetManifest.test.ts --reporter=verbose
  ```

### Step 2：CSV 导入面板装饰与"确认导入"按钮（A1、A4）

- manifest：`importPanel.topPlant→importPanel.bottomGarden`。
- `SleepHealthSection.tsx`：top-decor img 改类名 `health-sleep-import-panel__garden-decor` 并引用 `bottomGarden`；"确认导入"按钮加 `health-sleep-import-confirm` 类。
- CSS：
  - `__lower-decor`（倒挂浇水壶）：`left: 10px; right: auto; bottom: 6px; width: clamp(52px, 5.5vw, 76px); rotate: 180deg;`
  - `__garden-decor`（右下角篱笆花园组合）：`right: 6px; bottom: 0; width: clamp(110px, 12vw, 188px); opacity: 0.9;`；1180 档缩到 96px。
  - `.health-sleep-import-confirm.ant-btn`：`background: #e5ecd6; border: 1px solid #d8e1ca; border-radius: 12px; color: #206236; font-weight: 650;`，并覆盖 `:disabled` 态保持浅底灰绿文字可读。
- 定向验证：
  ```powershell
  npx vitest run src/pages/HealthRecord/components/SleepHealthSection.test.tsx --reporter=verbose
  ```

### Step 3："编辑睡眠"按钮归位床图卡底部（A5）

- `SleepHealthSection.tsx`：从 `health-record-panel-header` 移除按钮；在 `.health-sleep-main-card` 内末尾渲染 `health-sleep-main-card__edit-button`，内含铅笔图标 img + 文案（`编辑睡眠`/`记录睡眠` 逻辑不变）；空态同样渲染。
- CSS：`position: absolute; left: 50%; bottom: clamp(12px, 2vh, 20px); transform: translateX(-50%); z-index: 2; background: #72a176; border: 2px solid rgba(254, 255, 251, 0.95); border-radius: 12px; color: #fefffb; height: 40px; padding-inline: 22px; font-weight: 650;`，图标 16px。
- 注意：`health-sleep-main-card__content` 底部留出按钮高度（`padding-bottom` 增补 40px），空态 `Empty` 上下居中不受影响。
- 定向验证：
  ```powershell
  npx vitest run src/pages/HealthRecord/components/SleepHealthSection.test.tsx src/pages/HealthRecord/components/SleepHealthSection.layout.test.tsx --reporter=verbose
  ```

### Step 4：历史条目可选日期 + 窄屏裁断 + 箭头/交替图标（A6、A7、A8）

- `SleepHealthSection.tsx`：
  - 新增 `onSelectDate?: (date: Dayjs) => void` prop；`index.tsx` 传 `setSelectedDate`。
  - 条目改 `<button type="button" className="health-sleep-history-item ...">`，点击 `onSelectDate?.(dayjs(record.date))`。
  - 图标规则：`isSelected` → active；`index === 0` → inactive；其余 → alternate。
  - 选中项追加 `<img className="health-sleep-history-item__chevron" src={getHealthAssetUrl(sleepAssets.panelDecoration)}>`。
- `src/pages/HealthRecord/index.tsx`：透传 `onSelectDate={setSelectedDate}`。
- CSS：
  - 条目 grid 改 `22px minmax(0, 1fr) auto minmax(0, auto)`，gap 10px；条目 `position: relative; text-align: left; cursor: pointer;`；`__type` 允许 `min-width: 0` + 省略。
  - `__chevron`：`position: absolute; right: 10px; top: 50%; transform: translateY(-50%) rotate(180deg); width: 16px; height: 16px;`；选中条目 `padding-right: 32px`。
  - `@media (max-width: 1180px)`：条目 padding `10px`、gap 8px、星期列与 type 字号 14px。
  - 按钮元素重置：`border/font/background` 继承原条目样式，focus-visible 加描边。
- 定向验证：
  ```powershell
  npx vitest run src/pages/HealthRecord/components/SleepHealthSection.layout.test.tsx src/pages/DietRecord/DietRecord.aiEntry.test.tsx --reporter=verbose
  ```

### Step 5："查看全部记录"补行为 + 底部行布局（A9、A10、B3、B4）

- `SleepHealthSection.tsx`：
  - 新增 `showAllHistory` state；`historyRecords = showAllHistory ? 全部倒序 : 前 14`。
  - 面板标题：`历史记录(最近14天)` ↔ `历史记录(全部)`；按钮文案：`查看全部记录` ↔ `只看近14天`。
  - 底部行改 `<div className="health-sleep-history-footer">`：按钮 + 浇水壶 img 同行（img 改 `position: static`，宽 `clamp(44px, 4.6vw, 66px)`）。
- `DietHealthSection.tsx`：
  - 新增 `showAllDates` state 与 `recordDates`（`getDB().dietRecords` 过滤未删除、按日期倒序去重，取前 14；监听 `DB_UPDATED_EVENT` 的 `dietRecords` 更新）。
  - 展开时面板标题改 `最近饮食记录`，滚动容器内按日期渲染 `<div className="health-diet-timeline-day">`（日期小标题 + `<DietTimeline date={d} ...>`），透传相同 `onEditRecord/onFavoriteRecord`；按钮文案 `查看全部记录` ↔ `只看当天`。
  - 底部行同样改 flex 行（按钮 + 水壶同行）。
- CSS：`.health-sleep-history-footer`、`.health-diet-timeline-footer`（flex、align-end、gap 8px），按钮 `flex: 1` 并移除原 `width: min(...)`；删除 `__decor` 绝对定位规则；`.health-diet-timeline-day > h4` 小标题样式（14px、`--health-record-muted`、margin 12px 0 6px）。
- 定向验证：
  ```powershell
  npx vitest run src/pages/HealthRecord/components/SleepHealthSection.layout.test.tsx src/pages/HealthRecord/components/DietHealthSection.layout.test.tsx --reporter=verbose
  ```

### Step 6：饮水卡环盒对齐与尺寸颜色（B1、B2）

- `WaterTracker.tsx`：
  - 新增 `<div className="water-tracker-card__ring">` 包裹 `Progress`；笔触 img 移入该容器（保留 `data-asset-name` 与类名 `water-tracker-card__progress-backdrop`）。
  - `Progress size={72}`、`strokeColor="#4c8fef"`、`railColor="rgba(228, 231, 216, 0.9)"`。
  - 两个加水按钮 `style` 宽高 40px、背景/边框统一 `#4c8fef`（替换 `colorInfo/colorInfoActive`）。
- CSS（HealthRecordScene.css）：
  - `.water-tracker-card__ring { position: relative; width: 72px; height: 72px; flex: 0 0 auto; }`
  - `.water-tracker-card__progress-backdrop { position: absolute; inset: 0; width: 100%; height: 100%; transform: rotate(-120deg); opacity: 0.5; z-index: 0; }`，环本体 `position: relative; z-index: 1`（通过 `.water-tracker-card__ring .ant-progress { position: relative; z-index: 1; }`）。
- 产品文档 `docs/product/modules/health-records.md`：在睡眠历史/饮食时间线条目补一句"查看全部记录可切换全部/最近视图"与"历史条目可点击切换日期"。
- 定向验证：
  ```powershell
  npx vitest run src/pages/DietRecord/__tests__/WaterTracker.test.tsx src/pages/DietRecord/DietRecord.layout.test.tsx --reporter=verbose
  ```

### Step 7：视觉 QA 三档复跑与截图对比

- 命令：
  ```powershell
  $env:LM_RENDERER_ONLY='1'
  npx vite --host 127.0.0.1 --port 5180 --strictPort
  node scripts/visual-qa/figma-greenhouse-parity.mjs --base-url http://127.0.0.1:5180 --target health-sleep --skip-exports
  node scripts/visual-qa/figma-greenhouse-parity.mjs --base-url http://127.0.0.1:5180 --target health-diet --skip-exports
  ```
- 人工核对三档截图差异清单（对应排查文档编号）：A1/A2/A4 装饰与按钮无遮挡；A3 1180 柱图完整、标签 `M/D` 不重叠；A5 编辑按钮在床图卡底部；A6 1180 条目文字完整；A8 选中项有箭头；A9/B4 底部按钮与水壶不重叠；B1 无漂浮蓝色污迹；B2 环与按钮尺寸颜色贴近设计。

### Step 8：全量收尾验证

按顺序执行：

```powershell
npx tsc --noEmit --project tsconfig.app.json
npm run lint
npx vitest run src/assets/figma-greenhouse/figmaAssetManifest.test.ts src/App.scenicPageLayout.test.tsx src/pages/DietRecord/DietRecord.layout.test.tsx src/pages/DietRecord/DietRecord.aiEntry.test.tsx src/pages/HealthRecord/HealthRecordScene.test.tsx src/pages/HealthRecord/components/SleepHealthSection.test.tsx src/pages/HealthRecord/components/SleepHealthSection.layout.test.tsx src/pages/HealthRecord/components/DietHealthSection.layout.test.tsx src/pages/DietRecord/components/DietQuickEntryCard.test.tsx src/pages/DietRecord/components/DietFavoritesPanel.test.tsx src/pages/DietRecord/__tests__/DietTimeline.test.tsx src/pages/DietRecord/__tests__/WaterTracker.test.tsx src/components/Sleep/SleepRecordModal.commands.test.tsx --reporter=verbose
npm run build
```

视觉 QA 完成并关闭临时 Vite 进程后，最后运行 `npm run dev` 作为最终启动验证；若遇已知端口/IPv6 问题，按 `docs/ai/TESTING.md` 4.5 先排查残留进程再记录失败层。

## 5. 提交切片

### Commit 1：排查与计划文档

标题：

```text
docs: 制定健康记录温室细节打磨排查与修复计划
```

正文：

```text
- 记录三档分辨率下睡眠与饮食/饮水子界面的 14 项排查发现
- 明确装饰归位、交互补全、窄屏修复的实施步骤与验证命令
```

### Commit 2：细节打磨与交互修复实现

标题：

```text
fix: 收口健康记录温室细节打磨与交互补全
```

正文：

```text
- 修正睡眠导入/趋势面板装饰位置尺寸并还原确认导入与编辑按钮设计样式
- 修复 1180 档趋势图溢出与历史条目文字裁断，历史条目支持点击切换日期
- 补全查看全部记录切换行为，对齐饮水卡圆环装饰与按钮尺寸颜色
```

## 6. 最终验收清单

- [ ] 排查文档与计划文档均已存在且无占位。
- [ ] 三档下：导入面板装饰不遮"确认导入"；趋势卡藤蔓在左、植物在右且不遮图表；1180 柱图完整、标签 `M/D` 不重叠。
- [ ] "确认导入"为浅绿底深绿字 12px 圆角；"编辑睡眠/记录睡眠"在床图卡底部居中且带铅笔图标。
- [ ] 1180 历史条目"睡眠记录"文字完整；选中项右缘有箭头；未选中项图标按第 1 条/其余交替。
- [ ] 历史条目点击可切换 `selectedDate`（主记录与编辑目标联动）。
- [ ] 两个"查看全部记录"按钮可切换视图且文案联动；底部按钮与浇水壶不重叠。
- [ ] 饮水卡无漂浮蓝色污迹；环 72px、加水按钮 40px 统一 `#4c8fef`。
- [ ] AI 助手入口仍带 `selectedDate` 与 `activeSection`；`lmVisualPage` 两入口稳定。
- [ ] manifest parity 测试通过（runtime+excluded=46/49 不变）；新增/修改中文文案无乱码。
- [ ] 业务滚动容器仍为 transient scrollbar，页面根/舞台外壳不滚动。
- [ ] `tsc`、`lint`、定向 Vitest、`build`、两目标三档视觉 QA 全部通过；最后一次启动验证为 `npm run dev`。

## 7. 计划自检

- 路径检查：本文涉及路径均位于当前仓库（`src/pages/HealthRecord/*`、`src/pages/DietRecord/components/WaterTracker.tsx`、`src/assets/figma-greenhouse/figmaAssetManifest.ts`、`docs/plans/*`、`docs/product/modules/health-records.md`）。
- 范围检查：只动渲染层/样式/交互补全与测试；不改 schema、同步合同、服务端、命令层、QA 脚本断言。
- 方案检查：已比较局部补丁与针对性修正路线；交互缺口（A7/A10/B3）无法纯 CSS 解决，行为定义保持组件内自闭环，不越命令边界。
- 验证检查：每个 Step 有定向命令；收尾含 `tsc`、`lint`、定向 Vitest、`build`、三档两目标 QA 与最终 `npm run dev`。
- 提交检查：两个提交均符合"英文关键字 + 中文摘要 + 中文无序列表"。
- 占位检查：本文不含 TBD/TODO 或模糊验证命令。
