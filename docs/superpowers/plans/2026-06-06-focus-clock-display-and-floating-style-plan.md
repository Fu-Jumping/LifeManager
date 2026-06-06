# 专注时钟显示样式整体修复与悬浮窗样式扩展 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use `superpowers:subagent-driven-development` (recommended) or `superpowers:executing-plans` to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 修复专注显示设置不影响普通主卡、全屏和悬浮窗的问题，并为悬浮窗增加本地任务名显隐、三档固定版式和计时 / 真实时钟 / 双显能力。

**Architecture:** 专注会话状态继续由主进程 `focusSessionRuntime` 作为唯一 source of truth；显示偏好从媒体 hook 中拆出，基础显示设置进入 `settings.focus.display` 和 userSettings 同步路径，悬浮窗版式与任务名显隐进入 Electron 本地 store。普通主卡、全屏和悬浮窗只组合“会话 snapshot + 显示设置”得到渲染文本，不把 UI 设置写回 runtime。

**Tech Stack:** Electron 40、React 19、TypeScript 5.9、Vite 7、AntD 6、Lucide React、Vitest、Playwright fallback。

---

## 0. 根因、范围和约束

- 当前根因：
  - `useFocusTimerMedia` 读取并保存 `localStorage.focusDisplaySettings`。
  - `FocusMainCard`、`FocusFullscreenScene`、`FocusFloatingWindowApp` 都直接渲染 `snapshot.displayTime` 或 controller state 的 `displayTime`。
  - 因此显示设置保存了，但没有被任何时间文字消费；悬浮窗也无法读取主页面 localStorage 状态。
- 本轮固定产品决策：
  - 基础显示设置共享：普通主卡、全屏、悬浮窗共同响应。
  - 悬浮窗覆盖项本机保存：版式和任务名显隐不进入同步。
  - `clock` 模式只显示真实时钟；`both` 模式计时主显、真实时钟辅显。
  - 真实时钟默认不显示秒数，用户可开启。
  - 真实时钟由 `clockHourCycle + showClockSeconds` 组合，不继续使用 `clockFormat` 下拉。
  - 完成态优先显示本次专注时长和完成文案。
  - 时间字号档位只影响主时间数字。
  - 悬浮窗固定三档：`compact 220x96`、`standard 260x128`、`bar 320x72`。
- 禁止事项：
  - 不改 `FocusSessionSnapshot` 承载 UI 偏好。
  - 不开放悬浮窗自由缩放。
  - 不新增重型 UI 组件库。
  - 不把悬浮窗窗口位置、版式、任务名显隐加入同步合同。
  - 不在没有失败测试的情况下修改生产代码。
- 提交要求：
  - 每个功能切片或较大改动后提交。
  - 提交标题格式 `<type>: 中文摘要`。
  - 提交正文使用中文无序列表。

## 1. Task A：补充设置模型与显示计算失败测试

**Files:**
- Modify: `src/types/index.ts`
- Modify: `src/shared/settings.ts`
- Modify: `src/shared/settings.test.ts`
- Create: `src/pages/focus-timer/focusDisplaySettings.ts`
- Create: `src/pages/focus-timer/focusDisplaySettings.test.ts`

- [ ] Step 1：在 `src/shared/settings.test.ts` 添加失败测试：默认 `focus.display` 存在且进入 user settings。

```ts
it('normalizes focus display settings as syncable user settings', () => {
  const normalized = normalizeSettings({});

  expect(normalized.settings.focus.display).toEqual({
    clockMode: 'timer',
    clockHourCycle: '24h',
    showClockSeconds: false,
    fontFamily: "'JetBrains Mono', 'Roboto Mono', monospace",
    timeSize: 'normal',
  });
  expect(normalized.userSettings.focus.display).toEqual(normalized.settings.focus.display);
});
```

- [ ] Step 2：在 `src/shared/settings.test.ts` 添加失败测试：修改基础显示偏好会写入 path metadata。

```ts
it('tracks focus display settings as independent user settings paths', () => {
  const before = normalizeSettings({}).settings;
  const after = applyUserSettingsPathMetadata(before, {
    focus: {
      display: {
        clockMode: 'both',
        clockHourCycle: '12h',
        showClockSeconds: true,
        fontFamily: "'Georgia', 'Times New Roman', serif",
        timeSize: 'large',
      },
    },
  }, '2026-06-06T03:00:00.000Z');

  expect(after.syncMetadata?.userSettingsPathUpdatedAt?.['focus.display.clockMode']).toBe('2026-06-06T03:00:00.000Z');
  expect(after.syncMetadata?.userSettingsPathUpdatedAt?.['focus.display.clockHourCycle']).toBe('2026-06-06T03:00:00.000Z');
  expect(after.syncMetadata?.userSettingsPathUpdatedAt?.['focus.display.showClockSeconds']).toBe('2026-06-06T03:00:00.000Z');
  expect(after.syncMetadata?.userSettingsPathUpdatedAt?.['focus.display.fontFamily']).toBe('2026-06-06T03:00:00.000Z');
  expect(after.syncMetadata?.userSettingsPathUpdatedAt?.['focus.display.timeSize']).toBe('2026-06-06T03:00:00.000Z');
});
```

- [ ] Step 3：创建 `src/pages/focus-timer/focusDisplaySettings.test.ts`，先写显示计算失败测试。

```ts
import dayjs from 'dayjs';
import { describe, expect, it } from 'vitest';
import { createFocusSessionSnapshot } from '../../test/focusSession.test-utils';
import {
  buildFocusTimeDisplay,
  formatFocusClockTime,
  normalizeFocusDisplaySettings,
  normalizeLegacyFocusDisplaySettings,
} from './focusDisplaySettings';

describe('focus display settings', () => {
  it('normalizes default display settings', () => {
    expect(normalizeFocusDisplaySettings({})).toEqual({
      clockMode: 'timer',
      clockHourCycle: '24h',
      showClockSeconds: false,
      fontFamily: "'JetBrains Mono', 'Roboto Mono', monospace",
      timeSize: 'normal',
    });
  });

  it('migrates legacy localStorage display settings to hour cycle and seconds', () => {
    expect(normalizeLegacyFocusDisplaySettings({
      clockMode: 'both',
      clockFormat: 'HH:mm:ss',
      fontFamily: "'Inter', 'Helvetica Neue', Arial, sans-serif",
    })).toMatchObject({
      clockMode: 'both',
      clockHourCycle: '24h',
      showClockSeconds: true,
      fontFamily: "'Inter', 'Helvetica Neue', Arial, sans-serif",
      timeSize: 'normal',
    });

    expect(normalizeLegacyFocusDisplaySettings({ clockFormat: 'hh:mm A' })).toMatchObject({
      clockHourCycle: '12h',
      showClockSeconds: false,
    });
  });

  it('formats real clock by hour cycle and seconds', () => {
    const now = dayjs('2026-06-06T14:05:09');

    expect(formatFocusClockTime(now, { clockHourCycle: '24h', showClockSeconds: false })).toBe('14:05');
    expect(formatFocusClockTime(now, { clockHourCycle: '24h', showClockSeconds: true })).toBe('14:05:09');
    expect(formatFocusClockTime(now, { clockHourCycle: '12h', showClockSeconds: false })).toBe('02:05 PM');
    expect(formatFocusClockTime(now, { clockHourCycle: '12h', showClockSeconds: true })).toBe('02:05:09 PM');
  });

  it('builds timer, clock, and both display states without changing the session timer format', () => {
    const snapshot = createFocusSessionSnapshot({
      status: 'running',
      displayTime: '05:09',
      statusLabel: '专注中',
      modeStatusLabel: '自定义倒计时 · 专注中',
    });
    const now = dayjs('2026-06-06T14:05:09');

    expect(buildFocusTimeDisplay(snapshot, {
      clockMode: 'timer',
      clockHourCycle: '24h',
      showClockSeconds: false,
      fontFamily: 'x',
      timeSize: 'normal',
    }, now)).toMatchObject({ primaryText: '05:09', secondaryText: null });

    expect(buildFocusTimeDisplay(snapshot, {
      clockMode: 'clock',
      clockHourCycle: '24h',
      showClockSeconds: false,
      fontFamily: 'x',
      timeSize: 'normal',
    }, now)).toMatchObject({ primaryText: '14:05', secondaryText: null });

    expect(buildFocusTimeDisplay(snapshot, {
      clockMode: 'both',
      clockHourCycle: '24h',
      showClockSeconds: true,
      fontFamily: 'x',
      timeSize: 'normal',
    }, now)).toMatchObject({ primaryText: '05:09', secondaryText: '14:05:09' });
  });

  it('prioritizes completed focus duration over clock-only mode', () => {
    const snapshot = createFocusSessionSnapshot({
      status: 'completed',
      displayTime: '25:00',
      statusLabel: '已完成',
      modeStatusLabel: '番茄钟 · 已完成',
    });

    expect(buildFocusTimeDisplay(snapshot, {
      clockMode: 'clock',
      clockHourCycle: '24h',
      showClockSeconds: false,
      fontFamily: 'x',
      timeSize: 'normal',
    }, dayjs('2026-06-06T14:05:09'))).toMatchObject({
      primaryText: '25:00',
      secondaryText: null,
      statusText: '已完成',
    });
  });
});
```

- [ ] Step 4：运行测试确认失败。

```powershell
npx vitest run src/shared/settings.test.ts src/pages/focus-timer/focusDisplaySettings.test.ts --reporter=verbose
```

Expected: FAIL，原因是 `focus.display` 和 `focusDisplaySettings.ts` 尚不存在。

## 2. Task B：实现基础显示设置类型、归一化和显示计算

**Files:**
- Modify: `src/types/index.ts`
- Modify: `src/shared/settings.ts`
- Modify: `src/services/syncApply.ts`
- Modify: `src/services/syncRepository.ts`
- Modify: `src/commands/settings.ts`
- Create: `src/pages/focus-timer/focusDisplaySettings.ts`
- Modify: `src/pages/focus-timer/types.ts`

- [ ] Step 1：在 `src/types/index.ts` 增加显示设置类型并扩展 `AppSettings.focus`。

```ts
export type FocusClockDisplayMode = 'timer' | 'clock' | 'both';
export type FocusClockHourCycle = '24h' | '12h';
export type FocusTimeSize = 'compact' | 'normal' | 'large';
export type FocusFloatingLayoutPreset = 'compact' | 'standard' | 'bar';

export interface FocusDisplaySettings {
  clockMode: FocusClockDisplayMode;
  clockHourCycle: FocusClockHourCycle;
  showClockSeconds: boolean;
  fontFamily: string;
  timeSize: FocusTimeSize;
}

export interface FocusFloatingDisplaySettings {
  layoutPreset: FocusFloatingLayoutPreset;
  showTargetName: boolean;
}
```

- [ ] Step 2：在 `AppSettings.focus` 增加 `display: FocusDisplaySettings`。

- [ ] Step 3：扩展 `AppSettingsPatch.focus`，允许局部 patch `display`。

```ts
focus?: Partial<Omit<AppSettings['focus'], 'sounds' | 'display'>> & {
  sounds?: Partial<AppSettings['focus']['sounds']>;
  display?: Partial<AppSettings['focus']['display']>;
};
```

- [ ] Step 4：扩展 `UserSettingsPath`、`UserSettings`、`DeviceSettings`，确保基础显示设置属于 `UserSettings`，悬浮窗本地设置不加入这些类型。

- [ ] Step 5：在 `src/shared/settings.ts` 增加默认值：

```ts
export const DEFAULT_FOCUS_DISPLAY_SETTINGS: AppSettings['focus']['display'] = {
  clockMode: 'timer',
  clockHourCycle: '24h',
  showClockSeconds: false,
  fontFamily: "'JetBrains Mono', 'Roboto Mono', monospace",
  timeSize: 'normal',
};
```

- [ ] Step 6：更新 `USER_SETTINGS_PATHS`、`DEFAULT_USER_SETTINGS.focus`、`DEFAULT_SETTINGS.focus`、`mergeSettingsWithBase()`、`buildUserSettings()`、`getUserSettingsPathValue()`。

- [ ] Step 7：更新 `src/commands/settings.ts` 的 `toUserSettingsPatch()`，允许写入 `focus.display`。

- [ ] Step 8：更新 `src/services/syncRepository.ts` 与 `src/services/syncApply.ts` 中 settings path 的 get/apply 分支，支持 5 个新路径。

- [ ] Step 9：创建 `src/pages/focus-timer/focusDisplaySettings.ts`，实现：
  - `normalizeFocusDisplaySettings(value)`
  - `normalizeLegacyFocusDisplaySettings(value)`
  - `formatFocusClockTime(now, options)`
  - `buildFocusTimeDisplay(snapshot, settings, now)`
  - `FOCUS_TIME_SIZE_CLASS_PREFIX` 或等价常量。

- [ ] Step 10：更新 `src/pages/focus-timer/types.ts`，从 `UseFocusTimerMediaResult` 移除 `clockMode / clockFormat / fontFamily / currentTime`，新增 `FocusDisplaySettings` 相关类型只由后续 display hook 提供。

- [ ] Step 11：运行定向测试。

```powershell
npx vitest run src/shared/settings.test.ts src/pages/focus-timer/focusDisplaySettings.test.ts src/services/syncRepository.test.ts src/services/syncApply.test.ts --reporter=verbose
```

Expected: PASS。

- [ ] Step 12：提交切片。

```powershell
git add src/types/index.ts src/shared/settings.ts src/shared/settings.test.ts src/services/syncApply.ts src/services/syncRepository.ts src/commands/settings.ts src/pages/focus-timer/focusDisplaySettings.ts src/pages/focus-timer/focusDisplaySettings.test.ts src/pages/focus-timer/types.ts
git commit -m "feat: 添加专注显示设置模型" -m "- 将专注基础显示设置纳入可同步用户设置
- 增加真实时钟制式和秒数开关的显示计算
- 补充设置 metadata 与同步应用测试"
```

## 3. Task C：拆出 renderer 显示设置 hook 并迁移旧 localStorage

**Files:**
- Create: `src/pages/focus-timer/useFocusDisplaySettings.ts`
- Create: `src/pages/focus-timer/useFocusDisplaySettings.test.tsx`
- Modify: `src/pages/focus-timer/useFocusTimerMedia.ts`
- Modify: `src/pages/focus-timer/useFocusTimerMedia.test.tsx`
- Modify: `src/pages/FocusTimer.tsx`

- [ ] Step 1：写 `useFocusDisplaySettings.test.tsx` 失败测试：
  - 从 DB settings 读取默认 `focus.display`。
  - 调用 setter 后通过 `updateUserSettings({ focus: { display } })` 持久化。
  - 初次发现旧 `localStorage.focusDisplaySettings` 时迁移为新 settings 并删除旧 key。
  - DB_UPDATED_EVENT 推送 settings 时 hook 更新本地状态。

- [ ] Step 2：运行测试确认失败。

```powershell
npx vitest run src/pages/focus-timer/useFocusDisplaySettings.test.tsx --reporter=verbose
```

Expected: FAIL，hook 尚不存在。

- [ ] Step 3：实现 `useFocusDisplaySettings.ts`：
  - 初始化用传入的 `appSettings?.focus.display` 或默认值。
  - 监听 `DB_UPDATED_EVENT` 的 `settings` payload。
  - 提供 `displaySettings`、`setClockMode`、`setClockHourCycle`、`setShowClockSeconds`、`setFontFamily`、`setTimeSize`。
  - setter 先乐观更新，再调用 `updateUserSettings`，失败时记录 error 并回滚到上一个设置。
  - 迁移旧 localStorage 时只执行一次，迁移成功后 `localStorage.removeItem('focusDisplaySettings')`。

- [ ] Step 4：从 `useFocusTimerMedia.ts` 删除 `clockMode / clockFormat / fontFamily / currentTime` 状态、localStorage 读写和返回值。

- [ ] Step 5：更新 `useFocusTimerMedia.test.tsx` 中相关 mock 或断言。

- [ ] Step 6：在 `FocusTimer.tsx` 中：
  - 用 `useFocusDisplaySettings(appSettings)` 管理基础显示设置。
  - 用本地 `currentTime` effect 每秒更新真实时钟所需时间。
  - 继续用 `currentTime.format('YYYY-MM-DD')` 驱动今日目标。

- [ ] Step 7：运行定向测试。

```powershell
npx vitest run src/pages/focus-timer/useFocusDisplaySettings.test.tsx src/pages/focus-timer/useFocusTimerMedia.test.tsx src/pages/FocusTimer.visualContrast.test.tsx --reporter=verbose
```

Expected: PASS。

- [ ] Step 8：提交切片。

```powershell
git add src/pages/focus-timer/useFocusDisplaySettings.ts src/pages/focus-timer/useFocusDisplaySettings.test.tsx src/pages/focus-timer/useFocusTimerMedia.ts src/pages/focus-timer/useFocusTimerMedia.test.tsx src/pages/FocusTimer.tsx
git commit -m "refactor: 拆分专注显示设置状态" -m "- 将显示偏好从媒体设置 hook 中拆出
- 支持旧本地显示设置迁移到用户设置
- 保持专注媒体设置只负责背景和音频"
```

## 4. Task D：接入普通主卡、全屏和显示设置面板

**Files:**
- Modify: `src/pages/focus-timer/FocusMainCard.tsx`
- Modify: `src/pages/focus-timer/FocusFullscreenScene.tsx`
- Modify: `src/pages/focus-timer/FocusTimerGardenScene.tsx`
- Modify: `src/pages/focus-timer/FocusTimerDisplayPanel.tsx`
- Modify: `src/pages/focus-timer/FocusTimerGardenScene.css`
- Modify: `src/pages/focus-timer/FocusFullscreenScene.css`
- Modify: `src/pages/focus-timer/FocusTimerGardenScene.test.tsx`
- Modify: `src/pages/FocusTimer.visualContrast.test.tsx`

- [ ] Step 1：在 `FocusTimerGardenScene.test.tsx` 或新增专门测试中添加失败测试：
  - `clockMode='clock'` 时主卡显示真实时钟，不显示 `state.displayTime`。
  - `clockMode='both'` 时主卡主显示 `state.displayTime`，辅显示真实时钟。
  - `timeSize='large'` 时主时间元素带 `data-time-size="large"` 或 class。
  - `fontFamily` 应作为主时间 style 传入。

- [ ] Step 2：在 `FocusTimer.visualContrast.test.tsx` 更新显示面板测试，断言新文案：
  - `时钟制式`
  - `显示秒数`
  - `时间字号`
  - `悬浮窗版式`
  - `悬浮窗任务名`

- [ ] Step 3：运行测试确认失败。

```powershell
npx vitest run src/pages/focus-timer/FocusTimerGardenScene.test.tsx src/pages/FocusTimer.visualContrast.test.tsx --reporter=verbose
```

Expected: FAIL，组件尚未消费显示结果。

- [ ] Step 4：修改 `FocusMainCard` props，接收：
  - `timeDisplay`
  - `displaySettings`
  - `currentTime`
  - 或直接接收已计算好的 `FocusTimeDisplayState`

- [ ] Step 5：修改 `FocusFullscreenScene` 同样接收已计算显示结果。

- [ ] Step 6：在 `FocusTimerGardenScene` 和 `FocusTimer.tsx` 中组合 `buildFocusTimeDisplay(controller.state, displaySettings, currentTime)` 并向子组件传递。

- [ ] Step 7：更新 CSS：
  - `.focus-main-card__time[data-time-size='compact|normal|large']`
  - `.focus-fullscreen-scene__time[data-time-size='compact|normal|large']`
  - 新增辅时间元素样式，保持白字黑影但字号更小。

- [ ] Step 8：重构 `FocusTimerDisplayPanel`：
  - 移除 `clockFormat` props。
  - 新增 `clockHourCycle`、`showClockSeconds`、`timeSize`、`floatingLayoutPreset`、`floatingShowTargetName` props 和回调。
  - 使用 AntD `Radio.Group`、`Switch`、`Select` 或现有控件实现。

- [ ] Step 9：运行定向测试。

```powershell
npx vitest run src/pages/focus-timer/FocusTimerGardenScene.test.tsx src/pages/FocusTimer.visualContrast.test.tsx src/pages/FocusTimer.settingsButtons.test.tsx --reporter=verbose
```

Expected: PASS。

- [ ] Step 10：提交切片。

```powershell
git add src/pages/focus-timer/FocusMainCard.tsx src/pages/focus-timer/FocusFullscreenScene.tsx src/pages/focus-timer/FocusTimerGardenScene.tsx src/pages/focus-timer/FocusTimerDisplayPanel.tsx src/pages/focus-timer/FocusTimerGardenScene.css src/pages/focus-timer/FocusFullscreenScene.css src/pages/focus-timer/FocusTimerGardenScene.test.tsx src/pages/FocusTimer.visualContrast.test.tsx src/pages/FocusTimer.settingsButtons.test.tsx src/pages/FocusTimer.tsx
git commit -m "feat: 让专注显示设置作用于主界面" -m "- 普通主卡和全屏统一消费专注显示计算结果
- 显示面板增加时钟制式、秒数和字号设置
- 补充主界面显示模式回归测试"
```

## 5. Task E：实现悬浮窗本地显示设置 IPC 与窗口三档尺寸

**Files:**
- Modify: `electron/focusFloatingWindow.ts`
- Modify: `electron/focusFloatingWindow.test.ts`
- Modify: `electron/main.ts`
- Modify: `electron/preload.ts`
- Modify: `src/global.d.ts`
- Create: `src/focus-floating/focusFloatingDisplaySettings.ts`

- [ ] Step 1：在 `electron/focusFloatingWindow.test.ts` 添加失败测试：
  - 默认 display settings 为 `{ layoutPreset: 'standard', showTargetName: true }`。
  - `show()` 默认创建 `260x128`。
  - 更新 `layoutPreset='compact'` 后窗口 `setSize(220, 96)` 或重建尺寸为 `220x96`。
  - 更新 `layoutPreset='bar'` 后为 `320x72`。
  - 位置约束按当前 preset 尺寸 clamp。

- [ ] Step 2：运行测试确认失败。

```powershell
npx vitest run --config vitest.electron.config.ts electron/focusFloatingWindow.test.ts --reporter=verbose
```

Expected: FAIL，manager 尚无 display settings。

- [ ] Step 3：实现 `src/focus-floating/focusFloatingDisplaySettings.ts`：
  - 导出默认设置。
  - 导出 preset size map。
  - 导出 normalize 函数。

- [ ] Step 4：修改 `electron/focusFloatingWindow.ts`：
  - 新增 `FOCUS_FLOATING_WINDOW_DISPLAY_KEY = 'focusFloatingWindow.display'`。
  - 构造时读取并归一化本地显示设置。
  - `constrainBoundsToDisplay(bounds, displays, primary, size)` 改为接收当前尺寸。
  - `show()` 使用当前 preset 尺寸创建窗口。
  - `updateDisplaySettings(patch)` 保存 store，通知窗口 renderer，若尺寸变化则 `setSize` 并重新 clamp bounds。
  - `subscribe` 或 callback 由 main IPC 广播到 renderer。

- [ ] Step 5：在 `electron/main.ts` 注册 IPC：
  - `focus-floating:get-display-settings`
  - `focus-floating:update-display-settings`
  - `focus-floating:display-settings` broadcast。

- [ ] Step 6：在 `electron/preload.ts` 暴露：
  - `focusFloatingGetDisplaySettings`
  - `focusFloatingUpdateDisplaySettings`
  - `focusFloatingSubscribeDisplaySettings`

- [ ] Step 7：补充全局 `Window['electronAPI']` 类型。

- [ ] Step 8：运行定向 Electron 测试。

```powershell
npx vitest run --config vitest.electron.config.ts electron/focusFloatingWindow.test.ts electron/main.test.ts --reporter=verbose
```

Expected: PASS。

- [ ] Step 9：提交切片。

```powershell
git add electron/focusFloatingWindow.ts electron/focusFloatingWindow.test.ts electron/main.ts electron/preload.ts src/focus-floating/focusFloatingDisplaySettings.ts src/global.d.ts
git commit -m "feat: 添加悬浮窗显示偏好 IPC" -m "- 悬浮窗版式和任务名显隐保存为本机偏好
- 支持三档固定窗口尺寸和边界约束
- 增加悬浮窗窗口尺寸回归测试"
```

## 6. Task F：接入悬浮窗三档 UI 与基础显示设置

**Files:**
- Modify: `src/focus-floating/FocusFloatingWindowApp.tsx`
- Modify: `src/focus-floating/FocusFloatingWindowApp.css`
- Modify: `src/focus-floating/FocusFloatingWindowApp.test.tsx`
- Modify: `src/test/focusSession.test-utils.ts`
- Optional Modify: `src/pages/focus-timer/useFocusSessionBridge.ts`

- [ ] Step 1：在 `FocusFloatingWindowApp.test.tsx` 添加失败测试：
  - mock `focusFloatingGetDisplaySettings` 返回 `compact`，root 有 `data-layout-preset="compact"`。
  - mock `showTargetName=false`，任务名文本不渲染。
  - mock DB settings 为 `clockMode='clock'`，悬浮窗主时间显示真实时钟，不显示 `snapshot.displayTime`。
  - mock DB settings 为 `both`，主时间显示计时、辅时间显示真实时钟。
  - mock `timeSize='large'` 和 `fontFamily`，主时间节点带对应 data/style。

- [ ] Step 2：运行测试确认失败。

```powershell
npx vitest run src/focus-floating/FocusFloatingWindowApp.test.tsx --reporter=verbose
```

Expected: FAIL，悬浮窗未读取新设置。

- [ ] Step 3：在 `FocusFloatingWindowApp.tsx` 中：
  - 读取 `readSettingsSnapshot()` 获取基础显示设置。
  - 订阅 `focusFloatingSubscribeDisplaySettings` 获取本地小窗设置。
  - 每秒维护 `currentTime`，用于真实时钟。
  - 使用 `buildFocusTimeDisplay(snapshot, displaySettings, currentTime)`。
  - root 加 `data-layout-preset`、`data-time-size`。
  - 主时间用 `style={{ fontFamily: displaySettings.fontFamily }}`。
  - `showTargetName=false` 时不渲染 target 区域。

- [ ] Step 4：重构 CSS：
  - 根尺寸不写死为单一 `260x128`，改为按 `[data-layout-preset]` 设置 `width/height/grid`。
  - body/#root 可用 CSS 变量或 layout class 设置三档尺寸。
  - 标准布局保留当前视觉。
  - 紧凑布局压缩 ring 与按钮间距。
  - 横条布局改为横向信息结构。
  - 所有布局保留 `border-radius: 10px`、透明窗口和柔和内描边。

- [ ] Step 5：运行 renderer 定向测试。

```powershell
npx vitest run src/focus-floating/FocusFloatingWindowApp.test.tsx src/pages/focus-timer/focusDisplaySettings.test.ts --reporter=verbose
```

Expected: PASS。

- [ ] Step 6：提交切片。

```powershell
git add src/focus-floating/FocusFloatingWindowApp.tsx src/focus-floating/FocusFloatingWindowApp.css src/focus-floating/FocusFloatingWindowApp.test.tsx src/test/focusSession.test-utils.ts
git commit -m "feat: 扩展专注悬浮窗显示样式" -m "- 悬浮窗接入共享显示偏好和真实时钟
- 支持任务名显隐与三档固定版式
- 增加悬浮窗显示模式和布局回归测试"
```

## 7. Task G：把悬浮窗设置接入显示面板

**Files:**
- Modify: `src/pages/FocusTimer.tsx`
- Modify: `src/pages/FocusTimer.visualContrast.test.tsx`
- Modify: `src/pages/FocusTimer.settingsButtons.test.tsx`
- Optional Create: `src/pages/focus-timer/useFocusFloatingDisplaySettings.ts`
- Optional Create: `src/pages/focus-timer/useFocusFloatingDisplaySettings.test.tsx`

- [ ] Step 1：写失败测试：显示面板切换悬浮窗版式时调用 `focusFloatingUpdateDisplaySettings({ layoutPreset })`。

- [ ] Step 2：写失败测试：显示面板切换悬浮窗任务名时调用 `focusFloatingUpdateDisplaySettings({ showTargetName })`。

- [ ] Step 3：运行测试确认失败。

```powershell
npx vitest run src/pages/FocusTimer.visualContrast.test.tsx src/pages/FocusTimer.settingsButtons.test.tsx --reporter=verbose
```

Expected: FAIL，面板还未接入本地悬浮窗设置。

- [ ] Step 4：实现页面侧悬浮窗显示设置状态：
  - 优先创建 `useFocusFloatingDisplaySettings.ts`，封装 get/subscribe/update。
  - 若 preload API 不存在，返回默认设置并让 setter no-op。

- [ ] Step 5：`FocusTimer.tsx` 将 floating display settings 传入 `FocusTimerDisplayPanel`。

- [ ] Step 6：`FocusTimerDisplayPanel` 的悬浮窗控件调用对应 setter。

- [ ] Step 7：运行定向测试。

```powershell
npx vitest run src/pages/focus-timer/useFocusFloatingDisplaySettings.test.tsx src/pages/FocusTimer.visualContrast.test.tsx src/pages/FocusTimer.settingsButtons.test.tsx --reporter=verbose
```

Expected: PASS。

- [ ] Step 8：提交切片。

```powershell
git add src/pages/FocusTimer.tsx src/pages/focus-timer/useFocusFloatingDisplaySettings.ts src/pages/focus-timer/useFocusFloatingDisplaySettings.test.tsx src/pages/focus-timer/FocusTimerDisplayPanel.tsx src/pages/FocusTimer.visualContrast.test.tsx src/pages/FocusTimer.settingsButtons.test.tsx
git commit -m "feat: 在显示面板配置悬浮窗样式" -m "- 显示设置面板集中管理悬浮窗版式和任务名
- 页面侧订阅悬浮窗本地显示偏好
- 补充悬浮窗设置入口回归测试"
```

## 8. Task H：文档同步与防复犯回填

**Files:**
- Modify: `docs/ai/ARCHITECTURE.md`
- Modify: `docs/ai/DATA_MODEL.md`
- Modify: `docs/ai/FEATURE_MAP.md`
- Modify: `docs/ai/GUARDRAILS.md`
- Modify: `docs/ai/TESTING.md`
- Modify: `docs/product/modules/focus-timer.md`

- [ ] Step 1：更新架构文档：说明基础显示偏好进入 `settings.focus.display`，悬浮窗 display 偏好由 Electron store 保存。

- [ ] Step 2：更新数据模型文档：补充 `focus.display` 属于 userSettings；`focusFloatingWindow.display` 属于设备本地偏好。

- [ ] Step 3：更新 FEATURE_MAP / TESTING：加入 `focusDisplaySettings`、`useFocusDisplaySettings`、`useFocusFloatingDisplaySettings` 和相关测试入口。

- [ ] Step 4：更新 GUARDRAILS：
  - 记录本次关键错误：显示设置只保存但未被主卡/全屏/悬浮窗消费。
  - 防复犯：改显示设置必须检查三处渲染面和悬浮窗独立 renderer。

- [ ] Step 5：更新产品文档：描述计时 / 时钟 / 全部、秒数开关、字号、悬浮窗三档、任务名显隐。

- [ ] Step 6：提交切片。

```powershell
git add docs/ai/ARCHITECTURE.md docs/ai/DATA_MODEL.md docs/ai/FEATURE_MAP.md docs/ai/GUARDRAILS.md docs/ai/TESTING.md docs/product/modules/focus-timer.md
git commit -m "docs: 记录专注显示设置与悬浮窗样式" -m "- 补充专注显示偏好的数据归属
- 记录悬浮窗本地版式设置边界
- 回填显示设置不生效的防复犯规则"
```

## 9. Task I：视觉 QA 与最终验证

**Files:**
- No tracked source changes unless validation reveals a bug.

- [ ] Step 1：运行设置与显示定向测试。

```powershell
npx vitest run src/shared/settings.test.ts src/pages/focus-timer/focusDisplaySettings.test.ts src/pages/focus-timer/useFocusDisplaySettings.test.tsx src/pages/focus-timer/useFocusFloatingDisplaySettings.test.tsx --reporter=verbose
```

Expected: PASS。

- [ ] Step 2：运行专注主界面与悬浮窗 renderer 测试。

```powershell
npx vitest run src/pages/focus-timer/FocusTimerGardenScene.test.tsx src/pages/FocusTimer.visualContrast.test.tsx src/pages/FocusTimer.settingsButtons.test.tsx src/focus-floating/FocusFloatingWindowApp.test.tsx --reporter=verbose
```

Expected: PASS。

- [ ] Step 3：运行 Electron 定向测试。

```powershell
npx vitest run --config vitest.electron.config.ts electron/focusFloatingWindow.test.ts electron/main.test.ts --reporter=verbose
```

Expected: PASS。

- [ ] Step 4：使用 Playwright fallback 做悬浮窗三档视觉 QA：
  - 启动 renderer-only Vite 到 `http://127.0.0.1:5180`。
  - 打开 `/?focusFloating=1`。
  - 通过 mock API 分别验证 `compact`、`standard`、`bar`。
  - 保存截图到 `%TEMP%\lifemanager-focus-display-qa\`。
  - 检查 page identity、非空、无 overlay、console clean、三档尺寸、圆角、无白边、按钮可点击。

- [ ] Step 5：运行完整收尾验证。

```powershell
npm run lint
npm run test
npm run build
```

Expected: exit code 0。若 `build` 生成 `dist/`、`dist-electron/`、`release/`，不要提交。

- [ ] Step 6：检查仓库状态。

```powershell
git status --short
```

Expected: 无未提交源码改动；构建产物未进入待提交状态。

- [ ] Step 7：最后运行启动验证。

```powershell
npm run dev
```

Expected: Vite dev server ready 且 Electron 启动成功。该命令必须是最后一个验证命令；之后只允许做进程清理。

- [ ] Step 8：最终交付说明：
  - 列出提交。
  - 列出通过的测试和构建命令。
  - 给出 Playwright 截图路径。
  - 明确说明未手工覆盖的 Windows 实机路径。
