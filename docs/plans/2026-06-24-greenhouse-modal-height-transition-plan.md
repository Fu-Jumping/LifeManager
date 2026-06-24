# 温室弹窗高度变化过渡 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 让已接入 `GreenhouseModal` 的温室弹窗在内部内容增减导致高度变化时平滑过渡，避免弹窗高度直接跳变。

**Architecture:** 在 `GreenhouseModal` 内增加内容高度测量层，用 `ResizeObserver` 读取标题区、内容区、底部操作区合计高度，并把测得高度写到外壳样式变量。CSS 只过渡外壳高度，不改变打开 / 关闭缩放动效、不改变玻璃底色、不改变内容布局；当高度超过视口安全上限时，外壳固定在安全高度，内容区继续使用覆盖式细滑块。

**Tech Stack:** React 19、TypeScript 5.9、Ant Design 6、CSS Grid、ResizeObserver、Vitest、Playwright 视觉检查。

---

## 1. 目标与范围

### 1.1 本轮目标

从用户使用角度：

- 弹窗内切换选项、展开更多字段、切换日期配置模式、打开项目模式时，弹窗高度不再直接跳变。
- 高度变化过程应克制、可见、稳定，不让文字、输入框、按钮产生横向抖动。
- 如果内容超过可用高度，弹窗不继续撑出屏幕，而是保持安全高度，内容区出现覆盖式细滑块。
- 系统开启“减少动态效果”时，不播放高度过渡，直接进入最终高度。

从产品经理设计角度：

- 将“温室弹窗高度变化”纳入统一外壳能力，而不是在每个业务弹窗里单独处理。
- 保持当前已验收的半透明透景、真实水汽材质、慢开合动效、点击水纹、小面板稳定和控件非纯白规则。
- 为后续用户选项、健康、睡眠、饮食等大弹窗接入温室系统时复用同一高度过渡能力。

### 1.2 本轮包含

- `GreenhouseModal` 高度变化测量与过渡。
- 任务域已接入温室弹窗的高度变化场景：
  - 任务新建 / 编辑中日期配置入口打开后，日期配置内部切换单日、范围、重复、项目。
  - 进度详情补录上层弹窗在内容稳定后不跳变。
  - 任务新建 / 编辑中项目字段或时间字段引起的高度变化。
- 组件测试中新增高度测量和过渡合同。
- 视觉检查脚本新增高度变化采样，至少覆盖 `task-date-config-project` 或专门新增高度切换状态。
- `docs/ai/GUARDRAILS.md` 回填“高度变化不能直接跳变”的防复犯记录。

### 1.3 本轮不包含

- 不扩大弹窗换肤覆盖范围。
- 不重做水汽材质、贴图资产或控件换肤。
- 不改变任何任务保存、进度补录、日期配置、删除、恢复等业务逻辑。
- 不给浮在弹窗上方的小面板增加缩放、位移、模糊展开动效。
- 不把内容高度过渡做成弹簧或大幅弹跳效果。

## 2. 现状判断

当前 `GreenhouseModal` 已有：

- 温室专用打开 / 关闭动效。
- 外壳 `.greenhouse-modal__shell` 使用三行网格：标题区、内容区、底部操作区。
- 外壳 `max-height: min(86vh, 820px)`，内容区 `.greenhouse-modal__body` 负责滚动。
- 视觉检查已采样打开 / 关闭过程的中心点、宽高、透明度、缩放，阻断就位抖动。

当前缺口：

- 外壳没有固定的可过渡高度，也没有内容高度变化测量。
- 弹窗内部条件渲染导致自然高度变化时，浏览器直接从旧高度跳到新高度。
- 如果只给 `height: auto` 加 CSS 过渡不会生效。
- 如果粗暴给内容区或业务表单加过渡，容易让输入框、错误提示、底部操作区抖动，或者破坏覆盖式细滑块。

## 3. 架构取舍

### 3.1 推荐方案：外壳测量高度 + CSS 变量过渡

做法：

- 在 `GreenhouseModal.tsx` 中为标题区、内容区、底部操作区增加 `ref`。
- 使用 `ResizeObserver` 监听外壳直接子区块尺寸变化。
- 每次尺寸变化后，用 `requestAnimationFrame` 读取：
  - 标题区高度。
  - 内容区真实滚动高度。
  - 底部操作区高度。
  - 视口可用最大高度。
- 计算目标高度：
  - `targetHeight = min(headerHeight + bodyScrollHeight + footerHeight, maxShellHeight)`。
  - 如果超过最大高度，内容区继续滚动。
- 将目标高度写入外壳内联样式变量：`--greenhouse-modal-measured-height: ${targetHeight}px`。
- 外壳 CSS 使用 `height: var(--greenhouse-modal-measured-height, auto)` 和 `transition: height 260ms ...`。

优点：

- 高度变化由统一外壳处理，业务弹窗不用各自实现。
- 标题区和底部操作区仍稳定可见。
- 内容超高时仍沿用现有滚动机制。
- 可通过视觉检查采样真实高度变化过程。

代价：

- 需要在 `GreenhouseModal` 里增加测量逻辑和清理逻辑。
- 测试里需要补 `ResizeObserver` 模拟和样式合同。

### 3.2 不采用：只写 `transition: height` 或 `transition: max-height`

不采用原因：

- `height: auto` 不能直接平滑过渡。
- 单纯过渡 `max-height` 会让内容区和底部操作区在部分状态下出现不准确的空白或滚动边界。
- 不能可靠区分“内容变高”和“视口高度上限”两种情况。

### 3.3 不采用：在各业务弹窗里单独包动画容器

不采用原因：

- 会让日期配置、任务表单、进度补录等分别维护高度动画。
- 后续扩展用户选项、健康、睡眠、饮食弹窗时会继续复制。
- 容易出现某些弹窗有高度过渡、某些弹窗仍跳变的不一致体验。

### 3.4 不采用：引入新的动效库

不采用原因：

- 当前需求只需要外壳高度过渡，React + CSS + `ResizeObserver` 足够。
- 引入新库会增加包体和维护成本，并可能与现有 Ant Design 弹窗动效叠加。

## 4. 涉及文件与职责

### 4.1 修改文件

- `src/components/greenhouse-modal/GreenhouseModal.tsx`
  - 增加标题区、内容区、底部操作区引用。
  - 增加测量目标高度的逻辑。
  - 将测得高度写入外壳样式变量。
  - 在关闭、销毁和减少动态效果场景中清理计时器与动画帧。
- `src/components/greenhouse-modal/GreenhouseModal.css`
  - 增加外壳高度过渡样式。
  - 保留打开 / 关闭 transform 和 opacity 过渡。
  - 在减少动态效果下关闭高度过渡。
- `src/components/greenhouse-modal/GreenhouseModal.test.tsx`
  - 增加高度测量相关单测。
  - 增加 CSS 合同测试，确保外壳过渡的是高度，且减少动态效果关闭过渡。
- `scripts/visual-qa/greenhouse-modal-qa.mjs`
  - 新增高度变化采样函数。
  - 新增或扩展日期配置模式切换状态，检查高度不是单帧跳到最终值。
  - 保持现有透景、材质、小面板、打开 / 关闭稳定检查。
- `docs/ai/GUARDRAILS.md`
  - 回填防复犯记录：温室弹窗内部内容变化不能直接跳高，必须走统一高度过渡。
- `docs/ai/TESTING.md`
  - 如果视觉检查命令或 metadata 字段新增，补充说明。

### 4.2 不修改或仅验证的文件

- `src/components/TaskDateConfigModal.tsx`
  - 不改业务保存逻辑，仅作为高度变化视觉验证对象。
- `src/components/TaskEditModal.tsx`
  - 不改业务逻辑，仅通过现有测试和视觉检查确认不回退。
- `src/components/ProgressTaskInfoModal.tsx`
  - 不改补录逻辑，仅通过测试确认上层弹窗仍稳定。

## 5. 原子步骤

### Task 1: 写高度测量合同测试

**Files:**

- Modify: `src/components/greenhouse-modal/GreenhouseModal.test.tsx`

- [ ] **Step 1: 扩展 ResizeObserver 测试替身**

在测试文件顶部现有 `ResizeObserver` 替身旁边，保留一个可触发回调的实现。实现要满足：

```ts
const resizeObserverInstances: Array<{ callback: ResizeObserverCallback; observe: ReturnType<typeof vi.fn>; disconnect: ReturnType<typeof vi.fn> }> = [];

class TestResizeObserver {
  callback: ResizeObserverCallback;
  observe = vi.fn();
  disconnect = vi.fn();

  constructor(callback: ResizeObserverCallback) {
    this.callback = callback;
    resizeObserverInstances.push(this);
  }
}
```

并在 `beforeEach` 中清空 `resizeObserverInstances`。

- [ ] **Step 2: 新增测试：内容变化后写入测量高度变量**

新增测试大意：

```tsx
it('内容高度变化时将测量高度写入外壳变量', async () => {
  const { rerender } = render(
    <GreenhouseModal open title="日期与项目设置" onClose={vi.fn()} fixedFooter footer={<button type="button">保存</button>}>
      <div style={{ height: 120 }}>单日</div>
    </GreenhouseModal>,
  );

  const shell = screen.getByTestId('greenhouse-modal-shell') as HTMLElement;
  const body = document.querySelector('.greenhouse-modal__body') as HTMLElement;

  Object.defineProperty(body, 'scrollHeight', { configurable: true, value: 120 });
  resizeObserverInstances.at(-1)?.callback([], resizeObserverInstances.at(-1) as unknown as ResizeObserver);
  await waitFor(() => expect(shell.style.getPropertyValue('--greenhouse-modal-measured-height')).toMatch(/px$/));

  rerender(
    <GreenhouseModal open title="日期与项目设置" onClose={vi.fn()} fixedFooter footer={<button type="button">保存</button>}>
      <div style={{ height: 320 }}>项目</div>
    </GreenhouseModal>,
  );
  Object.defineProperty(body, 'scrollHeight', { configurable: true, value: 320 });
  resizeObserverInstances.at(-1)?.callback([], resizeObserverInstances.at(-1) as unknown as ResizeObserver);

  await waitFor(() => {
    const measured = shell.style.getPropertyValue('--greenhouse-modal-measured-height');
    expect(measured).toMatch(/px$/);
  });
});
```

这个测试先允许只检查变量存在，具体数值由实现中对标题区 / 底部操作区的测量决定。

- [ ] **Step 3: 新增 CSS 合同测试**

在样式合同测试中加入：

```ts
expect(css).toMatch(/\.greenhouse-modal__shell[\s\S]*height:\s*var\(--greenhouse-modal-measured-height/);
expect(css).toMatch(/\.greenhouse-modal__shell[\s\S]*transition:[\s\S]*height\s+260ms/);
expect(css).toMatch(/@media\s*\(prefers-reduced-motion:\s*reduce\)[\s\S]*\.greenhouse-modal__shell[\s\S]*transition-duration:\s*0\.01ms/);
```

- [ ] **Step 4: 运行测试确认失败**

Run:

```powershell
npx vitest run src/components/greenhouse-modal/GreenhouseModal.test.tsx --reporter=verbose
```

Expected: 新增高度测量或 CSS 合同断言失败。

### Task 2: 在 GreenhouseModal 实现统一高度测量

**Files:**

- Modify: `src/components/greenhouse-modal/GreenhouseModal.tsx`

- [ ] **Step 1: 增加引用和状态**

在组件内部增加：

```ts
const headerRef = useRef<HTMLElement | null>(null);
const bodyRef = useRef<HTMLDivElement | null>(null);
const footerRef = useRef<HTMLElement | null>(null);
const measureFrameRef = useRef<number | null>(null);
const [measuredHeight, setMeasuredHeight] = useState<number | null>(null);
```

- [ ] **Step 2: 增加清理动画帧函数**

新增：

```ts
const clearMeasureFrame = useCallback(() => {
  if (measureFrameRef.current != null && typeof window !== 'undefined') {
    window.cancelAnimationFrame(measureFrameRef.current);
    measureFrameRef.current = null;
  }
}, []);
```

并在组件卸载清理中调用。

- [ ] **Step 3: 增加高度测量函数**

新增 `measureShellHeight`：

```ts
const measureShellHeight = useCallback(() => {
  if (typeof window === 'undefined') return;

  const shell = shellRef.current;
  const header = headerRef.current;
  const body = bodyRef.current;
  if (!shell || !header || !body) return;

  const footerElement = footerRef.current;
  const viewportLimit = Math.min(window.innerHeight * 0.86, 820);
  const headerHeight = header.getBoundingClientRect().height;
  const footerHeight = footerElement ? footerElement.getBoundingClientRect().height : 0;
  const bodyScrollHeight = body.scrollHeight;
  const nextHeight = Math.ceil(Math.min(viewportLimit, headerHeight + bodyScrollHeight + footerHeight));

  setMeasuredHeight((current) => (current === nextHeight ? current : nextHeight));
}, []);
```

- [ ] **Step 4: 使用 ResizeObserver 监听变化**

新增 effect：

```ts
useEffect(() => {
  if (!isPresented || typeof window === 'undefined' || typeof ResizeObserver === 'undefined') {
    setMeasuredHeight(null);
    return undefined;
  }

  const scheduleMeasure = () => {
    clearMeasureFrame();
    measureFrameRef.current = window.requestAnimationFrame(() => {
      measureFrameRef.current = null;
      measureShellHeight();
    });
  };

  const observer = new ResizeObserver(scheduleMeasure);
  [headerRef.current, bodyRef.current, footerRef.current].filter(Boolean).forEach((element) => {
    observer.observe(element as Element);
  });
  scheduleMeasure();

  return () => {
    observer.disconnect();
    clearMeasureFrame();
  };
}, [clearMeasureFrame, isPresented, measureShellHeight, fixedFooter, footer, children]);
```

注意：依赖中包含 `children` 的目的，是让条件渲染切换后即使浏览器没有及时触发观察，也主动安排一次测量。

- [ ] **Step 5: 将样式变量写到外壳**

给 `<section>` 增加 `style`：

```tsx
style={measuredHeight ? ({ '--greenhouse-modal-measured-height': `${measuredHeight}px` } as React.CSSProperties) : undefined}
```

如果 TypeScript 不接受自定义变量，定义：

```ts
type GreenhouseModalShellStyle = React.CSSProperties & {
  '--greenhouse-modal-measured-height'?: string;
};
```

- [ ] **Step 6: 给标题区、内容区、底部操作区绑定引用**

将：

```tsx
<header className="greenhouse-modal__header">
<div className={mergeClassNames('greenhouse-modal__body transient-scrollbars', bodyClassName)}>
<footer className="greenhouse-modal__footer">
```

改为：

```tsx
<header ref={headerRef} className="greenhouse-modal__header">
<div ref={bodyRef} className={mergeClassNames('greenhouse-modal__body transient-scrollbars', bodyClassName)}>
<footer ref={footerRef} className="greenhouse-modal__footer">
```

- [ ] **Step 7: 关闭时不重新测量**

在高度测量 effect 中，如果 `isClosing` 为真，继续保留当前高度，不安排新测量：

```ts
if (isClosing) return undefined;
```

这样关闭动效不会叠加内容高度变化。

- [ ] **Step 8: 运行组件测试**

Run:

```powershell
npx vitest run src/components/greenhouse-modal/GreenhouseModal.test.tsx --reporter=verbose
```

Expected: 高度测量测试和既有动效测试通过。

### Task 3: 增加外壳高度过渡样式

**Files:**

- Modify: `src/components/greenhouse-modal/GreenhouseModal.css`

- [ ] **Step 1: 在 `.greenhouse-modal__shell` 增加高度样式**

将外壳样式补充为：

```css
.greenhouse-modal__shell {
  height: var(--greenhouse-modal-measured-height, auto);
  transition:
    height 260ms cubic-bezier(0.22, 0.8, 0.28, 1),
    max-height 260ms cubic-bezier(0.22, 0.8, 0.28, 1);
}
```

保留现有 `max-height`、`overflow: hidden`、网格行定义。

- [ ] **Step 2: 避免关闭动效覆盖高度过渡**

在关闭态样式中保留 transform / opacity，不主动覆盖 height：

```css
.greenhouse-modal-root .greenhouse-modal--closing .greenhouse-modal__shell,
.greenhouse-modal__shell.greenhouse-modal__shell--closing {
  transition:
    height 260ms cubic-bezier(0.22, 0.8, 0.28, 1),
    transform 420ms cubic-bezier(0.34, 0, 0.62, 0.2),
    opacity 420ms ease-in;
}
```

- [ ] **Step 3: 减少动态效果时关闭高度过渡**

确认现有：

```css
@media (prefers-reduced-motion: reduce) {
  .greenhouse-modal__shell,
  .greenhouse-modal__shell * {
    transition-duration: 0.01ms !important;
  }
}
```

仍覆盖高度过渡。如果不存在这类覆盖，补上。

- [ ] **Step 4: 运行样式合同测试**

Run:

```powershell
npx vitest run src/components/greenhouse-modal/GreenhouseModal.test.tsx --reporter=verbose
```

Expected: CSS 合同通过。

### Task 4: 扩展视觉检查脚本，采样高度变化过程

**Files:**

- Modify: `scripts/visual-qa/greenhouse-modal-qa.mjs`

- [ ] **Step 1: 新增高度变化采样函数**

在视觉脚本中新增函数：

```js
const collectHeightTransitionProbe = async (page) => {
  await page.evaluate(() => {
    window.__greenhouseHeightSamples = [];
    window.__greenhouseHeightSampling = true;
    const startedAt = window.performance.now();

    const tick = () => {
      const shell = [...document.querySelectorAll('.greenhouse-modal__shell')].at(-1);
      if (shell) {
        const rect = shell.getBoundingClientRect();
        window.__greenhouseHeightSamples.push({
          t: Number((window.performance.now() - startedAt).toFixed(2)),
          height: Number(rect.height.toFixed(2)),
          transitionProperty: window.getComputedStyle(shell).transitionProperty,
        });
      }
      if (window.__greenhouseHeightSampling && window.performance.now() - startedAt < 1200) {
        window.requestAnimationFrame(tick);
      }
    };
    window.requestAnimationFrame(tick);
  });

  const dateConfigModal = page.getByTestId('task-date-config-greenhouse-modal');
  await dateConfigModal.locator('.task-date-config-greenhouse__mode .ant-radio-button-wrapper').filter({ hasText: '项目' }).click();
  await dateConfigModal.getByText('项目类型').waitFor({ state: 'visible', timeout: 30_000 });
  await page.waitForTimeout(520);

  return page.evaluate(() => {
    window.__greenhouseHeightSampling = false;
    return [...(window.__greenhouseHeightSamples ?? [])];
  });
};
```

- [ ] **Step 2: 新增摘要函数**

新增：

```js
const summarizeHeightTransition = (samples) => {
  const heights = samples.map((sample) => sample.height).filter(Number.isFinite);
  if (heights.length < 4) {
    return { sampleCount: heights.length, changed: false, maxStep: null, totalDelta: null, hasHeightTransition: false };
  }

  const steps = heights.slice(1).map((height, index) => Math.abs(height - heights[index]));
  const totalDelta = Math.abs(heights.at(-1) - heights[0]);
  return {
    sampleCount: heights.length,
    changed: totalDelta >= 16,
    maxStep: Number(Math.max(...steps).toFixed(2)),
    totalDelta: Number(totalDelta.toFixed(2)),
    hasHeightTransition: samples.some((sample) => String(sample.transitionProperty).includes('height')),
  };
};
```

- [ ] **Step 3: 新增视觉状态**

在 `states` 增加：

```js
{
  key: 'task-date-config-height-transition',
  open: async (page) => {
    await openTaskDateConfig(page);
  },
}
```

- [ ] **Step 4: 在 captureState 中执行高度采样**

当 `key === 'task-date-config-height-transition'` 时：

```js
const heightTransitionSamples = key === 'task-date-config-height-transition'
  ? await collectHeightTransitionProbe(page)
  : null;
```

并写入：

```js
checks.heightTransition = heightTransitionSamples ? summarizeHeightTransition(heightTransitionSamples) : null;
```

- [ ] **Step 5: 在 assertChecks 中增加断言**

新增：

```js
if (checks.state === 'task-date-config-height-transition') {
  if (!checks.heightTransition?.hasHeightTransition) failures.push(`${checks.state}: modal shell does not declare height transition`);
  if (!checks.heightTransition?.changed) failures.push(`${checks.state}: modal height did not change during the probe`);
  if (checks.heightTransition?.maxStep != null && checks.heightTransition.maxStep > 80) {
    failures.push(`${checks.state}: modal height changes in a visible jump: ${checks.heightTransition.maxStep}`);
  }
}
```

阈值 `80px` 保守设置，用于阻断单帧大跳变，同时允许浏览器第一帧测量误差。

- [ ] **Step 6: 运行脚本语法检查**

Run:

```powershell
node --check scripts/visual-qa/greenhouse-modal-qa.mjs
```

Expected: 语法通过。

### Task 5: 更新防复犯记录和测试文档

**Files:**

- Modify: `docs/ai/GUARDRAILS.md`
- Modify: `docs/ai/TESTING.md`

- [ ] **Step 1: 回填防复犯记录**

在 `GUARDRAILS.md` 温室弹窗区域追加：

```md
- 日期：2026-06-24
- 错误现象：温室弹窗内部切换配置项或展开字段时，外壳高度直接从旧高度跳到新高度，破坏玻璃弹窗的慢速稳定动效。
- 错误方向：只给 `height: auto` 写 CSS 过渡，或在每个业务弹窗里单独包高度动画，导致过渡不生效或维护分叉。
- 正确做法：高度变化必须由 `GreenhouseModal` 统一测量和过渡；标题区、内容区、底部操作区保持稳定，超过视口安全高度时只让内容区使用覆盖式细滑块。减少动态效果时高度直接到最终状态。
- 触发条件：调整 `GreenhouseModal` 布局、日期配置、任务表单、用户选项或其它未来接入温室系统的大弹窗时。
- 防复犯检查项：组件测试检查测量高度变量和高度过渡样式；视觉 QA 必须包含至少一个内部内容高度变化状态，并采样高度变化过程，阻断单帧大跳变。
- 关联模块：GreenhouseModal / GreenhouseModal.css / TaskDateConfigModal / greenhouse-modal visual QA
```

- [ ] **Step 2: 更新 TESTING.md**

在任务大弹窗 metadata 说明中加入：

```md
metadata 还需要记录日期配置模式切换时的高度变化采样，确认不是单帧跳变。
```

- [ ] **Step 3: 文档自检**

检查文档自然语言中继续使用“大白话”解释浮在弹窗上方的小面板，不新增未解释术语。

## 6. 验证命令

### 6.1 定向验证

```powershell
npx vitest run src/components/greenhouse-modal/GreenhouseModal.test.tsx src/components/TaskDatePicker.progressInput.test.tsx src/components/ProgressTaskInfoModal.test.tsx --reporter=verbose
npx vitest run src/components/TaskEditModal.projectMode.test.tsx src/components/TaskInfoModal.test.tsx src/components/RecycleBinModal.commands.test.tsx --reporter=verbose
```

### 6.2 静态验证

```powershell
npx tsc --noEmit --project tsconfig.app.json
npm run lint
```

### 6.3 视觉验证

```powershell
$env:LM_RENDERER_ONLY='1'; npx vite --host 127.0.0.1 --port 5180 --strictPort
node scripts/visual-qa/greenhouse-modal-qa.mjs --base-url http://127.0.0.1:5180
```

重点人工查看：

- `task-date-config-single`
- `task-date-config-project`
- `task-date-config-height-transition`
- `task-form-create`
- `project-detail-supplement-modal`

### 6.4 全量和最终启动

```powershell
npm run test
npm.cmd run dev
```

`npm.cmd run dev` 必须作为所有验证结束后的最后启动验证；启动成功后停止进程。

## 7. 提交切片

推荐一个完整提交：

```text
fix: 增加温室弹窗高度变化过渡

- 为统一温室弹窗外壳增加内容高度测量和高度过渡
- 扩展日期配置高度变化视觉检查，阻断直接跳变
- 回填温室弹窗高度变化防复犯记录
- 验证：列出实际通过的命令
```

如果视觉检查脚本调整较多，可拆成两个提交：

1. `fix: 增加温室弹窗高度变化过渡`
2. `test: 扩展温室弹窗高度变化视觉检查`

默认优先一个完整提交。

## 8. 验收清单

- [ ] 日期配置从单日切换到项目时，弹窗高度有平滑过渡，不是直接跳变。
- [ ] 弹窗宽度、中心点和最终透明度不因高度过渡发生抖动。
- [ ] 标题区和底部操作区在高度变化过程中稳定可见。
- [ ] 内容超过视口安全高度时，内容区使用覆盖式细滑块，不出现有底色轨道。
- [ ] 打开和关闭动效仍慢速可见，无就位透明度跳变。
- [ ] 水汽材质、凝露、高光和后方主界面轻微可辨不回退。
- [ ] 浮在弹窗上方的小面板不闪烁、不抖动、不被裁切。
- [ ] 系统减少动态效果时，高度变化直接进入最终状态。

## 9. 风险与回滚

- 风险：测量高度时读取 `body.scrollHeight` 可能把当前滚动内容全量算入高度，导致大内容弹窗更容易贴近最大高度。
  - 处理：目标高度必须始终用视口安全高度截断，超出部分交给内容区滚动。
- 风险：`ResizeObserver` 在部分测试环境不可用。
  - 处理：测试中提供替身；运行时如果不存在 `ResizeObserver`，外壳回退自然高度，不阻塞弹窗使用。
- 风险：高度过渡和关闭动效叠加导致关闭时残留一帧高度变化。
  - 处理：关闭阶段停止重新测量，保留当前高度直到关闭完成。
- 回滚方式：移除测量逻辑和 CSS 高度过渡即可回到当前自然高度行为，不涉及数据迁移。

## 10. 计划自检

- [x] 包含目标与范围。
- [x] 包含架构取舍。
- [x] 包含涉及文件和职责。
- [x] 包含原子步骤。
- [x] 包含测试 / 验证命令。
- [x] 包含提交切片。
- [x] 包含验收清单。
- [x] 未改变业务数据逻辑。
- [x] 未扩大弹窗覆盖范围。
- [x] 未使用 `TBD`、`TODO` 或“以后补”占位。
