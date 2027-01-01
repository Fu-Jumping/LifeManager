import React, { useCallback, useEffect, useState } from 'react';
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import {
  PaperBadge,
  PaperButton,
  PaperCard,
  PaperIcon,
  PaperSurface,
} from '@/components/paper';
import {
  usePlatformAdapter,
  type MobileLanSyncResult,
  type MobileSyncStatus,
} from '@/contracts/MobilePlatformAdapter';
import { usePaperTheme } from '@/theme';
import { PaperFieldInput, PaperSwitchRow } from '../components/PaperFieldInput';

export interface LanSyncScreenProps {
  onBack?: () => void;
}

interface CameraModuleLike {
  Camera?: {
    requestCameraPermissionsAsync?: () => Promise<{ status?: string; granted?: boolean }>;
  };
}

/**
 * 双端局域网扫码与 6 位配对码同步界面。
 * 遵循暖白纸面体系与克制交互层次，每屏仅保留一个主操作按钮。
 */
export const LanSyncScreen: React.FC<LanSyncScreenProps> = ({ onBack }) => {
  const adapter = usePlatformAdapter();
  const { tokens } = usePaperTheme();

  const [status, setStatus] = useState<MobileSyncStatus | null>(null);
  const [hostUrl, setHostUrl] = useState('');
  const [pairingCode, setPairingCode] = useState('');
  const [qrInput, setQrInput] = useState('');
  const [syncApiKey, setSyncApiKey] = useState(false);
  const [cameraActive, setCameraActive] = useState(false);
  const [cameraMessage, setCameraMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ ok: boolean; text: string } | null>(null);
  const [receipt, setReceipt] = useState<MobileLanSyncResult | null>(null);

  const loadStatus = useCallback(async () => {
    const next = await adapter.sync.getStatus();
    setStatus(next);
    if (next.peer?.hostUrl && !hostUrl) {
      setHostUrl(next.peer.hostUrl);
    }
  }, [adapter, hostUrl]);

  useEffect(() => {
    void loadStatus();
  }, [loadStatus]);

  const handleToggleCamera = useCallback(async () => {
    if (cameraActive) {
      setCameraActive(false);
      setCameraMessage(null);
      return;
    }
    try {
      const mod = (await import('expo-camera')) as unknown as CameraModuleLike;
      const reqPerm = mod.Camera?.requestCameraPermissionsAsync;
      if (typeof reqPerm !== 'function') {
        setCameraMessage('当前环境暂不支持相机扫码，请直接粘贴配对码链接或输入 6 位数字。');
        return;
      }
      const perm = await reqPerm();
      if (perm?.granted || perm?.status === 'granted') {
        setCameraActive(true);
        setCameraMessage('已开启相机扫码权限，如未识别到镜头画面，可随时粘贴二维码内容。');
      } else {
        setCameraMessage('未获得相机权限，请在系统设置开启后重试，或直接粘贴配对链接。');
      }
    } catch {
      setCameraMessage('当前环境暂不支持相机扫码，请直接粘贴配对码链接或输入 6 位数字。');
    }
  }, [cameraActive]);

  const handlePairByQr = useCallback(async () => {
    if (!qrInput.trim()) {
      setFeedback({ ok: false, text: '请先粘贴桌面端生成的配对链接。' });
      return;
    }
    setBusy(true);
    setFeedback(null);
    try {
      const result = await adapter.sync.pairWithQrPayload(qrInput.trim(), { syncApiKey });
      setReceipt(result);
      setFeedback({ ok: result.ok, text: result.message });
      if (result.ok) {
        setQrInput('');
        setCameraActive(false);
      }
      await loadStatus();
    } finally {
      setBusy(false);
    }
  }, [adapter, loadStatus, qrInput, syncApiKey]);

  const handlePairByCode = useCallback(async () => {
    if (!hostUrl.trim() || !pairingCode.trim()) {
      setFeedback({ ok: false, text: '请填写桌面端地址和 6 位数字配对码。' });
      return;
    }
    setBusy(true);
    setFeedback(null);
    try {
      const result = await adapter.sync.pairWithCode(hostUrl.trim(), pairingCode.trim(), { syncApiKey });
      setReceipt(result);
      setFeedback({ ok: result.ok, text: result.message });
      if (result.ok) {
        setPairingCode('');
      }
      await loadStatus();
    } finally {
      setBusy(false);
    }
  }, [adapter, hostUrl, loadStatus, pairingCode, syncApiKey]);

  const handleSyncNow = useCallback(async () => {
    setBusy(true);
    setFeedback(null);
    try {
      const result = await adapter.sync.syncNow();
      setReceipt(result);
      setFeedback({ ok: result.ok, text: result.message });
      await loadStatus();
    } finally {
      setBusy(false);
    }
  }, [adapter, loadStatus]);

  const paired = Boolean(status?.paired && status.peer);

  return (
    <PaperSurface testID="track-a-lan-sync-screen">
      <KeyboardAvoidingView
        style={styles.flex}
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
      >
        <ScrollView contentContainerStyle={styles.scrollContent}>
          <View style={styles.headerRow}>
            {onBack ? (
              <PaperButton
                label="返回"
                icon="chevron-left"
                variant="outline"
                onPress={onBack}
                testID="lan-sync-back-btn"
              />
            ) : null}
            <Text style={[styles.title, { color: tokens.text }]}>局域网同步</Text>
            {paired ? <PaperBadge label="已配对" tone="accent" /> : null}
          </View>

          {paired && status?.peer ? (
            <PaperCard style={styles.sectionCard}>
              <View style={styles.peerRow}>
                <PaperIcon name="sync" size={20} color={tokens.accent} />
                <View style={styles.peerInfo}>
                  <Text style={[styles.peerName, { color: tokens.text }]}>
                    {status.peer.deviceName}
                  </Text>
                  <Text style={[styles.peerMeta, { color: tokens.textSecondary }]}>
                    {status.peer.hostUrl}
                  </Text>
                </View>
              </View>
              {status.peer.lastSyncedAt ? (
                <Text style={[styles.peerMeta, { color: tokens.textTertiary }]}>
                  上次同步：{status.peer.lastSyncedAt}
                </Text>
              ) : null}
              <PaperButton
                label={busy ? '正在同步' : '立即同步'}
                icon="refresh"
                variant="primary"
                disabled={busy}
                onPress={() => {
                  void handleSyncNow();
                }}
                testID="lan-sync-now-btn"
              />
            </PaperCard>
          ) : null}

          <PaperCard style={styles.sectionCard}>
            <Text style={[styles.sectionTitle, { color: tokens.text }]}>扫码配对</Text>
            <PaperButton
              label={cameraActive ? '关闭相机' : '扫码配对'}
              icon="camera"
              variant="secondary"
              disabled={busy}
              onPress={() => {
                void handleToggleCamera();
              }}
              testID="lan-sync-camera-toggle-btn"
            />
            {cameraMessage ? (
              <Text style={[styles.feedbackLine, { color: tokens.textSecondary }]}>
                {cameraMessage}
              </Text>
            ) : null}
            <PaperFieldInput
              label="配对链接"
              value={qrInput}
              onChangeText={setQrInput}
              placeholder="qingzhu-sync://pair?host=..."
              testID="lan-sync-qr-input"
            />
            <PaperButton
              label="解析链接并配对"
              icon="link"
              variant="outline"
              disabled={busy}
              onPress={() => {
                void handlePairByQr();
              }}
              testID="lan-sync-qr-submit-btn"
            />
          </PaperCard>

          <PaperCard style={styles.sectionCard}>
            <Text style={[styles.sectionTitle, { color: tokens.text }]}>配对码连接</Text>
            <PaperFieldInput
              label="桌面端地址"
              value={hostUrl}
              onChangeText={setHostUrl}
              placeholder="http://192.168.1.10:37821"
              testID="lan-sync-host-input"
            />
            <PaperFieldInput
              label="6 位配对码"
              value={pairingCode}
              onChangeText={setPairingCode}
              placeholder="输入 6 位数字"
              numeric
              testID="lan-sync-code-input"
            />
            <PaperSwitchRow
              label="同步桌面 AI 密钥"
              value={syncApiKey}
              onValueChange={setSyncApiKey}
              testID="lan-sync-apikey-switch"
            />
            <PaperButton
              label={busy ? '正在连接' : '配对并同步'}
              icon="lock"
              variant={paired ? 'outline' : 'primary'}
              disabled={busy}
              onPress={() => {
                void handlePairByCode();
              }}
              testID="lan-sync-code-submit-btn"
            />
          </PaperCard>

          {busy ? (
            <View style={styles.busyRow}>
              <ActivityIndicator color={tokens.accent} />
              <Text style={[styles.feedbackLine, { color: tokens.textSecondary }]}>
                正在传输加密同步数据
              </Text>
            </View>
          ) : null}

          {feedback ? (
            <PaperCard
              subtle
              style={{
                paddingVertical: 12,
                borderColor: feedback.ok ? tokens.accentLine : tokens.danger,
              }}
              testID="lan-sync-feedback"
            >
              <View style={styles.feedbackRow}>
                <PaperIcon
                  name={feedback.ok ? 'check-circle' : 'warning'}
                  size={18}
                  color={feedback.ok ? tokens.accentStrong : tokens.dangerStrong}
                />
                <Text
                  style={[
                    styles.feedbackText,
                    { color: feedback.ok ? tokens.accentStrong : tokens.dangerStrong },
                  ]}
                >
                  {feedback.text}
                </Text>
              </View>
            </PaperCard>
          ) : null}

          {receipt && receipt.ok ? (
            <PaperCard style={styles.sectionCard} testID="lan-sync-receipt">
              <Text style={[styles.sectionTitle, { color: tokens.text }]}>本次同步回执</Text>
              <View style={styles.metricsRow}>
                <View style={styles.metricCell}>
                  <Text style={[styles.metricValue, { color: tokens.text }]}>
                    {receipt.pulledCount}
                  </Text>
                  <Text style={[styles.metricLabel, { color: tokens.textSecondary }]}>拉取记录</Text>
                </View>
                <View style={styles.metricCell}>
                  <Text style={[styles.metricValue, { color: tokens.text }]}>
                    {receipt.pushedCount}
                  </Text>
                  <Text style={[styles.metricLabel, { color: tokens.textSecondary }]}>推送记录</Text>
                </View>
                <View style={styles.metricCell}>
                  <Text style={[styles.metricValue, { color: tokens.text }]}>
                    {receipt.notesSynced}
                  </Text>
                  <Text style={[styles.metricLabel, { color: tokens.textSecondary }]}>同步笔记</Text>
                </View>
              </View>
              {receipt.apiKeyImported ? (
                <Text style={[styles.peerMeta, { color: tokens.accentStrong }]}>
                  已将桌面端密钥导入本机安全密钥库
                </Text>
              ) : null}
            </PaperCard>
          ) : null}
        </ScrollView>
      </KeyboardAvoidingView>
    </PaperSurface>
  );
};

const styles = StyleSheet.create({
  flex: {
    flex: 1,
  },
  scrollContent: {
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
    fontWeight: '600',
    flex: 1,
  },
  sectionCard: {
    gap: 12,
  },
  sectionTitle: {
    fontSize: 16,
    fontWeight: '600',
  },
  peerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  peerInfo: {
    flex: 1,
    gap: 2,
  },
  peerName: {
    fontSize: 15,
    fontWeight: '600',
  },
  peerMeta: {
    fontSize: 13,
    lineHeight: 18,
  },
  busyRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 4,
  },
  feedbackRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  feedbackLine: {
    fontSize: 13,
    lineHeight: 18,
  },
  feedbackText: {
    fontSize: 14,
    lineHeight: 20,
    flex: 1,
  },
  metricsRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    gap: 12,
  },
  metricCell: {
    flex: 1,
    gap: 4,
    alignItems: 'flex-start',
  },
  metricValue: {
    fontSize: 20,
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
  },
  metricLabel: {
    fontSize: 12,
  },
});
