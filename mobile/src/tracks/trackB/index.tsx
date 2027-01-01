import React, { useMemo } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import {
  PaperBadge,
  PaperButton,
  PaperCard,
  PaperSurface,
} from '@/components/paper';
import {
  usePlatformAdapter,
  usePlatformSnapshot,
} from '@/contracts/MobilePlatformAdapter';
import { buildDailySummaryPayload } from '@/shared/desktopCore';
import { usePaperTheme } from '@/theme';

export const TrackBHomeScreen: React.FC = () => {
  const { tokens } = usePaperTheme();
  const adapter = usePlatformAdapter();
  const { data } = usePlatformSnapshot();
  const router = useRouter();

  const summary = useMemo(() => {
    if (!data) return null;
    return buildDailySummaryPayload(data, adapter.anchorDate, {
      logicalToday: adapter.anchorDate,
    });
  }, [adapter.anchorDate, data]);

  return (
    <PaperSurface testID="track-b-home-screen">
      <ScrollView contentContainerStyle={styles.container}>
        <View style={styles.headerRow}>
          <Text style={[styles.title, { color: tokens.text }]}>每日总结</Text>
          <PaperBadge label={adapter.anchorDate} tone="accent" />
        </View>

        <PaperCard>
          <Text style={[styles.cardTitle, { color: tokens.text }]}>今日概览</Text>
          <Text style={[styles.metric, { color: tokens.textSecondary }]}>
            今日专注：{summary?.stats.focus ?? '0分钟'} · 今日完成率：
            {summary?.stats.completion ?? '0%'}
          </Text>
          <View style={styles.actions}>
            <PaperButton
              label="导出 1080px 长图"
              icon="file-image"
              variant="primary"
              onPress={() => router.push('/track-b/summary-export')}
            />
            <PaperButton
              label="任务管理"
              icon="checklist"
              variant="outline"
              onPress={() => router.push('/track-b/tasks')}
            />
          </View>
        </PaperCard>
      </ScrollView>
    </PaperSurface>
  );
};

export const TrackBRecordHubScreen: React.FC = () => {
  const { tokens } = usePaperTheme();
  const router = useRouter();

  const entries: Array<{ key: string; label: string; icon: 'utensils' | 'flag' | 'checklist' | 'calendar' | 'book' | 'bar-chart' }> = [
    { key: 'health', label: '健康记录', icon: 'utensils' },
    { key: 'projects', label: '项目陪跑', icon: 'flag' },
    { key: 'tasks', label: '任务管理', icon: 'checklist' },
    { key: 'calendar', label: '周历与课表', icon: 'calendar' },
    { key: 'notes', label: '笔记与日记库', icon: 'book' },
    { key: 'statistics', label: '数据统计', icon: 'bar-chart' },
  ];

  return (
    <PaperSurface testID="track-b-records-screen">
      <ScrollView contentContainerStyle={styles.container}>
        <Text style={[styles.title, { color: tokens.text }]}>记录</Text>
        <PaperCard>
          <View style={styles.actions}>
            {entries.map((entry) => (
              <PaperButton
                key={entry.key}
                label={entry.label}
                icon={entry.icon}
                variant="secondary"
                onPress={() => router.push(`/track-b/${entry.key}`)}
              />
            ))}
          </View>
        </PaperCard>
      </ScrollView>
    </PaperSurface>
  );
};

export const TrackBFocusScreen: React.FC = () => {
  const { tokens } = usePaperTheme();
  const { data } = usePlatformSnapshot();
  const todayLogs = data?.focusLogs.filter((l) => !l.deletedAt).length ?? 0;

  return (
    <PaperSurface testID="track-b-focus-screen">
      <ScrollView contentContainerStyle={styles.container}>
        <Text style={[styles.title, { color: tokens.text }]}>专注时钟</Text>
        <PaperCard>
          <Text style={[styles.cardTitle, { color: tokens.text }]}>沉浸番茄钟</Text>
          <Text style={[styles.metric, { color: tokens.textSecondary }]}>
            已加载专注记录：{todayLogs} 段
          </Text>
        </PaperCard>
      </ScrollView>
    </PaperSurface>
  );
};

export interface TrackBSubScreenProps {
  screen: string;
}

export const TrackBSubScreen: React.FC<TrackBSubScreenProps> = ({ screen }) => {
  const { tokens } = usePaperTheme();
  const router = useRouter();

  const titleMap: Record<string, string> = {
    health: '健康记录',
    projects: '项目陪跑',
    tasks: '任务管理',
    calendar: '周历与课表',
    notes: '笔记与日记库',
    statistics: '数据统计',
    'summary-export': '1080px 总结长图',
  };

  return (
    <PaperSurface testID={`track-b-sub-${screen}`}>
      <View style={styles.container}>
        <View style={styles.headerRow}>
          <Text style={[styles.title, { color: tokens.text }]}>
            {titleMap[screen] ?? '记录详情'}
          </Text>
          <PaperButton label="返回" icon="arrow-left" variant="outline" onPress={() => router.back()} />
        </View>
        <PaperCard>
          <Text style={[styles.metric, { color: tokens.textSecondary }]}>
            B 轨子页面槽位已就绪：{screen}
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
