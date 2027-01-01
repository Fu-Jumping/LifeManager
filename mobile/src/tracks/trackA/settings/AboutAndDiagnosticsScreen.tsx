import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import {
  PaperButton,
  PaperCard,
  PaperIcon,
  PaperSurface,
} from '@/components/paper';
import {
  usePlatformAdapter,
  usePlatformSnapshot,
  type MobileSyncStatus,
} from '@/contracts/MobilePlatformAdapter';
import type { AISecretStatus } from '@/shared/desktopCore';
import { SCHEMA_VERSION } from '@/storage/schema';
import { usePaperTheme } from '@/theme';

const APP_DISPLAY_NAME = '青竹';
const APP_VERSION = '1.0.0';
const APP_PACKAGE_ID = 'cn.qingzhuapp.mobile';

export interface AboutAndDiagnosticsScreenProps {
  onBack?: () => void;
  variant?: 'diagnostics' | 'about';
}

interface EntityCountRow {
  key: string;
  label: string;
  count: number;
}

interface ClipboardModuleLike {
  setStringAsync?: (text: string) => Promise<boolean>;
}

function countActiveItems(list: ReadonlyArray<{ deletedAt?: string | null }> | undefined): number {
  if (!Array.isArray(list)) {
    return 0;
  }
  return list.filter((item) => !item.deletedAt).length;
}

function formatSecretStorageLabel(status: AISecretStatus | null): string {
  if (!status) {
    return '读取中';
  }
  const configured = status.hasKey ? '已配置' : '未配置';
  const mode = status.storageMode === 'safe-storage' ? '系统安全存储' : '仅本次会话';
  return `${configured}（${mode}）`;
}

/**
 * 关于与运行诊断页。
 * 仅展示实时读取的真实本地数据计数与脱敏状态，严禁展示任何密钥明文或虚构指标。
 */
export const AboutAndDiagnosticsScreen: React.FC<AboutAndDiagnosticsScreenProps> = ({
  onBack,
  variant = 'diagnostics',
}) => {
  const { tokens } = usePaperTheme();
  const adapter = usePlatformAdapter();
  const { data } = usePlatformSnapshot();

  const [secretStatus, setSecretStatus] = useState<AISecretStatus | null>(null);
  const [syncStatus, setSyncStatus] = useState<MobileSyncStatus | null>(null);
  const [copyFeedback, setCopyFeedback] = useState<string | null>(null);
  const [summaryPreview, setSummaryPreview] = useState<string | null>(null);

  const loadRuntimeMeta = useCallback(async () => {
    const [sec, sync] = await Promise.all([
      adapter.secrets.getApiKeyStatus(),
      adapter.sync.getStatus(),
    ]);
    setSecretStatus(sec);
    setSyncStatus(sync);
  }, [adapter]);

  useEffect(() => {
    void loadRuntimeMeta();
    const unsubscribe = adapter.db.subscribe(() => {
      void loadRuntimeMeta();
    });
    return unsubscribe;
  }, [adapter, loadRuntimeMeta]);

  const entityCounts = useMemo<EntityCountRow[]>(() => {
    const journalCount = Object.values(data?.journals ?? {}).filter(
      (entry) => Boolean(entry && typeof entry.lifeLog === 'string' && entry.lifeLog.trim().length > 0),
    ).length;

    return [
      { key: 'tasks', label: '任务', count: countActiveItems(data?.tasks) },
      { key: 'habits', label: '习惯', count: countActiveItems(data?.habits) },
      { key: 'focusLogs', label: '专注记录', count: countActiveItems(data?.focusLogs) },
      { key: 'journals', label: '日记', count: journalCount },
      { key: 'sleepRecords', label: '睡眠记录', count: countActiveItems(data?.sleepRecords) },
      { key: 'dietRecords', label: '饮食记录', count: countActiveItems(data?.dietRecords) },
      { key: 'courses', label: '课程', count: countActiveItems(data?.courses) },
      { key: 'reflectionLetters', label: '周信', count: countActiveItems(data?.reflectionLetters) },
    ];
  }, [data]);

  const buildRedactedSummary = useCallback((): string => {
    const counts: Record<string, number> = {};
    for (const row of entityCounts) {
      counts[row.key] = row.count;
    }
    return JSON.stringify(
      {
        app: APP_DISPLAY_NAME,
        version: APP_VERSION,
        packageId: APP_PACKAGE_ID,
        adapterMode: adapter.mode,
        schemaVersion: SCHEMA_VERSION,
        anchorDate: adapter.anchorDate,
        apiKeyConfigured: Boolean(secretStatus?.hasKey),
        secretStorageMode: secretStatus?.storageMode ?? 'unknown',
        lanSyncPaired: Boolean(syncStatus?.paired),
        lanSyncPeerName: syncStatus?.peer?.deviceName ?? null,
        lanSyncLastSyncedAt: syncStatus?.peer?.lastSyncedAt ?? null,
        counts,
      },
      null,
      2,
    );
  }, [adapter.anchorDate, adapter.mode, entityCounts, secretStatus, syncStatus]);

  const handleCopySummary = async () => {
    const text = buildRedactedSummary();
    setSummaryPreview(text);

    try {
      const clipboard = (await import('expo-clipboard')) as unknown as ClipboardModuleLike;
      if (typeof clipboard.setStringAsync === 'function') {
        const copied = await clipboard.setStringAsync(text);
        setCopyFeedback(copied ? '已复制脱敏诊断摘要' : '已生成脱敏诊断摘要');
        return;
      }
    } catch {
      // 非原生剪贴板环境直接展示脱敏摘要供手动复制
    }
    setCopyFeedback('已生成脱敏诊断摘要');
  };

  const pageTitle = variant === 'about' ? '关于青竹' : '运行诊断';
  const adapterLabel = adapter.mode === 'sqlite' ? 'SQLite 本地库' : '内存演示模式';
  const peerLabel =
    syncStatus?.paired && syncStatus.peer ? syncStatus.peer.deviceName : '未配对';

  return (
    <PaperSurface testID="track-a-diagnostics-screen">
      <ScrollView contentContainerStyle={styles.container}>
        <View style={styles.headerRow}>
          <Text style={[styles.title, { color: tokens.text }]}>{pageTitle}</Text>
          {onBack ? (
            <PaperButton
              label="返回"
              icon="arrow-left"
              variant="outline"
              onPress={onBack}
              testID="diagnostics-back-btn"
            />
          ) : null}
        </View>

        <PaperCard testID="diagnostics-app-card">
          <Text style={[styles.sectionTitle, { color: tokens.text }]}>应用信息</Text>
          <View style={styles.row}>
            <Text style={[styles.rowLabel, { color: tokens.textSecondary }]}>名称与版本</Text>
            <Text style={[styles.rowValue, { color: tokens.text }]}>
              {APP_DISPLAY_NAME} {APP_VERSION}
            </Text>
          </View>
          <View style={[styles.row, { borderTopWidth: 1, borderTopColor: tokens.line }]}>
            <Text style={[styles.rowLabel, { color: tokens.textSecondary }]}>应用标识</Text>
            <Text style={[styles.rowValue, { color: tokens.text }]}>{APP_PACKAGE_ID}</Text>
          </View>
          <View style={[styles.row, { borderTopWidth: 1, borderTopColor: tokens.line }]}>
            <Text style={[styles.rowLabel, { color: tokens.textSecondary }]}>基准日期</Text>
            <Text style={[styles.rowValue, { color: tokens.text }]}>{adapter.anchorDate}</Text>
          </View>
        </PaperCard>

        <PaperCard testID="diagnostics-runtime-card">
          <Text style={[styles.sectionTitle, { color: tokens.text }]}>运行环境</Text>
          <View style={styles.row}>
            <Text style={[styles.rowLabel, { color: tokens.textSecondary }]}>存储引擎</Text>
            <Text style={[styles.rowValue, { color: tokens.text }]}>{adapterLabel}</Text>
          </View>
          <View style={[styles.row, { borderTopWidth: 1, borderTopColor: tokens.line }]}>
            <Text style={[styles.rowLabel, { color: tokens.textSecondary }]}>库表版本</Text>
            <Text style={[styles.rowValue, { color: tokens.text }]}>v{SCHEMA_VERSION}</Text>
          </View>
          <View style={[styles.row, { borderTopWidth: 1, borderTopColor: tokens.line }]}>
            <Text style={[styles.rowLabel, { color: tokens.textSecondary }]}>AI 密钥状态</Text>
            <Text
              testID="diagnostics-apikey-status"
              style={[styles.rowValue, { color: tokens.text }]}
            >
              {formatSecretStorageLabel(secretStatus)}
            </Text>
          </View>
          <View style={[styles.row, { borderTopWidth: 1, borderTopColor: tokens.line }]}>
            <Text style={[styles.rowLabel, { color: tokens.textSecondary }]}>同 Wi-Fi 配对</Text>
            <Text
              testID="diagnostics-peer-status"
              style={[styles.rowValue, { color: tokens.text }]}
            >
              {peerLabel}
            </Text>
          </View>
          {syncStatus?.peer?.lastSyncedAt ? (
            <View style={[styles.row, { borderTopWidth: 1, borderTopColor: tokens.line }]}>
              <Text style={[styles.rowLabel, { color: tokens.textSecondary }]}>最近同步</Text>
              <Text style={[styles.rowValue, { color: tokens.text }]}>
                {syncStatus.peer.lastSyncedAt}
              </Text>
            </View>
          ) : null}
        </PaperCard>

        <PaperCard testID="diagnostics-counts-card">
          <Text style={[styles.sectionTitle, { color: tokens.text }]}>本地数据计数</Text>
          {entityCounts.map((row, index) => (
            <View
              key={row.key}
              testID={`diagnostics-count-${row.key}`}
              style={[
                styles.row,
                index > 0 ? { borderTopWidth: 1, borderTopColor: tokens.line } : null,
              ]}
            >
              <Text style={[styles.rowLabel, { color: tokens.textSecondary }]}>{row.label}</Text>
              <Text style={[styles.rowValue, { color: tokens.text }]}>{row.count}</Text>
            </View>
          ))}
        </PaperCard>

        <PaperCard testID="diagnostics-export-card" style={styles.exportCard}>
          <PaperButton
            label="复制脱敏诊断"
            icon="copy"
            variant="primary"
            onPress={() => void handleCopySummary()}
            testID="diagnostics-copy-btn"
          />

          {copyFeedback ? (
            <View
              testID="diagnostics-copy-feedback"
              style={[
                styles.feedbackRow,
                {
                  backgroundColor: tokens.surfaceSubtle,
                  borderColor: tokens.line,
                  borderRadius: tokens.radiusMd,
                },
              ]}
            >
              <PaperIcon name="info" size={16} color={tokens.textSecondary} />
              <Text style={[styles.feedbackText, { color: tokens.text }]}>{copyFeedback}</Text>
            </View>
          ) : null}

          {summaryPreview ? (
            <View
              testID="diagnostics-summary-preview"
              style={[
                styles.previewBox,
                {
                  backgroundColor: tokens.surfaceSubtle,
                  borderColor: tokens.line,
                  borderRadius: tokens.radiusMd,
                },
              ]}
            >
              <Text style={[styles.previewText, { color: tokens.textSecondary }]}>
                {summaryPreview}
              </Text>
            </View>
          ) : null}
        </PaperCard>
      </ScrollView>
    </PaperSurface>
  );
};

const styles = StyleSheet.create({
  container: {
    padding: 16,
    gap: 16,
    paddingBottom: 32,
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
  sectionTitle: {
    fontSize: 16,
    fontWeight: '600',
    marginBottom: 8,
  },
  row: {
    minHeight: 44,
    paddingVertical: 10,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
  },
  rowLabel: {
    fontSize: 14,
    fontWeight: '400',
  },
  rowValue: {
    fontSize: 14,
    fontWeight: '500',
    flexShrink: 1,
    textAlign: 'right',
  },
  exportCard: {
    gap: 12,
  },
  feedbackRow: {
    borderWidth: 1,
    paddingHorizontal: 12,
    paddingVertical: 10,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  feedbackText: {
    fontSize: 13,
    lineHeight: 18,
    flex: 1,
  },
  previewBox: {
    borderWidth: 1,
    padding: 12,
  },
  previewText: {
    fontSize: 12,
    lineHeight: 18,
  },
});
