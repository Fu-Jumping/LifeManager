# Diet Record UI Fixes & Feature Expansion Design

## 1. Overview
This document outlines the design for fixing UI issues in the Statistics and Diet Record pages, and expanding features for water tracking and meal categorization.

**Goals:**
1.  **Fix UI Defects**: Resolve Recharts pie chart label truncation and Diet Timeline layout imbalance.
2.  **Enhance Water Tracking**: Allow users to set customizable daily water intake goals.
3.  **Expand Meal Classification**: Introduce icon selection (via `react-icons`) and detailed categorization for diet records.

## 2. UI Fixes

### 2.1 Pie Chart Label Fix (Statistics Page)
*   **Problem**: Labels on the left/right edges of the Pie Chart are cut off by the container boundary.
*   **Solution**: Implement a custom label renderer (`CustomPieLabel`).
    *   Use SVG `<text>` and `<path>` (polylines) instead of default Recharts labels.
    *   Calculate label positions dynamically.
    *   Adjust `text-anchor` (`start` vs `end`) based on the label's position relative to the center.
    *   **Fallback**: If labels still overlap or overflow significantly, switch to a "Legend-only" mode for smaller screens, but prioritize the custom label for desktop.

### 2.2 Diet Timeline Layout (Diet Record Page)
*   **Problem**: `mode="left"` creates an unbalanced look with empty space on the left.
*   **Solution**: Switch `Timeline` prop to `mode="alternate"`.
    *   **Left Side**: Time (HH:mm) and Meal Type Icon (Breakfast/Lunch/etc.).
    *   **Right Side**: The `DietCard` containing food image, name, tags, and feeling.
    *   **Center**: The timeline axis.
    *   *Note*: Ensure mobile responsiveness (stacking) if the window is too narrow (though current app seems desktop-focused).

## 3. Feature Expansion

### 3.1 Water Goal Setting
*   **Data Model**:
    *   Update `AppSettings` (in `src/types/index.ts`): Add `diet: { waterGoal: number }` to `settings`.
    *   Update `DailyWater` (in `src/types/index.ts`): Ensure `goal` is persisted per day (already exists).
*   **UI/UX**:
    *   Add a "Settings" (Gear) icon button to the `WaterTracker` card header.
    *   **Modal**: `WaterGoalModal`.
        *   **Input**: Number input with +/- 100ml stepper.
        *   **Presets**: Buttons for [1500, 2000, 2500, 3000].
        *   **Save**: Updates both the global setting and the current day's record (if not already set or if user chooses to apply to today).

### 3.2 Icon Selection & Categorization
*   **Libraries**: Install `react-icons` (focus on `lu` - Lucide icons for consistency).
*   **Data Model**:
    *   Update `DietRecord` (in `src/types/index.ts`): Add `icon?: string` (e.g., "LuPizza").
*   **UI/UX**:
    *   **DietEntryModal**:
        *   Replace the simple "Name" input with a composite control: Icon Button + Name Input.
        *   **Icon Picker Popover**:
            *   **Search**: Text input to filter icons.
            *   **Categories**: Tabs for "Recent", "Food", "Drink", "Fruits".
            *   **Grid**: Display available icons.
*   **Pre-defined Icon Set**: Create a mapping of common food items to Lucide icons to populate the picker initially (avoiding loading *all* 1000+ icons at once if possible, or use dynamic imports).

## 4. Implementation Plan

### Phase 1: Dependencies & Types
1.  Install `react-icons`.
2.  Update `src/types/index.ts` with new fields (`waterGoal` in settings, `icon` in `DietRecord`).
3.  Update `src/services/db.ts` to initialize new settings.

### Phase 2: UI Fixes
4.  Refactor `Statistics.tsx` to use the new `CustomPieLabel` component.
5.  Update `DietTimeline.tsx` to use `mode="alternate"`.

### Phase 3: Water Goal
6.  Create `WaterGoalModal.tsx`.
7.  Integrate modal into `WaterTracker.tsx`.
8.  Implement logic to save/load goal from settings.

### Phase 4: Icon Picker
9.  Create `IconPicker.tsx` component.
10. Update `DietEntryModal.tsx` to include `IconPicker`.
11. Update `DietTimeline.tsx` to display the selected icon if no image is provided (or alongside it).

## 5. Risk Assessment
*   **Recharts Customization**: Custom labels can be tricky with responsiveness. *Mitigation*: Test with various data lengths and window sizes.
*   **Icon Bundle Size**: Importing all `react-icons` can bloat the bundle. *Mitigation*: Import specific icons or use a lightweight subset/dynamic import if possible. For this iteration, we will import a curated list of ~50 food-related icons from `react-icons/lu` and `react-icons/gi` to keep it managed.

