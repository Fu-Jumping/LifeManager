# Export UX Improvements: "Export Last Period" Logic

> **For Claude:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** Enhance the Export functionality in `Statistics` and `Calendar` pages to intelligently handle the "first day of new period" scenario by offering to export the *previous* period's data instead of the empty current period.

**Architecture:**
- **Statistics Page:**
  - Logic: Detect if today is Day 1 of Month (or Week).
  - UI: Update Export Button text to "Export Last Month" (or Week).
  - Action: Temporarily generate report for the previous period (Month/Week) when clicked in this state.
- **Calendar Page:**
  - Logic: When clicking "Weekly Review" on the first day of the week (e.g. Monday), default to opening the review for the *Previous Week*.
  - This naturally solves the export issue because the modal will show Last Week's data, so the export button inside will export Last Week.

**Tech Stack:** React, Ant Design, Day.js.

---

### Task 1: Update Statistics Export Logic

**Files:**
- Modify: `src/pages/Statistics.tsx`

**Step 1: Determine "First Day" State**
- Add checks:
  - `isFirstDayOfMonth = dayjs().date() === 1`
  - `isFirstDayOfWeek = dayjs().day() === startOfWeek` (Need to fetch `startOfWeek` from settings or default to 1).

**Step 2: Update UI Text**
- In the `Button` render:
  - If `rangeType === 'month'` and `isFirstDayOfMonth`: Text = "导出上月统计图"
  - If `rangeType === 'week'` and `isFirstDayOfWeek`: Text = "导出上周统计图"
  - Else: "导出统计图"

**Step 3: Handle Export Logic**
- In `handleExport`:
  - If `rangeType === 'month'` and `isFirstDayOfMonth`:
    - Check if `dateRange` is currently set to "This Month".
    - If so, calculate `lastMonthStart` and `lastMonthEnd`.
    - **CRITICAL**: The `exportData` memo uses `dateRange`. We cannot just change variables inside `handleExport`.
    - **Solution**: We must temporarily force `exportData` to use the previous month.
    - *Refinement*: Instead of hacking `exportData`, we can update the `handleExport` to:
      1. Detect this "Export Last" intent.
      2. If true, calculate the props for `MonthlySummaryExport` using the *previous* month's data manually (copying logic from `exportData` memo but with different dates).
      3. Render this specific export component into a *separate* hidden div (or reuse the ref but update state).
      4. Actually, simpler: Use a state `overrideExportRange` (null | [start, end]).
      5. If `overrideExportRange` is set, `exportData` uses it.
      6. When user clicks "Export Last Month":
         - Set `overrideExportRange` to Last Month.
         - Wait for render (useEffect).
         - Trigger export.
         - Reset `overrideExportRange`.
      - *Even Simpler*: Just create a separate `exportLastPeriodData` memo that is always calculated for the "Last Period". Render it in a *separate* hidden div `ref={exportLastRef}`.
      - If "Export Last Month" clicked -> capture `exportLastRef`.
      - If "Export This Month" clicked -> capture `exportRef`.

**Step 4: Implementation Detail (Separate Ref)**
- Create `lastPeriodExportData` memo.
  - Logic: Same as `exportData` but shifts dates back by 1 month (if month mode) or 1 week (if week mode).
- Render: `<div ref={lastPeriodExportRef}>{lastPeriodExportData}</div>` (hidden).
- `handleExport`:
  - If "Export Last Month" condition met: use `lastPeriodExportRef` and filename "LastMonth".
  - Else: use `exportRef`.

### Task 2: Update Calendar Weekly Review Logic

**Files:**
- Modify: `src/pages/Calendar/index.tsx`

**Step 1: "Weekly Review" Button Click Handler**
- Currently: `setIsWeeklyReviewModalVisible(true)`. (Uses `currentDate` state of the calendar view).
- Update:
  - `startOfWeek = data.settings.schedule.startOfWeek`.
  - `today = dayjs()`.
  - `isFirstDayOfWeek = today.day() === startOfWeek`.
  - `viewingCurrentWeek`: Check if `currentDate` (state) is in the same week as `today`.
  - Logic:
    - If `isFirstDayOfWeek` AND `viewingCurrentWeek`:
      - We want to show *Last Week*.
      - We can't easily change `currentDate` state without changing the calendar view (which might be jarring).
      - Better: `WeeklyReviewModal` accepts `startDate` and `endDate`.
      - We can pass explicit dates to the modal instead of relying on it inferring from `currentDate`.
      - Currently `WeeklyReviewModal` likely doesn't take props for dates? Wait, looking at file search:
      - `const WeeklyReviewModal: React.FC<WeeklyReviewModalProps> = ({ visible, onCancel, startDate, endDate })`
      - It **DOES** take `startDate` and `endDate`.
      - In `Calendar/index.tsx`, find where it is rendered.
      - It's likely rendered with `startDate={currentDate.startOf('week')} ...`.
      - **Action**: Change the props passed to `WeeklyReviewModal`.
      - State: `weeklyReviewDate` (defaults to `currentDate`).
      - When clicking button:
        - If `isFirstDayOfWeek` and `viewingCurrentWeek`: set `weeklyReviewDate` to `currentDate.subtract(1, 'week')`.
        - Else: set `weeklyReviewDate` to `currentDate`.
        - Open modal.

### Task 3: Final Verification

**Files:**
- Modify: `src/pages/Statistics.tsx`
- Modify: `src/pages/Calendar/index.tsx`

**Step 1: Verify Statistics Export**
- Mock date to 1st of month. Check button text. Click. Verify content is previous month.
- Mock date to Monday (if start=Mon). Check button text. Click. Verify content is previous week.

**Step 2: Verify Calendar Review**
- Mock date to Monday. Ensure Calendar view is on "This Week".
- Click "Weekly Review".
- Verify Modal Title shows *Last Week's* dates.
- Verify "Export" button in modal works (it just exports what's shown).
