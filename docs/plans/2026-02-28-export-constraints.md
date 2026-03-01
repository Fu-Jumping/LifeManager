# Export Constraints & Settings Logic Refinement

> **For Claude:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** Implement strict export timing constraints for Weekly and Monthly summaries based on user settings (start of week) and calendar rules.

**Architecture:**
- **Settings:** Read `startOfWeek` (Monday=1, Sunday=0) from `data.settings.schedule`.
- **Weekly Logic:**
  - Calculate `weekEnd` based on `startOfWeek`.
  - Allowed Export Date: Only `weekEnd` (Sunday if start is Mon, Saturday if start is Sun).
- **Monthly Logic:**
  - Allowed Export Window: Last 3 days of Month M + 1st day of Month M+1.
  - Context: When exporting on Day 1 of Month M+1, it should refer to Summary of Month M.
- **UI:** Update `WeeklyReviewModal` and `Statistics` page export buttons to check these constraints and show `message.warning` if invalid. Support user override setting in future (out of scope for this strict fix unless specified, plan assumes hard constraints first).

**Tech Stack:** React, Ant Design, Day.js.

---

### Task 1: Weekly Export Constraints

**Files:**
- Modify: `src/pages/Calendar/components/WeeklyReviewModal.tsx`
- Modify: `src/pages/Statistics.tsx`

**Step 1: WeeklyReviewModal Logic**
- Get `startOfWeek` from `data.settings.schedule` (default 1).
- Calculate `isEndOfWeek`:
  - If start=1 (Mon), end=0 (Sun).
  - If start=0 (Sun), end=6 (Sat).
- Update `canExport` logic: `dayjs().day() === endOfWeek && dayjs().isSame(endDate, 'day')`.
- *Correction*: The modal receives `endDate`. We just need to check if `dayjs()` is `endDate`.
- *Refinement*: The user requirement says "Week summary can ONLY be exported on the last day of the week".
- Verify if `endDate` passed to modal *is* indeed the last day of that week. Yes, `WeekView` usually passes start/end of the view.
- So logic is: `dayjs().isSame(endDate, 'day')`.
- *Constraint Check*: If user settings changed `startOfWeek`, the `endDate` passed might differ. We must trust `endDate` is the semantic end of week.

**Step 2: Statistics Page Logic**
- In `handleExport`:
  - If `rangeType === 'week'`:
    - Get `startOfWeek`.
    - Calculate current week's end date.
    - Check if `dayjs()` is that date.
    - If not, `message.warning('本周总结仅可在本周最后一天导出')` and return.

### Task 2: Monthly Export Constraints

**Files:**
- Modify: `src/pages/Statistics.tsx` (Main entry for monthly export)

**Step 1: Define Window**
- `today = dayjs()`
- `lastDayOfMonth = today.endOf('month')`
- `firstDayNextMonth = today.add(1, 'month').startOf('month')`
- Window: `[lastDay - 2 days, lastDay - 1 day, lastDay, firstDayNextMonth]`
- Actually, logic is:
  - Check if today is in the last 3 days of *its* month OR the 1st day of *its* month.
  - If 1st day: Export Target = Previous Month.
  - If last 3 days: Export Target = Current Month.

**Step 2: Implement Check in handleExport**
- If `rangeType === 'month'`:
  - `currentDay = dayjs().date()`
  - `daysInMonth = dayjs().daysInMonth()`
  - `isLast3Days = currentDay >= daysInMonth - 2`
  - `isFirstDay = currentDay === 1`
  - If `!isLast3Days && !isFirstDay`:
    - `message.warning('本月总结仅可在月末3天或次月1日导出')`
    - return.

**Step 3: Adjust Export Data Context**
- If `isFirstDay` (e.g. May 1st), the export should generate data for *April*.
- `dateRange` state in `Statistics` usually reflects the *viewed* range.
- If user manually selected a month in DatePicker, we should *allow* export if that month is "finished" and we are in the allowed window relative to *that* month?
- *Clarification*: User said "Monthly summary only supported...". Usually implies generating "The Monthly Summary".
- If I view Jan in March, can I export? Probably yes, as it's a past record.
- *Strict Interpretation*: "Only support exporting... within these 4 days". This implies a restriction on *when* the action can be performed, likely to enforce a ritual.
- I will enforce:
  - If viewing *Current Month*: Only allow if in last 3 days.
  - If viewing *Previous Month*: Only allow if today is 1st of Current Month.
  - If viewing older months: Allow? Or Block? "Only support... within 4 days" suggests blocking all other times. I will block to be safe and strictly follow "Low resistance, ritualistic" philosophy.

### Task 3: User Option for Export Time (Optional/Extensible)

**Files:**
- Modify: `src/types/index.ts`
- Modify: `src/services/db.ts`

**Step 1: Add Setting**
- `settings.general.exportWindow?: { monthly: number[] }` (days allowed).
- Default implicit.
- *Decision*: Skip adding UI for this now unless requested, but code structure should allow it.

### Task 4: Final Verification

**Files:**
- Modify: `src/pages/Calendar/components/WeeklyReviewModal.tsx`
- Modify: `src/pages/Statistics.tsx`

**Step 1: Test Weekly**
- Change system date or mock `dayjs`.
- Verify button disabled or warning shown if not Sunday (or Sat).

**Step 2: Test Monthly**
- Verify warning if today is mid-month.
