# 强调色与设置模块

适用范围：修改强调色系统、固定浅色视觉基底、设置保存、用户选项分组与 AI 连接配置

最后更新时间：2026-11-27

> **温室拆除标注（2026-11-27）**：温室系统已整体拆除，设置弹窗现为纸面 `PaperModal`；旧 `user-options-greenhouse__*` 类名为沿用旧名以兼容既有测试，不代表温室视觉还在。五主题只改强调色。


## 1. 模块角色

该模块负责：

- 固定浅色产品基底与强调色 CSS 变量
- tooltip / popover / 滚动条等全局样式基线
- 用户选项弹窗与设置写回
- AI provider 配置、连接验证和模型发现

## 2. 关键文件

### 强调色上下文

- `src/context/ThemeProvider.tsx`
- `src/context/ThemeContext.tsx`

### 全局样式

- `src/styles/themes.css`
- `src/index.css`
- `src/hooks/useTransientScrollbar.ts`

### 设置入口

- `src/components/UserOptionsModalContent.tsx`
- `src/components/settings/UserOptions*.tsx`

### 数据与类型

- `src/types/index.ts`（`AppSettings`）
- `src/commands/settings.ts`
- `src/shared/settings.ts`

## 3. 当前实现心智模型

### 3.1 用户选项分组与可见命名

当前 UI 分组已收口为：

- `基础设置`
- `显示设置`
- `时间设置`
- `专注设置`
- `AI 助手`
- `数据设置`
- `关于与版本`

说明：

- `focus` tab key 保持不变，仅显示名改为 `专注设置`
- 历史 `notifications` tab 会归并映射到 `schedule`

### 3.2 全局 tooltip / passive popover 纸面气泡基线（历史称温室绿色气泡，2026-11-27 温室拆除后为纸面气泡）

样式统一在 `src/index.css`：

- `.ant-tooltip`
- `.ant-popover:not(.ant-popconfirm)`

`Popconfirm` 仍保持独立样式，不并入 Tooltip / passive popover 温室绿色体系。

Tooltip 使用单一连续表面：主体取消独立阴影与描边，隐藏 AntD 独立箭头，由 Tooltip 根层生成同色延展箭头并统一投影；Popover 仍保留自己的主体/箭头结构。

### 3.3 transient scrollbar（滚动显隐）体系

- 滚动容器通过 `useTransientScrollbar` 控制 `is-scrolling`
- CSS 只显示 thumb，轨道/角落/箭头隐藏
- 适用于 DailySummary、FocusTimer、TaskManager、UserOptions 等主容器

### 3.4 AI 配置与连接结果

AI 设置通过 `UserOptionsAiTab`：

- provider/baseUrl/model/apiKey
- 连接测试四态结果（成功/警告/失败/未验证）
- 运行时能力判断依赖最近验证结果，不只看 preset

### 3.5 外观策略

当前外观策略是固定浅色基底加可变强调色：

- 背景、容器、侧边栏和页面基底固定为浅色
- 强调色只影响按钮、选中态、强调文字、进度、状态点和少量图表色
- 设置页不再提供自动外观或暗色入口
- `settings.general.theme` 仍是兼容字段名；当前产品语义是 accent color
- 旧值 `soil / dark / auto / system / light` 只做读取兼容，归一为 `emerald`

## 4. 高频修改场景

### 4.1 改强调色变量或浅色基底

先看：

- `src/styles/themes.css`
- `src/context/ThemeProvider.tsx`

### 4.2 改 tooltip / popover / 滚动条视觉

先看：

- `src/index.css`
- `src/hooks/useTransientScrollbar.ts`

### 4.3 改用户选项布局、分组和字段

先看：

- `src/components/UserOptionsModalContent.tsx`
- `src/components/settings/UserOptionsDisplayTab.tsx`
- `src/components/settings/UserOptionsFocusTab.tsx`
- `src/components/settings/UserOptionsDataTab.tsx`

### 4.4 改 AI 设置、连接测试和模型发现

先看：

- `src/components/settings/UserOptionsAiTab.tsx`
- `src/services/aiConnectionValidation.ts`
- `src/services/aiModelDiscovery.ts`
- `src/shared/ai/providerPresets.ts`

## 5. 高频测试入口

- `src/components/UserOptionsModal.*.test.tsx`
- `src/components/UserOptionsModal.aiSettings.test.tsx`
- `src/components/UserOptionsModal.lazyTabs.test.tsx`
- `src/App.aiAssistantSurface.test.tsx`

## 6. 搜索关键词

- `normalizeUserOptionsTab`
- `normalizeThemeAccent`
- `general.theme`
- `aiValidationResult`
- `notifyFocusReminderInterval`
- `transient-scrollbars`
- `ant-popover:not(.ant-popconfirm)`
