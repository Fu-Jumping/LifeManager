import React from 'react';
import { StyleSheet, Switch, Text, TextInput, View, type ViewStyle } from 'react-native';
import { PaperButton } from '@/components/paper';
import { usePaperTheme } from '@/theme';

export interface PaperFieldInputProps {
  label: string;
  value?: string;
  onChangeText: (next: string) => void;
  placeholder?: string;
  multiline?: boolean;
  numeric?: boolean;
  editable?: boolean;
  allowNull?: boolean;
  isNull?: boolean;
  onToggleNull?: () => void;
  note?: string;
  errorText?: string;
  secureTextEntry?: boolean;
  autoCapitalize?: 'none' | 'sentences' | 'words' | 'characters';
  autoCorrect?: boolean;
  maxLength?: number;
  testID?: string;
  clearToggleTestID?: string;
  style?: ViewStyle;
}

/**
 * 纸面表单输入框：12px 柔角、1px 细描边与 >=44pt 触控高度，避免冗余说明文案与嵌套框体。
 */
export const PaperFieldInput: React.FC<PaperFieldInputProps> = ({
  label,
  value,
  onChangeText,
  placeholder,
  multiline = false,
  numeric = false,
  editable = true,
  allowNull = false,
  isNull = false,
  onToggleNull,
  note,
  errorText,
  secureTextEntry = false,
  autoCapitalize,
  autoCorrect,
  maxLength,
  testID,
  clearToggleTestID,
  style,
}) => {
  const { tokens } = usePaperTheme();
  const isDisabled = !editable || isNull;

  return (
    <View style={[styles.container, style]}>
      <View style={styles.labelRow}>
        <Text style={[styles.label, { color: tokens.text }]}>{label}</Text>
        {allowNull && editable && onToggleNull ? (
          <PaperButton
            label={isNull ? '恢复填写' : '清空原值'}
            icon={isNull ? 'edit' : 'close'}
            variant="outline"
            onPress={onToggleNull}
            testID={clearToggleTestID}
            style={styles.nullToggleBtn}
          />
        ) : null}
      </View>

      <TextInput
        testID={testID}
        accessibilityLabel={label}
        value={isNull ? '' : value ?? ''}
        onChangeText={onChangeText}
        placeholder={isNull ? '提交后将清空该项' : placeholder}
        placeholderTextColor={tokens.textTertiary}
        editable={!isDisabled}
        multiline={multiline}
        keyboardType={numeric ? 'numeric' : 'default'}
        secureTextEntry={secureTextEntry}
        autoCapitalize={autoCapitalize}
        autoCorrect={autoCorrect}
        maxLength={maxLength}
        style={[
          styles.input,
          multiline ? styles.multilineInput : null,
          {
            backgroundColor: isDisabled ? tokens.surfaceSubtle : tokens.surface,
            borderColor: errorText ? tokens.danger : tokens.lineStrong,
            borderRadius: tokens.radiusMd,
            color: isDisabled ? tokens.textSecondary : tokens.text,
          },
        ]}
      />

      {errorText ? (
        <Text style={[styles.feedbackText, { color: tokens.dangerStrong }]}>{errorText}</Text>
      ) : note ? (
        <Text style={[styles.feedbackText, { color: tokens.textTertiary }]}>{note}</Text>
      ) : null}
    </View>
  );
};

export interface PaperSwitchRowProps {
  label: string;
  value: boolean;
  onValueChange: (next: boolean) => void;
  disabled?: boolean;
  testID?: string;
  style?: ViewStyle;
}

/** 纸面开关行：>=44pt 高度、单层顶部细分隔线，避免框内套框。 */
export const PaperSwitchRow: React.FC<PaperSwitchRowProps> = ({
  label,
  value,
  onValueChange,
  disabled = false,
  testID,
  style,
}) => {
  const { tokens, colorMode } = usePaperTheme();
  return (
    <View
      style={[
        styles.switchRow,
        {
          borderTopColor: tokens.line,
        },
        style,
      ]}
    >
      <Text
        style={[
          styles.label,
          { color: disabled ? tokens.textSecondary : tokens.text, flex: 1 },
        ]}
      >
        {label}
      </Text>
      <Switch
        testID={testID}
        value={value}
        onValueChange={onValueChange}
        disabled={disabled}
        trackColor={{ false: tokens.lineStrong, true: tokens.accent }}
        thumbColor={
          value ? tokens.onAccent : colorMode === 'dark' ? tokens.text : tokens.surface
        }
        ios_backgroundColor={tokens.lineStrong}
      />
    </View>
  );
};

const styles = StyleSheet.create({
  container: {
    gap: 6,
  },
  labelRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  label: {
    fontSize: 13,
    fontWeight: '500',
  },
  nullToggleBtn: {
    minHeight: 44,
    paddingHorizontal: 10,
    paddingVertical: 8,
  },
  input: {
    minHeight: 44,
    borderWidth: 1,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 14,
    lineHeight: 20,
  },
  multilineInput: {
    minHeight: 84,
    textAlignVertical: 'top',
  },
  feedbackText: {
    fontSize: 12,
    lineHeight: 16,
  },
  switchRow: {
    minHeight: 44,
    borderTopWidth: 1,
    paddingHorizontal: 0,
    paddingVertical: 10,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
  },
});
