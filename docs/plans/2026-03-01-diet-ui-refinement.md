# Diet UI Refinement & Expansion Plan

## 1. Overview
This plan addresses UI issues in the Diet Record and Statistics modules, specifically focusing on Pie Chart label truncation, Dark Mode adaptation, and Icon Library expansion. It also improves the user experience for adding diet records.

## 2. Issues & Solutions

### 2.1 Pie Chart Label Truncation
- **Issue:** Labels on the left/right of the Pie Chart are truncated because the SVG container doesn't reserve enough space for the external labels.
- **Solution:**
  - Increase the `margin` prop of the `PieChart` component in `Statistics/index.tsx` to reserve space (e.g., `margin={{ top: 0, right: 80, bottom: 0, left: 80 }}`).
  - Adjust `CustomPieLabel.tsx` to potentially use a shorter line or smarter anchor positioning if margin isn't enough.

### 2.2 Dark Mode Adaptation
- **Issue:** Several components use hardcoded light-mode colors, making them look broken in Dark Mode (`soil` theme).
- **Solution:** Replace hardcoded colors with CSS variables defined in `src/styles/themes.css`.
  - **WaterTracker:** Change background from hardcoded blue gradient to `var(--color-bg-subtle)` or a theme-aware gradient. Use `var(--color-text-main)` for text.
  - **DietEntryModal:** Update upload area background to `var(--color-bg-subtle)` and border to `var(--color-border)`.
  - **DietTimeline:** Ensure Card background is `var(--color-bg-container)` and text is `var(--color-text-main)`.

### 2.3 Tag Display Language
- **Issue:** Tags are selected in Chinese (label) but stored/displayed as English (value).
- **Solution:**
  - Create a shared constant file `src/constants/diet.ts`.
  - Export `TAG_OPTIONS` with `value` (key) and `label` (display).
  - In `DietTimeline.tsx`, look up the `label` using the stored `value` before displaying.

### 2.4 Input & Icon Separation
- **Issue:** The icon selector is embedded as a prefix in the input, which is not obvious.
- **Solution:**
  - Move the icon trigger to a standalone `Button` placed before the `Input`.
  - Use a layout like `<Space.Compact>` or a Flex row to align them.

### 2.5 Icon Library Expansion
- **Issue:** Limited icon selection (~40 icons).
- **Solution:**
  - Create `src/data/dietIcons.ts`.
  - Import ~100+ icons from `react-icons` (Fa6, Lu, Md, Gi, etc.).
  - Structure the data as:
    ```typescript
    export const DIET_ICONS = [
      { id: 'FaBowlFood', icon: FaBowlFood, name: '碗装餐', category: '主食' },
      // ...
    ];
    ```
  - Update `IconPicker.tsx` to use this new data source and support category filtering.

## 3. Implementation Steps

1.  **Data & Constants:**
    -   Create `src/constants/diet.ts` (Tags, MealTypes, Feelings).
    -   Create `src/data/dietIcons.ts` (Expanded Icon List with Chinese names).
    -   Update `src/utils/icons.ts` to export the map for backward compatibility if needed.

2.  **Component Refactoring:**
    -   **DietEntryModal:**
        -   Import constants.
        -   Separate Icon Button and Input.
        -   Apply Dark Mode styles.
    -   **DietTimeline:**
        -   Import constants.
        -   Fix Tag display (Value -> Label).
        -   Apply Dark Mode styles.
    -   **WaterTracker:**
        -   Apply Dark Mode styles (CSS Variables).

3.  **Statistics Fix:**
    -   Modify `src/pages/Statistics/index.tsx` to add margins to PieCharts.

4.  **Verification:**
    -   Check Pie Chart labels at 100% zoom.
    -   Switch to "Soil" theme (Dark Mode) and check all Diet screens.
    -   Add a new record, check Tag display.
    -   Check Icon Picker with new categories and Chinese names.
