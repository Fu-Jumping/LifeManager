# Fix Input Focus Border and Toolbar Polish

> **For Claude:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** Completely remove the orange border when clicking a single line in the Markdown editor, remove toolbar dividers, and reorder toolbar buttons.

**Architecture:**
- **Input Border:** The issue is likely `outline` or `box-shadow` on focusable elements. Even though I added `.block-content-editable:focus { outline: none !important }`, there might be other selectors or specific Ant Design global styles interfering. I need to be aggressive with CSS selectors.
  - Target: `.block-content-editable`, `.block-item`, `[contenteditable]`.
- **Toolbar Polish:**
  - Remove `<div style={{ width: 1 ... }} />` dividers.
  - Reorder: H1/H2/H3 -> Bold -> Text (P) -> Lists -> Image?
  - User requested: "Move Bold button to after Text button". So: Text -> Bold -> H1/H2/H3 ...

**Tech Stack:** React, CSS.

---

### Task 1: Eliminate Focus Borders

**Files:**
- Modify: `src/components/BlockEditor/BlockEditor.css`

**Step 1: Aggressive CSS Reset**
- Add rules for `.block-content-editable:focus`, `.block-content-editable:focus-visible`.
- Set `outline: none !important`, `box-shadow: none !important`, `border: none !important`.
- Check if `.block-item` has focus styles.
- Check if global Ant Design styles are applying focus rings to `div[contenteditable]`.

### Task 2: Polish Toolbar

**Files:**
- Modify: `src/components/BlockEditor/Toolbar.tsx`

**Step 1: Remove Dividers**
- Delete the `<div style={{ width: 1 ... }} />` elements.

**Step 2: Reorder Buttons**
- Current: Text -> H1 -> H2 -> H3 -> [Divider] -> Bold -> [Divider] -> Lists -> Image
- New Request: "Move Bold button to after Text button".
- New Order: Text -> Bold -> H1 -> H2 -> H3 -> UL -> OL -> Checkbox -> Image.

### Task 3: Final Verification

**Files:**
- Modify: `src/components/BlockEditor/BlockEditor.css`

**Step 1: Verify Focus**
- Click on a line. Ensure NO orange border appears. Only the cursor should be visible.

**Step 2: Verify Toolbar**
- Check order: T, B, H1, H2, H3, Lists...
- Check no dividers.
