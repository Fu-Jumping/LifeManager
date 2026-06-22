# 任务管理看板 / 四象限拖拽系统重构计划

## 目标与范围

- 修复看板和四象限任务卡拖拽预览跳到鼠标右下方、拖出原列 / 原象限后被裁切、四象限完成按钮左侧出现 7px 竖条的问题。
- 统一看板和四象限任务卡的 DOM 合同：主内容区负责查看与拖拽，操作按钮区只负责完成、编辑、删除，不参与 drag handle。
- 本轮只改任务管理看板 / 四象限 DnD 卡片系统、样式、组件测试、视觉 QA 和防复犯文档；不改列表、日历、甘特、进度、数据统计或任务持久化语义。

## 架构取舍

- 采用小范围共享组件重构，不继续给四象限单点补丁，也不重写整个任务管理页。
- 继续使用现有 `@hello-pangea/dnd`，不引入新拖拽库。
- 看板和四象限共用 `TaskManagerDraggableTaskCard`：
  - root 是任务卡视觉容器，保留陶土材质。
  - 主内容区是 `div role="button" tabIndex=0`，接收 `dragHandleProps`，点击查看详情。
  - actions 是主内容区 sibling，完成 / 编辑 / 删除按钮阻止冒泡，不接收 drag handle。
- `Droppable` 使用 `renderClone` + `getContainerForClone={() => document.body}`，让真正跟随鼠标的拖拽预览脱离带 `transform / backdrop-filter / overflow / mask-image / contain` 的场景容器。
- `Droppable ignoreContainerClipping` 用于跨列 / 跨象限拖拽命中，避免原滚动容器裁切影响拖拽判定。
- 移除 7px `.task-manager-quadrant__task-view` 可见控件；查看详情由主内容区点击触发。

## 涉及文件

- 新增 `src/pages/task-manager/components/TaskManagerDraggableTaskCard.tsx`
- 修改 `src/pages/task-manager/components/TaskManagerKanbanView.tsx`
- 修改 `src/pages/task-manager/components/TaskManagerQuadrantView.tsx`
- 修改 `src/pages/task-manager/components/TaskManagerTaskCard.tsx`
- 修改 `src/pages/task-manager/TaskManagerScene.css`
- 修改 `src/pages/task-manager/__tests__/TaskManagerScene.test.tsx`
- 修改 `src/pages/TaskManager.recurringRuleCard.test.tsx`（如共享卡片影响重复规则合同）
- 修改 `scripts/visual-qa/figma-greenhouse-parity.mjs`
- 修改 `docs/ai/GUARDRAILS.md`

## 原子步骤

1. 追加本计划文档，确认无占位词、无不存在路径、无模糊验证命令。
2. 更新 `docs/ai/GUARDRAILS.md`，记录本轮 DnD 根因和防复犯门禁。
3. 在 `TaskManagerScene.test.tsx` 先写失败测试，锁定看板和四象限共享拖拽卡片结构。
4. 验证失败测试确实因旧实现缺少共享卡片、看板 handle 包含按钮、四象限 7px 查看按钮仍存在而失败。
5. 新增 `TaskManagerDraggableTaskCard`，抽出看板 / 四象限共用任务卡结构。
6. 将看板 Draggable 正常渲染改为共享卡片，drag handle 下沉到主内容区。
7. 给看板 Droppable 添加 `renderClone`、`getContainerForClone` 和 `ignoreContainerClipping`。
8. 将四象限手写任务卡替换为共享卡片，删除 `.task-manager-quadrant__task-view` 渲染。
9. 给四象限 Droppable 添加 `renderClone`、`getContainerForClone` 和 `ignoreContainerClipping`。
10. 调整 CSS：共享卡片保留陶土材质，拖拽态高层级、无 containment，clone 不继承裁切链路。
11. 删除或废弃 `.task-manager-quadrant__task-view` 的 7px 可见样式。
12. 更新视觉 QA：检查看板 / 四象限共享卡片结构、handle 非按钮且不含按钮、actions 不在 handle 内、无 7px 查看竖条、存在 body clone 容器合同。
13. 跑定向组件测试并修复回归。
14. 启动 renderer-only Vite，用 Playwright 做真实拖拽验证：四象限 q1 -> q2、看板 todo -> in_review。
15. 跑任务管理视觉 QA。
16. 跑完整验证：`npm run lint`、`npm run test`、`npm run build`。
17. 最后运行 `npm run dev` 作为最终启动验证。

## 测试与验证命令

```powershell
npx vitest run src/pages/task-manager/__tests__/TaskManagerScene.test.tsx src/pages/TaskManager.recurringRuleCard.test.tsx --reporter=verbose
$env:LM_RENDERER_ONLY='1'; npx vite --host 127.0.0.1 --port 5180 --strictPort
node scripts/visual-qa/figma-greenhouse-parity.mjs --base-url http://127.0.0.1:5180 --target task-manager --skip-exports
npm run lint
npm run test
npm run build
npm run dev
```

## 验收清单

- 看板和四象限任务卡都存在 `.task-manager-draggable-task-card` 共享结构。
- 看板和四象限 drag handle 都是非 `BUTTON` 的 `div role="button"`，且 handle 内不包含任何按钮。
- 完成、编辑、删除按钮都在 actions 区，不在 drag handle 内。
- 四象限不再渲染 `.task-manager-quadrant__task-view` 7px 竖条按钮。
- 看板和四象限 Droppable 都使用 `renderClone`、`getContainerForClone` 和 `ignoreContainerClipping`。
- 拖拽预览挂在 `document.body` 下，拖出原列 / 原象限后不被裁切。
- 开始拖动时卡片不再跳到鼠标右下方；拖拽过程中鼠标与卡片相对位置稳定。
- 释放到目标列 / 象限后仍按现有状态 / 象限写入语义更新。
- 视觉 QA 和完整验证通过，最后一次命令为 `npm run dev`。

## 提交切片

- `fix: 重构任务管理看板四象限拖拽卡片`
  - 统一看板和四象限共享拖拽任务卡
  - 使用 body portal clone 修复拖拽偏移与裁切
  - 移除四象限 7px 查看竖条控件

- `test: 加固任务管理拖拽视觉门禁`
  - 补充共享卡片、drag handle、actions 隔离和 clone 合同测试
  - 扩展任务管理视觉 QA 的 DnD 结构检查

- `docs: 回填任务管理拖拽防复犯台账`
  - 记录本轮根因、正确做法和后续强制检查项
