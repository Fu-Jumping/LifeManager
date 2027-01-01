import React from 'react';
import { Pressable, StyleSheet, Text, View, type ViewStyle } from 'react-native';
import { usePaperTheme } from '@/theme';
import { PaperIcon, type PaperIconName } from './PaperIcon';

export type PaperButtonVariant = 'primary' | 'secondary' | 'outline' | 'danger';

export interface PaperButtonProps {
  label: string;
  onPress: () => void;
  variant?: PaperButtonVariant;
  icon?: PaperIconName;
  disabled?: boolean;
  style?: ViewStyle;
  testID?: string;
}

/**
 * 纸面标准按钮：严禁无边界纯文字形态，所有变体均具备可见底色/描边轮廓与 >=44pt 触控热区。
 */
export const PaperButton: React.FC<PaperButtonProps> = ({
  label,
  onPress,
  variant = 'secondary',
  icon,
  disabled = false,
  style,
  testID,
}) => {
  const { tokens } = usePaperTheme();

  const palette = (() => {
    switch (variant) {
      case 'primary':
        return {
          bg: tokens.accent,
          border: tokens.accent,
          fg: tokens.onAccent,
        };
      case 'danger':
        return {
          bg: tokens.dangerSoft,
          border: tokens.danger,
          fg: tokens.dangerStrong,
        };
      case 'outline':
        return {
          bg: tokens.surface,
          border: tokens.lineStrong,
          fg: tokens.text,
        };
      case 'secondary':
      default:
        return {
          bg: tokens.surfaceSubtle,
          border: tokens.line,
          fg: tokens.text,
        };
    }
  })();

  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={label}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [
        styles.button,
        {
          backgroundColor: palette.bg,
          borderColor: palette.border,
          borderRadius: tokens.radiusMd,
          opacity: disabled ? 0.5 : pressed ? 0.82 : 1,
        },
        style,
      ]}
    >
      <View style={styles.inner}>
        {icon ? <PaperIcon name={icon} size={18} color={palette.fg} /> : null}
        <Text style={[styles.label, { color: palette.fg }]}>{label}</Text>
      </View>
    </Pressable>
  );
};

export interface PaperBadgeProps {
  label: string;
  tone?: 'accent' | 'neutral' | 'warn' | 'danger';
  testID?: string;
}

export const PaperBadge: React.FC<PaperBadgeProps> = ({ label, tone = 'neutral', testID }) => {
  const { tokens } = usePaperTheme();
  const colors = (() => {
    switch (tone) {
      case 'accent':
        return { bg: tokens.accentSoft, border: tokens.accentLine, fg: tokens.accentStrong };
      case 'warn':
        return { bg: tokens.warnSoft, border: tokens.warn, fg: tokens.warnStrong };
      case 'danger':
        return { bg: tokens.dangerSoft, border: tokens.danger, fg: tokens.dangerStrong };
      default:
        return { bg: tokens.surfaceSubtle, border: tokens.line, fg: tokens.textSecondary };
    }
  })();

  return (
    <View
      testID={testID}
      style={[
        styles.badge,
        {
          backgroundColor: colors.bg,
          borderColor: colors.border,
          borderRadius: tokens.radiusPill,
        },
      ]}
    >
      <Text style={[styles.badgeText, { color: colors.fg }]}>{label}</Text>
    </View>
  );
};

const styles = StyleSheet.create({
  button: {
    minHeight: 44,
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderWidth: 1,
    justifyContent: 'center',
    alignItems: 'center',
  },
  inner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  label: {
    fontSize: 15,
    fontWeight: '600',
  },
  badge: {
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderWidth: 1,
    alignSelf: 'flex-start',
  },
  badgeText: {
    fontSize: 12,
    fontWeight: '600',
  },
});
