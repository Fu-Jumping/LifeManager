# 温室弹窗高度回缩返修计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 修复温室弹窗内容从高变低后外壳不回缩、留下空白的问题，同时保留已有的变高过渡、半透明玻璃、开合稳定和浮在弹窗上方的小面板稳定性。

**Architecture:** 当前弹窗外壳通过测量标题区、内容区和底部操作区高度来写入外壳高度。问题在于内容区被旧的外壳固定高度撑大后，单纯读取内容区自己的滚动高度会把空白也算进去，导致逆向操作时高度无法缩回。本轮改为读取内容区内部真实内容的边界，再结合内容区内边距计算所需高度，让“真实内容变小”能驱动外壳高度回缩。

**Tech Stack:** React 19、TypeScript、Ant Design 6、CSS 过渡、Vitest、Playwright 视觉检查脚本。

---

## 目标与范围

- 修复任务相关温室大弹窗中“内容新增一行后变高，逆向操作收回新增行后高度不缩回”的问题。
- 保持 `GreenhouseModal` 对外属性不变，不改任务日期配置、保存、删除、恢复等业务逻辑。
- 保留上轮已经验收的高度拉伸过渡，不让变高重新变成跳变。
- 不扩大到用户选项、健康、睡眠、饮食等未接入范围。

## 架构取舍

- 采用统一外壳层修复，而不是在每个业务弹窗里单独写高度状态。这样后续任务域补齐或其它大弹窗接入时，行为自然复用。
- 不移除固定外壳高度。固定高度仍然是实现平滑拉伸和回缩的基础，只调整测量口径。
- 测量内容区时优先看内容区内部元素的真实边界；如果内容区没有元素，再退回内容区自己的滚动高度。这样既能处理普通内容，也能避免旧高度把空白算成真实内容。
- 超出视口上限时仍保持内容区内部滚动，不改变覆盖式细滑块规则。

## 涉及文件

- `src/components/greenhouse-modal/GreenhouseModal.tsx`
  - 修改高度测量函数，新增内部真实内容高度计算。
  - 保持关闭阶段不重新测量，避免关闭动效被打断。
- `src/components/greenhouse-modal/GreenhouseModal.test.tsx`
  - 增加“内容从高变低时外壳高度变量会缩回”的回归测试。
  - 调整已有高度测试，使它不只覆盖变高。
- `scripts/visual-qa/greenhouse-modal-qa.mjs`
  - 扩展日期配置高度变化探针，从“单日 -> 项目”增加“项目 -> 单日”回缩采样。
  - 元数据记录变高、回缩、中间高度数量、最终高度是否接近初始高度。
- `docs/ai/GUARDRAILS.md`
  - 回填防复犯：高度变化验收不能只看变高，必须看逆向操作能缩回。
- `docs/ai/TESTING.md`
  - 补充任务大弹窗视觉检查元数据需记录高度回缩。
- `docs/plans/2026-06-24-greenhouse-modal-height-shrink-repair-plan.md`
  - 本计划文档。

## 原子步骤

- [ ] **Step 1: 写失败测试**
  - 在 `GreenhouseModal.test.tsx` 中新增用例：先渲染一个高内容块，模拟标题区 68px、底部区 64px、内容真实高度 320px；再改成低内容块，模拟内容区仍被旧高度撑大但内部真实内容只有 120px；断言 `--greenhouse-modal-measured-height` 从 `452px` 回到 `252px`。
  - 预期修复前失败，因为旧实现使用内容区自己的滚动高度，容易停留在大高度。

- [ ] **Step 2: 定向运行失败测试**
  - 运行：
    ```powershell
    npx vitest run src/components/greenhouse-modal/GreenhouseModal.test.tsx --reporter=verbose
    ```
  - 预期新增用例失败或暴露当前测量口径不能表达回缩。

- [ ] **Step 3: 实现真实内容高度测量**
  - 在 `GreenhouseModal.tsx` 中新增内部函数，用内容区直接子元素的 `getBoundingClientRect()` 与内容区的 `getBoundingClientRect()` 计算内容真实底边。
  - 加上内容区上下内边距，得到真实内容所需高度。
  - 如果内容区没有可测量子元素，再使用原先的滚动高度作为兜底。
  - `nextHeight` 继续受 `Math.min(window.innerHeight * 0.86, 820)` 限制。

- [ ] **Step 4: 验证单元测试通过**
  - 运行：
    ```powershell
    npx vitest run src/components/greenhouse-modal/GreenhouseModal.test.tsx --reporter=verbose
    ```
  - 预期所有 `GreenhouseModal` 测试通过。

- [ ] **Step 5: 扩展视觉检查脚本**
  - 修改 `collectHeightTransitionProbe`：打开日期配置后采样初始单日高度，切到项目模式并采样变高，再切回单日并采样回缩。
  - 修改 `summarizeHeightTransition`：输出 `grew`、`shrunk`、`growIntermediateHeightCount`、`shrinkIntermediateHeightCount`、`finalHeightNearInitial`、两段最大单帧变化。
  - 修改断言：变高和回缩都必须发生，回缩后最终高度应接近初始单日高度。

- [ ] **Step 6: 回填防复犯文档**
  - 在 `GUARDRAILS.md` 的误改踩坑台账增加本次记录：只验证变高会漏掉回缩空白。
  - 在 `TESTING.md` 的任务大弹窗视觉 QA 元数据说明中补充“高度变化采样必须包含变高和回缩”。

- [ ] **Step 7: 跑定向回归**
  - 运行：
    ```powershell
    npx vitest run src/components/greenhouse-modal/GreenhouseModal.test.tsx src/components/TaskDatePicker.progressInput.test.tsx --reporter=verbose
    npx vitest run src/components/TaskEditModal.projectMode.test.tsx src/components/TaskInfoModal.test.tsx src/components/ProgressTaskInfoModal.test.tsx src/components/RecycleBinModal.commands.test.tsx --reporter=verbose
    npx vitest run src/pages/TaskManager.lazyModals.test.tsx --reporter=verbose
    ```

- [ ] **Step 8: 跑静态检查**
  - 运行：
    ```powershell
    npx tsc --noEmit --project tsconfig.app.json
    npm run lint
    ```

- [ ] **Step 9: 跑视觉检查**
  - 启动渲染预览：
    ```powershell
    $env:LM_RENDERER_ONLY='1'; npx vite --host 127.0.0.1 --port 5180 --strictPort
    ```
  - 运行：
    ```powershell
    node scripts/visual-qa/greenhouse-modal-qa.mjs --base-url http://127.0.0.1:5180
    ```
  - 检查 `artifacts/visual-qa/greenhouse-modal/metadata.json` 中 `task-date-config-height-transition` 的变高、回缩和最终高度字段。

- [ ] **Step 10: 全量测试和最终启动验证**
  - 运行：
    ```powershell
    npm run test
    npm.cmd run dev
    ```
  - `npm.cmd run dev` 必须作为最后一次验证命令，启动成功后停止进程。

## 提交切片

- 一个完整提交：
  - 标题：`fix: 修复温室弹窗高度回缩空白`
  - 正文：
    - `- 修正温室弹窗内容真实高度测量，支持内容收回后外壳回缩`
    - `- 扩展日期配置高度视觉检查，覆盖变高和回缩`
    - `- 补充防复犯台账和测试文档`
    - `- 验证：列出本轮实际通过的命令`

## 验收清单

- 日期配置弹窗从单日切到项目时高度平滑变高。
- 再从项目切回单日时高度能平滑缩回，不留下空白。
- 重复任务从“周”切回“天”、项目类型从“阶段型项目”切到“持续型项目”等隐藏一行的场景也不会保留旧空白。
- 弹窗停稳后仍能轻微透出后方主界面。
- 打开和关闭不重新出现透明度跳变或内部元素抖动。
- 输入框、选择框、日期时间框和编辑器不回到纯白底。
- 浮在弹窗上方的小面板不闪烁、不抖动、不被裁切。
- 覆盖式细滑块仍无底色轨道、不占内容宽高。

## 自检

- 已覆盖用户反馈的核心问题：逆向操作后高度不缩回。
- 已覆盖用户使用角度：避免留下空白，保持表单信息密度和操作连续感。
- 已覆盖产品经理设计角度：统一在 `GreenhouseModal` 修复，降低后续维护成本，不让每个业务弹窗单独补丁。
- 无 `TBD`、`TODO`、不存在路径或模糊验证命令。
