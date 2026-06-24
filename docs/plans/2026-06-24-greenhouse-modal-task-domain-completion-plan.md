# 任务域温室弹窗补齐 Implementation Plan

> **For Codex:** REQUIRED SUB-SKILL: Use `executing-plans` to implement this plan task-by-task.

**Goal:** 补齐任务域内尚未接入温室弹窗系统的日期配置、进度补录和进度编辑小面板，让任务工作流中的弹窗体验保持一致。

**Architecture:** 继续以 `GreenhouseModal`（统一温室弹窗外壳）作为大弹窗唯一外壳，以 `greenhouseModalFloatingPanelClassNames`（浮在弹窗上方的小面板统一类名）作为下拉菜单、日期选择面板、确认气泡和提示气泡的统一样式入口。大弹窗用统一外壳，小型补录/编辑入口优先复用现有温室玻璃样式和小面板类名，避免为每个业务组件复制一套独立皮肤。

**Tech Stack:** React 19、TypeScript 5.9、Ant Design 6、Vite 7、Vitest、Playwright 视觉检查、现有任务命令与 lowdb 数据流。

---

## 1. 目标与范围

### 1.1 本轮目标

从用户使用角度：

- 任务新建/编辑里打开“日期与项目设置”时，不再跳出普通白色弹窗，而是同样使用温室玻璃大弹窗。
- 进度视图卡片中的“补录 / 修改进度”和进度详情里的“补录”不再出现突兀纯白小面板。
- 表单字段、日期选择、项目状态、项目类型、进度类型、单位、当前进度等信息仍清楚可读，操作效率不下降。
- 小窗口下如果内容放不下，允许内容区出现覆盖式细滑块，但优先通过两列、分区和紧凑表单减少滚动。

从产品经理设计角度：

- 把任务域第一阶段未覆盖的弹窗补齐，形成“任务相关弹窗统一温室玻璃系统”的完整阶段。
- 继续沉淀全局可复用组件和样式能力，为后续用户选项、健康、睡眠、饮食弹窗扩展打基础。
- 不扩大到非任务域，避免一次性影响太多未确认弹窗。
- 更新文档索引，避免后续仍误以为日期配置和进度补录不在任务域温室覆盖范围。

### 1.2 本轮包含

- `src/components/TaskDateConfigModal.tsx`
  - “日期与项目设置”大弹窗。
  - 覆盖单日、范围、重复、项目四类日期/项目配置。
- `src/components/ProgressTaskItem.tsx`
  - 进度视图卡片上的时长型项目补录小面板。
  - 进度视图卡片上的计数型项目编辑小面板。
- `src/components/ProgressTaskInfoModal.tsx`
  - 进度详情内的补录弹窗。
- 浮在弹窗上方的小面板：
  - 选择下拉。
  - 日期选择面板。
  - 数字输入相关浮层。
  - 删除确认气泡、提示气泡如果被上述弹窗触发，也继续沿用温室样式。
- 视觉检查脚本中新增这些状态的截图和稳定性检查。
- `docs/ai/*` 中与任务大弹窗覆盖范围相关的索引和防复犯记录。

### 1.3 本轮不包含

- 用户选项弹窗。
- 健康、睡眠、饮食弹窗。
- 课程、周复盘、倒计时、习惯、专注记录等非任务域弹窗。
- 任务保存、删除、恢复、进度更新、重复规则、项目状态计算等业务数据逻辑调整。
- 重新设计真实水汽材质资产；本轮只复用已经验收过的水汽材质和开合动效。
- 恢复藤蔓、盆栽等已移除的真实图片装饰。

## 2. 现状判断

### 2.1 已完成基线

当前已接入温室弹窗系统的任务域弹窗：

- `TaskEditModal`：任务新建 / 编辑。
- `TaskInfoModal`：普通任务详情。
- `ProgressTaskInfoModal`：进度任务详情外壳。
- `RecycleBinModal`：回收站。
- 回收站内上层只读详情。

当前稳定基线必须保持：

- 弹窗停稳后仍能轻微透出后方任务管理主界面。
- 打开和关闭不出现透明度跳变或内部元素抖动。
- 水汽材质不能退回机械点阵或粗斜线。
- 控件不能退回突兀纯白底。
- 下拉菜单、日期选择面板、删除确认气泡、提示气泡这类浮在弹窗上方的小面板不闪烁、不抖动、不被裁切。
- 覆盖式细滑块无底色轨道、不占内容宽高。
- 系统开启“减少动态效果”时，明显动效降级。

### 2.2 未覆盖点

- `TaskDateConfigModal.tsx` 仍直接使用 Ant Design 普通弹窗：
  - 标题是“日期与项目设置”。
  - 表单包含单日、范围、重复、项目四种模式。
  - 周重复中仍有英文短标签 `Sun / Mon / ...`、`Weekdays`、`Until`，本轮换肤时应顺手统一为中文短标签，满足中文渲染要求。
- `ProgressTaskItem.tsx` 使用普通小面板承载补录 / 编辑：
  - 时长型项目：修改累计、添加增量、数字输入、确认。
  - 计数型项目：数字输入、确认。
- `ProgressTaskInfoModal.tsx` 外壳已是温室弹窗，但内部“补录”仍使用普通弹窗。

## 3. 架构取舍

### 3.1 推荐方案：大弹窗接 `GreenhouseModal`，小面板接统一温室玻璃小面板样式

做法：

- `TaskDateConfigModal` 改为 `GreenhouseModal`。
- `ProgressTaskInfoModal` 内部补录弹窗改为同一个 `GreenhouseModal` 的紧凑上层弹窗，保持只关闭最上层。
- `ProgressTaskItem` 的补录/编辑仍保留轻量小面板形态，但为小面板显式挂统一温室类名，内部控件使用温室玻璃输入槽。
- 所有选择下拉、日期选择面板都挂统一温室小面板类名。

优点：

- 用户看到的任务域弹窗统一，不再混入普通白弹窗。
- 大弹窗和小面板职责清晰：配置类内容用大弹窗，卡片上的快速输入用小面板。
- 复用已有水汽材质、动效、细滑块和浮层稳定检查。
- 改动范围集中在任务域，不误伤其它页面。

代价：

- `TaskDateConfigModal` 当前表单有较多内联布局，需要拆出语义化类名和温室分区。
- 视觉检查脚本需要新增状态，运行时间会略增。

### 3.2 不采用：把所有进度补录都改成大弹窗

不采用原因：

- `ProgressTaskItem` 是列表卡片上的快速操作，补录/编辑内容很短，改成大弹窗会打断用户工作流。
- 大弹窗适合完整配置，小面板适合单次快速输入；全部改成大弹窗会降低操作效率。
- 后续大量进度卡片操作会显得过重。

### 3.3 不采用：全局覆盖所有普通弹窗

不采用原因：

- 用户本轮只选择方案 A：任务域补齐优先。
- 全局覆盖会影响用户选项、健康、睡眠、饮食、课程等未确认范围。
- 非任务域弹窗可能有不同信息密度和业务结构，需要后续单独确认。

### 3.4 不采用：继续给每个未覆盖弹窗单独写样式

不采用原因：

- 会制造多套相似但不一致的温室皮肤。
- 后续维护成本高，控件、滚动条、小面板和动效容易再次分叉。
- 与当前“全局 GreenhouseModal / 弹窗皮肤层”的已确认方向冲突。

## 4. 涉及文件与职责

### 4.1 修改文件

- `src/components/TaskDateConfigModal.tsx`
  - 接入 `GreenhouseModal`。
  - 添加紧凑两列 / 分区布局。
  - 给日期选择、项目状态、单位选择等浮在弹窗上方的小面板挂统一温室类名。
  - 统一中文标签。
- `src/components/ProgressTaskItem.tsx`
  - 给补录/编辑小面板挂统一温室类名。
  - 增加温室小面板内部结构类名，避免纯白底。
  - 保持点击标题打开详情、开始专注、加减进度等行为不变。
- `src/components/ProgressTaskInfoModal.tsx`
  - 将内部补录普通弹窗改为紧凑温室上层弹窗。
  - 保持外层进度详情已接入温室系统。
  - 保持只读详情不显示补录入口。
- `src/components/greenhouse-modal/GreenhouseModal.tsx`
  - 如现有属性不足，补充可选能力，例如更紧凑的内容高度或更合适的上层小弹窗尺寸；不得新增调用方必填属性。
  - 保持当前开合动效、水纹、材质层和关闭逻辑不回退。
- `src/components/greenhouse-modal/GreenhouseModal.css`
  - 补充日期配置、进度补录、进度卡片小面板的控件覆盖。
  - 保持水汽材质、后方透景、细滑块和浮在弹窗上方的小面板稳定规则。
- `src/components/greenhouse-modal/GreenhouseModal.test.tsx`
  - 扩展组件合同测试，确保紧凑上层弹窗和统一小面板类名可复用。
- `src/components/TaskDatePicker.progressInput.test.tsx`
  - 更新日期配置弹窗断言，确认使用温室外壳、中文标签、保存行为不变。
- `src/components/TaskDatePicker.lazyModal.test.tsx`
  - 保持按需加载合同，确认未打开日期配置前不加载重型弹窗。
- `src/components/ProgressTaskItem.test.tsx`
  - 增加补录/编辑小面板温室类名、控件非纯白风险、行为不变断言。
- `src/components/ProgressTaskInfoModal.test.tsx`
  - 增加详情内补录上层温室弹窗断言。
  - 保持只读详情不展示补录入口。
- `scripts/visual-qa/greenhouse-modal-qa.mjs`
  - 新增日期配置、进度卡片补录、进度详情补录的截图状态。
  - 增加这些状态的小面板稳定、控件非纯白、细滑块和不裁切检查。
- `docs/ai/LOCATIONS.md`
  - 更新“任务大弹窗温室皮肤”范围，说明日期配置和进度补录/编辑已纳入下一阶段或已纳入实施。
- `docs/ai/FEATURE_MAP.md`
  - 更新任务与进度模块近期收口点和典型视觉检查覆盖范围。
- `docs/ai/TESTING.md`
  - 更新任务大弹窗温室皮肤推荐定向命令，加入新增组件测试。
- `docs/ai/GUARDRAILS.md`
  - 回填本轮关键约束：扩展覆盖不能破坏已稳定的半透明、材质、动效、小面板和细滑块基线。

### 4.2 不修改或仅验证的文件

- `src/components/TaskEditModal.tsx`
  - 已接入温室弹窗，本轮只通过回归验证防止被影响。
- `src/components/TaskInfoModal.tsx`
  - 已接入温室弹窗，本轮只通过回归验证防止被影响。
- `src/components/RecycleBinModal.tsx`
  - 已接入温室弹窗，本轮只通过回归验证防止被影响。
- `src/commands/taskProgress.ts`
  - 不改业务命令，只通过测试确认仍被正确调用。
- `src/services/projectRules.ts`
  - 不改项目状态规则，只通过测试确认日期配置保存结果不变。

## 5. 原子步骤

### Task 1: 写失败测试，锁定日期配置必须接入温室外壳

**Files:**

- Modify: `src/components/TaskDatePicker.progressInput.test.tsx`
- Modify: `src/components/TaskDatePicker.lazyModal.test.tsx`

**Step 1:** 在 `TaskDatePicker.progressInput.test.tsx` 增加断言：打开日期配置后，页面存在 `task-date-config-greenhouse-modal`。

**Step 2:** 断言弹窗存在 `.greenhouse-modal--form`，并且标题为“日期与项目设置”。

**Step 3:** 断言单日、范围、重复、项目四种模式仍可见。

**Step 4:** 把周重复标签从英文合同改为中文合同：周日、周一、周二、周三、周四、周五、周六；截止日期。

**Step 5:** 运行：

```powershell
npx vitest run src/components/TaskDatePicker.progressInput.test.tsx src/components/TaskDatePicker.lazyModal.test.tsx --reporter=verbose
```

**Expected:** 新增温室外壳相关断言失败，按需加载测试仍通过。

### Task 2: 将日期配置改为温室大弹窗

**Files:**

- Modify: `src/components/TaskDateConfigModal.tsx`
- Modify: `src/components/greenhouse-modal/GreenhouseModal.css`

**Step 1:** 在 `TaskDateConfigModal.tsx` 引入 `GreenhouseModal` 和 `greenhouseModalFloatingPanelClassNames`。

**Step 2:** 用 `GreenhouseModal` 替换普通弹窗：

- `kind="form"`。
- `size="compact"` 或显式 `width={720}`，以实际内容不拥挤为准。
- `fixedFooter` 为真。
- `dataTestId="task-date-config-greenhouse-modal"`。
- 底部操作区包含“取消”和“保存”按钮。

**Step 3:** 保留原 `onCancel`、`validateFields`、`onChange(fromFormValues(...))` 逻辑，不改保存结果。

**Step 4:** 将表单根元素增加 `className="task-date-config-greenhouse"`。

**Step 5:** 将日期模式按钮区、单日/范围/重复/项目四类内容拆成稳定分区类名：

- `task-date-config-greenhouse__mode`
- `task-date-config-greenhouse__section`
- `task-date-config-greenhouse__grid`
- `task-date-config-greenhouse__field-row`

**Step 6:** 给所有 `Select` 和 `DatePicker` 增加统一小面板类名：

- 选择下拉使用 `classNames={{ popup: { root: greenhouseModalFloatingPanelClassNames.select } }}`；如当前 Ant Design 类型不支持该写法，则使用项目中已存在的 `classNames={{ root: ... }}` 兼容方式。
- 日期选择面板使用对应弹出面板类名，保证视觉检查能找到 `.greenhouse-modal-floating-panel`。

**Step 7:** 把 `Weekdays` 改为“重复星期”，把 `Until` 改为“截止日期”，把 `Sun / Mon / Tue / Wed / Thu / Fri / Sat` 改为中文短标签。

**Step 8:** 在 CSS 中新增日期配置分区样式：

- 分区为薄玻璃槽，不是纯白卡片。
- 项目模式使用两列压缩：左侧项目类型/状态，右侧进度类型/目标/日期。
- 窄屏下自动变单列，并允许内容区覆盖式细滑块。

**Step 9:** 运行：

```powershell
npx vitest run src/components/TaskDatePicker.progressInput.test.tsx src/components/TaskDatePicker.lazyModal.test.tsx --reporter=verbose
```

**Expected:** 新增测试通过，原保存行为测试通过。

### Task 3: 补强日期配置的控件与小面板样式合同

**Files:**

- Modify: `src/components/greenhouse-modal/GreenhouseModal.test.tsx`
- Modify: `src/components/greenhouse-modal/GreenhouseModal.css`

**Step 1:** 在 `GreenhouseModal.test.tsx` 的样式合同中增加断言：

- CSS 包含 `.task-date-config-greenhouse`。
- 日期配置分区背景不是纯白实心。
- 日期配置里的 `Radio.Button`、`Select`、`DatePicker`、`InputNumber` 都被 `.greenhouse-modal__shell` 范围覆盖。

**Step 2:** 增加断言：浮在弹窗上方的小面板滚动条仍是透明轨道、无底色。

**Step 3:** 运行：

```powershell
npx vitest run src/components/greenhouse-modal/GreenhouseModal.test.tsx --reporter=verbose
```

**Expected:** 样式合同通过。

### Task 4: 写失败测试，锁定进度卡片补录/编辑小面板必须温室化

**Files:**

- Modify: `src/components/ProgressTaskItem.test.tsx`

**Step 1:** 在时长型项目补录测试中，点击“补录”后断言出现 `.greenhouse-modal-floating-panel`。

**Step 2:** 断言小面板内部存在 `progress-task-inline-editor-greenhouse` 类名。

**Step 3:** 在计数型项目编辑测试中，点击编辑图标后断言同样出现温室小面板类名。

**Step 4:** 保留原有 `applyTaskProgress` 调用断言，确认业务命令不变。

**Step 5:** 运行：

```powershell
npx vitest run src/components/ProgressTaskItem.test.tsx --reporter=verbose
```

**Expected:** 温室小面板类名断言失败，业务行为测试仍通过或只因新增断言失败。

### Task 5: 将进度卡片补录/编辑小面板接入温室样式

**Files:**

- Modify: `src/components/ProgressTaskItem.tsx`
- Modify: `src/components/greenhouse-modal/GreenhouseModal.css`

**Step 1:** 引入 `greenhouseModalFloatingPanelClassNames`。

**Step 2:** 给两个 `Popover` 增加统一小面板类名。

**Step 3:** 将小面板内部 `div` 改为带类名的结构：

- `progress-task-inline-editor-greenhouse`
- `progress-task-inline-editor-greenhouse__modes`
- `progress-task-inline-editor-greenhouse__row`
- `progress-task-inline-editor-greenhouse__actions`

**Step 4:** CSS 中新增小面板内部玻璃输入槽样式：

- 背景为淡黄绿玻璃，不是纯白。
- 数字输入框使用现有温室输入槽变量。
- 确认按钮保留清晰主操作状态。

**Step 5:** 保持 `openEditor`、`handleUpdateProgress`、`onStartFocus` 和标题点击详情行为不变。

**Step 6:** 运行：

```powershell
npx vitest run src/components/ProgressTaskItem.test.tsx --reporter=verbose
```

**Expected:** 进度卡片测试通过。

### Task 6: 写失败测试，锁定进度详情内部补录使用温室上层弹窗

**Files:**

- Modify: `src/components/ProgressTaskInfoModal.test.tsx`

**Step 1:** 增加测试：渲染可编辑的时长型进度任务详情。

**Step 2:** 点击“补录”后，断言出现 `progress-task-supplement-greenhouse-modal`。

**Step 3:** 断言同时存在外层 `progress-task-greenhouse-modal` 和上层补录弹窗。

**Step 4:** 断言上层补录弹窗带 `.greenhouse-modal--stack-top`。

**Step 5:** 断言点击上层“取消”只关闭补录弹窗，不关闭进度详情。

**Step 6:** 保留只读详情测试：只读时不展示补录入口。

**Step 7:** 运行：

```powershell
npx vitest run src/components/ProgressTaskInfoModal.test.tsx --reporter=verbose
```

**Expected:** 上层温室弹窗断言失败，只读测试仍通过。

### Task 7: 将进度详情内部补录改为温室上层弹窗

**Files:**

- Modify: `src/components/ProgressTaskInfoModal.tsx`
- Modify: `src/components/greenhouse-modal/GreenhouseModal.css`

**Step 1:** 删除内部补录用的普通弹窗渲染，改为 `GreenhouseModal`。

**Step 2:** 上层补录弹窗参数：

- `title={TEXT.supplement}`。
- `kind="form"`。
- `size="compact"`。
- `width={520}` 或按内容微调。
- `fixedFooter` 为真。
- `stackLevel={2}`。
- `dataTestId="progress-task-supplement-greenhouse-modal"`。
- `maskClosable` 可保持默认，但只关闭上层补录弹窗。

**Step 3:** 底部操作区放“取消”和“确定”，保留 `confirmLoading={isActing}` 对应的加载状态。

**Step 4:** 内容区增加 `progress-task-supplement-greenhouse` 类名。

**Step 5:** 保留 `handleSubmitSupplement`、`setIsSupplementOpen(false)`、`applyTaskProgress` 逻辑不变。

**Step 6:** CSS 中新增紧凑补录布局，确保数字输入和单位不挤压。

**Step 7:** 运行：

```powershell
npx vitest run src/components/ProgressTaskInfoModal.test.tsx --reporter=verbose
```

**Expected:** 进度详情测试通过。

### Task 8: 扩展视觉检查脚本覆盖任务域补齐状态

**Files:**

- Modify: `scripts/visual-qa/greenhouse-modal-qa.mjs`

**Step 1:** 增加 `task-date-config-single` 状态：

- 打开任务新建弹窗。
- 点击日期配置按钮。
- 等待 `task-date-config-greenhouse-modal` 停稳。
- 截图并检查外壳、材质、透景、细滑块。

**Step 2:** 增加 `task-date-config-project` 状态：

- 打开日期配置。
- 切到“项目”。
- 检查项目状态、项目类型、进度类型、单位、日期控件不纯白、不裁切。

**Step 3:** 增加 `task-date-config-date-panel` 状态：

- 打开日期配置里的日期选择面板。
- 检查浮在弹窗上方的小面板有温室类名、不裁切、不抖动、滚动条无底色轨道。

**Step 4:** 增加 `progress-card-supplement-panel` 状态：

- 切到任务管理进度视图。
- 打开项目卡片补录小面板。
- 检查小面板温室类名、控件非纯白、位置尺寸稳定。

**Step 5:** 增加 `project-detail-supplement-modal` 状态：

- 打开进度详情。
- 点击补录。
- 检查上层补录温室弹窗不遮挡外层详情的关闭规则。

**Step 6:** 保留已有状态：

- `task-form-create`
- `task-form-edit-confirm`
- `task-form-select-menu`
- `task-form-time-picker`
- `task-detail`
- `task-detail-tooltip`
- `project-detail-menu`
- `recycle-bin`
- `recycle-readonly-detail`
- `recycle-empty`

**Step 7:** 更新检查逻辑：新增状态如果属于小面板，不要求固定底部操作区；如果属于日期配置或补录上层弹窗，要求温室外壳和底部操作区。

**Step 8:** 运行视觉检查前先启动预览：

```powershell
$env:LM_RENDERER_ONLY='1'; npx vite --host 127.0.0.1 --port 5180 --strictPort
```

**Step 9:** 另一个命令执行：

```powershell
node scripts/visual-qa/greenhouse-modal-qa.mjs --base-url http://127.0.0.1:5180
```

**Expected:** 新增截图状态通过，输出截图数量增加。

### Task 9: 更新任务域文档索引和防复犯记录

**Files:**

- Modify: `docs/ai/LOCATIONS.md`
- Modify: `docs/ai/FEATURE_MAP.md`
- Modify: `docs/ai/TESTING.md`
- Modify: `docs/ai/GUARDRAILS.md`

**Step 1:** 在 `LOCATIONS.md` 的“任务大弹窗温室皮肤”条目中，把 `TaskDateConfigModal` 和 `ProgressTaskItem` 从“不在第一阶段”改为“任务域补齐阶段覆盖”。

**Step 2:** 在 `FEATURE_MAP.md` 的任务与进度近期收口点中补充：

- 日期配置已接入温室弹窗。
- 进度卡片补录/编辑和进度详情补录已接入温室小面板或上层弹窗。

**Step 3:** 在 `TESTING.md` 的任务大弹窗温室皮肤推荐定向命令中加入：

```powershell
npx vitest run src/components/TaskDatePicker.progressInput.test.tsx src/components/TaskDatePicker.lazyModal.test.tsx src/components/ProgressTaskItem.test.tsx --reporter=verbose
```

**Step 4:** 在 `GUARDRAILS.md` 回填关键约束：

- 扩展温室弹窗覆盖范围时，不能只改外壳，必须检查内层小面板、日期选择、选择下拉、数字输入和滚动条。
- 不得破坏已稳定的停稳透景、开合无跳变、真实水汽材质、控件非纯白和细滑块规则。

**Step 5:** 检查文档中自然语言是否避免未解释英文术语；文件名和类名允许保留。

### Task 10: 定向回归验证

**Files:**

- Test only.

**Step 1:** 跑任务域补齐新增测试：

```powershell
npx vitest run src/components/TaskDatePicker.progressInput.test.tsx src/components/TaskDatePicker.lazyModal.test.tsx src/components/ProgressTaskItem.test.tsx src/components/ProgressTaskInfoModal.test.tsx --reporter=verbose
```

**Expected:** 全部通过。

**Step 2:** 跑温室弹窗既有定向测试：

```powershell
npx vitest run src/components/greenhouse-modal/GreenhouseModal.test.tsx src/components/TaskEditModal.projectMode.test.tsx src/components/TaskInfoModal.test.tsx src/components/ProgressTaskInfoModal.test.tsx src/components/RecycleBinModal.commands.test.tsx --reporter=verbose
```

**Expected:** 全部通过。

**Step 3:** 跑任务管理按需加载测试：

```powershell
npx vitest run src/pages/TaskManager.lazyModals.test.tsx --reporter=verbose
```

**Expected:** 仍不提前加载低频任务弹窗。

### Task 11: 静态检查和完整验证

**Files:**

- Test only.

**Step 1:** 类型检查：

```powershell
npx tsc --noEmit --project tsconfig.app.json
```

**Expected:** 通过。

**Step 2:** 代码规范检查：

```powershell
npm run lint
```

**Expected:** 通过，无错误无警告。

**Step 3:** 视觉检查：

```powershell
$env:LM_RENDERER_ONLY='1'; npx vite --host 127.0.0.1 --port 5180 --strictPort
node scripts/visual-qa/greenhouse-modal-qa.mjs --base-url http://127.0.0.1:5180
```

**Expected:** 所有温室弹窗截图状态通过，新增状态截图写入 `artifacts/visual-qa/greenhouse-modal/`。

**Step 4:** 全量测试：

```powershell
npm run test
```

**Expected:** 通过。

**Step 5:** 最终启动验证，必须放在所有验证之后最后执行：

```powershell
npm.cmd run dev
```

**Expected:** 开发服务成功启动；确认成功后停止进程。

## 6. 测试与验证命令汇总

```powershell
npx vitest run src/components/TaskDatePicker.progressInput.test.tsx src/components/TaskDatePicker.lazyModal.test.tsx src/components/ProgressTaskItem.test.tsx src/components/ProgressTaskInfoModal.test.tsx --reporter=verbose
npx vitest run src/components/greenhouse-modal/GreenhouseModal.test.tsx src/components/TaskEditModal.projectMode.test.tsx src/components/TaskInfoModal.test.tsx src/components/ProgressTaskInfoModal.test.tsx src/components/RecycleBinModal.commands.test.tsx --reporter=verbose
npx vitest run src/pages/TaskManager.lazyModals.test.tsx --reporter=verbose
npx tsc --noEmit --project tsconfig.app.json
npm run lint
$env:LM_RENDERER_ONLY='1'; npx vite --host 127.0.0.1 --port 5180 --strictPort
node scripts/visual-qa/greenhouse-modal-qa.mjs --base-url http://127.0.0.1:5180
npm run test
npm.cmd run dev
```

## 7. 提交切片

### 7.1 推荐一个完整提交

提交标题：

```text
feat: 补齐任务域温室弹窗覆盖
```

提交正文使用中文无序列表：

```text
- 将日期与项目设置接入统一温室弹窗外壳
- 将进度卡片补录/编辑和进度详情补录统一为温室小面板或上层弹窗
- 扩展温室弹窗测试、视觉检查和任务域文档索引
- 验证：列出实际通过的命令
```

### 7.2 可选拆分

如果实现过程中改动过大，可拆成两个提交：

1. `feat: 补齐任务域温室弹窗覆盖`
   - 日期配置、进度补录/编辑接入。
   - 组件测试通过。
2. `test: 扩展温室弹窗视觉检查`
   - 视觉检查脚本、文档索引、防复犯记录。
   - 视觉检查和收尾验证通过。

默认优先一个完整提交，除非实现过程出现需要单独回滚的风险。

## 8. 验收清单

### 8.1 用户使用角度

- [ ] 日期与项目设置不再是普通白色弹窗。
- [ ] 单日、范围、重复、项目四种配置仍能正常保存。
- [ ] 周重复和截止日期标签为中文，中文显示无乱码。
- [ ] 进度卡片补录/编辑小面板不再是突兀纯白底。
- [ ] 进度详情内补录使用温室上层弹窗，取消只关闭补录，不关闭外层详情。
- [ ] 表单文字、输入框、错误提示、按钮清楚可读。
- [ ] 下拉菜单、日期选择面板、确认气泡、提示气泡不闪烁、不抖动、不被裁切。
- [ ] 覆盖式细滑块无底色轨道、不占内容宽高。

### 8.2 产品经理设计角度

- [ ] 任务域温室弹窗覆盖范围从四个核心大弹窗扩展到日期配置和进度补录/编辑。
- [ ] 大弹窗仍统一走 `GreenhouseModal`，没有新增孤立弹窗皮肤。
- [ ] 小面板统一走温室小面板类名和控件样式。
- [ ] 已稳定的半透明透景、水汽材质、开合动效、点击水纹和减少动态效果降级不回退。
- [ ] 视觉检查脚本覆盖新增状态，截图输出可人工复核。
- [ ] `docs/ai/LOCATIONS.md`、`docs/ai/FEATURE_MAP.md`、`docs/ai/TESTING.md`、`docs/ai/GUARDRAILS.md` 与新范围一致。

## 9. 风险与回滚

- 风险：`TaskDateConfigModal` 表单较长，紧凑布局可能在 1180x860 下仍需要滚动。
  - 处理：允许内容区覆盖式细滑块，但不能让底部操作区被滚走。
- 风险：Ant Design 6 的不同控件对浮在弹窗上方的小面板类名入口不完全一致。
  - 处理：以现有任务弹窗已使用成功的写法为准，必要时用组件测试和视觉检查确认真实类名落到可见小面板。
- 风险：进度卡片小面板如果改成过重样式，会降低快速补录效率。
  - 处理：保持小面板形态，只改材质和控件细节，不改操作流程。
- 回滚方式：由于本轮不改业务命令和数据结构，必要时可以回滚 UI 接入与样式，不需要迁移数据。

## 10. 计划自检

- [x] 包含目标与范围。
- [x] 包含架构取舍和不采用方案。
- [x] 包含涉及文件与职责。
- [x] 包含原子步骤。
- [x] 包含测试和验证命令。
- [x] 包含提交切片。
- [x] 包含验收清单。
- [x] 不包含 `TBD`、`TODO` 或“以后补”式占位。
- [x] 未要求在计划确认前改源码。
- [x] 避免在自然语言中使用未解释英文术语；代码文件名、类名、命令按项目实际保留。
