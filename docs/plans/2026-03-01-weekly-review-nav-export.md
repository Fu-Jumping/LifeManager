# Weekly Review Navigation & Export Enhancements

> **For Claude:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** Enhance the Weekly Review Modal with navigation to view past/next weeks, enforce read-only mode for past weeks, and provide specific export functionality for "Last Week" when viewing the current week.

**Architecture:**
- **Navigation:** Add `<` (Previous) and `>` (Next) buttons to the modal header.
- **State Management:** Introduce `currentViewStart` state initialized with `startDate` prop. All data loading and logic will use `currentViewStart` instead of the prop.
- **Read-Only Logic:**
  - `isReadOnly`: True if `currentViewStart` is before the current week (passed via props).
  - Disable "Save" button, Markdown editors, and Task interactions when read-only.
- **Export Logic:**
  - If viewing a past week: Export button works normally (exports that view).
  - If viewing Current Week:
    - If today is NOT Sunday (or end of week): Button text becomes "Export Last Week Summary".
    - Clicking it should trigger an export of the *previous* week's data.
    - Implementation: Render a hidden `WeeklySummaryExport` component populated with *Last Week's* data (calculated on the fly or via memo), and capture that ref.

**Tech Stack:** React, Ant Design, Day.js.

---

### Task 1: Implement Navigation & Read-Only State

**Files:**
- Modify: `src/pages/Calendar/components/WeeklyReviewModal.tsx`

**Step 1: Setup State**
- `currentViewStart`: Initialize with `startDate` prop.
- `currentViewEnd`: Derived from `currentViewStart` (add 6 days).
- Update `useEffect` to trigger `loadData` when `currentViewStart` changes.
- Update `loadData`, `stats`, `nextWeekTasks` to use `currentViewStart`/`currentViewEnd`.

**Step 2: Add Navigation UI**
- In the header (Title area), add `< Button` and `> Button`.
- `<` click: `setCurrentViewStart(prev => prev.subtract(1, 'week'))`.
- `>` click: `setCurrentViewStart(prev => prev.add(1, 'week'))`. Disable if `currentViewStart` is same as `startDate` prop (Current Week).

**Step 3: Read-Only Logic**
- `isReadOnly = currentViewStart.isBefore(startDate, 'day')`.
- Pass `readOnly={isReadOnly}` to `MarkdownEditor`.
- Hide/Disable "Save" button if `isReadOnly`.
- Hide "Add Task" button and "Delete/Edit" actions in Task List if `isReadOnly`.

### Task 2: Implement "Export Last Week" Logic

**Files:**
- Modify: `src/pages/Calendar/components/WeeklyReviewModal.tsx`

**Step 1: Calculate Last Week Data**
- Create `lastWeekViewStart` = `startDate.subtract(1, 'week')`.
- Create `lastWeekStats` memo (copy logic from `stats` but use `lastWeekViewStart`).
- Fetch `lastWeekContent` (Review content) - this requires fetching all reviews (already done in `data.weeklyReviews`), just finding the one matching `lastWeekViewStart`.

**Step 2: Render Hidden Last Week Export**
- Create a `lastWeekExportRef`.
- Render a second `<WeeklySummaryExport />` (hidden) populated with `lastWeekStats`, `lastWeekContent`, etc.

**Step 3: Update Export Button Logic**
- Determine button text:
  - If `!isReadOnly` (Current Week) AND `!isEndOfWeek`: Text = "导出上周总结".
  - Else: "导出图片".
- Handle Click:
  - If "Export Last Week": Capture `lastWeekExportRef` with filename `..._LastWeek.png`.
  - Else: Capture standard `exportRef`.

### Task 3: Final Verification

**Files:**
- Modify: `src/pages/Calendar/components/WeeklyReviewModal.tsx`

**Step 1: Verify Navigation**
- Open modal. Click "<". Should show previous week dates.
- Check "Save" button disappears.
- Click ">". Should return to current week.

**Step 2: Verify Export**
- In Current Week (assuming today is not Sunday): Button should say "导出上周总结".
- Click it. Verify image contains Last Week's data.
- Switch to Last Week view. Button says "导出图片". Click it. Verify image contains that week's data.
