# 温室弹窗选框与材质可见性返修计划

## 目标与范围

目标：修复任务相关温室大弹窗中 `任务状态`、`四象限`、`场景`、`颜色` 四个选择框仍显示为纯白底的问题，并让弹窗停稳后能肉眼看到水雾、颗粒、边缘高光和局部凝露材质。同时修复右侧两列字段里 `四象限`、`场景` 的具体分类文字被截断的问题，确保选中值完整可读。

范围限定：

- 只处理已经接入 `GreenhouseModal` 的任务相关大弹窗。
- 重点覆盖任务新建 / 编辑弹窗内的选择框，以及同一温室弹窗外壳的材质可见性。
- 不扩大到用户选项、健康、睡眠、饮食等其它大弹窗。
- 不重新引入真实图片贴图。
- 不改已经稳定的打开缩放参数，避免重新引入就位透明度跳变或内部元素抖动。

## 根因结论

- 当前样式主要覆盖旧的 `.ant-select-selector` 结构，但 Ant Design 6 在真实页面中实际可见的是 `.ant-select`、`.ant-select-content`、`.ant-select-content-value` 等节点，导致四个业务选择框仍保留默认白底。
- 弹窗已有水雾层和高光层，但这些材质层处在标题区、内容区、底部操作区下方；内部区域和表单分区自身又有浅色覆盖，停稳后用户很难看出材质。
- 之前的测试只验证样式文本里存在旧选择器和材质层节点，没有验证真实渲染中这四个选择框的可见节点，也没有检查停稳状态下内容区上方是否仍有可见材质。
- 为避免清除按钮和下拉箭头重合，当前对允许清除的选择框统一预留了过大的右侧空间；在右侧两列窄字段里，这会挤压选中标签的文字区域，导致 `四象限`、`场景` 的分类文字被裁掉。

## 架构取舍

- 采用局部但结构正确的温室弹窗样式返修：在 `.greenhouse-modal__shell` 作用域内覆盖 Ant Design 6 当前真实选择框结构，不改业务表单数据和弹窗对外属性。
- 材质增强放在 `GreenhouseModal.css` 的通用外壳、标题区、内容区、底部固定操作区和表单分区层面，避免为单个业务弹窗硬编码。
- 继续使用 CSS 生成材质和短命水纹节点，不新增图片素材，不引入新动效库。
- 视觉验收从“检查代码里有没有透明值”改为“真实渲染节点是否不纯白、材质停稳后是否可见”。

## 涉及文件

- `docs/plans/2026-06-24-greenhouse-modal-select-material-visibility-repair-plan.md`：记录本次返修计划。
- `src/components/greenhouse-modal/GreenhouseModal.css`：修复真实选择框节点样式，强化弹窗材质层和内部薄玻璃分区。
- `src/components/greenhouse-modal/GreenhouseModal.test.tsx`：补充样式合同测试，覆盖 Ant Design 6 真实选择框结构、标签和材质可见层。
- `scripts/visual-qa/greenhouse-modal-qa.mjs`：补充真实渲染检查，锁定四个业务选择框、标签和停稳态材质。
- `docs/ai/GUARDRAILS.md`：回填防复犯台账。

## 原子步骤

1. 写入本计划文档，并自检包含目标、取舍、涉及文件、步骤、验证命令、提交切片和验收清单。
2. 在 `GreenhouseModal.test.tsx` 先补样式合同测试：
   - 检查 `.greenhouse-modal__shell .ant-select`、`.ant-select-content`、`.ant-select-content-value` 有温室玻璃输入槽样式。
   - 检查 `.greenhouse-modal__shell .ant-tag` 在温室弹窗内不会保留高不透明纯白底。
   - 检查内容区可见材质叠层存在，不只依赖壳层底部材质。
3. 在 `greenhouse-modal-qa.mjs` 补真实渲染检查：
   - 在 `task-form-create` 状态采样 `任务状态 / 四象限 / 场景 / 颜色` 四个选择框对应的 `.ant-select` 可见节点。
   - 阻断 `rgb(255, 255, 255)` 或高不透明纯白底。
   - 采样四个选择框里的标签，阻断突兀纯白或高不透明浅底。
   - 采样 `四象限` 和 `场景` 的选中值、标签与文字节点，阻断文字宽度大于可见宽度的截断问题。
   - 检查停稳后的水雾 / 高光 / 颗粒层在内容区上方有可见样式入口。
4. 修改 `GreenhouseModal.css`：
   - 覆盖 `.greenhouse-modal__shell .ant-select`、`.ant-select-content`、`.ant-select-content-value`、`.ant-select-suffix`、`.ant-select-clear`、`.ant-select-selection-search-input`。
   - 给允许清除按钮的选择框增加克制的右侧安全间距，避免清除按钮和下拉按钮重合，同时不能压缩选中值文字。
   - 将温室弹窗内的 `.ant-tag` 调整为半透明徽标，保留状态、四象限和场景颜色辨识。
   - 强化内容区、标题区和底部固定操作区自身的微雾、颗粒、边缘高光，不让材质只停留在下层。
   - 保持浮在弹窗上方的小面板无位移、无缩放、无模糊展开动效。
5. 回填 `docs/ai/GUARDRAILS.md`：
   - 记录 Ant Design 6 选择框真实结构没有被覆盖导致纯白底。
   - 记录材质层被内容层盖弱时，不能只检查材质层存在。
6. 运行定向测试：
   - `npx vitest run src/components/greenhouse-modal/GreenhouseModal.test.tsx src/components/TaskEditModal.projectMode.test.tsx src/components/TaskInfoModal.test.tsx src/components/ProgressTaskInfoModal.test.tsx src/components/RecycleBinModal.commands.test.tsx --reporter=verbose`
   - `npx vitest run src/pages/TaskManager.lazyModals.test.tsx --reporter=verbose`
7. 运行静态验证：
   - `npx tsc --noEmit --project tsconfig.app.json`
   - `npm run lint`
8. 启动渲染预览并运行视觉 QA：
   - `$env:LM_RENDERER_ONLY='1'; npx vite --host 127.0.0.1 --port 5180 --strictPort`
   - `node scripts/visual-qa/greenhouse-modal-qa.mjs --base-url http://127.0.0.1:5180`
9. 人工或脚本复查 `task-form-create` 截图，确认四个选择框不再突兀纯白，弹窗停稳后能看到水雾 / 颗粒 / 高光层次。
10. 运行全量测试：
    - `npm run test`
11. 所有验证完成后，最后运行：
    - `npm.cmd run dev`
12. 检查 `git status --short`，整理提交。

## 测试与验证命令

```powershell
npx vitest run src/components/greenhouse-modal/GreenhouseModal.test.tsx src/components/TaskEditModal.projectMode.test.tsx src/components/TaskInfoModal.test.tsx src/components/ProgressTaskInfoModal.test.tsx src/components/RecycleBinModal.commands.test.tsx --reporter=verbose
npx vitest run src/pages/TaskManager.lazyModals.test.tsx --reporter=verbose
npx tsc --noEmit --project tsconfig.app.json
npm run lint
$env:LM_RENDERER_ONLY='1'; npx vite --host 127.0.0.1 --port 5180 --strictPort
node scripts/visual-qa/greenhouse-modal-qa.mjs --base-url http://127.0.0.1:5180
npm run test
npm.cmd run dev
```

## 提交切片

一个完整提交：

```text
fix: 返修温室弹窗选框与材质可见性

- 覆盖 Ant Design 6 真实选择框结构，去除任务属性选择框纯白底
- 强化温室弹窗停稳态水雾、颗粒、边缘高光和内部薄玻璃材质
- 补强组件测试、视觉 QA 和防复犯台账
- 记录本轮验证结果
```

## 验收清单

- `任务状态 / 四象限 / 场景 / 颜色` 四个选择框停稳后不再是突兀纯白底。
- 四个选择框里的标签、色块、文字仍清楚可读，颜色含义不丢失。
- `四象限` 和 `场景` 的选中分类文字不被右侧按钮或标签宽度裁切，至少默认值能完整显示。
- 弹窗停稳后能看出水雾、颗粒、边缘高光和局部凝露材质，而不是只有几条斜线或一块浅色板。
- 弹窗后方任务管理主界面仍能轻微透出。
- 打开就位不重新出现透明度跳变或内部元素抖动。
- 下拉菜单展开不闪烁、不抖动，不被弹窗裁切。
- 覆盖式细滑块仍无底色轨道、不占内容宽高。
- 点击水纹仍是短命节点，会自动消散，不残留。
- 没有重新引入真实图片贴图。

## 自检

- 本计划包含目标、架构取舍、涉及文件、原子步骤、验证命令、提交切片和验收清单。
- 未使用 `TBD`、`TODO`、不存在路径或“以后补”式占位。
- 所有自然语言说明使用中文大白话描述用户能看到的界面对象，避免未解释英文术语。
