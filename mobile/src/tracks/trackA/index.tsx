import React from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import {
  PaperBadge,
  PaperButton,
  PaperCard,
  PaperSurface,
} from '@/components/paper';
import { usePlatformAdapter } from '@/contracts/MobilePlatformAdapter';
import { usePaperTheme } from '@/theme';
import { AIAssistantScreen } from './ai/AIAssistantScreen';
import { MemoryCenterScreen } from './ai/MemoryCenterScreen';

export { createTrackAPlatformAdapter } from './adapterBootstrap';
export { AIAssistantScreen, MemoryCenterScreen };

export const TrackAAIAssistantScreen: React.FC = () => <AIAssistantScreen />;

export const TrackASettingsScreen: React.FC = () => {
  const { tokens, colorMode, setColorModePref } = usePaperTheme();
  const adapter = usePlatformAdapter();
  const router = useRouter();

  return (
    <PaperSurface testID="track-a-settings-screen">
      <ScrollView contentContainerStyle={styles.container}>
        <View style={styles.headerRow}>
          <Text style={[styles.title, { color: tokens.text }]}>我的与设置</Text>
          <PaperBadge
            label={adapter.mode === 'sqlite' ? 'SQLite' : '演示模式'}
            tone="neutral"
          />
        </View>

        <PaperCard>
          <Text style={[styles.cardTitle, { color: tokens.text }]}>外观与同步</Text>
          <View style={styles.actions}>
            <PaperButton
              label={colorMode === 'dark' ? '切至浅色纸面' : '切至深色暖炭'}
              icon={colorMode === 'dark' ? 'sun' : 'moon'}
              variant="secondary"
              onPress={() => setColorModePref(colorMode === 'dark' ? 'light' : 'dark')}
            />
            <PaperButton
              label="同 Wi-Fi 同步"
              icon="sync"
              variant="primary"
              onPress={() => router.push('/track-a/lan-sync')}
            />
          </View>
        </PaperCard>
      </ScrollView>
    </PaperSurface>
  );
};

export interface TrackASubScreenProps {
  screen: string;
}

export const TrackASubScreen: React.FC<TrackASubScreenProps> = ({ screen }) => {
  const { tokens } = usePaperTheme();
  const router = useRouter();

  if (screen === 'memory-center') {
    return <MemoryCenterScreen />;
  }

  const titleMap: Record<string, string> = {
    'lan-sync': '同 Wi-Fi 双向同步',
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
  cardTitle: {
    fontSize: 16,
    fontWeight: '600',
    marginBottom: 8,
  },
  metric: {
    fontSize: 14,
    lineHeight: 20,
    marginBottom: 12,
  },
  actions: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
});
