# 健康记录

## 产品定位

健康记录是睡眠、饮食和饮水的统一入口。
它保留轻量补记心智，同时把当天状态、长期趋势、重复录入和 AI 候选写入收在同一个纸面健康工作台里。

## 界面结构

```mermaid
graph TD
    A[健康记录]
    A --> B[顶栏]
    B --> B1[饮食与饮水 / 睡眠记录 页签]
    B --> B2[导入 CSV 钮（仅睡眠板块）]
    B --> B3[日期导航 + 回到今天]
    A --> C[工作台]
    C --> C1[左栏 最近记录]
    C --> C2[主舞台 当前页签内容]
    A --> D[页内 toast]
```

页面按 `docs/design/2026-11-29-decarding-prototype.html` 的 `#page-health` 1:1 复刻为纸面工作台（2026-12-06 去卡片化）。

## 子界面

### 页签组织

健康页按 `饮食与饮水`（默认）与 `睡眠记录` 两个页签组织；切换页签时主舞台滚回顶部，时间线点「编辑」进入录入条编辑态时同样回顶。

### 睡眠记录

1. 主舞台：当天睡眠主记录（时间段、时长、质量、恢复感、夜醒、入睡耗时）与近七天趋势；`编辑睡眠 / 记录睡眠` 走睡眠记录弹层。
2. 设备 CSV 导入入口在顶栏（`导入 CSV` 钮，仅睡眠板块显示）；导入弹窗支持解析、手动映射、预览和批量写入，解析出预览后主按钮显示「导入 N 条记录」。
3. 睡眠质量五档显示为 `很差 / 较差 / 一般 / 较好 / 很好`，晨间精力五档显示为 `极差 / 疲惫 / 一般 / 恢复 / 充沛`（记录里存的仍是 1～5，旧记录自动对应）。

### 饮食与饮水

1. 主舞台：当天饮食时间线与记录一餐表单；`当天 / 全部` 可切换为按日期倒序的最近 14 天记录。
2. 饮水追踪：目标循环（1500/2000/2500/3000 + 自定义）、水杯网格点击置量、`+200 / +350 / +500 / 撤回` 四格快捷；逐笔饮水记录显示为一行横向小胶囊。
3. `常吃列表` 是饮食记录之外的独立收藏层，点击 `填入` 只把内容带入表单，不直接计入统计。

### 左栏「最近记录」

聚合最近记录供快速回看与切换日期；窄窗口（页面外壳宽 < 1100px）时这一栏自动变成页面顶部一排横向卡片。

## 关键能力

- 健康页支持 `饮食与饮水 / 睡眠记录` 两个页签切换；切换页签或进入时间线编辑态时内容区滚回顶部。
- 日期选择会影响当前页签的数据展示和 AI 来源上下文；顶栏 `回到今天` 一键回当天，`↑ / ↓` 方向键可前后翻日。
- 睡眠导入支持设备 CSV 解析、手动映射、预览和批量写入；文件选择为「选择文件｜已选文件名 / 未选择任何文件」组合控件。
- 饮食新增与编辑统一走 `记录一餐` 表单；餐后感受选项与睡眠影响因素标签不再带表情小图标。
- 常吃列表支持收藏、填入、重命名和删除；常吃条目在卡片内部滚动。

## 与 AI 联动

健康记录页内 AI 入口会带上：

- 当前选中日期
- 当前板块：`睡眠` 或 `饮食/饮水`
- 对应的补记、回看或分析提示

AI 助手在允许健康写入时，可以把睡眠、饮食和饮水候选带入确认写入流程。饮食候选与正式饮食页字段保持一致，不再引导旧版 `healthScore` 录入。

## 与统计联动

- 睡眠进入统计页 `睡眠记录` 维度。
- 饮食和饮水进入统计页 `饮食与饮水` 维度。
- `常吃列表` 不单独计入饮食统计，只作为快速填表来源。

## 设计理念

- 从用户使用角度：健康记录应该尽量轻，优先支持当天快速补记和重复内容复用。
- 从产品经理设计角度：健康记录是“当天状态线索 + 长期趋势回看 + AI 候选写入”的聚合入口，服务每日总结和统计复盘。

## 响应式与纸面基底

- 页面为满铺 scenic 布局，暖白纸面铺满内容区；宽屏为「顶栏 + 工作台（左最近记录栏 + 主舞台）」，窄窗口（外壳宽 < 1100px）左栏收成页顶一排横向卡片。
- 页面根与顶栏外壳不滚动；业务滚动只出现在睡眠历史、CSV 导入内容与预览、饮食时间线、录入字段、饮水记录、常吃列表等内部区域。
- 所有滚动条保持覆盖式细滑块，不占内容宽高，静止时不显示底轨。
- 五套主题只改变强调色；暖白底、白色面板、文字和暖灰线条保持中性。
- 页面不使用温室背景、玻璃、水汽、植物、藤蔓、木牌、木质托盘或健康专用生成纹理/插画。

## 关键弹层

- 睡眠 CSV 导入弹窗（顶栏 `导入 CSV` 钮打开）
- 睡眠记录弹层（共享弹层，使用纸面兼容皮肤）
- 设置每日饮水目标
- 饮食记录弹层与餐盘图标选择
- 日期、时间、下拉与删除确认浮层

以上健康页弹窗均按弹窗范围补过盒模型与内容区定位修正，底部不再出现多余空白带（通用弹窗外壳 `PaperModal` 未做全站修改，是否统一修待用户拍板）。

## 当前实现映射

- `src/pages/HealthRecord/index.tsx`
- `src/pages/HealthRecord/components/HealthRecordScene.tsx`
- `src/pages/HealthRecord/HealthRecordScene.css` 与 `src/pages/HealthRecord/health-prototype.css`（原型样式）
- `src/pages/HealthRecord/components/HealthRecentRail.tsx`、`TopbarButtons.tsx`、`HealthToast.tsx`
- `src/pages/HealthRecord/components/SleepCsvImportModal.tsx`、`SleepQuickAdjust.tsx`、`healthMetrics.ts`
- `src/pages/HealthRecord/components/SleepHealthSection.tsx`
- `src/pages/HealthRecord/components/DietHealthSection.tsx`
- `src/pages/DietRecord/components/DietQuickEntryCard.tsx`
- `src/pages/DietRecord/components/DietFavoritesPanel.tsx`
- `src/pages/DietRecord/components/WaterTracker.tsx`
- `src/pages/DietRecord/components/DietTimeline.tsx`
- `src/pages/DietRecord/components/DietEntryModal.tsx`
- `src/pages/DietRecord/components/DietIconPicker.tsx`
- `src/components/Sleep/SleepRecordModal.tsx`、`src/components/Sleep/constants.ts`（五档显示文字）
- `src/commands/wellness.ts`
