# 睡眠模块设计方案 (Sleep Module Design)

## 1. 核心理念
**"从被动记录到主动赋能"**
不仅仅是记录睡眠时长，而是通过“低阻力记录”获取数据，并即时反馈“今日状态建议”，帮助用户调整当天的计划与精力分配。

**用户选择模式：Option A (融入现有工作流程)**
- **入口**：`DailySummary` (每日看板)。
- **时机**：每日首次打开应用或查看日报时。
- **交互**：回顾式记录 (Retrospective)，类似于“晨间日记”的一部分。

---

## 2. 数据模型 (Schema)

在 `src/types/index.ts` 中新增 `SleepRecord` 接口，并在 `DBData` 中扩展。

```typescript
// 睡眠质量评分
export type SleepQuality = 1 | 2 | 3 | 4 | 5; // 1=差, 5=极佳

// 睡眠影响标签 (后续可扩展为配置项)
export type SleepTag = 'caffeine' | 'alcohol' | 'late_screen' | 'meditation' | 'exercise' | 'stress' | 'napping';

export interface SleepRecord {
  id: string;
  date: string;       // YYYY-MM-DD (记录归属的日期，即“起床日”)
                      // 例如：10号晚上23点睡，11号早上7点起，date应为 "2023-XX-11"
  
  bedTime: string;    // HH:mm (入睡时间，可能跨天)
  wakeTime: string;   // HH:mm (起床时间)
  duration: number;   // 分钟 (自动计算)
  
  quality: SleepQuality; 
  tags: string[];     // 影响因素标签
  
  memo?: string;      // 简短备注 (e.g. "做了个好梦")
  
  createdAt: string;
  updatedAt: string;
}

// 扩展 DBData
export interface DBData {
  // ... existing fields
  sleepRecords: SleepRecord[];
}
```

---

## 3. 界面设计 (UI/UX)

### 3.1 每日看板卡片 (SleepCard)
在 `DailySummary` 页面左侧列（Focus 卡片上方或下方）新增 `SleepCard`。

**状态 A：未记录 (Empty State)**
- **标题**：昨晚睡得好吗？
- **内容**：
    - 问候语：“早安，[用户]！记录昨晚睡眠，开启活力一天。”
    - 按钮：“记录睡眠” (Primary Button)。
- **视觉**：使用温和的晨光色调（渐变橙/黄）。

**状态 B：已记录 (Display State)**
- **主要展示**：睡眠时长 (e.g. "7h 30m") + 质量评分 (4.5 ★)。
- **次要展示**：入睡/起床时间范围 (23:30 - 07:00)。
- **洞察反馈 (Insight)**：
    - *高质量*：“电量充足！适合挑战高难度任务。”
    - *低质量*：“状态一般，建议先处理简单琐事，或安排午休。”
- **操作**：编辑按钮 (Icon)。

### 3.2 记录弹窗 (SleepRecordModal)
点击“记录睡眠”后弹出。

1.  **时间选择**：
    - 使用 `TimePicker.RangePicker` 或两个独立的 `TimePicker`。
    - **智能默认值**：根据用户习惯或昨日记录预填 (e.g. 23:00 - 07:00)。
    - *自动计算时长并显示*。
2.  **质量评分**：
    - 5个表情图标或星星 (极差/较差/一般/不错/完美)。
3.  **影响因素 (Tags)**：
    - 多选 Chips (可点击切换)。
    - 分组：
        - 🔴 负向：☕ 咖啡因、📱 睡前屏幕、🍷 酒精、😰 压力
        - 🟢 正向：🧘 冥想、📖 阅读、🚿 热水澡、🏃 运动
4.  **备注**：单行文本框 (Optional)。

---

## 4. 逻辑流程

1.  **初始化**：
    - 应用启动/`DailySummary` 加载时，检查 `sleepRecords` 中是否存在 `date === currentDate` 的记录。
    - 若无，显示“未记录”卡片。
2.  **记录保存**：
    - 计算 `duration`。
    - 写入 DB。
    - 触发 `DB_UPDATED_EVENT`。
3.  **洞察生成 (简单的 MVP 逻辑)**：
    - `Duration < 6h` 或 `Quality <= 2`: 建议 "Focus on Light Tasks"。
    - `Duration >= 7h` 且 `Quality >= 4`: 建议 "Ready for Deep Work"。
    - 否则: "Maintain Routine"。

---

## 5. 组件结构规划

```
src/
  components/
    Sleep/
      SleepCard.tsx       // 嵌入 DailySummary
      SleepRecordModal.tsx // 录入弹窗
      SleepInsight.tsx    // (Optional) 简单的洞察文本组件
  types/
    index.ts            // 增加 SleepRecord 定义
  services/
    sleepService.ts     // (Optional) 封装评分与洞察逻辑
```

## 6. 后续迭代 (Phase 2)
- **统计图表**：在 `Statistics` 页面增加睡眠时长趋势图、睡眠vs专注时长相关性图。
- **自动推断**：根据昨晚电脑最后使用时间和今早首次使用时间，推测 sleep/wake time 填入默认值。
