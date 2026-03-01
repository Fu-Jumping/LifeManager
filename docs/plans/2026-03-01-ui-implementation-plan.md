# UI Refinement & Redesign Implementation Plan

> **For Claude:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development to implement this plan task-by-task.

**Goal:** Implement the approved UI refinements for Dark Mode, Charts, and Diet Timeline visual improvements.

**Architecture:** Component-based refactoring. New shared `LegendPieChart` component to unify chart displays. CSS variable adjustments for theming.

**Tech Stack:** React, Ant Design, Recharts, CSS Modules/Variables.

---

### Task 1: Create Shared LegendPieChart Component

**Files:**
- Create: `src/components/LegendPieChart.tsx`

**Step 1: Implement Component**

Create `src/components/LegendPieChart.tsx`:
- Props: `data: { name: string; value: number }[]`, `colors: string[]`, `height?: number`
- Logic: Sort data descending. Calculate percentages.
- Render:
  - Top: `ResponsiveContainer` > `PieChart` (centered, no labels, `stroke="none"`).
  - Bottom: Legend list container.
  - Legend Item: Flex row with Color Dot, Name, Value/Percentage.

**Step 2: Commit**

```bash
git add src/components/LegendPieChart.tsx
git commit -m "feat: create LegendPieChart component for unified chart display"
```

---

### Task 2: Refactor Statistics Page

**Files:**
- Modify: `src/pages/Statistics/index.tsx`

**Step 1: Replace Charts**

Import `LegendPieChart`.
Replace `ResponsiveContainer` + `PieChart` blocks for:
- Focus Distribution
- Task Status
- Food Source
- Feeling

Pass appropriate data and colors.

**Step 2: Clean up**

Remove `CustomPieLabel` imports and usage if no longer needed (or keep file if used elsewhere, but remove from here).

**Step 3: Commit**

```bash
git add src/pages/Statistics/index.tsx
git commit -m "refactor: replace statistics pie charts with LegendPieChart"
```

---

### Task 3: Refactor Export Components

**Files:**
- Modify: `src/components/DailySummaryExport.tsx`
- Modify: `src/components/WeeklySummaryExport.tsx`
- Modify: `src/components/MonthlySummaryExport.tsx`

**Step 1: Daily Summary**

Replace Focus Distribution chart with manual layout similar to `LegendPieChart` (since exports might need inline styles or specific structure for image generation).
Ensure `stroke="none"` on Pie cells.
Move legend below chart.

**Step 2: Weekly/Monthly Summary**

Apply similar layout changes to Tag Distribution charts.
Ensure consistent sorting (descending).

**Step 3: Commit**

```bash
git add src/components/DailySummaryExport.tsx src/components/WeeklySummaryExport.tsx src/components/MonthlySummaryExport.tsx
git commit -m "refactor: update export components with new chart layout"
```

---

### Task 4: Dark Mode & Diet Timeline Fixes

**Files:**
- Modify: `src/pages/DietRecord/components/DietTimeline.tsx`
- Modify: `src/styles/themes.css` (if needed)

**Step 1: Fix Diet Card Footer**

In `DietTimeline.tsx`:
Find the footer `div` style (currently `background: token.colorBgLayout`).
Change to `background: 'var(--color-bg-subtle)'` or `background: 'transparent'` with a border-top.
Ensure text contrast is correct.

**Step 2: Fix Chart Borders**

Verify `stroke="none"` was added in previous tasks (Tasks 1-3).

**Step 3: Commit**

```bash
git add src/pages/DietRecord/components/DietTimeline.tsx
git commit -m "fix: dark mode visual issues in diet timeline"
```

---

### Task 5: Design Proposals (Documentation Only)

**Files:**
- Create: `docs/proposals/diet-redesign.md`

**Step 1: Document Proposals**

Write up the "Right-Aligned Timeline" and "Multi-Icon Plate" proposals formally as requested by the user ("Give me a plan, don't change code").

**Step 2: Commit**

```bash
git add docs/proposals/diet-redesign.md
git commit -m "docs: add diet redesign proposals"
```
