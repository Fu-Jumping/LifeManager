import React from 'react';
import { StyleSheet, View, type ViewStyle } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { usePaperTheme } from '@/theme';

export interface PaperSurfaceProps {
  children: React.ReactNode;
  style?: ViewStyle;
  testID?: string;
}

export const PaperSurface: React.FC<PaperSurfaceProps> = ({ children, style, testID }) => {
  const { tokens } = usePaperTheme();
  return (
    <SafeAreaView style={[styles.safe, { backgroundColor: tokens.bg }]} testID={testID}>
      <View style={[styles.body, style]}>{children}</View>
    </SafeAreaView>
  );
};

export interface PaperCardProps {
  children: React.ReactNode;
  style?: ViewStyle;
  subtle?: boolean;
  testID?: string;
}

export const PaperCard: React.FC<PaperCardProps> = ({ children, style, subtle, testID }) => {
  const { tokens } = usePaperTheme();
  return (
    <View
      testID={testID}
      style={[
        styles.card,
        {
          backgroundColor: subtle ? tokens.surfaceSubtle : tokens.surface,
          borderColor: tokens.line,
          borderRadius: tokens.radiusMd,
        },
        style,
      ]}
    >
      {children}
    </View>
  );
};

const styles = StyleSheet.create({
  safe: {
    flex: 1,
  },
  body: {
    flex: 1,
  },
  card: {
    borderWidth: 1,
    padding: 16,
  },
});
