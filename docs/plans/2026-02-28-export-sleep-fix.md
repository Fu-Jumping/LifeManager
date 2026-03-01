# Export Enhancements: Sleep Data & Weekly Summary Fix

> **For Claude:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** Add Sleep data to Daily Summary export and ensure Weekly Summary export is a full rendered image (not just a screenshot), including sleep data if available.

**Architecture:**
- **DailySummaryExport:** Add `sleep` prop (SleepRecord) and render a new section for it.
- **WeeklySummaryExport:** Add `sleepStats` prop (avg duration, avg quality) and render it. Ensure it's used correctly in `WeeklyReviewModal`.
- **Data Flow:** Pass sleep data from `DailySummary` and `WeeklyReviewModal` to their respective export components.

**Tech Stack:** React, Ant Design, Recharts.

---

### Task 1: Add Sleep Section to DailySummaryExport

**Files:**
- Modify: `src/components/DailySummaryExport.tsx`
- Modify: `src/pages/DailySummary.tsx`

**Step 1: Update Interface**
- Add `sleep?: SleepRecord` to `DailySummaryExportProps`.

**Step 2: Implement Sleep UI**
- Add a "Yesterday's Sleep" card/section in the left column (above or below Focus).
- Show: Duration (hours/min), Quality (Stars or Text), Wake Time, Tags.
- Handle "No Data" case gracefully.

**Step 3: Pass Data**
- In `DailySummary.tsx`, find the sleep record for the *current date* (which represents "last night's sleep" usually, or strictly the record with `date === currentDate`).
- Pass it to `<DailySummaryExport />`.

### Task 2: Enhance WeeklySummaryExport

**Files:**
- Modify: `src/components/WeeklySummaryExport.tsx`
- Modify: `src/pages/Calendar/components/WeeklyReviewModal.tsx`

**Step 1: Update Interface**
- Add `sleepStats` to `WeeklySummaryExportProps`.
  ```typescript
  sleepStats: {
    avgDuration: number; // minutes
    avgQuality: number;
    totalRecords: number;
  }
  ```

**Step 2: Implement Sleep Stats UI**
- Add a "Sleep Overview" card in `WeeklySummaryExport`.
- Show: Average Duration, Average Quality.

**Step 3: Calculate & Pass Data**
- In `WeeklyReviewModal.tsx`:
  - Filter `sleepRecords` for the week range.
  - Calculate averages.
  - Pass to `<WeeklySummaryExport />`.

**Step 4: Verify "Screenshot" Issue**
- The user complained "Weekly export is just a stats screenshot".
- Verify `WeeklyReviewModal` uses the *hidden* `WeeklySummaryExport` ref for `html2canvas`, NOT the visible modal content ref (if different).
- *Correction*: My previous plan *did* add a hidden export div. I must ensure the `exportRef` points *only* to that hidden div, and that the hidden div is fully rendered before capture.
- Ensure `WeeklySummaryExport` looks like a document (A4 ratio or similar), distinct from the interactive dashboard.

### Task 3: Final Verification

**Files:**
- Modify: `src/components/DailySummaryExport.tsx`
- Modify: `src/components/WeeklySummaryExport.tsx`

**Step 1: Check Styling**
- Ensure both export components use the `appIconUrl` and `username` as implemented in the previous turn.
- Ensure they look consistent (Botanical theme).

**Step 2: Test**
- (Self-correction during coding): Check if `html2canvas` can capture hidden elements.
- *Issue*: `display: none` or `visibility: hidden` elements are often NOT rendered by `html2canvas`.
- *Solution*: Use `position: absolute; left: -9999px; top: -9999px;` which I did in the previous turn. Verify this technique works.
