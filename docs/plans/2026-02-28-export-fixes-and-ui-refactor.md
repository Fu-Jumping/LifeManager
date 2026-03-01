# Export Filename Consistency, Chart Layout & Weekly Plan UI Refactor

> **For Claude:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** Standardize export filenames, fix Pie Chart label clipping in exports, fix broken logo in Weekly Review export, and refactor the "Next Week Plan" UI in Weekly Review Modal to be a task list instead of Markdown.

**Architecture:**
- **Filenames:** Update `Statistics.tsx`, `DailySummary.tsx`, `WeeklyReviewModal.tsx` to use `LifeManager_[Type]_[Date].png`.
- **Pie Chart:** Adjust `PieChart` layout in `WeeklySummaryExport.tsx` (and others) by reducing `outerRadius` or increasing container padding.
- **Logo:** Ensure `WeeklySummaryExport.tsx` uses the imported `appIconUrl` correctly and `html2canvas` can resolve it (using base64 if needed, but imported path usually works in Vite).
- **Next Week Plan UI:** Replace `MarkdownEditor` in `WeeklyReviewModal` with a custom `TaskListInput` component.
  - State: `nextWeekTasks: string[]` (synced to `nextWeekPlan` string for backward compat).
  - UI: List of items + Add Input.

**Tech Stack:** React, Ant Design, Recharts, html2canvas.

---

### Task 1: Fix Pie Chart Label Clipping & Logo

**Files:**
- Modify: `src/components/WeeklySummaryExport.tsx`
- Modify: `src/components/MonthlySummaryExport.tsx`
- Modify: `src/components/DailySummaryExport.tsx` (check if needed)

**Step 1: Fix Pie Chart**
- In `WeeklySummaryExport.tsx` (and Monthly), reduce `outerRadius` of Pie from `80` to `70` or `75`.
- Ensure `cx="50%"` and `cy="50%"`.
- Verify padding in the container div.

**Step 2: Fix Logo**
- Check `img` tag for logo. Ensure it uses `src={appIconUrl}`.
- If it's already using it, verify the import path.
- *Issue*: `html2canvas` might fail with some paths.
- *Fix*: Ensure `appIconUrl` is used. If it's already used and failing, maybe the `borderRadius` or style is causing issues with `html2canvas`. Try removing complex styles or check if the image loads in normal view.

### Task 2: Standardize Export Filenames

**Files:**
- Modify: `src/pages/Statistics.tsx`
- Modify: `src/pages/DailySummary.tsx`
- Modify: `src/pages/Calendar/components/WeeklyReviewModal.tsx`

**Step 1: Update Statistics.tsx**
- Change filename format to `LifeManager_Statistics_[Range]_[Date].png`.

**Step 2: Update DailySummary.tsx**
- Change filename format to `LifeManager_DailySummary_[Date].png`.

**Step 3: Update WeeklyReviewModal.tsx**
- Change filename format to `LifeManager_WeeklyReview_[StartDate]_[EndDate].png`.

### Task 3: Refactor Next Week Plan UI

**Files:**
- Create: `src/components/SimpleTaskList.tsx` (Reusable component for list management)
- Modify: `src/pages/Calendar/components/WeeklyReviewModal.tsx`

**Step 1: Create SimpleTaskList**
- Props: `items: string[]`, `onChange: (items: string[]) => void`, `placeholder?: string`.
- UI:
  - List of items with Delete button.
  - Input field with "Add" button (Enter key support).
  - Empty state.

**Step 2: Integrate into WeeklyReviewModal**
- Replace `MarkdownEditor` for `nextWeekPlan` tab.
- State: Parse `nextWeekPlan` string (split by `\n`) into `items` array on load.
- On Change: Join `items` array by `\n` to update `nextWeekPlan` string (keeping data model consistent).
- Update the "Save" logic: It currently parses `nextWeekPlan` string to create tasks. This logic remains valid if we keep the string format as storage.
- *Refinement*: The user said "directly as adding tasks form". The current save logic *creates* tasks from the string. So using a list UI that updates the string is perfect.

### Task 4: Final Verification

**Files:**
- Modify: `src/pages/Calendar/components/WeeklyReviewModal.tsx`

**Step 1: Verify Export**
- Check if filenames are correct.
- Check if Pie Chart labels are visible.
- Check if Logo appears in export.

**Step 2: Verify Next Week Plan**
- Add items using the new UI.
- Save.
- Check if tasks are created (existing logic).
- Re-open modal. Check if items are loaded correctly.
