# 健康记录

## 产品定位

健康记录是睡眠、饮食和饮水的统一入口。
它保留轻量补记心智，同时把当天状态、长期趋势、重复录入和 AI 候选写入收在同一个健康工作台里。

## 界面结构

```mermaid
graph TD
    A[健康记录]
    A --> B[睡眠]
    A --> C[饮食/饮水]
    B --> B1[历史记录]
    B --> B2[睡眠主记录]
    B --> B3[近七天趋势]
    B --> B4[CSV 导入与小贴士]
    C --> C1[饮食时间线]
    C --> C2[记录一餐]
    C --> C3[饮水追踪]
    C --> C4[常吃列表]
```

## 子界面

### 睡眠

睡眠子界面按三栏组织：

1. 左栏：最近 14 天历史记录。
2. 中栏：当天睡眠主记录与近七天趋势洞察。
3. 右栏：设备 CSV 导入和睡眠小贴士。

睡眠记录新增和编辑仍使用睡眠记录弹层，页面主舞台负责展示、趋势和导入，不改睡眠数据字段语义。

### 饮食/饮水

饮食/饮水子界面按三栏组织：

1. 左栏：当天饮食时间线。
2. 中栏：记录一餐表单。
3. 右栏：饮水追踪与常吃列表。

`常吃列表` 是饮食记录之外的独立收藏层，点击 `填入` 只把内容带入表单，不直接计入统计。

## 关键能力

- 健康页支持 `睡眠` 与 `饮食/饮水` 两个板块切换。
- 日期选择会影响当前板块的数据展示和 AI 来源上下文。
- 睡眠主记录展示时间段、时长、质量、恢复感、夜醒和入睡耗时。
- 睡眠导入支持设备 CSV 解析、手动映射、预览和批量写入。
- 饮食新增与编辑统一走 `记录一餐` 表单。
- 饮水追踪支持每日目标、200ml/500ml 快捷补水和饮水记录撤销。
- 常吃列表支持收藏、填入、重命名和删除。

## 与 AI 联动

健康记录页内 AI 入口会带上：

- 当前选中日期
- 当前板块：`睡眠` 或 `饮食/饮水`
- 对应的补记、回看或分析提示

AI 助手在允许健康写入时，可以把睡眠、饮食和饮水候选带入确认写入流程。饮食候选与正式饮食页字段保持一致，不再引导旧版 `healthScore` 录入。

## 与统计联动

- 睡眠进入 `睡眠分析`。
- 饮食和饮水进入 `饮食健康`。
- `常吃列表` 不单独计入饮食统计，只作为快速填表来源。

## 设计理念

- 从用户使用角度：健康记录应该尽量轻，优先支持当天快速补记和重复内容复用。
- 从产品经理设计角度：健康记录是“当天状态线索 + 长期趋势回看 + AI 候选写入”的聚合入口，服务每日总结和统计复盘。

## 响应式与浅色基底

- 宽屏优先展示三栏工作台。
- 业务滚动只出现在历史记录、导入预览、饮食时间线、录入表单、右栏和常吃列表等内部区域。
- 页面根、场景壳、顶部 hero 和主舞台外壳不承担业务滚动。
- 所有滚动条保持覆盖式细滑块，不占内容宽高，静止时不显示底轨。
- 温室贴图、玻璃面板和按钮在固定浅色基底下保持可读。

## 关键弹层

- 睡眠记录弹层
- 设置每日饮水目标
- 删除确认

## 当前实现映射

- `src/pages/HealthRecord/index.tsx`
- `src/pages/HealthRecord/components/HealthRecordScene.tsx`
- `src/pages/HealthRecord/components/SleepHealthSection.tsx`
- `src/pages/HealthRecord/components/DietHealthSection.tsx`
- `src/pages/HealthRecord/HealthRecordScene.css`
- `src/pages/DietRecord/components/DietQuickEntryCard.tsx`
- `src/pages/DietRecord/components/DietFavoritesPanel.tsx`
- `src/pages/DietRecord/components/WaterTracker.tsx`
- `src/pages/DietRecord/components/DietTimeline.tsx`
- `src/commands/wellness.ts`
