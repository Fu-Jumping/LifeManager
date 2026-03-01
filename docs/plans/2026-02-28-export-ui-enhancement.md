# Export UI Enhancement & Path Memory Implementation Plan

> **For Claude:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** Enhance Daily/Weekly Summary exports with Chinese localization, better charts, path memory, and branding adjustments, while matching the Botanical Edition style.

**Architecture:**
- **DailySummaryExport:** Update header, add Pie Chart percentages, add Timeline Chart, hide Markdown toolbar, replace logo/branding.
- **WeeklySummaryExport:** Align with DailySummary style (already largely done, verify consistency).
- **Export Logic:** Implement path memory using `electronAPI.showSaveDialog` (if available) or `localStorage` + `electronAPI` to remember last used directory. Since browser `link.download` doesn't support path selection, we'll try to use Electron's dialog if possible, or fallback to browser default with a note that path memory might be limited in browser-only mode.
- **Markdown Editor:** Add a `hideToolbar` prop or CSS class to hide the toolbar during export.

**Tech Stack:** React, Recharts, Ant Design, Electron IPC (optional for path memory), CSS Variables.

---

### Task 1: Enhance DailySummaryExport UI

**Files:**
- Modify: `src/components/DailySummaryExport.tsx`

**Step 1: Localize Header & Date**
- Change "Daily Summary" to "每日总结".
- Increase font size for the date.
- Highlight the day number (e.g., "28日") or day name.

**Step 2: Update Pie Chart**
- Add percentage labels to the Pie Chart (`label` prop in Recharts).

**Step 3: Add Focus Timeline Chart**
- Add a `BarChart` or custom timeline visualization.
- X-Axis: 0-24 hours (1-hour ticks).
- Y-Axis: Fixed height (1 hour full).
- Data: Transform `focusLogs` into 24-hour buckets or time ranges.

**Step 4: Update Branding**
- Remove "LM" icon.
- Use `src/assets/logo.ico` (appIconUrl).
- Change footer text to show user name (pass `username` prop).

### Task 2: Hide Markdown Toolbar in Export

**Files:**
- Modify: `src/components/MarkdownEditor.tsx`
- Modify: `src/components/DailySummaryExport.tsx`

**Step 1: Add `hideToolbar` Prop**
- Update `MarkdownEditor` props interface.
- Conditionally render `<Toolbar />` based on `hideToolbar` (or `readOnly` should already hide it? Verify `readOnly` behavior).

**Step 2: Update DailySummaryExport**
- Pass `hideToolbar={true}` (or ensure `readOnly` hides it) to `MarkdownEditor`.

### Task 3: Implement Export Path Memory

**Files:**
- Modify: `src/pages/DailySummary.tsx`
- Modify: `src/pages/Calendar/components/WeeklyReviewModal.tsx`
- Modify: `electron/preload.ts` (if needed)
- Modify: `electron/main.ts` (if needed)

**Step 1: Check Electron API Capability**
- We need `electronAPI.showSaveDialog` to allow user to pick path and remember it.
- Existing `electronAPI` in `global.d.ts` doesn't have `showSaveDialog`.
- *Alternative*: Browser's `download` attribute saves to default Downloads folder. We can't easily "remember path" in pure web without File System Access API (which prompts every time).
- *Decision*: Add `saveImage` to `electronAPI` which handles dialog + memory.

**Step 2: Update Electron Backend**
- In `electron/main.ts`: Add `ipcMain.handle('dialog:save-image', ...)`
- Use `dialog.showSaveDialog` with `defaultPath` from `store` (or `lastExportPath`).
- Save the chosen path to `store`.
- Write the buffer to disk.

**Step 3: Update Preload & Types**
- In `electron/preload.ts`: Expose `saveImage`.
- In `src/global.d.ts`: Update interface.

**Step 4: Update Frontend Export Logic**
- In `DailySummary.tsx` and `WeeklyReviewModal.tsx`:
- Instead of creating `<a>` tag:
  1. Get base64 data from canvas.
  2. Call `window.electronAPI.saveImage(base64Data, fileName)`.
  3. Fallback to `<a>` tag if `electronAPI` is missing.

### Task 4: Align WeeklySummaryExport

**Files:**
- Modify: `src/components/WeeklySummaryExport.tsx`

**Step 1: Update Branding**
- Match DailySummary's new footer (Logo + Username).
- Ensure "Weekly Review" is localized/styled consistently.

**Step 2: Verify Charts**
- Ensure Weekly charts also look good (already implemented, but check consistency).

### Task 5: Integration & Polish

**Files:**
- Modify: `src/pages/DailySummary.tsx` (pass username)
- Modify: `src/pages/Calendar/components/WeeklyReviewModal.tsx` (pass username)

**Step 1: Pass Username**
- Retrieve `username` from `settings` or `userSettings`.
- Pass to Export components.

**Step 2: Final Verification**
- Run app, check export preview.
- Verify path memory (export once, export again -> should open same folder).
- Verify UI changes (Chinese title, date size, branding).
