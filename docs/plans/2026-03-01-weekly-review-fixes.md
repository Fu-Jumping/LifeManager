# Weekly Review Fixes: Content Render, Read-Only & Recharts Warning

> **For Claude:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** Fix the `[object Object]` display issue in Weekly Review preview, implement correct `readOnly` behavior for Markdown editor, and resolve Recharts warnings about zero-size containers.

**Architecture:**
- **Content Rendering:** In `WeeklyReviewModal.tsx`, the preview section uses `dangerouslySetInnerHTML` with `content.split('\n').map(...)`. The map returns React elements (JSX), but `dangerouslySetInnerHTML` expects a string. This causes React objects to be stringified as `[object Object]`.
  - **Fix:** Remove `dangerouslySetInnerHTML` and render the array directly as JSX children.
- **Read-Only Mode:** `MarkdownEditor.tsx` does not accept a `readOnly` prop in its interface or logic (it uses `preview` prop to toggle mode).
  - **Fix:** Update `MarkdownEditor` to accept `readOnly` boolean. If true, force MDEditor to preview mode or disable editing.
- **Recharts Warning:** The hidden export divs (`top: -9999`) likely have no height/width context for `ResponsiveContainer`.
  - **Fix:** Give the hidden container a fixed height/width or ensuring `ResponsiveContainer` has parents with dimensions.

**Tech Stack:** React, Ant Design, Recharts.

---

### Task 1: Fix Content Preview Display

**Files:**
- Modify: `src/pages/Calendar/components/WeeklyReviewModal.tsx`

**Step 1: Locate Preview Logic**
- Find the `dangerouslySetInnerHTML` block in the right-side preview panel.
- It currently looks like:
  ```jsx
  <div dangerouslySetInnerHTML={{ __html: content.split('\n').map(...) }} />
  ```

**Step 2: Refactor to JSX**
- Change to:
  ```jsx
  <div>
    {content ? (
        content.split('\n').map((line, i) => (
            <p key={i} style={{ margin: '4px 0', minHeight: line.trim() ? 'auto' : '1em' }}>
                {line}
            </p>
        ))
    ) : (
        <Text type="secondary" italic>暂无内容</Text>
    )}
  </div>
  ```
- This renders actual React elements instead of trying to inject them as HTML strings.

### Task 2: Implement Read-Only for MarkdownEditor

**Files:**
- Modify: `src/components/MarkdownEditor.tsx`
- Modify: `src/pages/Calendar/components/WeeklyReviewModal.tsx` (Already passing `readOnly`, just need component to support it)

**Step 1: Update MarkdownEditor Interface**
- Add `readOnly?: boolean` to props interface.

**Step 2: Update MarkdownEditor Logic**
- If `readOnly` is true:
  - Force `preview` mode to 'preview' (which effectively makes MDEditor read-only).
  - Hide toolbar (already supported via `hideToolbar`).
  - Or, set `visibileDragbar={false}` and `preview="preview"`.

**Step 3: Verify WeeklyReviewModal Usage**
- It already passes `readOnly={isReadOnly}`. This should now work.

### Task 3: Fix Recharts Warning in Hidden Export

**Files:**
- Modify: `src/pages/Calendar/components/WeeklyReviewModal.tsx`

**Step 1: Inspect Hidden Containers**
- Found: `<div style={{ position: 'absolute', top: -9999, left: -9999, width: 900 }}>`
- Issue: `div` has width but no height. `ResponsiveContainer` with `height="100%"` needs a parent with explicit height.
- The `WeeklySummaryExport` component sets a style on its root div, but `ResponsiveContainer` might be nested.
- **Fix:** Add `minHeight: '1000px'` or `height: 'auto'` to the hidden wrapper div to ensure it has layout.
- Or better, ensure `WeeklySummaryExport` itself has a defined height or `min-height` on its container. It currently has `padding: 40px`.
- Actually, `Recharts` inside `WeeklySummaryExport` uses `ResponsiveContainer width="100%" height="85%"`. The parent of *that* chart is a `Card` or div with fixed height `320px`.
- **Root Cause:** The hidden container might be `display: none` or collapsed?
- The warning "width(0) and height(0)" usually means the container isn't rendered in the DOM tree or has 0 dimensions when Recharts measures it.
- **Fix:** Ensure the hidden div has `visibility: hidden` instead of being far off-screen? No, off-screen is fine.
- Ensure the wrapper has `display: block` (default).
- **Critical:** React might not layout the off-screen elements immediately.
- **Robust Fix:** Set `width: 900px` and `height: 1200px` (or auto) on the wrapper div explicitly.

### Task 4: Final Verification

**Files:**
- Modify: `src/pages/Calendar/components/WeeklyReviewModal.tsx`

**Step 1: Test Content Input**
- Input "aaa\nbbb". Verify right side shows text, not `[object Object]`.

**Step 2: Test Read-Only**
- Switch to past week. Verify Markdown Editor is not editable (preview mode only).

**Step 3: Test Export**
- Verify export still works and generates valid image (meaning layout is correct).
- Check console for Recharts warnings (should be gone).
