# 健康记录睡眠/饮食布局弹窗细节统一实施计划

## 目标

- 用户使用角度：睡眠页主记录更突出，右侧信息更聚焦；睡眠弹窗、小按钮、输入框、下拉框和范围切换控件都接入温室材质；饮食/饮水页从睡眠切回时不出现整卡闪烁，饮水超额时显示真实百分比。
- 产品经理设计角度：本轮只修健康记录页 UI 结构、局部交互和视觉合同，不改 lowdb schema、不改同步合同、不改 `src/commands/wellness.ts` 的写入边界、不改 AI 助手页面能力。

## 架构取舍

- 采用局部 UI 重排路线，不改健康页 App shared greenhouse 背景合同；`HealthRecordScene` 仍使用 `daily-summary-garden/garden-ground.png` 作为共享整页背景。
- 睡眠页不引入新数据源：历史、主记录、趋势、CSV 导入仍由 `SleepHealthSection` 负责，只调整 DOM 分区与 CSS 网格。
- 范围切换抽成健康页内部小组件 `HealthRecordRangeSwitch`，避免睡眠和饮食各自复制滑块结构；组件只表达 UI 状态，不持久化。
- 睡眠记录弹窗复用现有 `GreenhouseModal`，保持 `SleepRecordModal` 的 props、保存命令、删除命令和测试入口不变。
- 饮水百分比拆成视觉进度和文本进度：AntD 圆环 `percent` 传入 `0..100` 的视觉值，中心文字显示真实 `amount / goal` 百分比；超额只影响显示和样式，不改记录数据。
- 饮水闪烁用稳定首帧和日期缓存处理，不把 `DietHealthSection` 改成双子界面常驻挂载，避免扩大切换架构。

## 涉及文件与职责

- `src/pages/HealthRecord/components/HealthRecordRangeSwitch.tsx`：新增双选互斥滑动按钮组件，提供 `role="radiogroup"`、`role="radio"`、`aria-checked`、键盘可达按钮和 active 数据属性。
- `src/pages/HealthRecord/components/SleepHealthSection.tsx`：移除小贴士卡片；把趋势卡移动到右列；把导入卡移动到主列主记录下方；床图增加羽化包裹层；历史范围按钮改用 `HealthRecordRangeSwitch`。
- `src/pages/HealthRecord/components/DietHealthSection.tsx`：饮食时间线范围按钮改用 `HealthRecordRangeSwitch`。
- `src/pages/HealthRecord/HealthRecordScene.css`：重排睡眠三列网格、主记录/导入/趋势高度比例、床图羽化、范围滑动按钮、健康页表单控件和按钮材质、饮水卡稳定状态样式。
- `src/components/Sleep/SleepRecordModal.tsx`：从 AntD `Modal` 切到 `GreenhouseModal`；增加温室表单 class、固定底部操作区、浮层 classNames 和局部结构 class。
- `src/pages/DietRecord/components/WaterTracker.tsx`：增加日期缓存与 hydrated 状态；调整超额百分比显示；保留旧蓝色固定背景不渲染。
- `src/pages/HealthRecord/components/*.test.tsx`、`src/components/Sleep/SleepRecordModal.commands.test.tsx`、`src/pages/DietRecord/__tests__/WaterTracker.test.tsx`：更新布局、弹窗、范围切换和饮水回归。
- `scripts/visual-qa/figma-greenhouse-parity.mjs`：更新健康页视觉 QA 合同。

## 原子步骤

1. 新增 `HealthRecordRangeSwitch`，实现两项按钮、滑块层、`data-active-option` 和可复用 props。
2. 在 `SleepHealthSection` 接入范围滑动控件，保留 `showAllHistory` 状态，按钮文案改为 `近14天 / 全部`。
3. 在 `DietHealthSection` 接入范围滑动控件，保留 `showAllDates` 状态，按钮文案改为 `当天 / 全部`。
4. 重排 `SleepHealthSection` DOM：`health-sleep-main-column` 内依次放主记录卡和导入卡；`health-sleep-side-column` 只放趋势卡；删除 `health-sleep-tip-panel`。
5. 给床图增加 `health-sleep-main-card__bed-shell` 包裹层，CSS 使用 `mask-image` 与 `-webkit-mask-image` 做顶部羽化。
6. 更新健康页 CSS：睡眠主列行高改为主记录更高、导入更紧；右列趋势卡填满；导入控件和预览区域压缩高度；小贴士相关样式移除或不再参与布局。
7. 更新健康页 CSS 控件材质：范围滑动、Upload、Select、Button、Table、Input 系列在健康页作用域内使用淡黄绿玻璃材质，补 hover、active、focus-visible。
8. 改造 `SleepRecordModal`：引入 `GreenhouseModal` 和 `greenhouseModalFloatingPanelClassNames`；用 `fixedFooter` 放删除、取消、保存；`dataTestId="sleep-record-greenhouse-modal"`；滚动区继续 `data-testid="sleep-record-modal-scroll"`。
9. 给睡眠弹窗表单增加 `sleep-record-greenhouse-form`、时间行、时长条、质量选择、指标网格、标签组、午睡卡、备注区等 class，并把 Select/TimePicker 浮层 classNames 指向温室浮层。
10. 在 `GreenhouseModal.css` 追加睡眠弹窗作用域样式，复用任务弹窗材质变量，覆盖输入框、下拉框、时间选择器、标签、午睡卡和按钮，避免纯白区域。
11. 在 `WaterTracker` 新增模块级 `waterRecordCacheByDate`，读取前用缓存或规范化空记录稳定首帧，加载完成后设置 `data-water-hydrated="true"` 并更新缓存。
12. 在 `WaterTracker` 计算 `rawPercent`、`visualPercent` 和 `displayPercentText`，`Progress.percent` 使用视觉封顶值，`format` 显示真实百分比；超额时给卡片或圆环增加 class/data 属性。
13. 更新单元测试和布局测试，先让新合同红灯，再补实现通过。
14. 更新视觉 QA 脚本：删除小贴士必需项，新增趋势右列、导入主列、床图羽化、范围滑动、饮水 hydrated/超额合同。
15. 跑定向 Vitest；修复失败后再跑 TypeScript、lint、build、视觉 QA 和最终 `npm run dev`。

## 验证命令

```powershell
npx vitest run src/pages/HealthRecord/components/SleepHealthSection.test.tsx src/pages/HealthRecord/components/SleepHealthSection.layout.test.tsx src/pages/HealthRecord/components/DietHealthSection.layout.test.tsx src/components/Sleep/SleepRecordModal.commands.test.tsx src/pages/DietRecord/__tests__/WaterTracker.test.tsx src/pages/DietRecord/components/DietQuickEntryCard.test.tsx --reporter=verbose
npx tsc --noEmit --project tsconfig.app.json
npm run lint
npm run build
$env:LM_RENDERER_ONLY='1'
npx vite --host 127.0.0.1 --port 5180 --strictPort
node scripts/visual-qa/figma-greenhouse-parity.mjs --base-url http://127.0.0.1:5180 --target health-sleep --skip-exports
node scripts/visual-qa/figma-greenhouse-parity.mjs --base-url http://127.0.0.1:5180 --target health-diet --skip-exports
npm run dev
```

## 提交切片

- 单次提交：`fix: 调整健康记录睡眠饮食细节`
- 提交正文使用中文无序列表，包含布局重排、弹窗换肤、饮水修复、测试/视觉 QA 结果和剩余风险。
- `docs/plans/2026-07-27-health-record-sleep-diet-layout-modal-polish-plan.md` 位于忽略目录，提交时使用 `git add -f`。

## 验收清单

- 睡眠页没有“小贴士”卡片。
- 睡眠趋势洞察位于右列并占据右侧主要空间。
- 手动导入设备 CSV 位于睡眠主记录卡下方，整体高度比原右侧导入卡更紧凑。
- 睡眠主记录卡高度增加，床贴图顶部有柔和羽化，床图资产本身未被修改。
- 睡眠记录/编辑睡眠弹窗使用 `GreenhouseModal`，底部按钮固定，控件不出现纯白区域。
- 睡眠和饮食左列范围切换均为双选互斥滑动按钮。
- 饮食/饮水从睡眠切回时，饮水卡和饮水记录列表不闪出错误空态或大幅跳变。
- 饮水 `4000 / 2000 ml` 这类超额记录中心显示 `200%`，圆环视觉满圈但不越界。
- 健康页 scene、workspace、stage、hero 仍不成为业务滚动容器，业务滚动容器继续使用 transient scrollbar。
- 定向测试、TypeScript、lint、build、健康视觉 QA 和最终 `npm run dev` 均完成并记录结果。
