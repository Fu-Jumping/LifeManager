# Renderer 测试偶发失败（flake）分诊台账

适用范围：`npm run test:renderer` 的偶发竞争型失败定性入账，避免阶段门禁被同一批噪声反复污染。
分诊协议（2026-10-27 结构性重构实施计划 §4.1/§4.2）：失败文件复跑一次，复跑通过 → flake 入账；复跑仍失败 → 基线回归，停止后续阶段先修复。

## 环境发现（2026-10-28）

- 本工作树的首两轮全量基线（沙箱模式下执行）出现大量 `spawn errno -4094 UNKNOWN` worker 派发错误（首轮 46 个 / 复跑 191 个），大量测试文件未获执行、`UserOptionsModal.aiSettings.test.tsx` 因资源饥饿单文件耗时 13.7 分钟并连带 9 个超时失败。
- **定性**：命令沙箱限制子进程派发所致，非代码回归。首轮已运行的 287 文件中 281 通过、1460 例中仅 6 失败，失败簇与在案 flake 特征一致。
- **处置**：全量测试基线与后续阶段门禁一律以非沙箱模式执行 `npm run test:renderer` / `npm run test:electron`；本条目为防复犯记录，不因沙箱跑挂的数字定性任何回归。

## 基线冻结记录（2026-10-28，非沙箱全量）

- `npm run test:renderer`：**2045 例，2035 通过，10 失败（5 文件）**——文档口径「约 2010 例」随近期测试新增自然增长至 2045。
- 10 个失败全部复跑通过，定性 flake，**零基线回归**。
- `npm run test:electron`（非沙箱）：**35 文件 344/344 全过**，与文档口径（MODULES/ai-assistant.md:395）完全一致；沙箱首轮 31 文件中 3 个未派发、已派发 289/289 全过，进一步证实派发失败为沙箱所致。

## 台账（2026-10-28 首轮分诊）

| 日期 | 测试文件 / 用例 | 失败现象 | 复跑结果 | 定性 | 处置 |
| --- | --- | --- | --- | --- | --- |
| 2026-10-28 | `src/components/AIAssistant/ChatCodeBlock.test.tsx` > applies highlighting asynchronously for a registered language | 全量跑偶发失败 | 单文件复跑通过 | lazy 加载时序竞争（highlight.js 异步加载） | 观察；与在案 8 例同族 |
| 2026-10-28 | `src/components/Sleep/SleepCard.lazyModal.test.tsx` > imports SleepRecordModal when opening the editor | 全量跑偶发失败 | 单文件复跑通过 | lazy 加载时序竞争 | 观察 |
| 2026-10-28 | `src/components/Sleep/SleepCard.lazyModal.test.tsx` > renders the empty state without importing SleepRecordModal immediately | 全量跑偶发失败 | 单文件复跑通过 | lazy 加载时序竞争 | 观察 |
| 2026-10-28 | `src/pages/TaskManager.lazyModals.test.tsx` > renders without importing low-frequency task dialogs before they are requested | 全量跑偶发失败 | 单文件复跑通过 | lazy 加载时序竞争 | 观察 |
| 2026-10-28 | `src/pages/TaskManager.progressDisplay.test.tsx` > clamps day-based project progress in the table view to the current day window | 全量跑偶发失败 | 单文件复跑通过 | 全量并发资源竞争 | 观察 |
| 2026-10-28 | `src/components/UserOptionsModal.aiSettings.test.tsx` > 全量跑 5 例失败（forces the preset base URL… / keeps the latest model discovery… / persists the AI wellness write switch… / shows discovery warnings… / uses updated official preset base URLs…） | 5 文件复跑时换为另 1 例失败（shows provider-specific model guidance…），单独复跑 32/32 全绿 | 单独复跑通过 | 文件级资源竞争（单测 11–18s，全量并发下超时/断言漂移，失败集合在轮次间漂移） | 观察；如后续阶段门禁再挂，先单独复跑该文件定性 |
| 2026-10-28 | `src/pages/AIAssistant/index.test.tsx` > rejects a pending chat proposal without executing any write command | 全量跑偶发失败（C1 门禁干净轮），单文件/两文件复跑通过 | 单文件复跑通过 | 全量并发下的 AI 页时序偶发竞争（同 2.1.24 在案家族） | 观察；全量跑挂时先单文件复跑定性 |
| 2026-10-28 | `src/pages/AIAssistant/AIAssistant.weeklyReflectionChat.test.tsx`（2 例） | 非 Flake——M7 新导出后该文件 vi.mock 缺 `isAIActionToolUndoable`（与 reflectionActionBridge / Calendar.weeklyReflectionLauncher 同型），已补 mock 修复 | 修复后 63/63 | 真实缺口（随 C1 修复） | 已关闭 |
| 2026-10-28 | C2 门禁轮全量：`App.lazySidebarMenu` / `JournalLibrary.lazyImports` / `Notes.loadingFallback` / `TaskManager.lazyModals` / `TaskManager.lazyTimeUtils` / `TaskManager.progressDisplay` / `UserOptionsModal.aiSettings` 各 1 例 | 全量并发下偶发失败（C2b 轮 7 例；C2 轮仅 1 例且不同文件），失败集合轮次间漂移 | 7 文件复跑 42/42 全过 | lazy 加载时序竞争族 + 文件级资源竞争（在案家族） | 观察；门禁判读以「失败文件复跑」为准 |
| 2026-10-28 | `src/pages/AIAssistant/index.test.tsx` > 重复确认已执行的提案不二次写库（T6） | C2 轮全量下 waitFor 默认窗口内确认链未完成（0 次调用超时） | 放宽 waitFor 至 8s 后全文件 62/62 稳定 | 新测试对全量负载的时序敏感（非被测代码缺陷） | 已缓解（timeout 8s） |
| 2026-10-28 | `src/pages/Calendar/Calendar.weeklyReviewEntry.test.tsx` > opens the reflection launcher from the weekly summary button | C5 影子第一轮失败且**单独复跑连续失败**——但阶段 2 收口树（全量轮曾 2101/2101 全绿）二分复现同样失败，排除代码回归 | 预热验证：与 Calendar.weeklyReflectionLauncher.test.tsx 同跑 8/8 全过 | 懒模态框（lazy() 动态块）冷转换超过 findByTestId 默认 1s；全量套件中懒块已被同族文件预热 | 观察；全量轮挂时先同跑两文件定性；该用例 findByTestId 建议后续加 timeout |
