# LifeManager 2.0 - Botanical Edition: 设计升级规划文档

## 1. 核心理念 (Core Philosophy)

**"数字花园 (Digital Garden)"**

将软件从冰冷的"效率工具"转型为有温度的"成长空间"。用户完成任务、培养习惯的过程，不再是枯燥的清单勾选，而是像照料植物一样，需要耐心、规律的灌溉与修剪。界面应传递出**平静 (Calmness)**、**生长 (Growth)** 和 **呼吸感 (Breathing)**。

---

## 2. 视觉风格指南 (Visual Style Guide)

### 2.1 动态植物色盘 (Dynamic Botanical Palette)

基于现有的 `themes.css` 和时间流转系统，我们构建了一套随昼夜变化的自然色系。这不仅是为了美观，更是为了顺应用户的生物钟 (Circadian Rhythm)。

| 时间段 | 主题名 | 核心色 (Primary) | 背景色 (Layout) | 视觉隐喻 |
| :--- | :--- | :--- | :--- | :--- |
| **05:00 - 08:00** | **Mist (晨雾)** | `Slate 500` (#64748b) | 灰白 (#f8fafc) | 清晨的静谧与朦胧，低对比度，唤醒。 |
| **08:00 - 11:00** | **Sunrise (朝阳)** | `Amber 500` (#F59E0B) | 暖黄 (#FFFBEB) | 温暖、柔和，充满希望的开始。 |
| **11:00 - 14:00** | **Emerald (翠叶)** | `Emerald 500` (#10B981) | 清新绿 (#F0FDF4) | 正午阳光充足，高效生长的时刻 (默认主题)。 |
| **14:00 - 16:00** | **Sky (晴空)** | `Sky 500` (#0EA5E9) | 淡蓝 (#F0F9FF) | 极度专注，心流状态。 |
| **16:00 - 19:00** | **Sunset (暮光)** | `Violet 500` (#8B5CF6) | 淡紫 (#F5F3FF) | 日落时的平静与反思。 |
| **19:00 - 05:00** | **Soil (深壤)** | `Emerald 400` (#34D399) | 深灰/黑 (#111827) | 根系在土壤中休眠，夜间模式，护眼。 |

### 2.2 字体排印 (Typography)

*   **英文字体**: 继续使用 **Nunito** (已引入)，其圆润的笔画端点像植物的枝条，无尖锐棱角，具有极佳的亲和力。
*   **中文字体**: 优先使用系统默认的无衬线字体 (`-apple-system`, `PingFang SC`, `Microsoft YaHei`)，保证跨平台清晰度。
*   **排版原则**: 增加行高 (`line-height: 1.6+`)，像植物叶片排列一样，留有呼吸的空隙，避免密集堆叠。

### 2.3 形状与质感 (Shapes & Textures)

*   **有机圆角 (Organic Radius)**:
    *   **Ant Design Token**: 全局 `borderRadius` 设为 `8px` 或 `12px`。
    *   **卡片**: 尝试非对称圆角 (如 `24px 8px 24px 8px`) 模拟叶片形态。
    *   **按钮**: 采用全圆角 (`border-radius: 999px`)。
*   **磨砂玻璃 (Frosted Glass)**:
    *   继续沿用 `.glass-effect` 类 (`backdrop-filter: blur(10px)`)，模拟温室玻璃或晨露质感。
    *   在深色模式 (`Soil`) 下，增加透明度以体现深邃感。
*   **微纹理 (Micro-Textures)**:
    *   在侧边栏或大片空白区域，可叠加极低透明度的噪点纹理，消除纯色块的"塑料感"。

---

## 3. 界面布局与交互 (Layout & Interaction)

### 3.1 侧边栏：生长的藤蔓 (The Vine)

*   **视觉**: 保持深色背景 (对应 `themes.css` 中的 `--color-bg-sider`)。
*   **交互**: 选中菜单项时，不仅仅是色块高亮，可以在左侧展示一个微小的“嫩芽”指示器，或者图标发生轻微的缩放/旋转动画。

### 3.2 顶部栏：天空与气候 (Sky & Weather)

*   **日期显示**: 根据当前时间段显示对应的自然图标（日出、烈日、月亮等），与问候语 ("Good Morning, Time to grow.") 结合。
*   **操作区**: 保持简洁，使用 Ant Design 的 Ghost 按钮风格，融入背景。

### 3.3 内容区：苗圃 (The Nursery)

*   **卡片设计**:
    *   移除显式边框，使用弥散阴影 (`box-shadow`) 和背景色区分。
    *   卡片悬停时轻微上浮 (`transform: translateY(-2px)`)。
*   **任务完成 (Check Interaction)**:
    *   点击 Checkbox 时，播放一个**植物开花**、**叶子舒展**的微动画 (使用 SVG 或 Framer Motion)。
    *   已完成任务文字变淡，仿佛归于泥土（堆肥），滋养新的任务。

---

## 4. 关键页面改造建议 (Key Pages Redesign)

### 4.1 专注时钟 (Focus Timer) -> "光合作用 (Photosynthesis)"

*   **概念**: 专注的过程就是植物进行光合作用积累能量的过程。
*   **界面**:
    *   背景变为动态的森林光影。
    *   倒计时圆环中心是一颗正在呼吸的种子。
    *   随着时间推移，种子逐渐发芽、长大。
    *   专注结束：获得一株成熟的植物（记录在"数字花园"统计中）。

### 4.2 习惯打卡 (Habit Tracker) -> "浇灌计划 (Watering Plan)"

*   **概念**: 每一个习惯都是一盆需要定期浇水的盆栽。
*   **界面**:
    *   未打卡：植物显得有些干枯/叶片下垂。
    *   打卡动作：点击"浇水壶"图标。
    *   打卡后：植物瞬间挺立、变绿、充满生机。
    *   **连击 (Streak)**: 连续打卡使植物开花结果，解锁稀有品种。

### 4.3 数据统计 (Statistics) -> "丰收记录 (Harvest)"

*   **图表优化 (Recharts)**:
    *   **热力图 (Heatmap)**: 设计成一片草地，颜色越深草越茂盛 (GitHub Contribution Graph 风格)。
    *   **柱状图**: 柱体圆角处理，颜色采用主题色的渐变。
    *   **饼图**: 移除复杂的连线标签，采用简约的图例布局。
*   **饮食记录集成**:
    *   展示“餐盘”图标概览。
    *   时间轴布局优化，直观展示一日三餐的时间分布。

---

## 5. 技术实施路线图 (Implementation Roadmap)

### Phase 1: 样式架构统一 (Architecture)
*   **目标**: 消除硬编码颜色，建立 Ant Design Token 与 CSS 变量的映射。
*   **行动**:
    *   完善 `ThemeContext`，确保 Ant Design `ConfigProvider` 能够实时响应 CSS 变量的变化。
    *   全量替换项目中的 Hex 颜色代码为 CSS 变量 (如 `var(--color-primary)`)。

### Phase 2: 组件视觉升级 (Visuals)
*   **目标**: 实现"植物版"的基础视觉风格。
*   **行动**:
    *   优化 `Sidebar` 和 `TaskCard` 的样式，应用圆角和阴影。
    *   引入 `Nunito` 字体并全局应用。
    *   适配所有页面的深色模式 (`Soil` 主题)。

### Phase 3: 动态交互注入 (Interactions)
*   **目标**: 增加应用的"生命感"。
*   **行动**:
    *   使用 `framer-motion` 为页面切换添加柔和的过渡。
    *   实现 Checkbox 的"开花"动画。
    *   优化拖拽交互 (`react-beautiful-dnd` / `@hello-pangea/dnd`) 的视觉反馈。

### Phase 4: 场景化重构 (Features)
*   **目标**: 深度改造核心功能模块。
*   **行动**:
    *   重构 **专注时钟** 界面，加入植物生长动画。
    *   升级 **统计页面**，集成饮食记录图表。

---

## 6. 资源与素材 (Resources)

*   **图标库**:
    *   **Ant Design Icons**: 基础交互图标。
    *   **React Icons (Phosphor/Lucide)**: 用于植物、天气等特殊场景，风格更圆润自然。
*   **动画库**:
    *   **Framer Motion**: 用于复杂的页面过渡和组件交互。
*   **参考设计**:
    *   *Forest* (专注应用)
    *   *Headspace* (冥想应用 - 柔和配色)
    *   *Notion* (极简与自然的平衡)
