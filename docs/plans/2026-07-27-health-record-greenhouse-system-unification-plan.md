# 健康记录温室背景与比例统一实施计划

**日期：** 2026-07-27
**基线：** `feature/calendar-ui-audit-fix` @ `1b154b8 fix: 收口健康记录温室细节打磨与交互补全`
**范围：** 统一健康记录页中睡眠与饮食/饮水两个子界面的温室背景体系、子界面切换方式与界面比例密度；不改健康数据写入、同步合同、服务端或 lowdb schema。

## 1. 目标与范围

- 用户使用角度：健康记录页进入、切出、以及睡眠/饮食子界面切换时，应与已换皮的任务管理、数据统计、专注时钟等温室页面保持同一套背景和动效节奏；文字、图标、卡片、控件整体不再显得偏大。
- 产品经理设计角度：健康页采用“App 共享温室背景 + 健康局部场景材质”路线。`daily-summary-garden/garden-ground.png` 作为整页唯一底图；原睡眠/饮食 Figma 背景仅作为健康工作台内部低透明材质，保留识别度但不主导整页。
- 保持边界：
  - 不改 `src/commands/wellness.ts`、`src/commands/settings.ts`、`src/types/sync.ts`、`apps/server/*`。
  - 不直接引用 `.figma/*`；健康运行时资产继续来自 `src/assets/figma-greenhouse/figmaAssetManifest.ts`。
  - 页面根、scene、hero、stage 不成为业务滚动容器；业务滚动继续使用 `useTransientScrollbar` / `transient-scrollbars`。
  - 不删除睡眠/饮食专属资产，不把健康页退回普通 AntD Card 或通用白底页面。

## 2. 架构取舍与 source of truth

- 局部补丁路线：保留健康页专属整页背景，只补切换动画和缩小 CSS。优点是改动少；缺点是仍与 App 共享背景体系割裂，后续视觉 QA 会继续保留健康页例外。
- 统一温室体系路线（采用）：把健康页 key `8` 纳入 `SHARED_GREENHOUSE_BACKGROUND_PAGE_KEYS`，由 `src/App.tsx` 统一渲染共享背景和页面进入/退出动画；健康页场景根只声明共享背景合同，健康专属背景转为工作台局部材质。
- source of truth：
  - 整页背景 source of truth：`src/App.tsx` 中的 `sharedGreenhouseBackgroundUrl` 与 `SHARED_GREENHOUSE_BACKGROUND_PAGE_KEYS`。
  - 健康局部材质 source of truth：`figmaGreenhouseAssetGroups.health.sleep.sceneBackground` / `health.diet.sceneBackground`。
  - 页面密度基线：`TaskManagerScene.css` 与 `StatisticsScene.css` 的 1604px 工作台、玻璃材质、较小控件与卡片密度。

## 3. 涉及文件与职责

- `src/App.tsx`：健康页 `8` 加入共享温室背景集合，复用 App 共享背景和页面切换层。
- `src/pages/HealthRecord/components/HealthRecordScene.tsx`：移除整页 Figma 背景变量，声明 App shared background 合同；新增 `data-health-surface-asset` 和局部材质 CSS 变量。
- `src/pages/HealthRecord/HealthRecordScene.css`：根层透明化；工作台改为共享温室玻璃容器；睡眠/饮食专属图只在工作台内部低透明渲染；收紧 hero、控件、面板、卡片、表单和历史条目的尺寸。
- `src/App.scenicPageLayout.test.tsx`：健康页纳入共享背景切换测试和静态源码合同。
- `src/pages/HealthRecord/HealthRecordScene.test.tsx`：从“健康页整页 Figma 背景”断言改为“App shared background + 健康局部材质资产”断言。
- `scripts/visual-qa/figma-greenhouse-parity.mjs`：`health-sleep`、`health-diet` 改为共享背景页面；健康 QA 改查共享背景存在、scene 不画旧整页背景、健康局部资产仍存在。
- `docs/ai/TESTING.md`、`docs/ai/GUARDRAILS.md`：同步健康页共享背景的新规则与防复犯记录。

## 4. 原子实施步骤

1. 新增本计划文档并自检：确认路径存在、命令明确、无占位。
2. 修改 App 背景集合：把 `8` 加入 `SHARED_GREENHOUSE_BACKGROUND_PAGE_KEYS`；更新 App scenic 布局测试中的页面链路和源码字符串断言。
3. 改造 `HealthRecordScene`：`data-background-source="app-shared-greenhouse"`，`data-background-asset="daily-summary-garden/garden-ground.png"`，新增 `data-health-surface-asset`；CSS 变量改为 `--health-record-surface-bg`。
4. 改造健康 CSS 根层和工作台：scene 背景透明；workspace 居中、固定上下边界、最大 1604px、玻璃材质；局部 surface overlay 低透明并随 active section 切换；stage 轻量 enter 动画并支持 reduced motion。
5. 比例收口：收紧 hero 最小高、h1、说明文字、section switch、按钮、DatePicker、panel header、卡片 padding/gap、历史条目、饮食表单、饮水卡和底部按钮水壶布局，目标视觉约缩小 8-12%。
6. 更新健康场景单元测试和视觉 QA 脚本：删除健康页不使用 shared background 的旧断言，新增共享背景与局部材质断言。
7. 更新 AI 测试文档和 Guardrails：记录健康页不再拥有整页专属背景，后续不得把 shared greenhouse 页重新拆成专属全屏背景。
8. 执行定向验证、视觉 QA、类型检查、lint、build，最后运行 `npm run dev` 做启动验证。

## 5. 测试与验证命令

```powershell
npx vitest run src/assets/figma-greenhouse/figmaAssetManifest.test.ts src/App.scenicPageLayout.test.tsx --reporter=verbose
npx vitest run src/pages/HealthRecord/HealthRecordScene.test.tsx src/pages/HealthRecord/components/SleepHealthSection.test.tsx src/pages/HealthRecord/components/SleepHealthSection.layout.test.tsx src/pages/HealthRecord/components/DietHealthSection.layout.test.tsx src/pages/DietRecord/DietRecord.layout.test.tsx src/pages/DietRecord/DietRecord.aiEntry.test.tsx --reporter=verbose
npx vitest run src/pages/DietRecord/components/DietQuickEntryCard.test.tsx src/pages/DietRecord/components/DietFavoritesPanel.test.tsx src/pages/DietRecord/__tests__/DietTimeline.test.tsx src/pages/DietRecord/__tests__/WaterTracker.test.tsx --reporter=verbose
npx tsc --noEmit --project tsconfig.app.json
npm run lint
npm run build
```

视觉 QA：

```powershell
$env:LM_RENDERER_ONLY='1'
npx vite --host 127.0.0.1 --port 5180 --strictPort
node scripts/visual-qa/figma-greenhouse-parity.mjs --base-url http://127.0.0.1:5180 --target health-sleep --skip-exports
node scripts/visual-qa/figma-greenhouse-parity.mjs --base-url http://127.0.0.1:5180 --target health-diet --skip-exports
```

所有验证完成后最后执行：

```powershell
npm run dev
```

## 6. 提交切片

计划提交：

```text
docs: 制定健康记录温室体系统一计划

- 明确健康页接入共享温室背景的实施边界
- 记录比例收口、切换动效、测试与视觉 QA 验收步骤
```

实现提交：

```text
fix: 统一健康记录温室背景与界面密度

- 将健康记录页接入 App 共享温室背景与页面切换层
- 将睡眠和饮食专属背景收为局部材质并收紧控件卡片比例
- 更新健康页测试、视觉 QA 断言和 AI 防复犯文档
```

## 7. 验收清单

- [ ] 健康页 key `8` 使用 App shared greenhouse background，DOM 存在 `lm-shared-greenhouse-background` 且资产为 `daily-summary-garden/garden-ground.png`。
- [ ] 健康 scene 根不再绘制睡眠/饮食整页 Figma 背景；`data-health-surface-asset` 仍随睡眠/饮食切换保留对应局部材质资产。
- [ ] 从其他共享温室页面切到健康页时使用同一页面进入/退出切换层，不显示 centered spinner。
- [ ] 睡眠/饮食子界面切换只影响内容区与局部材质，不发生整页背景跳变。
- [ ] 1180x860、1920x1080、2048x1216 下文字、图标、卡片、按钮比例接近 TaskManager/Statistics 密度，无明显偏大、重叠、横向溢出或滚动条轨道占位。
- [ ] 睡眠历史、导入预览、饮食时间线、饮食表单、饮食侧栏仍使用 transient scrollbars；外层容器不滚动。
- [ ] 中文文案无乱码。
- [ ] 定向 Vitest、`tsc`、`lint`、`build`、两目标视觉 QA 通过；最终 `npm run dev` 启动验证完成。

## 8. 计划自检

- 路径检查：本文所有源码、测试、脚本和文档路径均位于当前仓库。
- 范围检查：只改渲染层、App 背景集合、测试、视觉 QA 和 AI 文档；不改 schema、同步合同、服务端或命令层。
- 架构检查：已比较局部补丁与统一温室体系路线；采用后者以移除健康页共享背景例外。
- 验证检查：定向测试、视觉 QA、类型检查、lint、build 与最终 dev 启动验证均有明确命令。
- 提交检查：提交标题与正文格式符合项目要求。
- 占位检查：本文不含 TBD、TODO、模糊命令或“以后补”式占位。
