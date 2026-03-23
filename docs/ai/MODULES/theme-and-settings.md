# 主题与设置模块

适用范围：修改主题系统、全局外观、设置保存、界面偏好

最后更新时间：2026-03-22

## 1. 模块角色

该模块负责：

- 全局主题切换
- CSS 变量映射
- 用户设置面板
- 与 settings DB 的联动

## 2. 关键文件

### React 上下文

- `src/context/ThemeProvider.tsx`
- `src/context/ThemeContext.tsx`

### 样式

- `src/styles/themes.css`
- `src/index.css`

### 设置 UI

- `src/components/UserOptionsModal.tsx`
- `src/components/UserOptionsModalContent.tsx`
- `src/components/settings/*`

### 数据与类型

- `src/types/index.ts` 中的 `AppSettings`
- `src/services/db.ts`

## 3. 当前实现心智模型

### 3.1 主题状态由 React 驱动，样式由 CSS 变量消费

如果出现：

- 浅色 / 深色异常
- 局部组件颜色不对
- Notes 主题绑定异常

通常要同时检查：

- `ThemeProvider`
- `themes.css`
- 目标页面 / 组件自己的 CSS

### 3.2 设置主数据在 lowdb

设置的读写一般经过：

- `src/services/db.ts`
- `window.electronAPI.dbUpdate`

### 3.3 一些设置会直接影响行为

例如：

- `schedule.dayStartHour`
- `interface.showSplashScreen`
- `focus.sounds.volume`
- 通知配置

## 4. 高频修改场景

### 4.1 改主题切换或主题变量

先看：

- `src/context/ThemeProvider.tsx`
- `src/styles/themes.css`

### 4.2 改设置项表单

先看：

- `src/components/UserOptionsModalContent.tsx`
- `src/types/index.ts`

### 4.3 改按钮音效、启动页、通知等界面设置

先看：

- `src/components/UserOptionsModalContent.tsx`
- `src/App.tsx`

## 5. 高频测试入口

- `src/components/UserOptionsModal*.test.tsx`
- Notes / Theme 绑定相关测试
- 需要时结合页面回归测试

## 6. 搜索关键词

- `ThemeProvider`
- `showSplashScreen`
- `buttonSfxEnabled`
- `theme`
- `settings`
