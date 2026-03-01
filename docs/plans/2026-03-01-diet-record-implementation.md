# Diet Record Feature Implementation Plan

> **For Claude:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development to implement this plan task-by-task.

**Goal:** Implement a lightweight diet logging feature with visual timeline, water tracking, and integration into the Daily Summary.

**Architecture:**
-   **Data Layer**: Extend `DBData` in `src/types/index.ts` and `src/services/db.ts` to include `dietRecords` and `waterRecords`.
-   **UI Layer**:
    -   New page `src/pages/DietRecord` with `WaterTracker`, `DietTimeline`, and `DietEntryModal` components.
    -   Integration component `DietOverview` in `src/pages/DailySummary`.
-   **Routing**: Add new route in `src/App.tsx`.
-   **State Management**: Use `useEffect` and custom events (`lifemanager:db-updated`) for reactivity.

**Tech Stack:** React, Ant Design, TypeScript, Electron (IPC for file selection).

---

### Task 1: Update Data Model & Types

**Files:**
-   Modify: `src/types/index.ts`
-   Modify: `src/services/db.ts`

**Step 1: Define Interfaces in `src/types/index.ts`**

Add the following types:
-   `MealType`: 'breakfast' | 'lunch' | 'dinner' | 'snack'
-   `DietFeeling`: 'hungry' | 'perfect' | 'full' | 'stuffed' | 'greasy' | 'light'
-   `DietRecord`: id, date, time, type, name, image, tags, feeling, healthScore, createdAt
-   `DailyWater`: date, amount, goal

**Step 2: Update `DBData` and `getDB`/`updateDB` in `src/services/db.ts`**

-   Add `dietRecords: DietRecord[]` to `DBData`.
-   Add `waterRecords: DailyWater[]` to `DBData`.
-   Initialize them with empty arrays in `getDB` mock data and `updateDB` fallback.

### Task 2: Create Diet Record Page & Components

**Files:**
-   Create: `src/pages/DietRecord/index.tsx`
-   Create: `src/pages/DietRecord/components/WaterTracker.tsx`
-   Create: `src/pages/DietRecord/components/DietEntryModal.tsx`
-   Create: `src/pages/DietRecord/components/DietTimeline.tsx`
-   Create: `src/pages/DietRecord/styles.css` (Optional, if needed for specific styles)

**Step 1: Implement `WaterTracker`**

-   Props: `date` (string), `onUpdate` (callback).
-   UI: Circular progress bar (Antd `Progress`), buttons for +200ml/+500ml.
-   Logic: Fetch current water record for `date` from DB, update via `updateDB`.

**Step 2: Implement `DietEntryModal`**

-   Props: `visible`, `onClose`, `onSave`.
-   UI: Form with:
    -   TimePicker (default current time).
    -   Radio.Group for `MealType`.
    -   Input for `name`.
    -   Upload/Button for image (use `window.electronAPI.selectMedia` if available, else standard file input).
    -   Select/Tags for `tags`.
    -   Slider/Radio for `DietFeeling`.
-   Logic: Save new `DietRecord` to DB.

**Step 3: Implement `DietTimeline`**

-   Props: `date` (string).
-   UI: Antd `Timeline`.
-   Item content: Time, Meal Type Badge, Name, Image (if any), Feeling Icon.
-   Logic: Filter `dietRecords` by `date`, sort by time.

**Step 4: Implement `DietRecord/index.tsx` (Main Page)**

-   Layout:
    -   Header: Date picker (or just "Today"), WaterTracker.
    -   Body: DietTimeline.
    -   Floating Action Button (FloatButton) for adding new record.
-   Logic: Manage state for selected date (default today), modal visibility. Listen to `lifemanager:db-updated` to refresh data.

### Task 3: Integrate into App Navigation

**Files:**
-   Modify: `src/App.tsx`

**Step 1: Add Route and Menu Item**

-   Import `DietRecord` page.
-   Add to `initialItems` with key (e.g., 'diet') and icon (e.g., `CoffeeOutlined`).
-   Ensure it renders correctly in `renderContent`.

### Task 4: Integrate into Daily Summary

**Files:**
-   Create: `src/components/Diet/DailyDietOverview.tsx`
-   Modify: `src/pages/DailySummary.tsx`

**Step 1: Implement `DailyDietOverview`**

-   UI: Small card showing:
    -   Water progress (mini bar/ring).
    -   List of meals (thumbnails or just counts/names).
-   Logic: Fetch today's data.

**Step 2: Add to `DailySummary.tsx`**

-   Insert `DailyDietOverview` above the "Today's Log" (Markdown editor) section or in a sidebar if available.
-   Ensure it updates when DB updates.

### Task 5: Verification

**Step 1: Manual Verification**

-   Open Diet Page.
-   Add water -> Check progress.
-   Add breakfast with image -> Check timeline.
-   Go to Daily Summary -> Check overview.
-   Restart app -> Check data persistence.
