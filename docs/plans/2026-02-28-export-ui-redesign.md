# Export UI Redesign Implementation Plan

> **For Claude:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** Redesign Daily and Weekly Summary export features to support multi-theme styling, improve aesthetics (Botanical Edition style), and include comprehensive charts (Pie & Line).

**Architecture:**
- **Components**:
  - Refactor `DailySummaryExport.tsx` to use CSS variables for theming.
  - Create `WeeklySummaryExport.tsx` as a standalone component for weekly reviews.
- **Theming**: Wrap export components in a container with `data-theme` attribute to leverage existing `themes.css` variables.
- **Charts**: Use `recharts` for Pie Chart (tag distribution) and Line Chart (weekly trend).
- **Export**: Use `html2canvas` to capture the rendered component.

**Tech Stack:** React, Ant Design, Recharts, html2canvas, CSS Variables.

---

### Task 1: Refactor DailySummaryExport for Theming

**Files:**
- Modify: `src/components/DailySummaryExport.tsx`

**Step 1: Replace hardcoded styles with CSS variables**
- Replace background colors with `var(--color-bg-container)`, `var(--color-bg-layout)`.
- Replace text colors with `var(--color-text-main)`, `var(--color-text-secondary)`.
- Replace primary colors with `var(--color-primary)`.
- Remove fixed width if possible, or ensure it fits A4 ratio while respecting theme.

**Step 2: Update Chart Colors**
- Use a color palette that matches the theme or a neutral set that works well on both light/dark backgrounds.
- Alternatively, accept `theme` prop and select colors dynamically.

**Step 3: Improve Layout**
- Use a card-based layout with `border-radius: 12px` and `box-shadow`.
- Add a "Focus Distribution" section with improved Pie Chart legend.

**Step 4: Verify Theme Injection**
- Ensure `DailySummary.tsx` passes the current theme to the wrapper or sets `data-theme` on the export container.

### Task 2: Create WeeklySummaryExport Component

**Files:**
- Create: `src/components/WeeklySummaryExport.tsx`

**Step 1: Scaffold Component**
- Props: `startDate`, `endDate`, `stats` (total focus, daily focus array, tag distribution), `habits`, `reviewContent`, `nextWeekPlan`, `theme`.
- Structure: Header, Overview Cards, Charts Section, Habits Section, Review Text.

**Step 2: Implement Charts**
- **Line Chart**: "Daily Focus Trend" (Mon-Sun). X-Axis: Day, Y-Axis: Minutes/Hours.
- **Pie Chart**: "Focus Distribution" (by Tag).

**Step 3: Implement Text Sections**
- Render Markdown for "Weekly Review" and "Next Week Plan".
- Use `MarkdownEditor`'s preview mode or a simple markdown renderer.

**Step 4: Apply Theming**
- Use the same CSS variable strategy as DailySummaryExport.

### Task 3: Integrate Weekly Export in WeeklyReviewModal

**Files:**
- Modify: `src/pages/Calendar/components/WeeklyReviewModal.tsx`

**Step 1: Prepare Data for Export**
- Aggregate daily focus time for the week (for Line Chart).
- Aggregate tag usage for the week (for Pie Chart).
- Fetch habit completion status for the week.

**Step 2: Render Hidden Export Component**
- Render `<WeeklySummaryExport />` inside a hidden div (or off-screen) within the Modal or parent.
- Ensure it receives the current `theme`.

**Step 3: Update Export Logic**
- Point `html2canvas` to the `WeeklySummaryExport` container instead of the simple preview div.
- Handle async rendering (if necessary for charts).

### Task 4: Verify and Polish

**Files:**
- Modify: `src/components/DailySummaryExport.tsx`
- Modify: `src/components/WeeklySummaryExport.tsx`

**Step 1: Test Export**
- Verify generated images for both Daily and Weekly summaries.
- Check different themes (Light, Dark, Emerald, etc.).
- Check chart rendering in the exported image.

**Step 2: Polish UI**
- Adjust padding, margins, and font sizes.
- Ensure high resolution (scale: 2 or 3 in html2canvas).
