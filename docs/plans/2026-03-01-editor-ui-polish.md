# Markdown Editor UI Polish & Toolbar Fixes

> **For Claude:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** Improve the Markdown Editor's toolbar layout (reduce button size/spacing), fix the overlapping collapse button, add visual boundaries to the input area, and fix dark mode color contrast in Daily Journal.

**Architecture:**
- **Toolbar Layout:** Modify `Toolbar.tsx` to use `size="small"` for buttons and reduce `Space` gap or CSS gap.
- **Collapse Button:** Move the collapse button in `BlockEditor.tsx` to not overlap with toolbar items (e.g., separate it via flexbox or move it to the far right with proper spacing).
- **Input Area Visuals:**
  - In `BlockEditor.css`, add a subtle border or background color distinction for the editor container (`.block-editor-content` or wrapper).
  - Add a placeholder-like hint if empty? (Already exists).
  - Ensure the border/bg works in both Light and Dark modes.
- **Daily Journal Dark Mode:**
  - Check `DailySummary.tsx` or wherever `MarkdownEditor` is used for "Today's Record".
  - The issue is "toolbar color and section color don't match".
  - Likely `BlockEditor` toolbar has a hardcoded background or `var(--color-bg-container)` which might conflict with a specific card background in Daily Summary.
  - Solution: Make toolbar background transparent or inherit, or ensure it matches the parent context.

**Tech Stack:** React, Ant Design, CSS.

---

### Task 1: Compact Toolbar & Fix Collapse Button

**Files:**
- Modify: `src/components/BlockEditor/Toolbar.tsx`
- Modify: `src/components/BlockEditor/BlockEditor.tsx`

**Step 1: Compact Toolbar**
- In `Toolbar.tsx`:
  - Use `size="small"` for all `Button` components.
  - If using `Space`, set `size={4}` or `size="small"`.
  - Ensure icons are not too large.

**Step 2: Fix Collapse Button Position**
- In `BlockEditor.tsx`:
  - Current structure: Absolute positioned div for collapse button overlapping the toolbar?
  - Change to Flexbox:
    ```jsx
    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', ... }}>
       <Toolbar ... />
       {collapsibleToolbar && <CollapseButton ... />}
    </div>
    ```
  - Remove absolute positioning `right: 8, top: 8`.
  - Ensure `Toolbar` takes available space or wraps properly.

### Task 2: Input Area Visuals (Borders/Background)

**Files:**
- Modify: `src/components/BlockEditor/BlockEditor.css`
- Modify: `src/components/MarkdownEditor.tsx` (if container styling is there)

**Step 1: Add Visual Boundary**
- In `BlockEditor.css`:
  - Target `.block-editor-content` or `.block-editor-container`.
  - Add `border: 1px solid var(--color-border-light);`.
  - Add `border-radius: 8px;`.
  - Add `padding: 12px;`.
  - Ensure `min-height` is respected.

**Step 2: Handle Dark Mode**
- Ensure `var(--color-border-light)` resolves correctly in dark mode (usually defined in global CSS).
- If not, check `ThemeContext` or `App.css`.

### Task 3: Fix Daily Journal Dark Mode Toolbar

**Files:**
- Modify: `src/components/BlockEditor/BlockEditor.tsx` (Toolbar container style)

**Step 1: Inspect Toolbar Background**
- Currently: `background: 'var(--color-bg-container)'`.
- Issue: In Daily Summary, the editor might be on a Card which has a different background (or the same), but the sticky toolbar might look off if it has a hard border or different shade.
- If the editor is inside a Card, `var(--color-bg-container)` should be correct.
- Maybe the "Today's Record" section has a custom background?
- **Fix:** Change toolbar background to `inherit` or `transparent`?
- **Risk:** If content scrolls *under* the sticky toolbar, transparent background will look bad (text overlapping).
- **Better Fix:** Ensure the variable matches the *actual* background of the context.
- Or, make the toolbar background dynamic or props-controlled.
- **Chosen Approach:** Change `BlockEditor` to accept `toolbarBackground` prop. Default to `var(--color-bg-container)`.
- In `DailySummary.tsx` (or where it's used), pass the correct background color if it differs.
- *Wait*, user said "toolbar color and section color don't match".
- If the section is `var(--color-bg-layout)` (grayish) and toolbar is `var(--color-bg-container)` (white/black), it stands out.
- Check `DailySummary` usage of `MarkdownEditor`.

### Task 4: Final Verification

**Files:**
- Modify: `src/components/BlockEditor/BlockEditor.tsx`

**Step 1: Verify Toolbar Layout**
- Check buttons are small and close together.
- Check Collapse button is to the right, not overlapping.

**Step 2: Verify Input Border**
- Check Weekly Review input area. Should have a border now.

**Step 3: Verify Dark Mode**
- Switch to Dark Mode.
- Check Daily Summary "Today's Record". Toolbar should blend in or look deliberate.
