# 健康记录饮食与睡眠温室工作台重构实施计划

**目标：** 根据已导入的 `.figma/78_252` 睡眠设计稿与 `.figma/78_523` 饮食/饮水设计稿，完成 `健康记录` 页面内 `睡眠`、`饮食/饮水` 两个子界面的整体温室拟真重构，并继承前几轮 Calendar、Notes、DailySummary、FocusTimer、TaskManager、Statistics 的 Figma 高拟真、full-bleed、资产迁移、滚动合同和视觉 QA 规则。

**当前基线：** 2026-07-26 23:59 已先提交既有未提交改动，提交为 `7725421 fix: 收口温室界面回归与通知同步`；本计划从干净工作树继续。

**架构结论：** 本轮采用“结构性重构渲染层 + 保留健康数据命令边界”的路线。`sleepRecords / dietRecords / dietFavorites / waterRecords` 继续以 lowdb 为 source of truth，写入继续走 `src/commands/wellness.ts`、设置写入继续走 `src/commands/settings.ts`，页面只重构 scene、布局、样式、运行时资产、视觉 QA 和必要测试夹具；不新增 DB schema、不改同步合同、不把保存/导入/删除逻辑散回页面内。

---

## 1. 不可变验收条件

- `健康记录` 页面必须加入 App scenic/full-bleed 内容模式：`lm-app-content` 无普通页 margin，`lm-page-viewport` 无普通页 padding，页面根层 `height: 100%` 且 `overflow: hidden`。
- 运行时代码不得直接引用 `.figma/*`。
- `.figma/78_252` 和 `.figma/78_523` 的 `../image/*` 引用必须形成资产清单；页面级素材复制到 `src/assets/figma-greenhouse/health/`，并通过 `src/assets/figma-greenhouse/figmaAssetManifest.ts` 暴露。
- 复用当前 App 侧栏和标题栏，不复制 Figma 导出里的侧栏、头像、窗口按钮和顶部栏壳层；这些 shell 资产列入 `excluded`，原因是 App shell 已是当前项目 source of truth。
- 内容区背景、左侧历史/时间线、中间主操作、右侧辅助卡片必须使用健康设计稿的真实背景和关键贴图素材，不得降级成普通 AntD Card、透明卡片堆叠或纯 CSS 近似。
- 睡眠页布局必须是：顶部健康 hero 与控制区；下方左侧历史记录，中心睡眠主记录 + 近七天趋势，右侧 CSV 导入 + 小贴士。
- 饮食页布局必须是：顶部健康 hero 与控制区；下方左侧饮食时间线，中心记录一餐表单，右侧饮水追踪 + 常吃列表。
- 业务滚动不得“一刀切禁掉”：历史记录、饮食时间线、表单内部长内容、常吃列表、CSV 预览表格和导入映射区域可以滚动；页面根、场景壳、hero、主舞台外壳不得成为业务滚动容器。
- 所有业务滚动容器必须使用 `useTransientScrollbar` 的 `transient-scrollbars` 类；滚动条静止时不能残留底色轨道，滚动时不能挤占内容宽高。
- 中文文案必须无乱码，长文案不能挤成竖排、不能覆盖按钮和贴图；按钮文案在 `1180x860` 下不得换行错位。
- `AI 助手` 入口、`activeSection`、`selectedDate`、恢复上下文、`buildHealthRecordAIContextSummary` 继续保持现有行为。
- 睡眠记录编辑仍打开 `SleepRecordModal`，保存成功后通过 `DB_UPDATED_EVENT` 或显式刷新更新主记录；本轮不重绘睡眠弹窗内部。
- 饮食记录新增、编辑、保存常吃、应用常吃、删除、饮水目标设置和饮水删除继续走现有命令；本轮不改变字段语义。
- 视觉 QA 必须覆盖 `1920x1080`、`2048x1216`、`1180x860`，目标包括 `health-sleep` 与 `health-diet`，并对照 `.figma/image/screenshot_78_252.png`、`.figma/image/screenshot_78_523.png`。
- 本轮所有验证完成后，最后一次启动验证必须运行 `npm run dev`。

---

## 2. 方案级取舍

### 2.1 局部补丁路线

- 做法：在现有 `HealthRecord/index.tsx`、`SleepHealthSection.tsx`、`DietHealthSection.tsx` 和饮食组件的 inline style 上继续加样式。
- 优点：改动少，短期可快速看到绿色温室风格。
- 风险：继续保留普通页滚动、AntD Card 堆叠和分散 inline style，后续两套设计稿无法共享 hero、背景、面板和滚动合同；视觉 QA 难以稳定定位；容易重复 TaskManager / Statistics 里出现过的滚动条占位、窄屏换行、装饰裁切和卡壳材质混乱问题。

### 2.2 结构性渲染层重构路线

- 做法：新增健康专属 scene 层和 CSS，抽出统一 `HealthRecordScene` 承载 hero、切换、日期、AI 入口、背景和主舞台；睡眠与饮食子界面按设计稿三栏结构重排；现有数据命令和表单逻辑继续复用。
- 优点：full-bleed、资产、滚动、QA 和后续维护边界清晰；饮食/睡眠能共享同一健康工作台，不把设计稿当配色参考；可直接补 App scenic、manifest、视觉 QA 和布局测试。
- 风险：改动文件较多，需要同步更新测试和产品/AI 文档。

**选择：** 采用结构性渲染层重构路线。用户本轮要求“整体重构”并明确要继承之前页面重构规则，局部补丁会留下结构性死角。

---

## 3. 资产清单合同

### 3.1 睡眠设计稿 `.figma/78_252`

参考截图：`.figma/image/screenshot_78_252.png`

全部引用数：46。

```text
ms1yl0nr-26ivlob.svg
ms1yl0nr-7r52o5h.svg
ms1yl0nr-8mjzw80.svg
ms1yl0nr-bqdyb5a.svg
ms1yl0nr-bxrgilo.svg
ms1yl0nr-kvr8r27.svg
ms1yl0nr-onv5eu3.svg
ms1yl0nr-ptpmzuj.png
ms1yl0nr-ui0anu5.svg
ms1yl0nr-yilp2gn.svg
ms1yl0ns-0x40qac.svg
ms1yl0ns-1jmv42r.svg
ms1yl0ns-1o25smu.svg
ms1yl0ns-1zomf4c.svg
ms1yl0ns-3vbf4xa.svg
ms1yl0ns-4gmh8bz.svg
ms1yl0ns-4lne169.svg
ms1yl0ns-872xbz0.svg
ms1yl0ns-a4wpyu3.svg
ms1yl0ns-ahlnitr.svg
ms1yl0ns-aq0xacj.svg
ms1yl0ns-az7fkrm.svg
ms1yl0ns-b47fsb4.svg
ms1yl0ns-d8iwka2.svg
ms1yl0ns-hg71tkc.svg
ms1yl0ns-hxot3f7.png
ms1yl0ns-l8btrna.svg
ms1yl0ns-mo9lw18.svg
ms1yl0ns-nwxm15r.svg
ms1yl0ns-rd8yftl.svg
ms1yl0ns-u53ig06.png
ms1yl0ns-wpenug5.svg
ms1yl0ns-ycdtb50.svg
ms1yl0ns-yg92nq7.svg
ms1yl0ns-z0r2c5p.svg
ms1yl0ns-z2o6crs.png
ms1yl0ns-zvyn4os.svg
ms1yl0o3-28yxo45.png
ms1yl0o3-5175bgt.png
ms1yl0o3-59bztup.png
ms1yl0o3-ite4zpf.png
ms1yl0o3-mw6z7uq.png
ms1yl0o3-t5d5tcq.png
ms1yl0o3-tywttd3.png
ms1yl0o3-wl6fbs2.png
ms1yl0o3-y1np6x3.png
```

运行时规则：

- `ms1yl0nr-ptpmzuj.png` 是睡眠页内容区背景，必须进入 `figmaGreenhouseAssetGroups.health.sleep.background`。
- `ms1yl0o3-tywttd3.png` 是 hero 左侧盆栽/月亮组合，必须进入 hero 语义分组并真实渲染。
- `ms1yl0o3-t5d5tcq.png`、`ms1yl0o3-wl6fbs2.png`、`ms1yl0o3-mw6z7uq.png`、`ms1yl0o3-59bztup.png`、`ms1yl0o3-5175bgt.png`、`ms1yl0o3-y1np6x3.png`、`ms1yl0o3-ite4zpf.png` 是睡眠页大贴图装饰，必须按卡片语义使用或保留在 manifest 的 reference 分组。
- Figma 导出顶部栏/侧栏 shell 资产不进入健康内容 DOM，但必须列入 manifest 的 `healthExcludedAssetNames.sleepShell`，并在测试中证明 excluded + runtime = 46。

### 3.2 饮食/饮水设计稿 `.figma/78_523`

参考截图：`.figma/image/screenshot_78_523.png`

全部引用数：49。

```text
ms1ylwks-02mmzmd.svg
ms1ylwks-04n7da2.svg
ms1ylwks-4gz1g9b.svg
ms1ylwks-4s26cov.svg
ms1ylwks-5r3a1pr.svg
ms1ylwks-6twvszp.svg
ms1ylwks-7mhlmb1.png
ms1ylwks-7obrq38.svg
ms1ylwks-8e63cas.svg
ms1ylwks-97ypzq4.svg
ms1ylwks-avs7pou.svg
ms1ylwks-ce9jbez.svg
ms1ylwks-cqg5wo7.svg
ms1ylwks-dqpmqvn.svg
ms1ylwks-dzbafxu.svg
ms1ylwks-feiialp.svg
ms1ylwks-fsa5ruk.svg
ms1ylwks-g43fsnl.svg
ms1ylwks-grjn8oh.svg
ms1ylwks-htvoiac.svg
ms1ylwks-j0ncdkw.svg
ms1ylwks-kbw5glk.svg
ms1ylwks-kf5dudb.svg
ms1ylwks-lxhodim.svg
ms1ylwks-m3hrt4d.svg
ms1ylwks-mfk49gh.svg
ms1ylwks-mjh0q0p.png
ms1ylwks-n5qiwgc.svg
ms1ylwks-nazmkw5.svg
ms1ylwks-nftkzqr.svg
ms1ylwks-nous9od.svg
ms1ylwks-o62sjcx.svg
ms1ylwks-qgkwxz8.svg
ms1ylwks-ra8lxwo.png
ms1ylwks-slm8lfw.svg
ms1ylwks-ua1jv6n.svg
ms1ylwks-ul2fhpu.svg
ms1ylwks-vcvtgw8.svg
ms1ylwks-vtx54gf.svg
ms1ylwks-xshr8v7.svg
ms1ylwks-y2kxzjg.svg
ms1ylwks-yxp0ant.svg
ms1ylwks-z31pxa6.svg
ms1ylwks-zh9kqe7.svg
ms1ylwks-zwqm5yu.svg
ms1ylwks-zy8rz49.svg
ms1ylwl2-f3o1s2c.png
ms1ylwl2-l6lb7of.png
ms1ylwl2-ndvbxcz.png
```

运行时规则：

- `ms1ylwks-ra8lxwo.png` 是饮食页内容区背景，必须进入 `figmaGreenhouseAssetGroups.health.diet.background`。
- `ms1ylwl2-f3o1s2c.png` 是 hero 左侧盆栽/月亮组合，必须进入 hero 语义分组并真实渲染。
- `ms1ylwl2-l6lb7of.png`、`ms1ylwks-7mhlmb1.png`、`ms1ylwks-mjh0q0p.png` 是饮食页内容装饰，必须按时间线/表单/饮水/常吃语义使用或保留在 manifest 的 reference 分组。
- Figma 导出顶部栏/侧栏 shell 资产不进入健康内容 DOM，但必须列入 manifest 的 `healthExcludedAssetNames.dietShell`，并在测试中证明 excluded + runtime = 49。

---

## 4. 涉及文件与职责

### 4.1 新增文件

- `src/pages/HealthRecord/HealthRecordScene.tsx`
  - 健康 full-bleed scene，负责背景、hero、分段切换、AI 入口、今天按钮、日期选择器、主舞台插槽。
- `src/pages/HealthRecord/HealthRecordScene.css`
  - 健康页全部拟真布局和 AntD 控件主题覆盖。
- `src/pages/HealthRecord/healthRecordScrollContracts.ts`
  - 健康页允许滚动容器的 `data-testid` 合同。
- `src/pages/HealthRecord/HealthRecordScene.test.tsx`
  - scene、切换、控制区、无 `.figma` 直连、滚动白名单、关键资产渲染合同。
- `src/pages/HealthRecord/components/SleepHealthSection.layout.test.tsx`
  - 睡眠三栏布局与主记录/趋势/导入/历史刷新合同。
- `src/pages/HealthRecord/components/DietHealthSection.layout.test.tsx`
  - 饮食三栏布局、时间线在左、表单在中、饮水/常吃在右合同。

### 4.2 修改文件

- `src/App.tsx`
  - `SCENIC_PAGE_KEYS` 加入 `8`。
  - `resolveInitialPageKey` 支持 `lmVisualPage=health-sleep` 和 `lmVisualPage=health-diet`。
  - `SHARED_GREENHOUSE_BACKGROUND_PAGE_KEYS` 不加入 `8`，健康页使用自身背景。
  - `PAGE_KEYS_WITH_CONTEXTUAL_AI_ENTRY` 加入 `8`，避免健康页同时显示全局悬浮 AI 入口和页内 AI 入口。
- `src/App.scenicPageLayout.test.tsx`
  - 增加健康页 scenic/full-bleed 断言。
  - 增加 `lmVisualPage=health-sleep / health-diet` 预览入口断言。
- `src/pages/HealthRecord/index.tsx`
  - 移除普通页滚动壳和 inline hero，改用 `HealthRecordScene`。
  - 初始化时识别 visual preview section。
  - 保留 `restoreState`、`localStorage`、AI launch request 逻辑。
- `src/pages/HealthRecord/components/SleepHealthSection.tsx`
  - 重排为睡眠三栏工作台。
  - `historyRecords` 左栏接入 transient scrollbar。
  - 主记录、趋势、CSV 导入、小贴士改为健康拟真面板 class。
  - 保留 CSV 解析、映射、导入和 `SleepRecordModal` 行为。
- `src/pages/HealthRecord/components/DietHealthSection.tsx`
  - 重排为饮食三栏工作台。
  - 时间线左栏、快录中栏、右栏饮水 + 常吃。
  - 保留 `handleFavoriteRecord` 和现有组件通信。
- `src/pages/DietRecord/components/DietQuickEntryCard.tsx`
  - 去除页面级 inline 卡壳，改为健康 scene 下的 className 主题。
  - 表单字段顺序按设计稿：时间/餐次、食物名称、餐盘、标签/花费、吃完感觉、更多信息、底部操作。
  - 图标选择长列表继续使用 transient scrollbar。
- `src/pages/DietRecord/components/DietTimeline.tsx`
  - 时间线卡片拟真化，接入外层滚动容器，不保留真实宽度占位滚动条。
- `src/pages/DietRecord/components/WaterTracker.tsx`
  - 改为健康右栏小面板样式，保留圆环进度、200ml/500ml 操作和目标弹窗。
- `src/pages/DietRecord/components/DietFavoritesPanel.tsx`
  - 改为健康右栏常吃面板样式，长列表接入 transient scrollbar。
- `src/assets/figma-greenhouse/figmaAssetManifest.ts`
  - 增加 `health` asset names、excluded names、glob 与 semantic groups。
- `src/assets/figma-greenhouse/figmaAssetManifest.test.ts`
  - 增加 health runtime/excluded parity 测试。
- `src/test/figmaGreenhouseFixtures.ts`
  - 增加 `buildFigmaGreenhouseHealthDb()`，提供稳定睡眠、饮食、常吃、饮水夹具。
- `src/services/db.ts`
  - `lmVisualPage=health-sleep / health-diet` 时返回健康视觉夹具。
- `scripts/visual-qa/figma-greenhouse-parity.mjs`
  - 增加 `health-sleep` 与 `health-diet` pageTargets。
  - 增加健康页 metadata：背景资产、scene 根尺寸、hero/舞台底边、三栏是否溢出、业务滚动白名单、滚动条是否占位、关键素材是否从 health manifest 渲染。
- `docs/ai/LOCATIONS.md`
  - 补充健康记录温室工作台定位入口。
- `docs/ai/FEATURE_MAP.md`
  - 更新饮食/饮水/睡眠近期收口点、测试和视觉 QA。
- `docs/ai/TESTING.md`
  - 增加健康页 Figma 工作台定向测试和视觉 QA 命令。
- `docs/product/modules/*`
  - 若已有健康/记录相关产品文档，更新健康记录两个子界面的信息结构；若没有专门文档，只更新现有模块索引中对健康记录的描述。

---

## 5. 原子实施步骤

### Step 1：建立健康运行时资产目录和 manifest 合同

- 创建 `src/assets/figma-greenhouse/health/`。
- 从 `.figma/image/` 复制睡眠和饮食内容资产到 health 目录。
- 在 manifest 增加 `figmaGreenhouseAssetNames.health`、`figmaGreenhouseExcludedAssetNames.health`、`figmaGreenhouseAssets.health`、`figmaGreenhouseAssetGroups.health`。
- 在 manifest 测试中加入 health 资产引用清单、runtime glob、excluded 校验和 `.figma` 禁止校验。
- 验证命令：
  ```powershell
  npx vitest run src/assets/figma-greenhouse/figmaAssetManifest.test.ts --reporter=verbose
  ```

### Step 2：补健康视觉夹具和 App scenic 入口

- `src/test/figmaGreenhouseFixtures.ts` 增加 `buildFigmaGreenhouseHealthDb()`：
  - 日期固定 `2026-05-10`。
  - 睡眠记录：主睡眠 `23:00 - 07:00`，质量 `3`，起床精力、夜醒、入睡耗时完整。
  - 睡眠历史：至少 8 条，覆盖最近 14 天列表。
  - 饮食记录：至少 3 条 `12:00 面条` 类记录，覆盖时间线。
  - 饮水记录：`200 / 2000 ml` 且有一条 intake。
  - 常吃：至少 3 条，包含 `lastUsedAt`。
- `src/services/db.ts` 增加 `health-sleep / health-diet` 预览 fixture。
- `src/App.tsx` 增加 `health-sleep / health-diet` visual preview 入口和 scenic key `8`。
- `src/App.scenicPageLayout.test.tsx` 补断言：健康页 `content/surface/viewport` scenic，且不使用 shared greenhouse background。
- 验证命令：
  ```powershell
  npx vitest run src/App.scenicPageLayout.test.tsx --reporter=verbose
  ```

### Step 3：新增 HealthRecordScene 并接入页面壳

- 新增 `HealthRecordScene.tsx`：
  - props：`activeSection`、`selectedDate`、`isToday`、`sectionIntro`、`onSectionChange`、`onToday`、`onDateChange`、`onOpenAIAssistant`、`children`。
  - 渲染：`data-testid="health-record-figma-scene"`、hero、section switch、AI 按钮、今天按钮、日期选择器、主舞台。
  - 背景根据 activeSection 切换 `health.sleep.background` / `health.diet.background`。
- 新增 `HealthRecordScene.css`：
  - full-bleed 根层、背景层 `inset: 0`、hero 双边框、三栏工作区尺寸变量、健康控件覆盖。
  - `1180x860` 保持可扫描布局；允许缩窄但不把按钮挤成两行乱码。
- 修改 `HealthRecord/index.tsx` 接入 scene，保留隐藏测试节点 `health-record-restore-selected-date` 和 `health-record-active-section`。
- 验证命令：
  ```powershell
  npx vitest run src/pages/DietRecord/DietRecord.layout.test.tsx src/pages/DietRecord/DietRecord.aiEntry.test.tsx src/pages/HealthRecord/HealthRecordScene.test.tsx --reporter=verbose
  ```

### Step 4：重构睡眠子界面渲染层

- `SleepHealthSection.tsx` 输出：
  - `health-sleep-layout`
  - 左栏 `health-sleep-history-panel`
  - 中栏 `health-sleep-main-panel` 与 `health-sleep-trend-panel`
  - 右栏 `health-sleep-import-panel` 与 `health-sleep-tip-panel`
- 历史列表滚动容器使用 `data-testid="health-sleep-history-scroll"`。
- CSV 预览表格区域使用 `data-testid="health-sleep-import-preview-scroll"`。
- 趋势区域以真实 `summarizeSleepTrend` 输出为基础，补轻量柱状视觉，不能写死假指标。
- 主记录空态保留，但用健康拟真空态；不恢复普通 AntD Empty 的大块留白。
- 验证命令：
  ```powershell
  npx vitest run src/pages/HealthRecord/components/SleepHealthSection.test.tsx src/pages/HealthRecord/components/SleepHealthSection.layout.test.tsx src/components/Sleep/SleepRecordModal.commands.test.tsx --reporter=verbose
  ```

### Step 5：重构饮食/饮水子界面渲染层

- `DietHealthSection.tsx` 输出：
  - `health-diet-layout`
  - 左栏 `health-diet-timeline-column`
  - 中栏 `health-diet-entry-column`
  - 右栏 `health-diet-side-column`
- `DietTimeline.tsx` 改为 scene-friendly 时间线：
  - `data-testid="diet-timeline-scroll"` 外层滚动。
  - 记录卡保留编辑、收藏、删除按钮。
  - 空态用健康拟真空态。
- `DietQuickEntryCard.tsx` 改为中栏表单：
  - 保留保存、编辑、常吃填入、保存到常吃、清空。
  - 图标选择滚动仍使用 `diet-icon-picker-scroll-container`。
- `WaterTracker.tsx` 和 `DietFavoritesPanel.tsx` 使用健康右栏小面板样式。
- 常吃列表滚动容器使用 `data-testid="diet-favorites-scroll"`。
- 验证命令：
  ```powershell
  npx vitest run src/pages/DietRecord/DietRecord.layout.test.tsx src/pages/HealthRecord/components/DietHealthSection.layout.test.tsx src/pages/DietRecord/components/DietQuickEntryCard.test.tsx src/pages/DietRecord/components/DietFavoritesPanel.test.tsx src/pages/DietRecord/__tests__/DietTimeline.test.tsx src/pages/DietRecord/__tests__/WaterTracker.test.tsx --reporter=verbose
  ```

### Step 6：补视觉 QA 脚本目标

- `figma-greenhouse-parity.mjs` 增加：
  - `{ key: 'health-sleep', query: 'lmVisualPage=health-sleep', testId: 'health-record-figma-scene' }`
  - `{ key: 'health-diet', query: 'lmVisualPage=health-diet', testId: 'health-record-figma-scene' }`
- metadata 增加健康检查：
  - `sceneBackgroundAsset`
  - `activeSection`
  - `heroBox`
  - `workspaceBox`
  - `columnBoxes`
  - `unexpectedOuterScrollContainers`
  - `scrollbarGeometry`
  - `renderedHealthAssetNames`
  - `hasDirectFigmaReference`
- 若存在 `health-record-figma-scene` 外层纵向滚动、列宽挤压、关键背景缺失、`.figma` URL 或滚动条占位，则脚本失败。
- 验证命令：
  ```powershell
  $env:LM_RENDERER_ONLY='1'
  npx vite --host 127.0.0.1 --port 5180 --strictPort
  node scripts/visual-qa/figma-greenhouse-parity.mjs --base-url http://127.0.0.1:5180 --target health-sleep --skip-exports
  node scripts/visual-qa/figma-greenhouse-parity.mjs --base-url http://127.0.0.1:5180 --target health-diet --skip-exports
  ```

### Step 7：同步 AI / 产品 / 测试文档

- `docs/ai/LOCATIONS.md` 增加健康温室工作台入口。
- `docs/ai/FEATURE_MAP.md` 更新健康记录近期收口点、关键组件、视觉 QA。
- `docs/ai/TESTING.md` 增加健康页定向测试和视觉 QA 命令。
- 检查 `docs/product/modules/` 是否已有健康模块或记录模块说明；有则更新饮食/睡眠的信息结构，没有则只更新现有关联模块索引。
- 验证命令：
  ```powershell
  rg -n "health-sleep|health-diet|健康记录|饮食/饮水|睡眠" docs/ai/LOCATIONS.md docs/ai/FEATURE_MAP.md docs/ai/TESTING.md docs/product
  ```

### Step 8：全量收尾验证

按顺序执行：

```powershell
npx tsc --noEmit --project tsconfig.app.json
npm run lint
npx vitest run src/assets/figma-greenhouse/figmaAssetManifest.test.ts src/App.scenicPageLayout.test.tsx src/pages/DietRecord/DietRecord.layout.test.tsx src/pages/DietRecord/DietRecord.aiEntry.test.tsx src/pages/HealthRecord/HealthRecordScene.test.tsx src/pages/HealthRecord/components/SleepHealthSection.test.tsx src/pages/HealthRecord/components/SleepHealthSection.layout.test.tsx src/pages/HealthRecord/components/DietHealthSection.layout.test.tsx src/pages/DietRecord/components/DietQuickEntryCard.test.tsx src/pages/DietRecord/components/DietFavoritesPanel.test.tsx src/pages/DietRecord/__tests__/DietTimeline.test.tsx src/pages/DietRecord/__tests__/WaterTracker.test.tsx src/components/Sleep/SleepRecordModal.commands.test.tsx --reporter=verbose
npm run build
```

视觉 QA 执行完成并关闭临时 Vite 进程后，最后运行：

```powershell
npm run dev
```

如果默认 `npm run dev` 因 Windows `::1:5173` 权限或端口占用失败，按 `docs/ai/TESTING.md` 先排查 LifeManager 相关 `node.exe / electron.exe` 残留；若仍是已知 IPv6 EACCES，再记录失败层并使用 `npm run dev -- --host 127.0.0.1 --port 5273` 做补充启动验证。

---

## 6. 提交切片

默认做两个提交，减少噪声但保留可回滚边界。

### Commit 1：计划与资产/入口/测试骨架

标题：

```text
docs: 制定健康记录温室重构计划
```

正文：

```text
- 新增饮食与睡眠两套设计稿的实施计划和资产清单
- 明确健康页 full-bleed、数据边界、滚动合同和视觉 QA 路线
- 记录后续提交切片、验证命令和验收清单
```

### Commit 2：健康记录温室工作台实现

标题：

```text
feat: 重构健康记录温室工作台
```

正文：

```text
- 接入健康记录 full-bleed 场景、运行时 Figma 素材和视觉 QA
- 按设计稿重排睡眠与饮食/饮水两个子界面
- 保留健康数据命令边界并补充布局、滚动和回归验证
```

---

## 7. 最终验收清单

- [ ] 计划文档存在且无占位。
- [ ] 工作树在开始代码前已从干净基线出发。
- [ ] `src/assets/figma-greenhouse/health/` 包含本轮运行时健康素材。
- [ ] manifest health 资产测试通过，且 `runtime + excluded` 覆盖 `.figma/78_252` 的 46 个引用与 `.figma/78_523` 的 49 个引用。
- [ ] `src/App.tsx` 将健康页纳入 scenic，但不纳入 shared greenhouse background。
- [ ] `/?lmVisualPage=health-sleep` 和 `/?lmVisualPage=health-diet` 能稳定打开对应子界面。
- [ ] 睡眠页三栏布局、主记录、趋势、CSV 导入、历史列表和小贴士均显示。
- [ ] 饮食页三栏布局、时间线、记录一餐、饮水追踪和常吃列表均显示。
- [ ] AI 助手入口继续带当前日期与 active section 上下文。
- [ ] 新增或修改的中文文案无乱码。
- [ ] 业务滚动容器均使用 transient scrollbar，页面根和舞台外壳不滚动。
- [ ] `1180x860` 下按钮、日期、表单项、时间线卡片不换行错位、不互相覆盖。
- [ ] `1920x1080`、`2048x1216`、`1180x860` 两个健康视觉 QA 目标都有截图和 metadata。
- [ ] 定向 Vitest、`tsc`、`lint`、`build` 已按计划运行。
- [ ] 本轮最后一次启动验证是 `npm run dev`，或已明确记录默认 dev 的环境型失败层和补充 host 验证结果。

---

## 8. 计划自检

- 路径检查：本文列出的代码路径均位于当前仓库；新增路径均在 `src/pages/HealthRecord/`、`src/assets/figma-greenhouse/health/`、`docs/plans/` 下。
- 范围检查：本轮只重构健康记录饮食与睡眠两个子界面的渲染层、资产、测试、视觉 QA 和文档；不改 lowdb schema、不改同步协议、不改服务端。
- 资产检查：已列出 `.figma/78_252` 的 46 个引用与 `.figma/78_523` 的 49 个引用；背景、hero 和内容装饰明确了运行时语义。
- 方案检查：已比较局部补丁和结构性渲染层重构，并选择长期更稳的结构性路线。
- 验证检查：每个实施阶段都有可执行命令；最终包含 `tsc`、`lint`、定向 Vitest、build、视觉 QA 和最终 `npm run dev`。
- 提交检查：提交信息格式符合“英文关键字 + 中文摘要 + 中文无序列表”。
- 占位检查：本文不含待办占位、延期补充语或模糊验证命令。
