import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  View,
  type StyleProp,
  type ViewStyle,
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
import { emitSecretChange } from '../secretStatusBus';
import { formatReadableTimestamp } from './formatTimestamp';

export interface LanSyncScreenProps {
  onBack?: () => void;
}

type CameraViewComponentType = React.ComponentType<{
  style?: StyleProp<ViewStyle>;
  facing?: 'front' | 'back';
  barcodeScannerSettings?: { barcodeTypes: string[] };
  onBarcodeScanned?: (result: { data?: string }) => void;
}>;

interface CameraModuleLike {
  CameraView?: CameraViewComponentType;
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

  const isMountedRef = useRef(true);
  const hostHydratedRef = useRef(false);
  const scanLockRef = useRef(false);
  const busyRef = useRef(false);
  const cameraOpeningRef = useRef(false);
  const statusSeqRef = useRef(0);
  const cameraRequestSeqRef = useRef(0);

  const [status, setStatus] = useState<MobileSyncStatus | null>(null);
  const [hostUrl, setHostUrl] = useState('');
  const [pairingCode, setPairingCode] = useState('');
  const [qrInput, setQrInput] = useState('');
  const [syncApiKey, setSyncApiKey] = useState(false);
  const [cameraActive, setCameraActive] = useState(false);
  const [CameraViewComp, setCameraViewComp] = useState<CameraViewComponentType | null>(null);
  const [cameraMessage, setCameraMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ ok: boolean; text: string } | null>(null);
  const [receipt, setReceipt] = useState<MobileLanSyncResult | null>(null);

  useEffect(() => {
    busyRef.current = busy;
  }, [busy]);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  const loadStatus = useCallback(async () => {
    const seq = statusSeqRef.current + 1;
    statusSeqRef.current = seq;
    try {
      const next = await adapter.sync.getStatus();
      if (!isMountedRef.current || seq !== statusSeqRef.current) {
        return;
      }
      setStatus(next);
      if (next.peer?.hostUrl && !hostHydratedRef.current) {
        hostHydratedRef.current = true;
        setHostUrl(next.peer.hostUrl);
      }
    } catch {
      if (isMountedRef.current && seq === statusSeqRef.current) {
        setFeedback({ ok: false, text: '读取同步状态失败，请稍后重试' });
      }
    }
  }, [adapter]);

  useEffect(() => {
    void loadStatus();
  }, [loadStatus]);

  const pairWithQrValue = useCallback(
    async (rawPayload: string) => {
      if (busyRef.current) {
        return;
      }
      const payload = rawPayload.trim();
      if (!payload) {
        setFeedback({ ok: false, text: '请先粘贴桌面端生成的配对链接' });
        return;
      }
      busyRef.current = true;
      setBusy(true);
      setReceipt(null);
      setFeedback(null);
      try {
        const result = await adapter.sync.pairWithQrPayload(payload, { syncApiKey });
        if (result.apiKeyImported) {
          emitSecretChange();
        }
        if (!isMountedRef.current) {
          return;
        }
        setReceipt(result);
        setFeedback({ ok: result.ok, text: result.message });
        if (result.ok) {
          setQrInput('');
          setCameraActive(false);
        }
        await loadStatus();
      } catch {
        if (isMountedRef.current) {
          setFeedback({ ok: false, text: '扫码配对失败，请确认设备处于同一 Wi-Fi 后重试' });
        }
      } finally {
        scanLockRef.current = false;
        busyRef.current = false;
        if (isMountedRef.current) {
          setBusy(false);
        }
      }
    },
    [adapter, loadStatus, syncApiKey],
  );

  const handleBarcodeScanned = useCallback(
    (result: { data?: string }) => {
      if (scanLockRef.current || busyRef.current) {
        return;
      }
      const scanned = typeof result.data === 'string' ? result.data.trim() : '';
      if (!scanned) {
        return;
      }
      scanLockRef.current = true;
      setQrInput(scanned);
      setCameraActive(false);
      setCameraMessage(null);
      void pairWithQrValue(scanned);
    },
    [pairWithQrValue],
  );

  const handleToggleCamera = useCallback(async () => {
    if (cameraActive) {
      cameraRequestSeqRef.current += 1;
      cameraOpeningRef.current = false;
      scanLockRef.current = false;
      setCameraActive(false);
      setCameraMessage(null);
      return;
    }
    if (cameraOpeningRef.current || busyRef.current) {
      return;
    }
    const reqSeq = cameraRequestSeqRef.current + 1;
    cameraRequestSeqRef.current = reqSeq;
    cameraOpeningRef.current = true;
    try {
      const mod = (await import('expo-camera')) as unknown as CameraModuleLike;
      if (!isMountedRef.current || busyRef.current || reqSeq !== cameraRequestSeqRef.current) {
        return;
      }
      const reqPerm = mod.Camera?.requestCameraPermissionsAsync;
      if (typeof reqPerm !== 'function') {
        setCameraMessage('当前环境暂不支持相机扫码，请直接粘贴配对链接或输入 6 位数字');
        return;
      }
      const perm = await reqPerm();
      if (!isMountedRef.current || busyRef.current || reqSeq !== cameraRequestSeqRef.current) {
        return;
      }
      if (perm?.granted || perm?.status === 'granted') {
        scanLockRef.current = false;
        setCameraViewComp(() => mod.CameraView ?? null);
        setCameraActive(Boolean(mod.CameraView));
        setCameraMessage(
          mod.CameraView
            ? null
            : '当前环境暂未提供相机预览组件，请直接粘贴配对链接或输入 6 位数字',
        );
      } else {
        setCameraMessage('未获得相机权限，请在系统设置开启后重试，或直接粘贴配对链接');
      }
    } catch {
      if (isMountedRef.current && reqSeq === cameraRequestSeqRef.current) {
        setCameraMessage('当前环境暂不支持相机扫码，请直接粘贴配对链接或输入 6 位数字');
      }
    } finally {
      if (reqSeq === cameraRequestSeqRef.current) {
        cameraOpeningRef.current = false;
      }
    }
  }, [cameraActive]);

  const handlePairByQr = useCallback(async () => {
    if (busyRef.current) {
      return;
    }
    if (!qrInput.trim()) {
      setFeedback({ ok: false, text: '请先粘贴桌面端生成的配对链接' });
      return;
    }
    cameraRequestSeqRef.current += 1;
    cameraOpeningRef.current = false;
    setCameraActive(false);
    setCameraMessage(null);
    await pairWithQrValue(qrInput);
  }, [pairWithQrValue, qrInput]);

  const handlePairByCode = useCallback(async () => {
    if (busyRef.current) {
      return;
    }
    if (!hostUrl.trim() || !pairingCode.trim()) {
      setFeedback({ ok: false, text: '请填写桌面端地址和 6 位数字配对码' });
      return;
    }
    cameraRequestSeqRef.current += 1;
    cameraOpeningRef.current = false;
    setCameraActive(false);
    setCameraMessage(null);
    busyRef.current = true;
    setBusy(true);
    setReceipt(null);
    setFeedback(null);
    try {
      const result = await adapter.sync.pairWithCode(hostUrl.trim(), pairingCode.trim(), {
        syncApiKey,
      });
      if (result.apiKeyImported) {
        emitSecretChange();
      }
      if (!isMountedRef.current) {
        return;
      }
      setReceipt(result);
      setFeedback({ ok: result.ok, text: result.message });
      if (result.ok) {
        setPairingCode('');
      }
      await loadStatus();
    } catch {
      if (isMountedRef.current) {
        setFeedback({ ok: false, text: '配对连接失败，请核对地址与 6 位数字配对码' });
      }
    } finally {
      busyRef.current = false;
      if (isMountedRef.current) {
        setBusy(false);
      }
    }
  }, [adapter, hostUrl, loadStatus, pairingCode, syncApiKey]);

  const handleSyncNow = useCallback(async () => {
    if (busyRef.current) {
      return;
    }
    cameraRequestSeqRef.current += 1;
    cameraOpeningRef.current = false;
    setCameraActive(false);
    setCameraMessage(null);
    busyRef.current = true;
    setBusy(true);
    setReceipt(null);
    setFeedback(null);
    try {
      const result = await adapter.sync.syncNow();
      if (result.apiKeyImported) {
        emitSecretChange();
      }
      if (!isMountedRef.current) {
        return;
      }
      setReceipt(result);
      setFeedback({ ok: result.ok, text: result.message });
      await loadStatus();
    } catch {
      if (isMountedRef.current) {
        setFeedback({ ok: false, text: '同步失败，请确认桌面端仍处于同一 Wi-Fi' });
      }
    } finally {
      busyRef.current = false;
      if (isMountedRef.current) {
        setBusy(false);
      }
    }
  }, [adapter, loadStatus]);

  const paired = Boolean(status?.paired && status.peer);

  return (
    <PaperSurface testID="track-a-lan-sync-screen">
      <KeyboardAvoidingView
        style={styles.flex}
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
      >
        <ScrollView
          contentContainerStyle={styles.scrollContent}
          keyboardShouldPersistTaps="handled"
        >
          <View style={styles.headerRow}>
            {onBack ? (
              <PaperButton
                label="返回"
                icon="arrow-left"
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
                <PaperIcon name="sync" size={20} color={tokens.accentStrong} />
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
                <Text
                  testID="lan-sync-last-synced"
                  style={[styles.peerMeta, styles.tabularValue, { color: tokens.textTertiary }]}
                >
                  上次同步：{formatReadableTimestamp(status.peer.lastSyncedAt)}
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
              label={cameraActive ? '关闭相机' : '打开相机扫码'}
              icon="camera"
              variant="secondary"
              disabled={busy}
              onPress={() => {
                void handleToggleCamera();
              }}
              testID="lan-sync-camera-toggle-btn"
            />
            {cameraActive && CameraViewComp ? (
              <View
                testID="lan-sync-camera-preview"
                style={[
                  styles.cameraPreview,
                  {
                    borderRadius: tokens.radiusMd,
                    borderColor: tokens.lineStrong,
                    backgroundColor: tokens.bg,
                  },
                ]}
              >
                <CameraViewComp
                  style={styles.cameraFill}
                  facing="back"
                  barcodeScannerSettings={{ barcodeTypes: ['qr'] }}
                  onBarcodeScanned={handleBarcodeScanned}
                />
              </View>
            ) : null}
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
              autoCapitalize="none"
              autoCorrect={false}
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

          <View style={styles.sharedOptionRow}>
            <PaperSwitchRow
              label="同步桌面 AI 密钥"
              value={syncApiKey}
              onValueChange={setSyncApiKey}
              disabled={busy}
              testID="lan-sync-apikey-switch"
            />
          </View>

          <PaperCard style={styles.sectionCard}>
            <Text style={[styles.sectionTitle, { color: tokens.text }]}>配对码连接</Text>
            <PaperFieldInput
              label="桌面端地址"
              value={hostUrl}
              onChangeText={(next) => {
                hostHydratedRef.current = true;
                setHostUrl(next);
              }}
              placeholder="http://192.168.1.10:37821"
              autoCapitalize="none"
              autoCorrect={false}
              testID="lan-sync-host-input"
            />
            <PaperFieldInput
              label="6 位配对码"
              value={pairingCode}
              onChangeText={setPairingCode}
              placeholder="输入 6 位数字"
              numeric
              maxLength={6}
              testID="lan-sync-code-input"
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
              <ActivityIndicator color={tokens.accentStrong} />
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
    gap: 20,
    paddingBottom: 32,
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
  sharedOptionRow: {
    paddingHorizontal: 4,
  },
  cameraPreview: {
    height: 240,
    borderWidth: 1,
    overflow: 'hidden',
  },
  cameraFill: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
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
  tabularValue: {
    fontVariant: ['tabular-nums'],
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
