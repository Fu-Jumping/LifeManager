import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import {
  PaperButton,
  PaperCard,
  PaperSurface,
} from '@/components/paper';
import { usePaperTheme } from '@/theme';
import { AIAssistantScreen } from './ai/AIAssistantScreen';
import { MemoryCenterScreen } from './ai/MemoryCenterScreen';
import { AboutAndDiagnosticsScreen } from './settings/AboutAndDiagnosticsScreen';
import { LanSyncScreen } from './settings/LanSyncScreen';
import { SettingsScreen } from './settings/SettingsScreen';

export { createTrackAPlatformAdapter } from './adapterBootstrap';
export {
  AIAssistantScreen,
  MemoryCenterScreen,
  SettingsScreen,
  LanSyncScreen,
  AboutAndDiagnosticsScreen,
};

export const TrackAAIAssistantScreen: React.FC = () => <AIAssistantScreen />;

export const TrackASettingsScreen: React.FC = () => <SettingsScreen />;

export interface TrackASubScreenProps {
  screen: string;
}

export const TrackASubScreen: React.FC<TrackASubScreenProps> = ({ screen }) => {
  const { tokens } = usePaperTheme();
  const router = useRouter();

  if (screen === 'memory-center') {
    return (
      <View style={styles.flex} testID="track-a-sub-memory-center">
        <MemoryCenterScreen />
      </View>
    );
  }

  if (screen === 'lan-sync') {
    return (
      <View style={styles.flex} testID="track-a-sub-lan-sync">
        <LanSyncScreen onBack={() => router.back()} />
      </View>
    );
  }

  if (screen === 'diagnostics' || screen === 'about') {
    return (
      <View style={styles.flex} testID={`track-a-sub-${screen}`}>
        <AboutAndDiagnosticsScreen
          variant={screen}
          onBack={() => router.back()}
          onOpenDiagnostics={() => router.push('/track-a/diagnostics')}
        />
      </View>
    );
  }

  if (screen === 'backup' || screen === 'ai-settings') {
    return (
      <View style={styles.flex} testID={`track-a-sub-${screen}`}>
        <SettingsScreen onBack={() => router.back()} />
      </View>
    );
  }

  return (
    <PaperSurface testID={`track-a-sub-${screen}`}>
      <View style={styles.container}>
        <View style={styles.headerRow}>
          <PaperButton
            label="返回"
            icon="arrow-left"
            variant="outline"
            onPress={() => router.back()}
          />
          <Text style={[styles.title, { color: tokens.text }]}>系统设置</Text>
        </View>
        <PaperCard>
          <Text style={[styles.metric, { color: tokens.textSecondary }]}>
            该页面内容已整合至「我的与设置」
          </Text>
        </PaperCard>
      </View>
    </PaperSurface>
  );
};

const styles = StyleSheet.create({
  flex: {
    flex: 1,
  },
  container: {
    padding: 16,
    gap: 16,
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  title: {
    fontSize: 22,
    fontWeight: '700',
    flex: 1,
  },
  metric: {
    fontSize: 14,
    lineHeight: 20,
  },
});
