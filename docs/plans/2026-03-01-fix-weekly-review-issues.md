# Fix Unsaved Changes Prompt, Input Borders, and Toolbar Polish

> **For Claude:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** Fix the persistent unsaved changes prompt in Weekly Review, refine input area borders (global container instead of per-line), reduce Heading button widths, and fix Bold button active state.

**Architecture:**
- **Unsaved Changes:** In `WeeklyReviewModal.tsx`, `handleClose` uses `Modal.confirm`. When "Direct Close" (Cancel) is clicked, it calls `onCancel()`. This closes the *Review Modal*, but `Modal.confirm` itself might not be auto-destroying properly if not handled, or there's a logic loop.
  - **Issue:** The `Modal.confirm` stays open because we are navigating away or closing the parent modal without explicitly destroying the confirm dialog? No, `Modal.confirm` returns a reference with `destroy()`, or `onCancel` needs to ensure it cleans up.
  - **Fix:** Ensure `Modal.confirm` is correctly configured to close itself. Actually, `Modal.confirm` usually closes itself unless `autoFocusButton` logic interferes. The issue might be that `onCancel` prop of `confirm` is triggered, and we call the parent `onCancel`.
- **Input Borders:**
  - Remove `border` from `.block-editor-content` or individual blocks if any.
  - Ensure `.block-editor-container` has the border (already done in previous step, but user says "click line appears border").
  - Check `BlockEditor.css` for `:focus` styles on blocks.
- **Toolbar Polish:**
  - Reduce width of H1/H2/H3 buttons in `Toolbar.tsx`.
  - Fix Bold button active state logic: `Toolbar` needs to know if current selection is bold.
  - Current logic passes `activeFormats` to `Toolbar`. We need to ensure `activeFormats` includes 'bold' correctly.

**Tech Stack:** React, Ant Design, CSS.

---

### Task 1: Fix Unsaved Changes Prompt

**Files:**
- Modify: `src/pages/Calendar/components/WeeklyReviewModal.tsx`

**Step 1: Debug handleClose**
- Current logic:
  ```javascript
  onCancel: (close) => {
      if (close && close.triggerCancel) { onCancel(); } 
      else { onCancel(); }
  }
  ```
- If `Modal.confirm` is used, `onCancel` is called when user clicks "Cancel" button.
- We call parent `onCancel()` which closes `WeeklyReviewModal`.
- `Modal.confirm` *should* close automatically.
- **Hypothesis:** The parent modal closes, but the confirm modal (rendered via `ReactDOM.render` or `App` context) might be lingering if state updates interfere.
- **Refinement:** The issue is likely "Direct Close" button *is* the Cancel button of the confirm modal.
- If we want "Direct Close" to just close everything, it should work.
- **Fix:** Maybe the user means the *browser* prompt? No, it's `Modal.confirm`.
- **Action:** Verify `Modal.confirm` usage. If we use `Modal.confirm`, we don't need to manually close it, it closes on click.
- Wait, the user said "panel closes, but prompt does not vanish".
- This happens if `onCancel` in `Modal.confirm` returns a Promise that never resolves, or if we are using a custom `footer`?
- **Code Check:** We used `closable: true`.
- **Fix:** Ensure `onCancel` in `confirm` doesn't return anything that keeps it open. Or use `modal.destroy()`.

### Task 2: Fix Input Borders & Heading Buttons

**Files:**
- Modify: `src/components/BlockEditor/BlockEditor.css`
- Modify: `src/components/BlockEditor/Toolbar.tsx`

**Step 1: Remove per-line focus border**
- Check `BlockEditor.css`. Look for `.block-content:focus` or similar.
- Remove `outline`.
- Ensure `.block-editor-container` has the border (already added).

**Step 2: Narrow Heading Buttons**
- In `Toolbar.tsx`, buttons H1/H2/H3 probably have padding.
- Add `style={{ padding: '0 4px', minWidth: 'auto' }}` or similar to reduce width.

### Task 3: Fix Bold Button Active State

**Files:**
- Modify: `src/components/BlockEditor/BlockEditor.tsx`
- Modify: `src/components/BlockEditor/Toolbar.tsx`

**Step 1: Check Active Formats Logic**
- `BlockEditor.tsx` has `activeFormats` state?
- Checking search results... `BlockEditor` has `const [activeFormats, setActiveFormats] = useState<string[]>([]);`?
- **Correction**: In the `SearchCodebase` output, I didn't see `activeFormats` state in `BlockEditor`.
- I see `handleToggleBold`.
- I need to implement `activeFormats` detection.
- **Implementation:**
  - On `selectionchange` (or `keyup`/`mouseup`), check `document.queryCommandState('bold')`.
  - Update `activeFormats` state.
  - Pass `activeFormats` to `Toolbar`.
  - In `Toolbar`, check if 'bold' is in `activeFormats` to set `type="primary"`.

### Task 4: Final Verification

**Files:**
- Modify: `src/pages/Calendar/components/WeeklyReviewModal.tsx`

**Step 1: Test Unsaved Changes**
- Trigger dirty state. Click X.
- Click "Direct Close". Verify BOTH modals close.

**Step 2: Test Borders**
- Click inside editor. Verify no individual line border. Verify global border exists.

**Step 3: Test Bold Button**
- Select bold text. Verify "B" button highlights.
