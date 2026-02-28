# LifeManager 2.0 - 动态植物色彩体系设计方案

## 1. 核心目标 (Objectives)

本方案旨在实现《LifeManager 2.0 - Botanical Edition》中的视觉升级，构建一套**动态、可配置、自然呼吸**的色彩系统。

*   **多主题支持**：支持"深壤 (Soil)"、"翠叶 (Emerald)"等多套预设。
*   **时间流转 (Circadian Rhythm)**：模拟一天从晨曦到深夜的光影变化，自动切换配色。
*   **技术平滑过渡**：采用 CSS Variables + Tailwind CSS + Ant Design Token 的混合架构，确保不破坏现有功能。

---

## 2. 色彩体系定义 (Color System Definition)

我们将色彩抽象为**语义化变量 (Semantic Variables)**，而非固定的 Hex 值。

### 2.1 语义角色 (Semantic Roles)

| CSS Variable | Tailwind Class | 说明 | 对应植物隐喻 |
| :--- | :--- | :--- | :--- |
| `--color-primary` | `text-primary` / `bg-primary` | 主色调，用于按钮、高亮 | 鲜活的叶片 / 花朵 |
| `--color-bg-layout` | `bg-layout` | 应用整体背景色 | 晨雾 / 夜空 / 土壤 |
| `--color-bg-sider` | `bg-sider` | 侧边栏背景 | 森林深处 / 树干 |
| `--color-bg-container`| `bg-container` | 卡片/内容容器背景 | 玻璃温室 / 水面 |
| `--color-text-main` | `text-main` | 主要文字 | 树皮 / 腐殖质 |
| `--color-text-secondary`| `text-secondary` | 次要文字 | 阴影 / 苔藓 |
| `--color-border` | `border-base` | 边框/分割线 | 陶土 / 石块 |

### 2.2 配色方案预设 (Theme Presets)

#### 🟤 方案 B: 深壤 (Deep Soil - Night Mode)
*对应深夜，降低蓝光，模拟植物根系在土壤中的休眠。*
*   **Primary**: `#34D399` (Emerald 400 - 荧光藻)
*   **Bg Layout**: `#1F2937` (Gray 800 - 深夜)
*   **Bg Sider**: `#111827` (Gray 900 - 暗处)
*   **Bg Container**: `#374151` (Gray 700 - 石头)
*   **Text Main**: `#F3F4F6` (Gray 100)

#### 🌫️ 方案 E: 晨雾 (Mist - Early Morning Mode)
*05:00 - 08:00，灰白色调，清晨的静谧与朦胧。*
*   **Primary**: `#64748b` (Slate 500)
*   **Bg Layout**: `#f8fafc` (Slate 50)
*   **Bg Sider**: `#475569` (Slate 600)
*   **Bg Container**: `#ffffff`
*   **Text Main**: `#1e293b` (Slate 800)

#### 🌅 方案 C: 朝阳 (Sunrise - Morning Mode)
*08:00 - 11:00，温暖、柔和，唤醒感。*
*   **Primary**: `#F59E0B` (Amber 500 - 初阳)
*   **Bg Layout**: `#FFFBEB` (Amber 50 - 暖光)
*   **Bg Sider**: `#78350F` (Amber 900 - 树干)
*   **Bg Container**: `#FFFFFF`
*   **Text Main**: `#451A03` (Amber 950)

#### 🌿 方案 A: 翠叶 (Emerald - Day Mode)
*11:00 - 14:00，正午阳光充足的生长时刻。*
*   **Primary**: `#10B981` (Emerald 500)
*   **Bg Layout**: `#F0FDF4` (Emerald 50 - 晨雾)
*   **Bg Sider**: `#064E3B` (Emerald 900 - 深林)
*   **Bg Container**: `#FFFFFF` (纯净)
*   **Text Main**: `#1F2937` (Gray 800)

#### 🌌 方案 F: 晴空 (Clear Sky - Afternoon Mode)
*14:00 - 16:00，清澈蓝天，专注与宁静。*
*   **Primary**: `#0EA5E9` (Sky 500)
*   **Bg Layout**: `#F0F9FF` (Sky 50)
*   **Bg Sider**: `#0C4A6E` (Sky 900)
*   **Bg Container**: `#FFFFFF`
*   **Text Main**: `#0C4A6E` (Sky 950)

#### 🌇 方案 D: 暮光 (Sunset - Evening Mode)
*16:00 - 19:00，紫色调与橙色交织，平静。*
*   **Primary**: `#8B5CF6` (Violet 500 - 薰衣草)
*   **Bg Layout**: `#F5F3FF` (Violet 50)
*   **Bg Sider**: `#4C1D95` (Violet 900)
*   **Bg Container**: `#FFFFFF`
*   **Text Main**: `#1F2937`

---

## 3. 技术架构设计 (Technical Architecture)

### 3.1 核心状态管理 (ThemeContext)

创建一个全局 `ThemeContext` 来管理当前的主题状态。

```typescript
type ThemeMode = 'auto' | 'manual';
type ThemePreset = 'emerald' | 'soil' | 'mist' | 'sunrise' | 'sunset';

interface ThemeState {
  mode: ThemeMode;
  currentTheme: ThemePreset; // 实际渲染的主题
  selectedTheme: ThemePreset; // 用户手动选择的主题（当 mode=manual 时生效）
}
```

### 3.2 自动切换逻辑 (Time-based Logic)

实现 `useTimeBasedTheme` hook，根据系统时间返回对应的 `ThemePreset`。

```typescript
// 伪代码逻辑
const getAutoTheme = (): ThemePreset => {
  const hour = new Date().getHours();
  if (hour >= 5 && hour < 8) return 'mist';
  if (hour >= 8 && hour < 11) return 'sunrise';
  if (hour >= 11 && hour < 16) return 'emerald';
  if (hour >= 16 && hour < 19) return 'sunset';
  return 'soil'; // 19:00 - 05:00
};
```

### 3.3 CSS Variables 注入策略

我们将使用 React 的 `useLayoutEffect` 或直接在 `index.css` 中定义类名来切换 CSS 变量。

**推荐方案：Data Attribute 切换**
在 `<html>` 或 `<body>` 标签上通过 Context 动态挂载 `data-theme="emerald"`。

```css
/* src/styles/themes.css */
:root {
  /* Default (Emerald) */
  --color-primary: #10B981;
  --color-bg-layout: #F0FDF4;
  /* ... */
}

[data-theme='soil'] {
  --color-primary: #34D399;
  --color-bg-layout: #1F2937;
  /* ... */
}

[data-theme='sunrise'] {
  /* ... */
}
```

### 3.4 框架集成 (Tailwind & Ant Design)

#### Tailwind Config
修改 `tailwind.config.js`，让工具类引用 CSS 变量。

```javascript
module.exports = {
  theme: {
    extend: {
      colors: {
        primary: 'var(--color-primary)',
        layout: 'var(--color-bg-layout)',
        sider: 'var(--color-bg-sider)',
        container: 'var(--color-bg-container)',
        // ...
      }
    }
  }
}
```

#### Ant Design ConfigProvider
Ant Design 需要 JS 对象形式的 Token。我们需要一个 `themeMap` 将预设名称映射为 Antd 的 `ThemeConfig` 对象。

```typescript
const getAntdTheme = (preset: ThemePreset): ThemeConfig => {
  const colors = PALETTES[preset];
  return {
    token: {
      colorPrimary: colors.primary,
      colorBgLayout: colors.bgLayout,
      colorBgContainer: colors.bgContainer,
      // ...
    },
    algorithm: preset === 'soil' ? theme.darkAlgorithm : theme.defaultAlgorithm
  };
};
```

---

## 4. 实施步骤与兼容性保障

### ⚠️ 关键原则：不破坏现有功能
由于项目中存在大量 Inline Style (如 `style={{ color: '#10B981' }}`) 和硬编码 Hex，我们不能一次性删除它们。

### Step 1: 基础设施搭建 (Infrastructure)
1.  创建 `src/styles/themes.css` 定义 CSS 变量。
2.  创建 `src/context/ThemeContext.tsx` 实现逻辑。
3.  在 `App.tsx` 外层包裹 `<ThemeProvider>`。
4.  修改 `tailwind.config.js`。

### Step 2: 渐进式迁移 (Incremental Migration)
1.  **Ant Design 全局配置**：优先替换 `src/theme.ts`，这会立即影响所有标准 Antd 组件。
2.  **全局 CSS**：修改 `src/index.css`，将硬编码颜色替换为 `var(...)`。
3.  **组件级重构**：
    *   扫描 `src/components` 和 `src/pages`。
    *   将 `style={{ color: '#10B981' }}` 替换为 `className="text-primary"` 或 `style={{ color: 'var(--color-primary)' }}`。
    *   **重点关注**：`WeekView`, `DailySummary`, `Sidebar` 等高频组件。

### Step 3: 用户设置界面 (Settings UI)
1.  在设置页新增“外观”板块。
2.  提供“跟随时间 (Auto)”开关。
3.  提供手动主题选择器（色块预览）。

---

## 5. 预期效果 (Expected Outcome)

完成改造后：
1.  **清晨 (08:00)**：用户打开应用，看到温暖的琥珀色调，提示语 "Good Morning, Time to grow."。
2.  **工作 (14:00)**：界面自动转为清新的翠绿色，保持专注高效。
3.  **深夜 (23:00)**：界面自动变为深色模式，保护视力，隐喻植物休眠。
4.  **一致性**：无论是 Antd 组件还是自定义 Div，颜色均保持同步。
