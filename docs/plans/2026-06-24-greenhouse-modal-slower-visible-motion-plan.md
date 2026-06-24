# 温室弹窗慢速可见动效实施计划

> **For Codex:** REQUIRED SUB-SKILL: Use executing-plans to implement this plan task-by-task.

**Goal:** 让已接入 `GreenhouseModal` 的任务相关大弹窗在打开、关闭和细节反馈时拥有更慢、更容易被肉眼感知的温室水汽动效，同时保持停稳后的半透明透景、无跳变、无抖动和表单可读性。

**Architecture:** 继续沿用现有 `GreenhouseModal` 统一外壳和温室专用动效名，只调整样式层的时间、曲线和水汽细节，不新增业务属性、不改变任务表单、详情、回收站的数据逻辑。动效只作用于弹窗整体透明度/轻微缩放、雾膜层、凝露层和玻璃高光层，不动画布局尺寸、内层输入槽最终底色或浮在弹窗上方的小面板定位。

**Tech Stack:** React 19、TypeScript、Ant Design 6、CSS 动画、Vitest、Playwright 视觉检查脚本。

---

## 目标

- 打开过程从当前过快的短促弹出，调整为约 300ms 的轻微缩放和淡入，能看见玻璃壳与水汽层逐步就位。
- 关闭过程从当前过快消失，调整为约 240ms 的轻微回收和淡出，能看见雾膜回拢但不拖泥带水。
- 进入和退出时增加水汽细节：打开时边缘雾膜轻散、凝露微亮、玻璃高光轻扫；关闭时雾膜轻微回拢并淡出。
- 保持最终停稳状态不变：后方任务管理主界面仍轻微可辨，输入框、选择框、日期时间框和编辑器仍清晰可读。
- 保持已修复问题不回退：就位瞬间不透明度不跳变，文字/按钮/表单不抖动，浮在弹窗上方的小面板不闪烁、不抖动、不被裁切。
- 系统开启减少动态效果时，仍停止明显动画，只保留静态玻璃材质。

## 架构取舍

- 采用 CSS 动效微调，不引入新的动效库。原因是当前稳定问题集中在弹窗外壳动效参数和水汽层细节，新增库会扩大风险，并可能重新引入定位抖动。
- 不修改 `GreenhouseModal` 对外属性。原因是这轮是统一皮肤行为修正，调用方不应承担额外配置。
- 不重新生成或替换水汽贴图。原因是用户已经认可现有雾膜水雾质感，本轮只增强可见动效。
- 不给浮在弹窗上方的小面板增加缩放、位移或模糊展开。原因是前面已经确认这类动效会造成下拉列表闪烁和抖动。
- 不动画表单分区和输入槽的最终背景强度。原因是最终态玻璃透景和文字可读性已经验证通过，动效只应叠加在外壳和水汽层。

## 涉及文件

- 修改：`docs/plans/2026-06-24-greenhouse-modal-slower-visible-motion-plan.md`
- 修改：`src/components/greenhouse-modal/GreenhouseModal.css`
- 修改：`src/components/greenhouse-modal/GreenhouseModal.tsx`
- 修改：`src/components/greenhouse-modal/GreenhouseModal.test.tsx`
- 修改：`scripts/visual-qa/greenhouse-modal-qa.mjs`
- 修改：`docs/ai/GUARDRAILS.md`

本次需要与上一轮未提交改动一起提交的文件：

- 强制加入：`docs/plans/2026-06-24-greenhouse-modal-realistic-condensation-material-plan.md`
- 新增：`scripts/assets/generate-greenhouse-condensation-textures.mjs`
- 新增：`src/assets/greenhouse-modal/README.md`
- 新增：`src/assets/greenhouse-modal/condensation-mist.png`
- 新增：`src/assets/greenhouse-modal/condensation-droplets.png`
- 新增：`src/assets/greenhouse-modal/condensation-streaks.png`

## 原子步骤

1. 自检计划文档
   - 检查本计划包含目标、架构取舍、涉及文件、原子步骤、测试/验证命令、提交切片和验收清单。
   - 检查文档内没有占位语句或未定内容。

2. 写先失败的动效合同测试
   - 修改 `src/components/greenhouse-modal/GreenhouseModal.test.tsx`。
   - 新增断言：打开动效的 `transform` 和 `opacity` 时间不短于 280ms。
   - 新增断言：关闭动效的 `transform` 和 `opacity` 时间不短于 220ms。
   - 新增断言：打开雾膜动画不再是 180ms，且进入雾膜、凝露和玻璃高光层都存在进入细节。
   - 新增断言：关闭雾膜、凝露和玻璃高光层存在可见退出细节。
   - 保留断言：仍使用 `greenhouse-modal-motion`，不回退默认放大动效；减少动态效果时动画被禁用。

3. 运行单个测试确认红灯
   - 命令：`npx vitest run src/components/greenhouse-modal/GreenhouseModal.test.tsx --reporter=verbose`
   - 预期：新增动效时间或细节断言失败，失败原因指向当前 180ms/140ms 和缺失的退出水汽细节。

4. 调整弹窗本体开合动效
   - 修改 `src/components/greenhouse-modal/GreenhouseModal.css`。
   - 打开初始缩放从当前 `scale(0.985)` 调整到约 `scale(0.976)`，透明度从当前 `0.88` 调整为更柔和的约 `0.8`。
   - 打开完成时间调整为约 `300ms`，曲线保持温和，最终态继续保留 `translateZ(0) scale(1)`。
   - 关闭完成时间调整为约 `240ms`，结束缩放控制在约 `scale(0.982)`，避免明显坍缩。

5. 调整水汽和高光进入细节
   - 扩展 `greenhouse-modal-open-mist` 为约 `340ms`，让雾膜从边缘轻散到稳定状态。
   - 新增或扩展凝露进入动画：水滴/流痕层从略亮、略大、略偏移的状态回到稳定。
   - 新增或扩展玻璃高光进入动画：高光层轻扫一次后回到现有慢速漂移。
   - 不改变最终水汽纹理资产、不恢复真实图片装饰。

6. 增加关闭水汽细节
   - 在关闭动效状态下，让雾膜层轻微回拢并淡出。
   - 在关闭动效状态下，让凝露层轻微变亮后淡出，制造玻璃回收时的水汽层次。
   - 在关闭动效状态下，让玻璃高光层轻微滑动并减弱。
   - 不给内容区、底部操作区、表单输入槽增加位移。

7. 增加可控关闭阶段
   - 修改 `src/components/greenhouse-modal/GreenhouseModal.tsx`。
   - 点击标题栏关闭按钮、遮罩关闭或键盘关闭时，先让弹窗保持打开约 240ms 并添加关闭中样式类，再调用父级 `onClose`。
   - 若父级从外部把 `open` 改为 `false`，仍让内部可见状态保留到关闭阶段结束，避免瞬间卸载。
   - 若关闭阶段内父级重新打开弹窗，立即取消关闭计时并恢复打开状态。
   - 减少动态效果开启时，跳过可控延迟，直接关闭。

8. 运行单个测试确认绿灯
   - 命令：`npx vitest run src/components/greenhouse-modal/GreenhouseModal.test.tsx --reporter=verbose`
   - 预期：`GreenhouseModal` 相关测试全部通过。

9. 更新视觉检查脚本
   - 修改 `scripts/visual-qa/greenhouse-modal-qa.mjs`。
   - 在动作采样汇总中记录活跃开合样本的持续时间和缩放范围。
   - 新增断言：打开过程至少捕获约 240ms 以上的活跃温室动效样本，避免退回“一闪而过”。
   - 新增断言：动效期间缩放幅度应可见但克制，停稳后中心漂移、宽高漂移和透明度回跳仍在现有阈值内。
   - 保留现有检查：后方主界面轻微可辨、三层水汽贴图存在、无机械点阵、小面板稳定、细滑块无底色轨道、水纹自动消散。

10. 回填防复犯台账
   - 修改 `docs/ai/GUARDRAILS.md`。
   - 增加记录：放慢温室弹窗动效时，不能只改持续时间，也要保证打开/关闭过程中水汽层可见；不能重新引入就位跳变、内部抖动、下拉列表闪烁或表单可读性下降。

11. 运行定向回归
    - 命令：`npx vitest run src/components/greenhouse-modal/GreenhouseModal.test.tsx src/components/TaskEditModal.projectMode.test.tsx src/components/TaskInfoModal.test.tsx src/components/ProgressTaskInfoModal.test.tsx src/components/RecycleBinModal.commands.test.tsx --reporter=verbose`
    - 命令：`npx vitest run src/pages/TaskManager.lazyModals.test.tsx --reporter=verbose`
    - 预期：全部通过。

12. 运行静态检查
    - 命令：`npx tsc --noEmit --project tsconfig.app.json`
    - 命令：`npm run lint`
    - 预期：全部通过，无新增错误。

13. 运行视觉检查
    - 命令：`$env:LM_RENDERER_ONLY='1'; npx vite --host 127.0.0.1 --port 5180 --strictPort`
    - 命令：`node scripts/visual-qa/greenhouse-modal-qa.mjs --base-url http://127.0.0.1:5180`
    - 预期：脚本通过，截图和 `metadata.json` 显示打开动效有足够活跃样本、停稳后仍稳定。

14. 运行全量测试和最终启动验证
    - 命令：`npm run test`
    - 最后命令：`npm.cmd run dev`
    - 预期：全量测试通过；最终启动验证成功后停止进程。

15. 整理提交
    - 检查 `git status --short`，确认只包含本轮和上一轮温室弹窗相关文件。
    - 使用 `git add -f` 加入被忽略的计划文档。
    - 使用普通 `git add` 加入源码、测试、脚本、资产、台账。
    - 提交信息标题：`fix: 放慢温室弹窗可见动效`
    - 提交正文使用中文无序列表说明材质资产、慢动效、测试与视觉验证结果。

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

- 一个完整提交：`fix: 放慢温室弹窗可见动效`
- 提交正文：
  - 说明上一轮真实水汽纹理资产和生成脚本已纳入提交。
  - 说明本轮放慢弹窗打开/关闭并增加水汽层开合细节。
  - 说明更新测试、视觉检查和防复犯台账。
  - 说明已执行的验证命令和最终启动结果。

## 验收清单

- 弹窗打开过程比之前更慢、更容易看见，但不拖沓。
- 弹窗关闭过程有可见雾膜回拢和淡出，不是瞬间消失。
- 打开就位瞬间不出现透明度跳变或内部元素抖动。
- 弹窗停稳后仍能轻微透出后方任务管理主界面。
- 雾膜、水滴、流痕和玻璃高光在动效中更有存在感，但不遮挡输入框、按钮和错误提示。
- 输入框、选择框、日期时间框、编辑器、任务状态、四象限、场景、颜色选择仍不退回纯白底。
- 浮在弹窗上方的小面板不增加缩放、位移或模糊展开，不闪烁、不抖动、不被裁切。
- 覆盖式细滑块仍无底色轨道、不占内容宽高。
- 点击水纹仍会自动消散，不残留在控件背景里。
- 系统减少动态效果时，明显动效停止，只保留静态玻璃质感。
