# 温室弹窗控件与玻璃材质返修实施计划

## 目标

先移除任务相关温室大弹窗中的真实图片贴图，把弹窗质感回收到 CSS 生成的半透明玻璃、细颗粒、边缘高光和控件细节上；同步统一输入框、选择框、日期时间框、编辑器、下拉列表和确认气泡的温室玻璃风格，修复小面板滚动条和按钮重叠问题。

## 架构取舍

- 保留 `GreenhouseModal` 作为统一弹窗外壳，不扩展到健康、睡眠、饮食、用户选项等其它大弹窗。
- 去掉真实图片贴图层，不引入新的 PNG/SVG 装饰；本轮只使用 CSS 生成的材质、高光和微纹理。
- 不改温室弹窗专用打开动效参数，避免重新引入就位透明度跳变和内容抖动。
- 控件风格集中落在 `GreenhouseModal.css`，减少业务组件里散落样式；业务组件只在必要处补类名和结构安全间距。

## 涉及文件

- `src/components/greenhouse-modal/GreenhouseModal.tsx`
- `src/components/greenhouse-modal/GreenhouseModal.css`
- `src/components/greenhouse-modal/GreenhouseModal.test.tsx`
- `src/components/TaskEditModal.tsx`
- `scripts/visual-qa/greenhouse-modal-qa.mjs`
- `docs/ai/GUARDRAILS.md`

## 原子步骤

1. 更新 `GreenhouseModal.test.tsx`：
   - 把“期待 4 张图片贴图”的断言改成“没有真实图片贴图层、没有贴图锚点、没有图片装饰节点”。
   - 增加源码级断言，确认 CSS 存在玻璃输入槽、小面板覆盖式细滑块、选择框右侧安全间距和无底色轨道规则。
   - 先运行 `npx vitest run src/components/greenhouse-modal/GreenhouseModal.test.tsx --reporter=verbose`，确认当前实现失败。

2. 修改 `GreenhouseModal.tsx`：
   - 删除 4 张贴图导入。
   - 删除 `GREENHOUSE_MODAL_ASSET_DECORS`。
   - 删除 `.greenhouse-modal__asset-layer` 图片渲染层。
   - 保留 `.greenhouse-modal__texture` 和轻量藤叶 CSS 装饰入口。

3. 修改 `GreenhouseModal.css` 外壳材质：
   - 删除 `.greenhouse-modal__asset-layer` / `.greenhouse-modal__asset-decor*` 规则。
   - 去除顶部/底部粗椭圆叶影，改为细光线、边缘折射和微颗粒。
   - 强化 `.greenhouse-modal__shell`、标题区、内容区、底部固定操作区的半透明玻璃质感。
   - 保持最终状态仍能轻微透出后方任务管理界面。

4. 修改 `GreenhouseModal.css` 控件与小面板：
   - 输入框、选择框、日期/时间框、数字输入框、编辑器改成浅色玻璃输入槽。
   - 选择框清除按钮和下拉按钮使用固定右侧间距，避免悬浮时重合。
   - 浮在弹窗上方的小面板改成温室玻璃样式，选项悬浮态不使用纯白。
   - 下拉列表、日期时间列表等滚动区域使用无底色、不占横向宽度、只有滑块的覆盖式细滑块。

5. 必要时微调 `TaskEditModal.tsx`：
   - 为颜色选择框补充可定位类名，便于视觉检查和样式约束。
   - 不改变表单字段、保存逻辑和现有默认值。

6. 修改 `scripts/visual-qa/greenhouse-modal-qa.mjs`：
   - 不再要求图片贴图层、图片数量、图片锚点、图片可见面积。
   - 新增真实图片贴图为 0 的检查。
   - 新增输入/选择框透明度、浮在弹窗上方小面板滚动条、颜色选项按钮不重叠的检查。
   - 保留外壳透明度、后方界面轻微可辨、打开动效稳定、小面板不被裁切等既有检查。

7. 回填 `docs/ai/GUARDRAILS.md`：
   - 记录本轮约束：用户已明确要求先去除弹窗真实图片贴图，不能继续用图片装饰掩盖控件材质问题。
   - 记录后续检查：真实图片贴图数量为 0，控件和小面板材质必须单独验收。

## 测试 / 验证命令

1. `npx vitest run src/components/greenhouse-modal/GreenhouseModal.test.tsx --reporter=verbose`
2. `npx vitest run src/components/greenhouse-modal/GreenhouseModal.test.tsx src/components/TaskEditModal.projectMode.test.tsx src/components/TaskInfoModal.test.tsx src/components/ProgressTaskInfoModal.test.tsx src/components/RecycleBinModal.commands.test.tsx --reporter=verbose`
3. `npx vitest run src/pages/TaskManager.lazyModals.test.tsx --reporter=verbose`
4. `npx tsc --noEmit --project tsconfig.app.json`
5. `npm run lint`
6. `$env:LM_RENDERER_ONLY='1'; npx vite --host 127.0.0.1 --port 5180 --strictPort`
7. `node scripts/visual-qa/greenhouse-modal-qa.mjs --base-url http://127.0.0.1:5180`
8. `npm run test`
9. 最后运行 `npm.cmd run dev`

## 提交切片

- 单个提交：`fix: 返修温室弹窗控件玻璃质感`
  - 移除弹窗真实图片贴图。
  - 统一控件和浮在弹窗上方小面板的温室玻璃样式。
  - 更新视觉检查与防复犯台账。

## 验收清单

- [ ] 弹窗中没有真实图片贴图节点。
- [ ] 顶部和底部不再出现粗糙椭圆光斑。
- [ ] 弹窗停稳后仍能轻微透出后方任务管理界面。
- [ ] 标题区、内容区、底部固定操作区都有玻璃材质差异，不是纯色条。
- [ ] 输入框、选择框、日期时间框、数字输入框、编辑器不再是纯白底。
- [ ] 选择框清除按钮和下拉按钮在悬浮态不重合。
- [ ] 颜色下拉等小面板滚动条无底色轨道、不占横向区域、只有滑块。
- [ ] 下拉列表、日期面板、确认气泡、提示气泡仍浮在弹窗上方且不被裁切。
- [ ] 打开动效不回退到默认放大效果，停稳时无透明度跳变和内容抖动。
