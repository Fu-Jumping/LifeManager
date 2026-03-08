# LifeManager - 个人成长与数字花园

LifeManager 是一款专为个人成长设计的桌面应用程序。它将传统的“效率工具”概念转化为温馨的“数字花园”，帮助你培养习惯、管理任务，并以自然、呼吸式的界面追踪你的成长旅程。

## 核心理念：数字花园

我们将任务和习惯视为花园中的植物。LifeManager 的界面会随昼夜更替而律动，从薄雾清晨到厚土深夜，主题色彩自动流转，为你提供一个平静且专注的数字化生活空间。

## 主要功能

- **🌱 任务管理 (TaskManager)**:
  - 支持看板模式、四象限视图及场景分类。
  - **新增：进度型任务**。针对需要长期跟进的项目，支持记录阶段性进展，自动计算完成度。
  - 灵活的任务日期配置与拖拽排序。

- **⏱️ 专注计时 (Focus Timer)**:
  - 集成番茄钟与自定义计时器。
  - 支持手动补录漏记的专注时长，确保成长记录的完整性。

- **📝 每日总结 (Daily Summary)**:
  - 自动聚合当日所有活动：任务完成情况、专注时长、饮食与睡眠记录。
  - 支持“昨日/今日/往日”视图快速切换，帮助你进行深度回顾。
  - 明日计划同步，实现无缝的任务衔接。

- **📊 数据统计与洞察 (Statistics)**:
  - 可视化展示生产力趋势。
  - 涵盖专注时长分布、项目进度追踪、睡眠质量分析及饮食摄入统计。
  - 支持周报/月报导出，留存你的成长轨迹。

- **🥗 饮食与饮水追踪 (Diet & Water)**:
  - 记录每日三餐与饮水量，关注你的身体健康。
  - 提供直观的饮食时间轴视图。

- **🎨 动态植物主题**:
  - 界面根据一天中的时间自动调整：
    - **薄雾 (05:00 - 08:00)**: 朦胧低对比，温和唤醒。
    - **日出 (08:00 - 11:00)**: 琥珀暖色，开启希望。
    - **翡翠 (11:00 - 14:00)**: 清爽翠绿，高效办公。
    - **晴空 (14:00 - 16:00)**: 明亮天蓝，深度专注。
    - **日落 (16:00 - 19:00)**: 晚霞紫调，静心沉淀。
    - **厚土 (19:00 - 05:00)**: 护眼暗色，安心休憩。

## 技术栈

- **运行时**: Electron ^40.1.0
- **前端**: React ^19.2.0 + TypeScript ~5.9.3
- **构建工具**: Vite ^7.2.4 (配合 `vite-plugin-electron`)
- **UI 框架**: Ant Design ^6.2.2 + Tailwind CSS
- **数据存储**: LowDB ^7.0.1 (本地 JSON 存储)
- **测试**: Vitest ^4.0.18 + React Testing Library

## 快速开始

### 开发环境

1. 安装依赖：`npm install`
2. 启动开发服务器：`npm run dev`

### 构建与打包

1. 运行测试：`npm test`
2. 执行打包：`npm run build`
   - 打包产物将生成在 `release/2.2.0/` 目录下。

---

## 版权声明 / Copyright Notice

**版权所有 © 2026 付赞平。保留所有权利。**
本软件及其相关文档的所有权归付赞平所有。未经作者明确书面许可，严禁对本软件进行任何形式的复制、修改、分发、出版或销售。任何未经授权的使用行为均视为侵权，作者保留追究法律责任的权利。

**Copyright © 2026 Fu Zanping. All Rights Reserved.**
This software and its associated documentation are the exclusive property of Fu Zanping. Any unauthorized reproduction, modification, distribution, publication, or sale of this software, in any form, is strictly prohibited without prior written permission from the author. Unauthorized use will be considered an infringement, and the author reserves the right to pursue legal action.
