# Diet Record UI Fixes & Feature Expansion Implementation Plan

> **For Claude:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** Fix layout issues in Statistics and Diet Timeline, and add Water Goal Setting and Icon Picker features.

**Architecture:**
- **UI Fixes**: Use custom SVG rendering for Pie Chart labels to fix truncation. Switch Diet Timeline to 'alternate' mode for balance.
- **Water Goal**: Add settings field and modal for user-defined goals.
- **Icon Picker**: Integrate `react-icons` (Lucide subset) for meal categorization.

**Tech Stack:** React, TypeScript, Ant Design, Recharts, react-icons (lu/gi).

---

### Task 1: Dependencies & Type Definitions

**Files:**
- Modify: `package.json`
- Modify: `src/types/index.ts`
- Modify: `src/services/db.ts`

**Step 1: Install react-icons**

Run: `npm install react-icons --save`

**Step 2: Update Type Definitions**

Modify `src/types/index.ts`:
- Add `waterGoal: number` to `AppSettings['diet']` (create diet section if missing).
- Add `icon?: string` and `category?: string` to `DietRecord`.

**Step 3: Update DB Initialization**

Modify `src/services/db.ts`:
- In `getDB()`, ensure `settings.diet` is initialized with default `waterGoal: 2000`.

**Step 4: Commit**

```bash
git add package.json src/types/index.ts src/services/db.ts
git commit -m "chore: add react-icons and update types for diet features"
```

### Task 2: Pie Chart Label Fix (Statistics)

**Files:**
- Create: `src/components/Charts/CustomPieLabel.tsx`
- Modify: `src/pages/Statistics.tsx`

**Step 1: Create CustomPieLabel Component**

Create `src/components/Charts/CustomPieLabel.tsx`:
- Implement a functional component receiving props from Recharts `label` render prop.
- Use SVG `<text>` and `<path>` logic to calculate positions.
- Logic: Calculate angle, set radius outside outerRadius. Determine `textAnchor` based on `cx`.

**Step 2: Integrate into Statistics Page**

Modify `src/pages/Statistics.tsx`:
- Import `CustomPieLabel`.
- In `PieChart` -> `Pie`, set `label={renderCustomPieLabel}` (or pass the component).
- Ensure `labelLine={false}` to disable default lines.

**Step 3: Verify Fix**

Run: `npm start`
- Check Statistics page "饮食来源" and "用餐感受" charts. Ensure labels are not cut off.

**Step 4: Commit**

```bash
git add src/components/Charts/CustomPieLabel.tsx src/pages/Statistics.tsx
git commit -m "fix: resolve pie chart label truncation with custom svg label"
```

### Task 3: Diet Timeline Layout Update

**Files:**
- Modify: `src/pages/DietRecord/components/DietTimeline.tsx`

**Step 1: Switch to Alternate Mode**

Modify `src/pages/DietRecord/components/DietTimeline.tsx`:
- Change `<Timeline mode="left">` to `<Timeline mode="alternate">`.
- Adjust item mapping:
    - Left side logic (label prop) vs Right side logic (children).
    - Ensure `label` contains the time and meal icon.
    - Ensure `children` contains the card.

**Step 2: Verify Layout**

Run: `npm start`
- Check Diet Record page. Timeline should be centered.

**Step 3: Commit**

```bash
git add src/pages/DietRecord/components/DietTimeline.tsx
git commit -m "style: switch diet timeline to alternate layout"
```

### Task 4: Water Goal Setting

**Files:**
- Create: `src/pages/DietRecord/components/WaterGoalModal.tsx`
- Modify: `src/pages/DietRecord/components/WaterTracker.tsx`

**Step 1: Create WaterGoalModal**

Create `src/pages/DietRecord/components/WaterGoalModal.tsx`:
- Props: `visible`, `currentGoal`, `onCancel`, `onSave`.
- UI: Antd Modal with `InputNumber` (step 100), and quick select buttons (1500, 2000, 2500).

**Step 2: Integrate Modal into WaterTracker**

Modify `src/pages/DietRecord/components/WaterTracker.tsx`:
- Add state `isGoalModalVisible`.
- Add "Settings" icon button to card title/extra.
- Implement `handleSaveGoal`: update DB settings AND current day's record.

**Step 3: Commit**

```bash
git add src/pages/DietRecord/components/WaterGoalModal.tsx src/pages/DietRecord/components/WaterTracker.tsx
git commit -m "feat: add water goal setting modal"
```

### Task 5: Icon Picker & Meal Categorization

**Files:**
- Create: `src/components/IconPicker/IconPicker.tsx`
- Modify: `src/pages/DietRecord/components/DietEntryModal.tsx`
- Modify: `src/pages/DietRecord/components/DietTimeline.tsx`

**Step 1: Create IconPicker Component**

Create `src/components/IconPicker/IconPicker.tsx`:
- Import specific Lucide icons (e.g., `LuPizza`, `LuCoffee`, `LuCarrot`, etc.) or `gi` icons.
- Render a grid of icons.
- Allow selection.

**Step 2: Update DietEntryModal**

Modify `src/pages/DietRecord/components/DietEntryModal.tsx`:
- Add `icon` state.
- Add `IconPicker` trigger (Button showing current icon or default).
- Pass `icon` to `onSave`.

**Step 3: Update DietTimeline to Display Icon**

Modify `src/pages/DietRecord/components/DietTimeline.tsx`:
- In the Card rendering, if `record.icon` exists, display it (using dynamic lookup from `react-icons`).
- If `record.image` exists, overlay icon or just show image? Decision: Show Icon next to Name.

**Step 4: Commit**

```bash
git add src/components/IconPicker/IconPicker.tsx src/pages/DietRecord/components/DietEntryModal.tsx src/pages/DietRecord/components/DietTimeline.tsx
git commit -m "feat: add icon picker for diet records"
```

### Task 6: Final Verification

**Files:**
- Create: `src/pages/DietRecord/__tests__/DietIntegration.test.tsx`

**Step 1: Write Integration Test**

Create `src/pages/DietRecord/__tests__/DietIntegration.test.tsx`:
- Test flow: Open Water Modal -> Set Goal -> Verify Update.
- Test flow: Add Meal -> Select Icon -> Save -> Verify Timeline display.

**Step 2: Run Tests**

Run: `npm test src/pages/DietRecord/__tests__/DietIntegration.test.tsx`

**Step 3: Commit**

```bash
git add src/pages/DietRecord/__tests__/DietIntegration.test.tsx
git commit -m "test: add integration tests for new diet features"
```
