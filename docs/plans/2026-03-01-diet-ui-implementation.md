# Diet UI Implementation Plan

> **For Claude:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development to implement this plan task-by-task.

**Goal:** Fix UI issues (Pie Chart truncation, Dark Mode), improve UX (Icon selection, Tag display), and expand the Icon Library.

**Architecture:** Refactor hardcoded strings/colors into constants and CSS variables. Expand data sources.

**Tech Stack:** React, Ant Design, Recharts, Tailwind/CSS Variables.

---

### Task 1: Shared Constants & Icon Data

**Files:**
- Create: `src/constants/diet.ts`
- Create: `src/data/dietIcons.ts`
- Modify: `src/utils/icons.ts`

**Step 1: Create Shared Constants**

Create `src/constants/diet.ts`:
```typescript
import { MealType, DietFeeling, FoodSource } from '../types';

export const MEAL_TYPES: { value: MealType; label: string }[] = [
  { value: 'breakfast', label: '早餐' },
  { value: 'lunch', label: '午餐' },
  { value: 'dinner', label: '晚餐' },
  { value: 'snack', label: '加餐/零食' },
];

export const FEELING_OPTIONS: { value: DietFeeling; label: string; icon: string }[] = [
  { value: 'hungry', label: '没吃饱', icon: '😫' },
  { value: 'perfect', label: '正好', icon: '😋' },
  { value: 'full', label: '饱了', icon: '😌' },
  { value: 'stuffed', label: '太撑了', icon: '🤢' },
  { value: 'greasy', label: '太油腻', icon: '🥴' },
  { value: 'light', label: '清淡', icon: '🥗' },
];

export const TAG_OPTIONS: { value: FoodSource; label: string }[] = [
  { value: 'canteen', label: '食堂' },
  { value: 'takeout', label: '外卖' },
  { value: 'homemade', label: '自己做' },
  { value: 'restaurant', label: '堂食' },
  { value: 'fruit', label: '水果' },
  { value: 'snack', label: '零食' },
  { value: 'drink', label: '饮料' },
  { value: 'other', label: '其他' },
];

export const TAG_LABEL_MAP = TAG_OPTIONS.reduce((acc, cur) => {
  acc[cur.value] = cur.label;
  return acc;
}, {} as Record<string, string>);
```

**Step 2: Create Icon Data**

Create `src/data/dietIcons.ts` with a comprehensive list (at least 60 icons).
Imports from `react-icons/fa6`, `lu`, `md`, `gi`.
Structure:
```typescript
import { ... } from 'react-icons/...';

export interface DietIcon {
  id: string;
  icon: React.ComponentType<{ size?: number; style?: React.CSSProperties }>;
  name: string;
  category: string;
}

export const DIET_ICONS: DietIcon[] = [
  // Staples
  { id: 'FaBowlRice', icon: FaBowlRice, name: '米饭', category: '主食' },
  { id: 'FaBowlFood', icon: FaBowlFood, name: '面食/粥', category: '主食' },
  { id: 'GiNoodles', icon: GiNoodles, name: '面条', category: '主食' },
  { id: 'FaBreadSlice', icon: FaBreadSlice, name: '面包', category: '主食' },
  // ... (Add many more: Meat, Veg, Fruit, Drink, Snack, Utensils)
];
```

**Step 3: Update Utils**

Modify `src/utils/icons.ts` to export `ICON_MAP` derived from `DIET_ICONS` for backward compatibility.
```typescript
import { DIET_ICONS } from '../data/dietIcons';

export const ICON_MAP = DIET_ICONS.reduce((acc, cur) => {
  acc[cur.id] = cur.icon;
  return acc;
}, {} as Record<string, any>);
```

**Step 4: Commit**

```bash
git add src/constants/diet.ts src/data/dietIcons.ts src/utils/icons.ts
git commit -m "feat: add shared diet constants and expanded icon library"
```

---

### Task 2: Diet Entry Modal Refactor

**Files:**
- Modify: `src/pages/DietRecord/components/DietEntryModal.tsx`

**Step 1: Import Constants**

Replace local constants with imports from `src/constants/diet.ts`.

**Step 2: Split Icon & Input**

Refactor the "What did you eat" form item.
```tsx
<div style={{ display: 'flex', gap: 8 }}>
  <Button 
    icon={selectedIcon ? <IconComponent /> : <span>🍲</span>}
    onClick={() => setIsIconPickerVisible(true)}
  >
    {selectedIcon ? '' : '选择图标'}
  </Button>
  <Form.Item name="name" noStyle rules={...}>
    <Input placeholder="例如：食堂二楼黄焖鸡" style={{ flex: 1 }} />
  </Form.Item>
</div>
```

**Step 3: Dark Mode Styles**

Update the upload area:
```tsx
background: 'var(--color-bg-subtle)',
borderColor: 'var(--color-border)',
color: 'var(--color-text-secondary)'
```
Update Modal styles if necessary (Ant Design Modals usually handle theme if configured correctly, but check custom styles).

**Step 4: Update IconPicker Usage**

Pass the new `DIET_ICONS` to `IconPicker` (or update `IconPicker` to use it directly).

**Step 5: Commit**

```bash
git add src/pages/DietRecord/components/DietEntryModal.tsx
git commit -m "refactor: update diet entry modal with new icons and dark mode styles"
```

---

### Task 3: Timeline & Water Tracker Refactor

**Files:**
- Modify: `src/pages/DietRecord/components/DietTimeline.tsx`
- Modify: `src/pages/DietRecord/components/WaterTracker.tsx`

**Step 1: Fix Tag Display in Timeline**

In `DietTimeline.tsx`:
Import `TAG_LABEL_MAP`.
Replace `{tag}` with `{TAG_LABEL_MAP[tag] || tag}`.

**Step 2: Dark Mode for Timeline**

Update `Card` styles:
```tsx
background: 'var(--color-bg-container)',
color: 'var(--color-text-main)',
borderColor: 'var(--color-border-light)'
```

**Step 3: Dark Mode for Water Tracker**

In `WaterTracker.tsx`:
Replace `background: 'linear-gradient(...)'` with:
```tsx
background: 'var(--color-bg-spotlight)', // or a specific gradient using vars
color: 'var(--color-text-main)'
```
Ensure text colors like `#0c4a6e` are replaced with `var(--color-text-main)` or `var(--color-text-secondary)`.

**Step 4: Commit**

```bash
git add src/pages/DietRecord/components/DietTimeline.tsx src/pages/DietRecord/components/WaterTracker.tsx
git commit -m "fix: dark mode and tag display in diet timeline and water tracker"
```

---

### Task 4: Statistics Pie Chart Fix

**Files:**
- Modify: `src/pages/Statistics/index.tsx`
- Modify: `src/pages/Statistics/components/CustomPieLabel.tsx` (optional)

**Step 1: Add Margins**

In `src/pages/Statistics/index.tsx`, find `PieChart` components.
Add `margin={{ top: 0, right: 80, bottom: 0, left: 80 }}` to all `PieChart` instances using `CustomPieLabel`.

**Step 2: Verify & Commit**

```bash
git add src/pages/Statistics/index.tsx
git commit -m "fix: add margin to pie charts to prevent label truncation"
```

---

### Task 5: Icon Picker Update

**Files:**
- Modify: `src/components/IconPicker.tsx`

**Step 1: Update to use Categories**

Update `IconPicker` to render icons grouped by category (from `DIET_ICONS`).
Add a tab or filter for categories.
Display the Chinese name (`item.name`) on hover or below the icon.

**Step 2: Commit**

```bash
git add src/components/IconPicker.tsx
git commit -m "feat: update icon picker with categories and chinese names"
```
