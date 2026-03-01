# 饮食记录功能 (Diet Record) 构建计划

## 1. 核心定位与设计理念

**“轻量级饮食日志”**

- **目标**：帮助用户（特别是学生）建立饮食与身体状态的关联，而非单纯的卡路里计算。
- **核心价值**：直观记录（图+文）、快速录入、体感反馈、饮水追踪。
- **设计风格**：清新、直观、像“美食手账”一样的视觉体验。

## 2. 功能模块详细设计

### 2.1 数据模型 (Data Model)

在 `src/types/index.ts` 中新增以下接口：

```typescript
// 饮食类型
export type MealType = 'breakfast' | 'lunch' | 'dinner' | 'snack';

// 饮食来源/标签
export type FoodSource = 'canteen' | 'takeout' | 'homemade' | 'restaurant' | 'fruit' | 'snack' | 'drink' | 'other';

// 身体/心情反馈
export type DietFeeling = 'hungry' | 'perfect' | 'full' | 'stuffed' | 'greasy' | 'light';

// 饮食记录单条
export interface DietRecord {
  id: string;
  date: string;       // YYYY-MM-DD
  time: string;       // HH:mm
  type: MealType;     // 餐次
  
  // 内容
  name: string;       // 食物名称/简述
  image?: string;     // 图片路径 (lifemanager-file://...)
  tags: FoodSource[]; // 来源标签
  
  // 反馈
  feeling?: DietFeeling;
  cost?: number;      // 金额 (可选)
  
  // 评分/健康度 (用于红黑榜)
  healthScore?: 1 | 2 | 3 | 4 | 5; // 1=Unhealthy, 5=Healthy
  
  createdAt: string;
  updatedAt: string;
}

// 饮水记录 (每日聚合)
export interface DailyWater {
  date: string;       // YYYY-MM-DD
  amount: number;     // ml
  goal: number;       // ml (默认 2000)
  intakes: { time: string; amount: number }[]; // 详细记录 (可选)
}
```

### 2.2 界面设计 (UI/UX)

#### A. 入口与导航

- 在左侧侧边栏新增 **“饮食记录”** 入口（图标建议使用 `CoffeeOutlined` 或 `AppleOutlined`）。
- 路由对应组件：`src/pages/DietRecord/index.tsx`。

#### B. 主界面布局 (DietPage)

采用 **双栏布局** 或 **瀑布流时间轴**：

1. **顶部概览 (Header)**

   - **饮水追踪器 (WaterTracker)**：
     - 醒目的进度条（环形或条形）。
     - 快捷加水按钮：`+200ml (一杯)`, `+500ml (一瓶)`。
     - 实时反馈：达到目标时给予视觉奖励（如撒花特效）。
   - **今日花费** (可选，若开启)：显示今日饮食总支出。
2. **时间轴视图 (Timeline)**

   - 垂直时间轴，按时间倒序排列（早餐在最下或最上，依习惯而定，建议按时间正序：早->晚）。
   - **分段展示**：按餐次（早餐、午餐、晚餐、加餐）分组。
   - **卡片设计 (DietCard)**：
     - **图片主导**：如果有图，大图展示（圆角矩形），类似 Instagram/小红书。
     - **信息区**：时间、名称、标签（彩色 Tag）、花费。
     - **反馈区**：心情图标（如 😋 🤢 😐）。
3. **快速录入 (Quick Add)**

   - 右下角悬浮按钮 (`FloatButton`) 或每个餐次板块后的 “+” 号。
   - **弹窗 (DietEntryModal)**：
     - **餐次选择**：自动根据当前时间预选（如早上8点默认选早餐）。
     - **图片上传**：支持拖拽、粘贴、选择文件（调用 Electron `media:select`）。
     - **快捷标签**：预置“食堂”、“外卖”等 Pill Selector。
     - **反馈滑块**：饱腹感（0-100% 或 5档 Emoji）。

#### C. 统计与回顾 (Stats & Review)

- **周视图 (Weekly Review)**：
  - **红黑榜**：根据 `healthScore` 或 `tags`（如“外卖”次数）展示本周饮食概况。
  - **规律性分析**：散点图展示每日三餐时间点，帮助发现饮食是否规律。
- **集成到 DailySummary**：
  - 在“每日总结”页面增加“今日饮食”卡片，只读展示缩略图和总水份。

### 2.3 交互细节

- **图片预览**：点击缩略图调用 `react-photo-view` 或 Electron 原生预览。
- **防抖/自动保存**：饮水进度条点击即存。
- **励志语**：在空状态或顶部随机展示健康饮食相关的 aphorisms。

## 3. 技术实现路径

### Phase 1: 基础框架 (1-2天)

1. **Schema 定义**：更新 `src/types/index.ts` 和 `src/services/db.ts` (默认数据)。
2. **路由配置**：在 `App.tsx` 添加菜单项和路由。
3. **基础页面**：搭建 `DietPage` 骨架，实现 `WaterTracker` 组件。

### Phase 2: 核心记录功能 (2-3天)

1. **录入弹窗**：开发 `DietEntryModal`，实现表单逻辑。
2. **图片处理**：集成 `lifemanager-file` 协议，确保图片能从本地加载并持久化路径。
3. **列表渲染**：实现 `DietTimeline` 和 `DietCard`，优化图片加载体验。

### Phase 3: 统计与优化 (1-2天)

1. **统计图表**：使用 `Recharts` 或 `Ant Design Charts` 绘制饮水趋势和餐次分布。
2. **红黑榜逻辑**：简单的算法分析本周数据。
3. **集成**：将数据透出到 `DailySummary`。

## 4. 关键技术点

- **Electron IPC**：复用现有的图片选择逻辑 (`media:select`)。
- **本地存储**：数据量不大，直接存 JSON (db.json)。若图片过多，需注意 `db.json` 体积（只存路径，不存 Base64）。
- **组件复用**：复用 `BlockEditor` 的图片渲染逻辑（如果有）或 `Antd` 的 `Image` 组件。

## 5. 后续扩展 (Optional)

- **AI 分析**：未来可接入视觉模型，自动识别食物并估算卡路里（需 API Key）。
- **食谱库**：收藏常吃的健康餐搭配。
- **打卡分享**：生成今日饮食长图，方便发朋友圈。
