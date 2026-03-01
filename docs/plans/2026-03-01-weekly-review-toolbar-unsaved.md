# Weekly Review UX Enhancements: Toolbar Collapse & Unsaved Changes Check

> **For Claude:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** Improve the Weekly Review experience by allowing the Markdown toolbar to be collapsed (default state: expanded?) and adding a safety check for unsaved changes when closing the modal.

**Architecture:**
- **Toolbar Collapse:**
  - Add `collapsibleToolbar` prop to `MarkdownEditor` and `BlockEditor`.
  - Add a toggle button (e.g., arrow up/down) in the toolbar area.
  - State: `isToolbarVisible` (or reuse `hideToolbar` but make it toggleable internally).
  - *Actually*: The user asked for "fold function", implying user control.
- **Unsaved Changes Check:**
  - In `WeeklyReviewModal`, track `isDirty` state.
  - Compare current `content` with the originally loaded content.
  - Intercept `onCancel` (close).
  - If `isDirty`, show `Modal.confirm` asking to save, discard, or cancel.

**Tech Stack:** React, Ant Design.

---

### Task 1: Implement Collapsible Toolbar in MarkdownEditor

**Files:**
- Modify: `src/components/BlockEditor/BlockEditor.tsx`
- Modify: `src/components/MarkdownEditor.tsx`

**Step 1: Update BlockEditor UI**
- Add state `isToolbarCollapsed` (default false).
- Add a small toggle button (e.g., `UpOutlined`/`DownOutlined`) to the right of the toolbar or above it.
- Conditional rendering: If `!isToolbarCollapsed`, show `Toolbar`.
- *Refinement*: The user specifically asked for this in "Weekly Review Review Input Area". So this might be a prop `collapsibleToolbar`.

**Step 2: Update MarkdownEditor Wrapper**
- Pass `collapsibleToolbar` prop down to `BlockEditor`.

### Task 2: Implement Unsaved Changes Protection

**Files:**
- Modify: `src/pages/Calendar/components/WeeklyReviewModal.tsx`

**Step 1: Track Dirty State**
- Use `useRef` to store `initialContent`.
- Calculated `isDirty = content !== initialContent.current`.
- Update `initialContent` when `loadData` completes or `handleSave` succeeds.

**Step 2: Intercept Close Action**
- Create `handleClose` function.
- Logic:
  - If `!isDirty` -> `onCancel()`.
  - If `isDirty` -> Show `Modal.confirm`.
    - Title: "未保存的内容"
    - Content: "您有未保存的复盘内容，是否保存？"
    - OkText: "保存并关闭"
    - CancelText: "直接关闭" (Wait, Antd confirm has Cancel/Ok. We might need 3 options: Save, Don't Save, Cancel).
    - *Better*: Use standard pattern:
      - "Save": `handleSave()` then `onCancel()`.
      - "Don't Save": `onCancel()`.
      - "Cancel": Close dialog, stay in modal.
    - Antd `Modal.confirm` only has 2 buttons usually. We can set `footer` or use `closable: true`.
    - *Simplest*: "是否保存更改？" -> Yes (Save & Close), No (Discard & Close). "Cancel" is clicking the X on the confirm modal.

**Step 3: Hook up to Modal onCancel**
- Pass `handleClose` to `Modal`'s `onCancel` prop.

### Task 3: Final Verification

**Files:**
- Modify: `src/pages/Calendar/components/WeeklyReviewModal.tsx`

**Step 1: Test Toolbar**
- Open Weekly Review. Check for collapse button. Toggle it.

**Step 2: Test Unsaved Changes**
- Open Weekly Review. Type something.
- Click X (Close).
- Verify Confirm Modal appears.
- Click "Save". Verify save happens and modal closes.
- Open again. Type something. Click Close. Click "Don't Save". Verify modal closes and changes lost.
