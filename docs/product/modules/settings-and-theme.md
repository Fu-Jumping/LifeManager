# 用户选项与强调色

最后更新时间：2026-12-24

> 纸面底色、文字和线条保持暖白（浅色）与暖炭（深色）中性；6 套主题强调色独立组合并支持「随一天时间流转」。

## 产品定位

`用户选项` 是桌面端的全局设置中心（支持 `Ctrl + ,` / `Cmd + ,` 随时唤起），采用无顶栏、无底部强制保存栏的现代桌面分栏形态，所有常规设置即时自动保存。

## 界面结构

左侧为 `218px` 全高贯穿侧栏，顶部提供圆角搜索框（按 `/` 聚焦，支持多词检索与无命中空态），下方分 3 组展示 7 个分区：

1. `通用`（个人资料、首页问候语微缩抬头实时预览、关闭窗口行为、启动动画、提示音与音量试听）
2. `外观`（4 档内联 SVG 外观模式卡、单行 6 色「一日天色滑轨」、左减右加界面缩放步进器、2×4 每日总结显示板块开关网格）
3. `时间与日程`（周历显示范围、每周起始日、新的一天动态分界说明、时间制、4 张实时样例日期卡与分隔符联动）
4. `专注与提醒`（默认专注时长、手动补录、番茄钟循环触觉步进器与实时节律总结、每日总结/专注久坐/每周复盘三项内联提醒）
5. `AI 助手`（厂商选择与深色图标反色适配、接口地址与模型拉取、API Key 显隐与加密保存、连接测试、流式与健康写入开关、分段默认回复篇幅、渐进展开联网搜索、卡片外标题+折叠面板外部桌面 AI 协同）
6. `数据与备份`（本机数据概览、纯等宽默认导出目录、完整备份包 `.zip` / JSON 导出、备份恢复、危险区域清空数据）
7. `关于`（应用版本信息、纯净上下细线格言、原生折叠常用快捷键）

右侧每个一级分区标题独立展示，所有二级子分区标题位于卡片外部，子分区之间保持明确留白；窄屏下侧栏自动收为顶部横向可滚胶囊栏。

## 关键交互规则

- **即时自动保存**：开关、单选、滑轨、下拉、缩放、头像与导出目录立即落盘；文本输入防抖 350ms 并在失焦/回车/关窗时冲刷；右上角以纯文字 + 细圆点提示状态（零带色文字胶囊徽章）。
- **串行合并保护**：保存队列落盘前读取最新本地数据库快照并增量合并本中心改动，避免覆盖后台更新的缩放比例或周复盘提示日期。
- **密钥与危险操作保护**：API Key 走本机系统加密存储；Tavily 密钥有未保存草稿时关窗弹出二次确认；清空所有数据仍需手动输入“删除”。
- **视觉克制原则**：不使用带色文字胶囊徽章、不使用左侧彩色引用竖条、不在卡片内堆叠沉闷深灰条块；深色暖炭下自动提亮 OpenAI 单色图标。

## 当前实现映射

- `src/components/UserOptionsModalContent.tsx`
- `src/components/settings/settingsSearch.ts`
- `src/components/settings/useSettingsAutosave.ts`
- `src/components/settings/SettingsControls.tsx`
- `src/components/settings/UserOptionsGeneralTab.tsx`
- `src/components/settings/UserOptionsDisplayTab.tsx`
- `src/components/settings/UserOptionsScheduleTab.tsx`
- `src/components/settings/UserOptionsFocusTab.tsx`
- `src/components/settings/UserOptionsAiTab.tsx`
- `src/components/settings/ExternalAgentStatusPanel.tsx`
- `src/components/settings/UserOptionsDataTab.tsx`
- `src/components/settings/UserOptionsAboutTab.tsx`
- `src/components/settings/settings-paper.css`
