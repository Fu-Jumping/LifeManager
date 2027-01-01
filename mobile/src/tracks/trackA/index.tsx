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
    return <MemoryCenterScreen />;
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
        <AboutAndDiagnosticsScreen variant={screen} onBack={() => router.back()} />
      </View>
    );
  }

  const titleMap: Record<string, string> = {
    backup: '离线备份与恢复',
    'ai-settings': 'AI 密钥与模型',
  };

  return (
    <PaperSurface testID={`track-a-sub-${screen}`}>
      <View style={styles.container}>
        <View style={styles.headerRow}>
          <Text style={[styles.title, { color: tokens.text }]}>
            {titleMap[screen] ?? '系统设置'}
          </Text>
          <PaperButton label="返回" icon="arrow-left" variant="outline" onPress={() => router.back()} />
        </View>
        <PaperCard>
          <Text style={[styles.metric, { color: tokens.textSecondary }]}>
            A 轨子页面槽位已就绪：{screen}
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
    gap: 12,
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
  },
  title: {
    fontSize: 22,
    fontWeight: '700',
  },
  metric: {
    fontSize: 14,
    lineHeight: 20,
    marginBottom: 12,
  },
});
