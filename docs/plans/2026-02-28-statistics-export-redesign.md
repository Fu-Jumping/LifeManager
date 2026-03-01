# Statistics Export Redesign & Dark Mode Fixes Implementation Plan

> **For Claude:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** Redesign Statistics page export to use dedicated export components (reusing Daily/Weekly styles) instead of screenshots, add Monthly export, and fix Dark Mode compatibility.

**Architecture:**
- **MonthlySummaryExport:** New component inheriting style from WeeklySummaryExport but for 30-day range.
- **Statistics Page:** Refactor to conditionally render `DailySummaryExport`, `WeeklySummaryExport`, or `MonthlySummaryExport` (hidden) based on selected range, and capture *that* for export.
- **Data Mapping:** Transform `Statistics.tsx` internal state (`focusData`, `habitData`, `taskStats`) into props required by Export components.
- **Dark Mode:** Review and fix CSS variables in `WeeklyReviewModal` and Export components to ensuring high contrast and correct backgrounds.

**Tech Stack:** React, Ant Design, Recharts, html2canvas.

---

### Task 1: Create MonthlySummaryExport Component

**Files:**
- Create: `src/components/MonthlySummaryExport.tsx`
- Modify: `src/components/WeeklySummaryExport.tsx` (Reference)

**Step 1: Scaffold Component**
- Clone `WeeklySummaryExport.tsx`.
- Rename to `MonthlySummaryExport`.
- Adjust Title to "Monthly Review" / "本月总结".
- Adjust LineChart X-Axis to show fewer ticks (e.g., every 5 days) to avoid crowding.

**Step 2: Props Interface**
- `startDate`, `endDate`, `stats` (total focus, etc.), `dailyFocus` (array of 30+ items), `tagDistribution`, `habits` (monthly completion rate?).
- *Note*: Monthly habits might need a different metric than "completed days", or just "Total completed days / Total due days".

**Step 3: Charts**
- Keep Focus Trend (Line) and Distribution (Pie).
- Add "Habit Completion Heatmap" or simple list if complex. *Decision*: Keep it simple list like Weekly for consistency, maybe just aggregate numbers.

### Task 2: Refactor Statistics Page Export Logic

**Files:**
- Modify: `src/pages/Statistics.tsx`

**Step 1: Data Preparation**
- Create a `useMemo` to generate props for `DailySummaryExport` when `rangeType === 'today'`.
  - Needs: `focusLogs`, `tasks`, `habits` (already in `data`).
- Create `useMemo` for `WeeklySummaryExport` when `rangeType === 'week'`.
- Create `useMemo` for `MonthlySummaryExport` when `rangeType === 'month'`.

**Step 2: Hidden Render**
- In the `return` JSX, render the appropriate Export component inside a hidden `div` (absolute positioned off-screen), similar to `WeeklyReviewModal`.
- `ref={exportRef}` should point to *this* hidden container, not the visible dashboard.

**Step 3: Export Handler**
- Update `handleExport` to point to the new hidden ref.
- Ensure `backgroundColor: null` in `html2canvas` options (to use component's styled background).

**Step 4: Handle "Custom" Range**
- If `rangeType === 'custom'`, fallback to `WeeklySummaryExport` (generic "Period Summary") or `MonthlySummaryExport` depending on duration (> 7 days?).
- *Decision*: Use `WeeklySummaryExport` layout but change title to "区间总结" (Period Summary).

### Task 3: Fix Dark Mode Issues

**Files:**
- Modify: `src/pages/Calendar/components/WeeklyReviewModal.tsx`
- Modify: `src/components/WeeklySummaryExport.tsx`
- Modify: `src/components/DailySummaryExport.tsx`
- Modify: `src/components/MonthlySummaryExport.tsx`

**Step 1: WeeklyReviewModal Dark Mode**
- Check `backgroundColor` of the modal content wrapper.
- Ensure text colors use `var(--color-text-main)` instead of hardcoded `#333`.
- Check Chart grid colors (`gridColor` logic).

**Step 2: Export Components Dark Mode**
- Verify `data-theme` attribute is passed correctly.
- Check `Recharts` Tooltip background (hardcoded white? Change to `var(--color-bg-elevated)`).
- Check "Habit" cards background in Export.

### Task 4: Final Verification

**Files:**
- Modify: `src/pages/Statistics.tsx`

**Step 1: Test Today Export**
- Select "Today". Click Export. Verify it looks like `DailySummaryExport`.

**Step 2: Test Week Export**
- Select "Week". Click Export. Verify it looks like `WeeklySummaryExport`.

**Step 3: Test Month Export**
- Select "Month". Click Export. Verify it uses the new Monthly layout.

**Step 4: Dark Mode Toggle**
- Switch app to Dark Mode.
- Open "Weekly Review" modal. Check legibility.
- Export stats. Check image background (should be dark).
