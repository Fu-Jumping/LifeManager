# 温室弹窗材质、控件与水纹返修计划

## 目标与范围

- 修复已接入 `GreenhouseModal` 的任务相关大弹窗：任务新建 / 编辑、普通任务详情、进度任务详情、回收站和回收站只读详情。
- 解决四个用户可见问题：玻璃材质只像几条斜线、部分控件仍是纯白底、浮在弹窗上方的小面板展开闪烁抖动、点击水纹简单且不会消散。
- 不扩大到日期配置、进度条目内补录 / 编辑小弹窗、用户选项、健康、睡眠、饮食弹窗。
- 不重新引入真实图片贴图，不改变任务保存、删除、恢复、详情查看等业务逻辑。

## 架构取舍

- 采用局部重构而不是继续调参数：把水纹从持续状态背景改为短命 DOM 节点，避免焦点或悬浮状态导致水纹残留。
- 浮在弹窗上方的小面板只保留稳定玻璃样式，不再使用位移、缩放、模糊类展开动效，避免和组件自身定位计算互相影响。
- 控件换肤从任务编辑表单局部选择器提升到温室弹窗外壳作用域，覆盖所有已迁移任务弹窗内的 Ant Design 控件和编辑器。
- 材质仍使用 CSS 生成：细颗粒、雾膜、边缘折射高光、水汽暗痕和内描边；不新增图片素材或外部动效库。

## 涉及文件

- `src/components/greenhouse-modal/GreenhouseModal.tsx`：增加短命水纹节点、点击捕获和动态效果降级。
- `src/components/greenhouse-modal/GreenhouseModal.css`：重做玻璃材质、控件输入槽、小面板、覆盖式细滑块、水纹动画和减少动态效果样式。
- `src/components/greenhouse-modal/GreenhouseModal.test.tsx`：更新结构与样式合同测试，移除旧的小面板位移动效断言。
- `scripts/visual-qa/greenhouse-modal-qa.mjs`：补充控件非纯白、小面板稳定、水纹消散和材质可见检查。
- `docs/ai/GUARDRAILS.md`：回填本轮用户指出的四类防复犯规则。

## 原子步骤

1. 新增本计划文档并自检无占位、无不存在路径、无模糊命令。
2. 阅读 `GreenhouseModal.tsx / .css / .test.tsx` 与视觉 QA 当前检查，确认旧断言中哪些代表已知问题。
3. 在 `GreenhouseModal.tsx` 中增加水纹状态：点击温室弹窗内按钮、输入槽、选择框、日期时间框、选项或编辑器时，生成包含坐标、危险类型和唯一 id 的水纹节点。
4. 在 `GreenhouseModal.tsx` 中增加水纹自动清理：约 700ms 后移除节点；系统请求减少动态效果时跳过创建。
5. 在 `GreenhouseModal.css` 中移除持续状态上的 `greenhouse-modal-ripple-bloom` 背景动画，改为 `.greenhouse-modal__ripple` 短命节点动画。
6. 在 `GreenhouseModal.css` 中重做主壳和材质层：减少粗斜线，增加细颗粒、局部雾膜、水汽暗痕、边缘折射和内描边，同时保留后方主界面轻微可辨。
7. 在 `GreenhouseModal.css` 中增加温室弹窗作用域控件规则，覆盖输入框、文本框、选择框、日期时间框、数字输入框、编辑器工具栏和内容区。
8. 在 `GreenhouseModal.css` 中覆盖浮在弹窗上方的小面板内部搜索框、选项、日期时间面板、按钮和危险确认气泡，避免纯白底。
9. 删除浮在弹窗上方小面板的位移、缩放、模糊展开动画，只保留稳定玻璃材质和轻微透明度过渡。
10. 保持覆盖式细滑块规则：轨道和角落透明，不占内容宽高。
11. 更新单测：确认无真实图片贴图、短命水纹节点存在并可清理、控件规则不再只限于任务编辑表单、小面板不再使用位移 / 缩放 / 模糊展开动效。
12. 更新视觉 QA：采集控件和小面板背景，检查高不透明纯白底；采样小面板打开后的几何稳定性；触发点击后检查水纹会消散。
13. 回填 `GUARDRAILS.md` 误改踩坑和关键对话记录。
14. 运行定向测试、静态检查、视觉 QA、全量测试，最后运行 `npm.cmd run dev`。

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

- 一个完整提交：`fix: 返修温室弹窗材质控件与水纹`
- 提交正文使用中文无序列表说明计划文档、材质控件、水纹生命周期、视觉检查和验证结果。

## 验收清单

- 弹窗停稳后能看到玻璃、雾气、细颗粒、边缘高光和局部水汽层次，不再只是几条斜线。
- 输入框、选择框、日期时间框、编辑器和浮在弹窗上方的小面板不再出现突兀纯白底。
- 下拉框展开时不闪烁、不抖动，选项悬浮和按钮区域不重叠。
- 点击水纹短暂出现后自动消散，不残留在控件背景里。
- 覆盖式细滑块保持无底色轨道、不占内容宽高。
- 弹窗停稳后仍能轻微透出后方主界面，打开就位不重新出现透明度跳变或内部元素抖动。
