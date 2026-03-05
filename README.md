# LifeManager 2.0 - Botanical Edition

LifeManager is a desktop application designed for personal growth and life management, transforming the cold "efficiency tool" concept into a warm "digital garden". It helps you cultivate habits, manage tasks, and track your growth journey with a natural, breathing interface.

## Core Philosophy: Digital Garden

The application treats your tasks and habits like plants in a garden. The interface reflects the circadian rhythm, changing themes from the misty morning to the deep soil of the night, providing a calm and focused environment for your daily life.

## Key Features

- **🌱 Task Management**: Create, organize, and prioritize tasks. Support for Kanban-style status updates and drag-and-drop sorting.
- **⏱️ Focus Timer**: Integrated Pomodoro and custom timer to help you stay in the flow. Includes supplementary record entry for missed sessions.
- **📝 Daily Summary**: A dedicated space for daily reviews and planning for tomorrow.
- **📊 Statistics & Insights**: Visualize your productivity with detailed charts for tasks, focus duration, and habit consistency.
- **🥗 Diet & Water Tracking**: Log your meals and hydration intake to maintain a healthy lifestyle.
- **🎨 Dynamic Botanical Themes**: The interface automatically adapts to the time of day:
  - **Mist (05:00 - 08:00)**: Calm and low contrast for waking up.
  - **Sunrise (08:00 - 11:00)**: Warm amber tones for a hopeful start.
  - **Emerald (11:00 - 14:00)**: Fresh green for high efficiency (Day Mode).
  - **Sky (14:00 - 16:00)**: Clear blue for deep focus.
  - **Sunset (16:00 - 19:00)**: Purple hues for reflection.
  - **Soil (19:00 - 05:00)**: Dark mode for eye protection and rest.

## Tech Stack

- **Runtime**: Electron ^40.1.0
- **Frontend**: React ^19.2.0 + TypeScript ~5.9.3
- **Build Tool**: Vite ^7.2.4 (with `vite-plugin-electron`)
- **UI Framework**: Ant Design ^6.2.2 + Tailwind CSS
- **Data Storage**: LowDB ^7.0.1 (Local JSON storage)
- **Testing**: Vitest ^4.0.18 + React Testing Library

## Getting Started

### Prerequisites

- Node.js 18+ (LTS recommended)

### Installation

Clone the repository and install dependencies:

```bash
npm install
```

### Development

Start the development server (Vite + Electron):

```bash
npm run dev
```

### Build & Release

Run tests:

```bash
npm test
```

Build for production (TypeScript compile + Vite build + Electron builder):

```bash
npm run build
```

The build artifacts will be available in:
- `dist/`: Web resources
- `dist-electron/`: Main process resources
- `release/<version>/`: Final installers

## Documentation

- [Design Philosophy & Upgrade Plan](docs/DESIGN_UPGRADE_BOTANICAL.md)
- [Theme System Design](docs/THEME_SYSTEM_DESIGN.md)
- [Changelog](docs/CHANGELOG.md)

---

## 版权声明 / Copyright Notice

**[ZH] 版权所有 © 2026 付赞平。保留所有权利。**
本软件及其相关文档的所有权归付赞平所有。未经作者明确书面许可，严禁对本软件进行任何形式的复制、修改、分发、出版或销售。任何未经授权的使用行为均视为侵权，作者保留追究法律责任的权利。

**[EN] Copyright © 2026 Fu Zanping. All Rights Reserved.**
This software and its associated documentation are the exclusive property of Fu Zanping. Any unauthorized reproduction, modification, distribution, publication, or sale of this software, in any form, is strictly prohibited without prior written permission from the author. Unauthorized use will be considered an infringement, and the author reserves the right to pursue legal action.
