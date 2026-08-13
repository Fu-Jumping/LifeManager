# 健康记录睡眠/饮食细节调优与 Bug 修复实施计划

## 目标

- 用户使用角度：睡眠、饮食/饮水两个子界面继续处在同一套温室皮肤中，卡片、按钮、切换滑块、饮水环和表单底部操作在视觉和交互上稳定一致。
- 产品经理设计角度：本轮只修健康记录页的 UI 细节与交互 bug，不改 lowdb schema、同步合同、服务端、健康记录写入命令和 AI 底层能力。
- 修复范围：
  - 睡眠主记录卡有记录时，编辑按钮改到卡片右上角，不遮挡记录信息。
  - 睡眠/饮食切换控件增加真实滑块移动动画，并遵守减少动态效果设置。
  - 饮水圆环去掉旧蓝色装饰环，只保留真实进度环；超额饮水百分数最多显示 100%。
  - 记录一餐的保存到常吃、清空、保存记录三个按钮固定在表单卡片底部。
  - 移除健康页顶部 AI 助手按钮，保留 App AI 页面和健康页上下文状态回传。
  - 统一健康页卡片、按钮、历史条目和表单控件的温室玻璃质感、颜色和 hover / active / focus-visible 反馈。

## 架构取舍

- 采用“健康页 UI 修复层”方案：只改 `src/pages/HealthRecord/*`、复用的 `src/pages/DietRecord/components/*`、相关测试和视觉 QA 脚本。
- 不采用“全应用移除 AI”方案：用户本轮明确目标是健康页按钮，移除全应用 AI 会影响侧栏、抽屉和页面恢复逻辑，超出本轮范围。
- 不采用“改数据层封顶饮水量”方案：饮水超额是合法业务数据，只有视觉百分比封顶到 100%，实际 `amount / goal` 保持真实值。
- 不新增新的全局 UI 框架抽象：本轮用现有 `HealthRecordScene.css` 统一覆盖，避免跨页面引入新的共享依赖。

## 涉及文件

- `src/pages/HealthRecord/components/HealthRecordScene.tsx`：移除健康页 AI 按钮 props 与渲染，新增切换滑块 DOM。
- `src/pages/HealthRecord/index.tsx`：停止向 `HealthRecordScene` 传健康页 AI 按钮 props，保留 `onAIContextStateChange`。
- `src/pages/HealthRecord/components/SleepHealthSection.tsx`：给主记录卡添加有记录态 class，按钮布局分支保持语义清晰。
- `src/pages/DietRecord/components/WaterTracker.tsx`：移除旧进度背景素材渲染，统一封顶百分比显示。
- `src/pages/DietRecord/components/DietQuickEntryCard.tsx`：拆出字段滚动区与固定底部操作区，给关键容器加测试标识。
- `src/pages/HealthRecord/HealthRecordScene.css`：统一切换滑块、按钮反馈、睡眠主记录卡、饮水卡、饮食表单固定底部操作区和玻璃层级。
- `src/pages/HealthRecord/HealthRecordScene.test.tsx`、`src/pages/HealthRecord/components/SleepHealthSection.layout.test.tsx`、`src/pages/HealthRecord/components/DietHealthSection.layout.test.tsx`、`src/pages/DietRecord/DietRecord.aiEntry.test.tsx`、`src/pages/DietRecord/components/DietQuickEntryCard.test.tsx`、`src/pages/DietRecord/__tests__/WaterTracker.test.tsx`：更新回归合同。
- `scripts/visual-qa/figma-greenhouse-parity.mjs`：补健康页新增视觉 QA 检查。

## 原子步骤

1. 仓库卫生检查：确认上一轮共享温室基线已提交，当前只剩 `.dist-stale-quarantined/` 未跟踪本地产物。
2. 文档自检：写入本计划后搜索常见占位表达，确认没有占位内容。
3. 健康页 AI 入口清理：
   - 删除 `HealthRecordScene` 中的 `RobotOutlined` import、`hasAIAssistant`、`onOpenAIAssistant` props 和 `health-record-ai-chat-entry` 按钮。
   - 删除 `HealthRecordPage` 中仅服务该按钮的 `handleOpenHealthRecordAIAssistant` 与 `healthRecordAIContextSummary` memo。
   - 保留 `HealthRecordPageProps.onOpenAIAssistant` 作为 App 兼容 props，不再消费；保留 `onAIContextStateChange`。
4. 子界面切换滑块：
   - 在 `.health-record-section-switch` 内增加 `health-record-section-switch__thumb`。
   - 通过 scene 的 `data-active-section` 或 switch class 控制 thumb 的 translateX 和宽度。
   - 按 `prefers-reduced-motion` 关闭 thumb transition。
5. 睡眠主记录按钮：
   - `SleepHealthSection` 为主卡添加 `health-sleep-main-card--has-record` 或 `--empty`。
   - 有记录态按钮定位右上角，内容区增加右侧或顶部安全 padding。
   - 空态按钮保留原先居中/底部主操作感。
6. 饮水进度修复：
   - 删除圆环中的 `progressBackdrop` 图片渲染。
   - 用 `rawPercent` 和 `displayPercent` 区分真实比例与 UI 百分比，`Progress.percent` 和 format 均使用 `displayPercent`。
   - 保留真实饮水量文案。
7. 饮食表单固定底部：
   - `DietQuickEntryCard` 外层改为 grid/flex column。
   - `Form` 内新增 `diet-quick-entry-fields` 包裹字段内容；底部 `diet-quick-entry-actions` 放在字段区之后但仍在 `Form` 内，避免破坏 submit。
   - 由健康页 CSS 让字段区滚动、操作区 sticky 或固定在卡片底部。
8. 视觉质感统一：
   - 为健康页 button、history item、water button、form action button 增加一致的 hover、active、focus-visible。
   - 采用 TaskManager / Statistics 当前温室控件的浅玻璃、内高光、低饱和绿色和轻阴影风格。
   - 保持页面根、scene、hero、stage 不成为业务滚动容器。
9. 测试更新：
   - 先更新失败合同，再跑定向测试修红。
   - 更新视觉 QA 脚本的健康页采集与断言。
10. 验证收尾：
   - 运行定向 Vitest。
   - 运行 TypeScript、lint、build。
   - 运行 renderer-only 健康视觉 QA。
   - 最后运行 `npm run dev`，确认能启动后停止进程。
11. 提交：
   - 强制加入本计划文档。
   - 提交信息使用 `fix: 优化健康记录交互细节`，正文中文无序列表。

## 验证命令

```powershell
npx vitest run src/pages/HealthRecord/HealthRecordScene.test.tsx src/pages/HealthRecord/components/SleepHealthSection.test.tsx src/pages/HealthRecord/components/SleepHealthSection.layout.test.tsx src/pages/HealthRecord/components/DietHealthSection.layout.test.tsx src/pages/DietRecord/DietRecord.layout.test.tsx src/pages/DietRecord/DietRecord.aiEntry.test.tsx src/pages/DietRecord/components/DietQuickEntryCard.test.tsx src/pages/DietRecord/__tests__/WaterTracker.test.tsx --reporter=verbose
npx tsc --noEmit --project tsconfig.app.json
npm run lint
$env:LM_RENDERER_ONLY='1'
npx vite --host 127.0.0.1 --port 5180 --strictPort
node scripts/visual-qa/figma-greenhouse-parity.mjs --base-url http://127.0.0.1:5180 --target health-sleep --skip-exports
node scripts/visual-qa/figma-greenhouse-parity.mjs --base-url http://127.0.0.1:5180 --target health-diet --skip-exports
Remove-Item Env:\LM_RENDERER_ONLY -ErrorAction SilentlyContinue
npm run build
npm run dev
```

## 提交切片

- 已完成切片：`fix: 统一健康记录温室背景体系`，保存上一轮共享温室背景基线。
- 本轮切片：`fix: 优化健康记录交互细节`，包含本计划文档、代码修复、测试和视觉 QA 合同更新。

## 验收清单

- 健康页顶部不再出现 AI 助手按钮，其他页面 AI 能力不被删除。
- 睡眠/饮食切换滑块有真实移动动画，减少动态效果模式下无动画。
- 睡眠主记录有记录时，编辑按钮在右上角，不遮挡任意记录文字。
- 空睡眠记录仍能点击“记录睡眠”打开弹窗。
- 饮水圆环没有旧蓝色装饰环；饮水超过目标时圆环和百分文字仍显示 100%。
- 饮水量文案显示真实值，例如 `2600 / 2000 ml`。
- 记录一餐三个操作按钮始终固定在卡片底部，不跟随字段内容滚走。
- 睡眠历史、导入预览、饮食时间线、饮食表单字段区、侧栏仍使用 transient scrollbar。
- 页面根、scene、hero、stage 不出现业务滚动。
- 健康视觉 QA 三档截图通过，文字、按钮和卡片无重叠。
