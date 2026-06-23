# 温室弹窗贴图重设计实施计划

> **For Codex:** REQUIRED SUB-SKILL: Use `executing-plans` to implement this plan task-by-task.
> 中文说明：后续执行本计划时，需要按步骤逐项落地，不允许跳过验证直接改完提交。

**Goal:** 重新设计任务相关温室大弹窗的真实贴图内容和摆放方式，让贴图像从玻璃弹窗边缘自然生长出来，而不是把页面级装饰硬贴到表单内容上。

**Architecture:** 继续复用 `GreenhouseModal`（统一温室弹窗外壳），只替换和重排它内部的图片装饰层。图片来源优先使用已经迁移到运行时的任务管理温室素材，不新增数据行为，不扩大到用户选项、健康、睡眠、饮食等其它弹窗。

**Tech Stack:** React 19、TypeScript 5.9、Ant Design 6、CSS、Vitest、Playwright 截图检查脚本。

---

## 1. 当前问题与根因

### 1.1 已观察到的问题

- 当前左上卷藤贴近标题文字，像从文字区垂下来，不像弹窗框架上的植物。
- 当前右侧长藤只露出一列叶子，和玻璃边界缺少明确连接关系。
- 当前右下吊盆悬在表单输入区和底部按钮附近，形态过高，像临时挂件。
- 视觉检查目前只证明“有三张图、能加载、面积够、在内容之上”，不能证明贴图内容、锚点和安全区合适。

### 1.2 根因

- 现有三张图分别来自不同场景，形态没有组成统一的弹窗边缘装饰系统。
- 图片没有语义化锚点，检查脚本无法判断“右上、右侧、底边、右下”是否各自落在合适位置。
- 只检查图片数量和可见面积，漏掉了标题、输入框、按钮和错误提示的遮挡风险。

## 2. 目标与非目标

### 2.1 目标

- 把贴图系统改为四个边缘锚点：
  - 右上挂叶：从标题栏外沿轻轻垂入，不压标题文字和右侧图标按钮。
  - 右侧细藤：贴着玻璃右边框生长，只在边缘露出，不进入表单主输入区。
  - 底边叶丛：从底部左侧玻璃边缘露出，增加真实温室植物感。
  - 右下低盆栽：替代当前吊盆，缩小高度并贴近右侧边缘，避免悬在输入区。
- 给每张贴图增加中文可理解的锚点语义，方便测试和后续维护。
- 增强视觉检查脚本，覆盖贴图位置、安全区和旧素材回退。
- 回填防复犯台账，记录“贴图存在但内容、形态、位置不匹配”的问题。

### 2.2 非目标

- 不修改任务保存、删除、恢复、进度补录等业务行为。
- 不改温室弹窗已修复的半透明透景和就位稳定动效。
- 不把整张任务管理背景图塞进弹窗。
- 不把弹窗退回纯 CSS 叶影，真实图片贴图仍必须存在。
- 不扩大到用户选项、健康、睡眠、饮食等其它大弹窗。

## 3. 架构取舍

### 3.1 采用方案：弹窗专用边缘贴图系统

- 在 `GreenhouseModal.tsx` 中把当前三张装饰图替换为四张任务管理温室素材：
  - `mq4ok10q-8ue51ig.png`：右上挂叶。
  - `mq4ok10q-lxa2a5n.png`：右侧细藤。
  - `mq4ok10q-4p7fht7.png`：底边叶丛。
  - `mq4ok10q-zg034dt.png`：右下低盆栽。
- 为每张图片增加 `data-greenhouse-modal-decor-anchor`，值分别表示右上、右侧、底左、右下锚点。
- 在 CSS 中按弹窗类型微调右下盆栽位置，表单和回收站优先避开底部固定操作区，详情弹窗允许更贴近右下边缘。

优点：

- 贴图内容更接近温室植物边缘装饰，不再像页面装饰残片。
- 保留真实图片素材，符合高拟真温室场景要求。
- 锚点可被脚本检查，后续不容易退回“只看数量”的弱验收。
- 对业务组件侵入小，仍由全局温室外壳统一维护。

### 3.2 不采用方案

- 继续微调旧三图：会保留旧吊盆、标题压藤和右侧无锚点的问题。
- 使用整张大背景图：会增加体积和遮挡风险，也会把弹窗变成背景裁切图。
- 只用 CSS 颗粒和叶影替代图片：不能满足真实贴图素材存在感。
- 每个弹窗单独写一套贴图：短期可控，但后续维护成本高，容易产生不一致。

## 4. 涉及文件

- 新增：`docs/plans/2026-06-23-greenhouse-modal-decor-redesign-plan.md`
- 修改：`src/components/greenhouse-modal/GreenhouseModal.tsx`
- 修改：`src/components/greenhouse-modal/GreenhouseModal.css`
- 修改：`src/components/greenhouse-modal/GreenhouseModal.test.tsx`
- 修改：`scripts/visual-qa/greenhouse-modal-qa.mjs`
- 修改：`docs/ai/GUARDRAILS.md`

## 5. 原子实施步骤

### 步骤 1：更新组件测试，先锁定新贴图合同

**文件：**

- 修改：`src/components/greenhouse-modal/GreenhouseModal.test.tsx`

**动作：**

1. 把当前“3 张贴图”的断言改为“4 张贴图”。
2. 断言贴图来源包含 `mq4ok10q-8ue51ig.png`、`mq4ok10q-lxa2a5n.png`、`mq4ok10q-4p7fht7.png`、`mq4ok10q-zg034dt.png`。
3. 断言不再包含 `vine-curl-small.png` 和 `mq4ok10q-mudwp3s.png`。
4. 断言每张图片都有 `data-greenhouse-modal-decor-anchor`。

**验证命令：**

```bash
npx vitest run src/components/greenhouse-modal/GreenhouseModal.test.tsx --reporter=verbose
```

**预期：**

- 修改测试后、实现前应失败。
- 实现后应通过。

### 步骤 2：替换 `GreenhouseModal` 贴图配置

**文件：**

- 修改：`src/components/greenhouse-modal/GreenhouseModal.tsx`

**动作：**

1. 删除旧的左上卷藤、右侧长藤、右下吊盆导入。
2. 导入四张新候选图片。
3. 将 `GREENHOUSE_MODAL_ASSET_DECORS` 改为四项，并给每项增加 `anchor`。
4. 渲染图片时写入 `data-greenhouse-modal-decor-anchor`。

**验证命令：**

```bash
npx vitest run src/components/greenhouse-modal/GreenhouseModal.test.tsx --reporter=verbose
```

**预期：**

- 贴图来源和锚点测试通过。

### 步骤 3：重排贴图样式和安全区

**文件：**

- 修改：`src/components/greenhouse-modal/GreenhouseModal.css`

**动作：**

1. 删除或停用旧的 `top-vine`、`side-vine`、`corner-plant` 定位。
2. 新增四个定位类：
   - `greenhouse-modal__asset-decor--top-trailing`
   - `greenhouse-modal__asset-decor--right-vine`
   - `greenhouse-modal__asset-decor--bottom-leaves`
   - `greenhouse-modal__asset-decor--corner-bloom`
3. 让右上挂叶靠近标题栏外沿，但不压标题和右侧按钮。
4. 让右侧细藤贴边，主要出现在右边框内外 30px 左右范围。
5. 让底边叶丛贴底左，更多露在空白边缘和底部玻璃区。
6. 让右下低盆栽缩小并贴近右边缘；在表单和回收站里向上收一点，避开底部按钮。
7. 保持 `pointer-events: none`，不能抢点击。

**验证命令：**

```bash
npx vitest run src/components/greenhouse-modal/GreenhouseModal.test.tsx --reporter=verbose
```

**预期：**

- 组件测试继续通过。

### 步骤 4：增强视觉检查脚本

**文件：**

- 修改：`scripts/visual-qa/greenhouse-modal-qa.mjs`

**动作：**

1. 在贴图采集结果里保留每张图的锚点。
2. 增加锚点集合检查，要求右上、右侧、底左、右下四类都存在。
3. 增加旧素材回退检查，发现旧吊盆或旧卷藤直接失败。
4. 增加贴图位置检查：
   - 右上挂叶必须在弹窗右半区和标题栏附近。
   - 右侧细藤必须贴近弹窗右边缘。
   - 底边叶丛必须贴近弹窗底部左侧。
   - 右下低盆栽必须贴近右边缘，且不能大面积进入输入框和按钮区。
5. 增加内容安全区检查，统计贴图与标题文字、图标按钮、输入框、底部按钮、错误提示的相交面积，超过小阈值则失败。
6. 保留已有半透明透景、打开稳定性、覆盖式细滑块和浮在弹窗上方小面板检查。

**验证命令：**

```bash
node scripts/visual-qa/greenhouse-modal-qa.mjs --base-url http://127.0.0.1:5180
```

**预期：**

- 脚本仍生成 `artifacts/visual-qa/greenhouse-modal/metadata.json` 和截图。
- 新增检查能证明贴图位置和安全区合理，而不是只证明数量存在。

### 步骤 5：回填防复犯台账

**文件：**

- 修改：`docs/ai/GUARDRAILS.md`

**动作：**

1. 在温室弹窗防复犯记录附近新增一条：
   - 错误现象：贴图存在但内容、形态、位置和弹窗不匹配。
   - 错误方向：只检查图片数量、加载状态、面积和显示层级。
   - 正确做法：检查贴图语义、边缘锚点、内容安全区和旧素材回退。
   - 触发条件：调整 `GreenhouseModal` 图片装饰、任务温室弹窗截图检查或推广到其它大弹窗。
   - 防复犯检查项：真实截图中贴图必须像从玻璃边缘生长出来，不压标题、输入框、底部按钮和错误提示。

**验证命令：**

```bash
rg -n "贴图存在但内容|边缘锚点|内容安全区" docs/ai/GUARDRAILS.md
```

**预期：**

- 能搜索到新增台账。

## 6. 验证命令

### 定向测试

```bash
npx vitest run src/components/greenhouse-modal/GreenhouseModal.test.tsx src/components/TaskEditModal.projectMode.test.tsx src/components/TaskInfoModal.test.tsx src/components/ProgressTaskInfoModal.test.tsx src/components/RecycleBinModal.commands.test.tsx --reporter=verbose
```

```bash
npx vitest run src/pages/TaskManager.lazyModals.test.tsx --reporter=verbose
```

### 静态检查

```bash
npx tsc --noEmit --project tsconfig.app.json
```

```bash
npm run lint
```

### 视觉检查

```bash
$env:LM_RENDERER_ONLY='1'; npx vite --host 127.0.0.1 --port 5180 --strictPort
```

```bash
node scripts/visual-qa/greenhouse-modal-qa.mjs --base-url http://127.0.0.1:5180
```

人工重点查看：

- `artifacts/visual-qa/greenhouse-modal/task-form-create-1920x1080.png`
- `artifacts/visual-qa/greenhouse-modal/task-detail-1920x1080.png`
- `artifacts/visual-qa/greenhouse-modal/recycle-bin-1920x1080.png`
- `artifacts/visual-qa/greenhouse-modal/recycle-readonly-detail-1920x1080.png`

### 全量与最终启动

```bash
npm run test
```

```bash
npm.cmd run dev
```

最终启动验证成功后，停止临时开发进程。

## 7. 提交切片

### 提交 1：贴图重设计实现

建议提交信息：

```text
fix: 重设计温室弹窗边缘贴图

- 替换任务温室弹窗旧贴图为右上挂叶、右侧细藤、底边叶丛和右下低盆栽
- 调整贴图位置，避开标题、输入框、按钮和错误提示
- 增强视觉检查脚本，验证贴图锚点、安全区和旧素材回退
- 回填防复犯台账，记录贴图内容和位置不能只验存在
```

## 8. 验收清单

- [ ] 任务新建/编辑弹窗不再出现标题上压藤条的问题。
- [ ] 任务详情弹窗右下不再出现高吊盆悬挂在内容区的问题。
- [ ] 回收站弹窗和只读详情弹窗里的贴图不遮挡查看、恢复、删除、关闭等操作。
- [ ] 贴图能看出右上、右侧、底边和右下四个边缘锚点。
- [ ] 贴图仍是真实图片素材，不是纯 CSS 近似。
- [ ] 弹窗停稳后仍保持后方主界面轻微可辨。
- [ ] 打开末尾没有透明度跳变和内容抖动。
- [ ] 覆盖式细滑块仍不占内容宽高，无底色轨道。
- [ ] 下拉菜单、日期选择面板、确认气泡和提示气泡仍浮在弹窗上方，不被裁切。
- [ ] 定向测试、类型检查、代码规范、视觉检查、全量测试和最终启动验证通过。
