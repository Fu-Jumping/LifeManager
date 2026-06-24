# 温室弹窗水汽动效实施计划

## 目标与范围

- 目标：为已接入 `GreenhouseModal` 的任务相关大弹窗增加“安静真实”的温室玻璃动效，包括持续轻雾膜、开合雾面轻散、控件聚焦 / 点击 / 选中水纹反馈、删除操作暖红 / 琥珀警示反馈。
- 范围：只覆盖任务新建 / 编辑、普通任务详情、进度任务详情、回收站及其已接入的浮在弹窗上方的小面板。
- 不扩大范围：不处理用户选项、健康、睡眠、饮食、日期配置、进度条目内补录 / 编辑小弹窗。
- 必须保持：半透明透出后方任务管理主界面、就位无透明度跳变、无内容抖动、覆盖式细滑块无底色且不占宽、浮在弹窗上方的小面板不被裁切。

## 架构取舍

- 采用项目内生成材质，不引入外部动效依赖或真实图片贴图；用样式层、细颗粒、径向雾膜、斜向高光、水纹遮罩表达真实玻璃水汽质感。
- 保留当前 `greenhouse-modal-motion` 开合动效核心参数，不重写弹窗打开缩放逻辑；新增动效只作为玻璃材质点缀，不改变弹窗尺寸、边距、布局和最终变换状态。
- 控件反馈走统一样式层：表单控件内部保留可读浅色玻璃输入槽，点击 / 选中 / 聚焦时显示短促水纹；聚焦水纹允许弱扩到当前表单分区边缘。
- 删除类操作使用暖红 / 琥珀反馈；保存、取消和普通标题栏按钮保持温室绿色轻反馈，避免危险操作与普通操作视觉混淆。
- 系统开启减少动态效果时，停止雾面移动、水纹扩散和掠光，只保留静态玻璃、纹理和聚焦光边。

## 涉及文件与职责

- `docs/plans/2026-06-24-greenhouse-modal-animation-refine-plan.md`：记录本轮详细实施步骤、验证命令和验收清单。
- `src/components/greenhouse-modal/GreenhouseModal.tsx`：增加语义化材质层，保持无真实图片贴图。
- `src/components/greenhouse-modal/GreenhouseModal.css`：实现雾膜、高光、水纹、控件反馈、危险反馈、小面板轻开合和减少动态效果降级。
- `src/components/greenhouse-modal/GreenhouseModal.test.tsx`：增加结构和样式合同断言，防止材质层、动效降级、无图片贴图和控件水纹回退。
- `scripts/visual-qa/greenhouse-modal-qa.mjs`：增加停稳态材质层、轻雾、水纹承载层和减少动态效果检查，保留已有透景、抖动、小面板、细滑块检查。
- `docs/ai/GUARDRAILS.md`：回填新增动效防复犯规则，防止后续动效破坏可读性和稳定态。

## 原子步骤

1. 写入本计划文档，并自检是否包含目标、取舍、涉及文件、步骤、验证命令、提交切片和验收清单。
2. 修改 `GreenhouseModal.test.tsx`，先增加失败断言：弹窗外壳存在雾膜层、细高光层、水纹承载层；真实图片贴图仍为 0；样式文件包含雾膜、水纹、开合点缀、减少动态效果降级和危险操作暖红反馈。
3. 运行 `npx vitest run src/components/greenhouse-modal/GreenhouseModal.test.tsx --reporter=verbose`，确认新增断言因实现缺失而失败。
4. 修改 `GreenhouseModal.tsx`，在外壳内增加 `greenhouse-modal__mist-layer`、`greenhouse-modal__specular-layer`、`greenhouse-modal__ripple-surface` 三个无障碍隐藏层；不新增 `img`，不恢复旧贴图层。
5. 修改 `GreenhouseModal.css`，增加持续轻雾膜、斜向玻璃高光、开合雾面轻散；保持主弹窗开合缩放和透明度参数不变。
6. 修改控件样式：输入框、选择框、日期时间框、数字输入框、编辑器容器点击 / 聚焦 / 选中时出现水纹或扩散光晕；表单分区在内部控件聚焦时有很弱边缘回声。
7. 修改标题栏、底部操作区和回收站卡片按钮：普通操作使用淡绿光效，危险操作使用暖红 / 琥珀光效，避免过强闪烁。
8. 修改浮在弹窗上方的小面板样式：只增加轻开合、边缘高光和静态雾膜，不给长列表增加持续水纹；保留无底色覆盖式细滑块。
9. 增加减少动态效果样式：停掉所有新增雾面、水纹、掠光动画，保留静态玻璃质感和聚焦光边。
10. 修改 `greenhouse-modal-qa.mjs`：采集新材质层存在性、材质层不抢点击、停稳态存在雾膜 / 水纹承载层、减少动态效果合同；保留后方透景和打开过程稳定性检查。
11. 回填 `GUARDRAILS.md`：记录新增动效不能破坏半透明透景、就位稳定、输入可读、覆盖式细滑块和小面板显示层级。
12. 跑定向测试、类型检查、代码检查、视觉验证、全量测试和最终启动验证。
13. 检查 `git status --short`，确认只包含本轮相关文件。
14. 按提交格式创建一个完整提交：`feat: 增强温室弹窗水汽动效`。

## 测试与验证命令

```powershell
npx vitest run src/components/greenhouse-modal/GreenhouseModal.test.tsx --reporter=verbose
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

- 单提交：`feat: 增强温室弹窗水汽动效`
- 正文使用中文无序列表，包含计划文档、材质动效、控件反馈、视觉检查、验证结果。

## 验收清单

- 弹窗停稳后仍能轻微透出后方任务管理主界面。
- 打开就位瞬间不出现透明度跳变或内部元素抖动。
- 雾膜、高光、水纹能增强玻璃质感，但不抢表单内容。
- 输入框、选择框、日期时间框、编辑器文字仍清晰可读。
- 删除反馈明显但克制，保存和取消不产生过强动效。
- 浮在弹窗上方的小面板不被裁切，滚动条仍是无底色覆盖式细滑块。
- 系统减少动态效果时，动效自动降级为静态玻璃质感。
- 真实图片贴图仍为 0，不用贴图掩盖控件材质问题。

## 自检

- 无 `TBD`、`TODO` 或“以后补”占位。
- 文件路径均为仓库内真实目标路径。
- 验证命令与 `docs/ai/TESTING.md` 的任务大弹窗温室皮肤推荐命令一致，并补充最终 `npm.cmd run dev`。
- 本计划优先采用复用现有结构的长期可维护方案，不引入新依赖或外部素材。
