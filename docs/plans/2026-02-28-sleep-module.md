# Sleep Module Implementation Plan

> **For Claude:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development to implement this plan task-by-task.

**Goal:** Implement a "Sleep & Energy" tracking module within the Daily Summary dashboard, allowing users to record sleep duration and quality, and receive basic insights.

**Architecture:** 
- **Schema**: Add `SleepRecord` to `types/index.ts` and `DBData`.
- **Service**: Update `services/db.ts` to handle initialization.
- **UI Components**: Create `SleepCard` (dashboard widget) and `SleepRecordModal` (input form) in `src/components/Sleep`.
- **Integration**: Mount `SleepCard` into `src/pages/DailySummary.tsx`.

**Tech Stack:** React, Ant Design, TypeScript, LocalStorage/IndexedDB (via existing `db.ts` service).

---

### Task 1: Data Schema & Service Update

**Files:**
- Modify: `src/types/index.ts`
- Modify: `src/services/db.ts`

**Step 1: Define SleepRecord Interface**

Add `SleepRecord` interface and update `DBData` in `src/types/index.ts`.

```typescript
// src/types/index.ts

export type SleepQuality = 1 | 2 | 3 | 4 | 5;

export interface SleepRecord {
  id: string;
  date: string;       // YYYY-MM-DD (The "morning of" date)
  bedTime: string;    // HH:mm (e.g., 23:30)
  wakeTime: string;   // HH:mm (e.g., 07:00)
  duration: number;   // minutes
  quality: SleepQuality; 
  tags: string[];     // e.g., 'caffeine', 'late_screen'
  memo?: string;
  createdAt: string;
  updatedAt: string;
}

export interface DBData {
  // ... existing fields
  sleepRecords: SleepRecord[];
}
```

**Step 2: Update DB Initialization**

Initialize `sleepRecords` array in `src/services/db.ts` if it doesn't exist.

```typescript
// src/services/db.ts

const DEFAULT_DATA: DBData = {
  // ... existing defaults
  sleepRecords: [],
};
```

**Step 3: Verification**

Run the app and check if `getDB()` returns the new structure (manually or via console).

---

### Task 2: Create Sleep Record Modal

**Files:**
- Create: `src/components/Sleep/SleepRecordModal.tsx`
- Create: `src/components/Sleep/constants.ts` (for tags and options)

**Step 1: Define Constants**

Create `src/components/Sleep/constants.ts` to store sleep tags and quality options.

```typescript
export const SLEEP_TAGS = [
  { label: '☕ Caffeine', value: 'caffeine', type: 'negative' },
  { label: '📱 Late Screen', value: 'late_screen', type: 'negative' },
  { label: '🍷 Alcohol', value: 'alcohol', type: 'negative' },
  { label: '😰 Stress', value: 'stress', type: 'negative' },
  { label: '🧘 Meditation', value: 'meditation', type: 'positive' },
  { label: '📖 Reading', value: 'reading', type: 'positive' },
  { label: '🏃 Exercise', value: 'exercise', type: 'positive' },
  { label: '🚿 Hot Bath', value: 'hot_bath', type: 'positive' },
];

export const QUALITY_OPTIONS = [
  { value: 1, label: 'Poor', emoji: '😫' },
  { value: 2, label: 'Fair', emoji: '😐' },
  { value: 3, label: 'Good', emoji: '🙂' },
  { value: 4, label: 'Very Good', emoji: '😊' },
  { value: 5, label: 'Excellent', emoji: '🤩' },
];
```

**Step 2: Implement Modal UI**

Create `SleepRecordModal.tsx` using Ant Design's `Modal`, `TimePicker`, `Rate`, and `Select` (or `Tag` selection).

**Step 3: Implement Logic**

- On mount: Pre-fill date (current date) and default time (23:00 - 07:00).
- On submit: Calculate duration, create `SleepRecord` object, call `updateDB`, and trigger `onSuccess`.

---

### Task 3: Create Sleep Card Widget

**Files:**
- Create: `src/components/Sleep/SleepCard.tsx`

**Step 1: Component Structure**

Create `SleepCard.tsx` that accepts `currentDate` and `sleepData` (all records) as props.

**Step 2: Logic**

- Find record for `currentDate`.
- **Empty State**: Show "How did you sleep?" prompt + "Record" button.
- **Filled State**: Show Duration, Quality, and a computed Insight message.

**Step 3: Insight Logic (Simple)**

```typescript
const getInsight = (duration: number, quality: number) => {
  if (duration < 360 || quality <= 2) return "Low energy potential. Focus on lighter tasks.";
  if (duration > 420 && quality >= 4) return "High energy! Ready for deep work.";
  return "Balanced state. Maintain your routine.";
};
```

---

### Task 4: Integrate into Daily Summary

**Files:**
- Modify: `src/pages/DailySummary.tsx`

**Step 1: Import Components**

Import `SleepCard` and `SleepRecordModal`.

**Step 2: Add to Layout**

Insert `SleepCard` into the first column (Focus column), likely above the "Today's Focus" card to prioritize "Energy before Action".

**Step 3: Data Fetching**

Ensure `fetchData` in `DailySummary` also retrieves `sleepRecords`. (It should already do this if `getDB` returns the full object, but type definition needs to be updated in the component state).

**Step 4: Event Handling**

- Pass `onRecordClick` to `SleepCard` to open `SleepRecordModal`.
- Refresh data after modal success.

---

### Task 5: Verification & Polish

**Files:**
- Modify: `src/styles/themes.css` (if specific styling needed)

**Step 1: Manual Test**

- Open Daily Summary.
- Click "Record Sleep".
- Enter data (e.g., 23:30 - 07:30, 4 stars).
- Verify Card updates to show "8h 0m" and "Very Good".
- Verify Insight message appears.
- Refresh page to ensure data persistence.

**Step 2: Edge Cases**

- Test crossing midnight (bedTime > wakeTime in 24h format context? No, usually date logic handles this, but time picker handles crossing midnight if we use range picker correctly).
- Test updating an existing record.
