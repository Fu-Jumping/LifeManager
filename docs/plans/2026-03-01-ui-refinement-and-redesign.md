# Diet & Statistics UI Refinement Design

## 1. Overview
This design addresses two main areas:
1.  **UI/Visual Fixes:** Dark mode compatibility for charts and timeline cards, and a complete redesign of the Pie Chart visualization style.
2.  **UX/Functional Redesign:** Improving the visual balance of the Diet Timeline and solving the limitations of the current single-icon selection system for complex meals.

## 2. Visual Fixes & Pie Chart Redesign

### 2.1 Dark Mode Fixes
-   **Charts:** Remove white borders on Pie Chart segments in dark mode. Ensure `stroke` is set to `none` or matches the background.
-   **Diet Card:** The "feeling/meal type" footer row in `DietTimeline` cards has a background that is too dark/contrast-heavy.
    -   *Fix:* Use `var(--color-bg-subtle)` or a lighter transparency of the primary color instead of a hardcoded dark background or distinct `colorBgLayout` if it clashes.

### 2.2 Pie Chart Display Re-architecture
-   **Current:** Radial lines with external labels (often truncated).
-   **New Design:**
    -   **Chart:** Slightly larger, positioned top/center. No external lines/labels.
    -   **Legend:** Below the chart, a sorted list (descending by percentage).
    -   **Legend Item:** `[Color Dot] [Category Name] [Percentage] [Value/Count]`.
    -   **Scope:** Applies to `Statistics` page (Focus, Task, Diet Source, Feeling) and Export images (Daily, Weekly, Monthly).

## 3. Diet Record Redesign Proposals

### 3.1 Timeline Visual Balance
-   **Problem:** Alternate layout leaves large empty spaces on the opposite side of each card.
-   **Solution:**
    -   **Compact/Single Column Mode:** Switch to a standard left-aligned timeline (like a Facebook/Twitter feed) where the line is on the left and content is on the right. This maximizes width usage.
    -   **"Snake" or "ZigZag" Filler:** If keeping alternate, add a subtle "time stamp" or "icon" on the empty side to balance it, but this adds noise.
    -   **Recommendation:** Switch `DietTimeline` to **Right-aligned** (or Left-aligned) mode where the axis is on one side, allowing cards to take up 80-90% of the width. This feels more like a "stream" and handles variable card heights better without awkward gaps.

### 3.2 Complex Meal Representation (Icon System)
-   **Problem:** Single icon cannot represent "Stir-fry with Rice" (Meat + Veg + Grain).
-   **Solution: "Plate Composition" (Multi-Icon) System**
    -   **Concept:** Instead of picking *one* icon, the user builds a "Plate".
    -   **Interaction:**
        1.  User clicks "Add Icon".
        2.  Selects primary category (e.g., "Staple" -> Rice).
        3.  Can add another icon (e.g., "Meat" -> Beef).
        4.  Can add another (e.g., "Veg" -> Broccoli).
    -   **Visual:** Display icons overlapping or in a small grid (like a 2x2 or overlap cluster) in the timeline.
    -   **Data:** Change `icon` field from `string` to `string[]`. (Backward compatible: treat existing string as array of 1).
    -   **Search:** Search can match any of the selected icons.

## 4. Implementation Plan

### Phase 1: Visual Fixes (Immediate)
1.  **Pie Chart Component:** Create `LegendPieChart` component.
    -   Accepts `data` (name, value, color).
    -   Renders `ResponsiveContainer` > `PieChart` (centered, no labels).
    -   Renders HTML/Flexbox list below for Legend.
    -   Sorts data by value desc.
2.  **Apply to Exports:** Update `Daily`, `Weekly`, `Monthly` exports to use this new layout logic (or component if shared).
3.  **Apply to Statistics:** Replace existing PieCharts in `Statistics/index.tsx`.
4.  **Dark Mode:** Check `stroke="none"` on Pies. Fix `DietTimeline` footer background color variable.

### Phase 2: Diet Redesign (Proposal Phase - No Code Yet)
-   *Wait for user approval on the "Right-Aligned Timeline" and "Multi-Icon" approach before coding.*

## 5. Specific Code Changes for Phase 1

### 5.1 `src/components/LegendPieChart.tsx` (New)
```tsx
// Encapsulates the new look
export const LegendPieChart = ({ data, colors }) => {
  const sorted = [...data].sort((a,b) => b.value - a.value);
  return (
    <div className="flex flex-col h-full">
      <div className="flex-1 min-h-[200px]">
        <PieChart>...</PieChart> 
      </div>
      <div className="mt-4 space-y-2">
        {sorted.map(item => (
           <div className="flex justify-between text-sm">
             <span><Dot color={item.color}/> {item.name}</span>
             <span>{item.percent}%</span>
           </div>
        ))}
      </div>
    </div>
  )
}
```

### 5.2 `src/pages/Statistics/index.tsx`
-   Replace `PieChart` + `CustomPieLabel` with new layout.

### 5.3 Export Components
-   Manually adjust the layout in `DailySummaryExport`, etc., to match the "Chart Top / Legend Bottom" vertical stack.

### 5.4 Dark Mode Tweaks
-   `DietTimeline.tsx`: Change card footer background to `var(--color-bg-subtle)` or `transparent` with a top border.
-   `CustomPieLabel.tsx`: (Deprecate/Delete if fully replaced).

## 6. Verification
-   Check Statistics page in Light/Dark mode.
-   Check Export previews.
-   Ensure no white borders on dark mode charts.
