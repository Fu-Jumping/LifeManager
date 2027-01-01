import React from 'react';

type StyleInput = Record<string, unknown> | Array<StyleInput | null | undefined | false> | null | undefined | false;

const flattenStyle = (style: StyleInput): Record<string, unknown> | undefined => {
  if (!style) return undefined;
  if (Array.isArray(style)) {
    return style.reduce<Record<string, unknown>>((acc, item) => {
      const flat = flattenStyle(item);
      if (flat) {
        Object.assign(acc, flat);
      }
      return acc;
    }, {});
  }
  return style;
};

export const StyleSheet = {
  create: <T extends Record<string, Record<string, unknown>>>(styles: T): T => styles,
  flatten: flattenStyle,
  hairlineWidth: 1,
};

export const Platform = {
  OS: 'android' as 'ios' | 'android' | 'web',
  select: <T,>(specifics: Partial<Record<'ios' | 'android' | 'web' | 'default', T>>): T | undefined =>
    specifics.android ?? specifics.default ?? specifics.ios ?? specifics.web,
};

export const Dimensions = {
  get: () => ({ width: 390, height: 844, scale: 3, fontScale: 1 }),
  addEventListener: () => ({ remove: () => {} }),
};

export const useColorScheme = (): 'light' | 'dark' => 'light';

export const Alert = {
  alert: (_title: string, _message?: string) => {},
};

interface GenericProps {
  children?: React.ReactNode;
  testID?: string;
  accessibilityLabel?: string;
  accessibilityRole?: string;
  style?: StyleInput;
  className?: string;
  onPress?: () => void;
  disabled?: boolean;
  value?: string | boolean;
  placeholder?: string;
  onChangeText?: (text: string) => void;
  onValueChange?: (val: boolean) => void;
  visible?: boolean;
}

export const View: React.FC<GenericProps> = ({ children, testID, accessibilityLabel, className }) =>
  React.createElement('div', { 'data-testid': testID, 'aria-label': accessibilityLabel, className }, children);

export const SafeAreaView: React.FC<GenericProps> = ({ children, testID, accessibilityLabel, className }) =>
  React.createElement('div', { 'data-testid': testID, 'aria-label': accessibilityLabel, className }, children);

export const KeyboardAvoidingView: React.FC<GenericProps> = ({ children, testID, className }) =>
  React.createElement('div', { 'data-testid': testID, className }, children);

export const ScrollView: React.FC<GenericProps> = ({ children, testID, className }) =>
  React.createElement('div', { 'data-testid': testID, className }, children);

export const Text: React.FC<GenericProps> = ({ children, testID, className }) =>
  React.createElement('span', { 'data-testid': testID, className }, children);

export const Pressable: React.FC<GenericProps> = ({
  children,
  testID,
  accessibilityLabel,
  onPress,
  disabled,
  className,
}) =>
  React.createElement(
    'button',
    {
      type: 'button',
      'data-testid': testID,
      'aria-label': accessibilityLabel,
      disabled,
      className,
      onClick: disabled ? undefined : onPress,
    },
    children,
  );

export const TouchableOpacity = Pressable;

export const TextInput: React.FC<GenericProps> = ({
  testID,
  accessibilityLabel,
  value,
  placeholder,
  onChangeText,
  className,
}) =>
  React.createElement('input', {
    'data-testid': testID,
    'aria-label': accessibilityLabel,
    value: typeof value === 'string' ? value : '',
    placeholder,
    className,
    onChange: (event: React.ChangeEvent<HTMLInputElement>) => onChangeText?.(event.target.value),
  });

export const Switch: React.FC<GenericProps> = ({ testID, value, onValueChange, disabled }) =>
  React.createElement('input', {
    type: 'checkbox',
    role: 'switch',
    'data-testid': testID,
    checked: Boolean(value),
    disabled,
    onChange: (event: React.ChangeEvent<HTMLInputElement>) => onValueChange?.(event.target.checked),
  });

export const Modal: React.FC<GenericProps> = ({ children, visible = true, testID }) =>
  visible ? React.createElement('div', { role: 'dialog', 'data-testid': testID }, children) : null;

export const ActivityIndicator: React.FC<GenericProps> = ({ testID }) =>
  React.createElement('div', { role: 'progressbar', 'data-testid': testID });

export const Image: React.FC<{ source?: unknown; testID?: string; accessibilityLabel?: string }> = ({
  testID,
  accessibilityLabel,
}) => React.createElement('img', { 'data-testid': testID, alt: accessibilityLabel ?? '' });

export interface FlatListProps<ItemT> {
  data: readonly ItemT[] | null | undefined;
  renderItem: (info: { item: ItemT; index: number }) => React.ReactNode;
  keyExtractor?: (item: ItemT, index: number) => string;
  ListEmptyComponent?: React.ReactNode | React.ComponentType;
  ListHeaderComponent?: React.ReactNode | React.ComponentType;
  ListFooterComponent?: React.ReactNode | React.ComponentType;
  testID?: string;
}

export function FlatList<ItemT>({
  data,
  renderItem,
  keyExtractor,
  ListEmptyComponent,
  ListHeaderComponent,
  ListFooterComponent,
  testID,
}: FlatListProps<ItemT>): React.ReactElement {
  const items = data ?? [];
  const renderSlot = (slot: React.ReactNode | React.ComponentType | undefined) => {
    if (!slot) return null;
    if (typeof slot === 'function') {
      const SlotComp = slot;
      return React.createElement(SlotComp);
    }
    return slot;
  };
  return React.createElement(
    'div',
    { 'data-testid': testID },
    renderSlot(ListHeaderComponent),
    items.length === 0
      ? renderSlot(ListEmptyComponent)
      : items.map((item, index) =>
          React.createElement(
            React.Fragment,
            { key: keyExtractor ? keyExtractor(item, index) : String(index) },
            renderItem({ item, index }),
          ),
        ),
    renderSlot(ListFooterComponent),
  );
}
