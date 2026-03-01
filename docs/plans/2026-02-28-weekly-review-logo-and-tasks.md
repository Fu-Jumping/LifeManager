# Weekly Review Fixes: Logo & Next Week Plan Redesign

> **For Claude:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** Fix the broken logo in the Weekly Review Preview panel and redesign the "Next Week Plan" section to fully integrate with the existing Task Management system (add actual tasks instead of text).

**Architecture:**
- **Logo Fix:** In `WeeklyReviewModal.tsx`, ensure the preview panel's `img` tag uses the imported `appIconUrl` (from `src/assets/logo.ico`) instead of a relative path `/icon.ico` which fails in some contexts.
- **Next Week Plan UI:**
  - Remove `SimpleTaskList` and `MarkdownEditor` for this section.
  - Implement a real `TaskList` view filtering tasks for next week.
  - Add a "Create Task" button that opens `TaskEditModal` with `initialDate` set to next Monday.
  - **Data Sync:** Instead of saving a text blob to `weeklyReviews.nextWeekPlan`, we will rely on the `tasks` database.
  - **Backward Compatibility:** We might still populate `nextWeekPlan` string for the *Export* component by mapping the tasks to a string list, or update the Export component to accept tasks. *Decision:* Generate the string for export to keep the Export component simple and compatible with existing props.

**Tech Stack:** React, Ant Design, Day.js.

---

### Task 1: Fix Logo in Weekly Review Preview

**Files:**
- Modify: `src/pages/Calendar/components/WeeklyReviewModal.tsx`

**Step 1: Import Icon**
- Ensure `import appIconUrl from '../../../assets/logo.ico';` is present.

**Step 2: Update Image Source**
- Find the `img` tag in the preview section (right side div).
- Change `src="/icon.ico"` to `src={appIconUrl}`.

### Task 2: Integrate Task Management into Next Week Plan

**Files:**
- Modify: `src/pages/Calendar/components/WeeklyReviewModal.tsx`
- Modify: `src/components/TaskEditModal.tsx` (if needed to support specific initial date logic, but existing props should suffice)

**Step 1: Setup Task State & Modal**
- Add `isTaskModalVisible` state.
- Add `editingTask` state (for editing existing tasks).
- Add `nextWeekStart` (Next Monday) and `nextWeekEnd` (Next Sunday) constants using `dayjs`.

**Step 2: Fetch & Filter Tasks**
- Filter `data.tasks` to find tasks where `planDate` falls within `nextWeekStart` and `nextWeekEnd`.
- Sort them by date/priority.

**Step 3: Render Task List**
- Replace the "Next Week Plan" tab content.
- Render a list of these tasks.
  - Show Title, Date (weekday), Status checkbox.
  - Add Edit button (opens `TaskEditModal`).
  - Add Delete button (confirms and deletes from DB).

**Step 4: Implement "Add Task" Button**
- Add a button "新建下周任务" (Create Next Week Task).
- On click: Open `TaskEditModal` with `initialDate={nextWeekStart.format('YYYY-MM-DD')}`.

**Step 5: Sync with Export**
- The `WeeklySummaryExport` component expects `nextWeekPlan` as a string.
- In the `handleSave` or `handleExport` logic, or better yet, in the `render` props for `WeeklySummaryExport`:
  - Generate the string dynamically from the filtered next week tasks:
    ```typescript
    const nextWeekPlanString = nextWeekTasks.map(t => `- [${t.planDate}] ${t.title}`).join('\n');
    ```
  - Pass this string to `WeeklySummaryExport` so the export reflects the actual tasks.

**Step 6: Handle Save Logic Changes**
- The previous logic generated tasks *from* the text string on save.
- **NEW Logic:** We don't need to generate tasks anymore because we are creating them *directly*.
- However, we might still want to save the *summary* string to the `weeklyReview` record for historical record keeping (snapshot).
- So, `nextWeekPlan` field in `WeeklyReview` will store the snapshot of tasks at the time of review.

### Task 3: Final Verification

**Files:**
- Modify: `src/pages/Calendar/components/WeeklyReviewModal.tsx`

**Step 1: Test Logo**
- Open Weekly Review. Check if logo in the right panel is visible.

**Step 2: Test Task Creation**
- Click "Add Task". Ensure Modal opens with next Monday selected.
- Save task. Ensure it appears in the list immediately.
- Check Task Manager/Calendar to see if the task really exists.

**Step 3: Test Export**
- Click Export. Verify the "Next Week Plan" section lists the tasks we just created.
