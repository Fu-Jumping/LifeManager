import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { useRouter } from 'expo-router';
import {
  PaperBadge,
  PaperButton,
  PaperCard,
  PaperIcon,
  PaperSurface,
} from '@/components/paper';
import { usePlatformAdapter } from '@/contracts/MobilePlatformAdapter';
import type {
  AIProviderPreset,
  AISecretStatus,
  ColorModePreference,
  ResolvedThemeMode,
} from '@/shared/desktopCore';
import {
  PAPER_THEME_LABELS,
  resolvePaperThemeTokens,
  usePaperTheme,
} from '@/theme';
import { PaperFieldInput, PaperSwitchRow } from '../components/PaperFieldInput';
import {
  emitSecretChange,
  getDemoModeOverride,
  setDemoModeOverride,
  subscribeDemoModeOverride,
  subscribeSecretChange,
} from '../secretStatusBus';

interface PresetOption {
  id: AIProviderPreset;
  label: string;
  defaultBaseUrl: string;
  defaultModel: string;
}

const PROVIDER_PRESET_OPTIONS: readonly PresetOption[] = [
  {
    id: 'openai',
    label: 'OpenAI',
    defaultBaseUrl: 'https://api.openai.com/v1',
    defaultModel: 'gpt-4.1-mini',
  },
  {
    id: 'deepseek',
    label: 'DeepSeek',
    defaultBaseUrl: 'https://api.deepseek.com/v1',
    defaultModel: 'deepseek-chat',
  },
  {
    id: 'dashscope-qwen',
    label: 'Qwen',
    defaultBaseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
    defaultModel: 'qwen-plus',
  },
  {
    id: 'gemini-openai',
    label: 'Gemini',
    defaultBaseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai',
    defaultModel: 'gemini-2.5-flash',
  },
  {
    id: 'moonshot-kimi',
    label: 'Kimi',
    defaultBaseUrl: 'https://api.moonshot.cn/v1',
    defaultModel: 'kimi-k2-0905-preview',
  },
  {
    id: 'siliconflow',
    label: 'SiliconFlow',
    defaultBaseUrl: 'https://api.siliconflow.cn/v1',
    defaultModel: 'Qwen/Qwen3-8B',
  },
  {
    id: 'zhipu',
    label: 'GLM',
    defaultBaseUrl: 'https://open.bigmodel.cn/api/paas/v4',
    defaultModel: 'glm-4.5-flash',
  },
  {
    id: 'custom-openai-compatible',
    label: '自定义',
    defaultBaseUrl: '',
    defaultModel: '',
  },
];

const COLOR_MODE_OPTIONS: ReadonlyArray<{
  pref: ColorModePreference;
  label: string;
  icon: 'sun' | 'moon' | 'tweaks';
}> = [
  { pref: 'light', label: '浅色', icon: 'sun' },
  { pref: 'dark', label: '深色', icon: 'moon' },
  { pref: 'system', label: '跟随系统', icon: 'tweaks' },
];

const THEME_MODES = Object.keys(PAPER_THEME_LABELS) as ResolvedThemeMode[];

interface DocumentPickerModuleLike {
  getDocumentAsync?: (options?: {
    type?: string | string[];
    copyToCacheDirectory?: boolean;
  }) => Promise<{
    canceled?: boolean;
    assets?: Array<{ uri?: string; name?: string }>;
  }>;
}

function isEmptyOrPresetModel(value: string): boolean {
  const trimmed = value.trim();
  if (!trimmed) {
    return true;
  }
  return PROVIDER_PRESET_OPTIONS.some((opt) => opt.defaultModel && opt.defaultModel === trimmed);
}

export interface SettingsScreenProps {
  onBack?: () => void;
}

/**
 * 我的与设置页：外观（浅/深/系统 + 6 套主题色）、AI 密钥与模型（仅写入安全密钥库）、局域网同步与不含密钥的 ZIP 备份。
 */
export const SettingsScreen: React.FC<SettingsScreenProps> = ({ onBack }) => {
  const adapter = usePlatformAdapter();
  const router = useRouter();
  const {
    tokens,
    colorMode,
    colorModePref,
    themeMode,
    setColorModePref,
    setThemeMode,
  } = usePaperTheme();

  const isMountedRef = useRef(true);
  const hydrateSeqRef = useRef(0);
  const secretSeqRef = useRef(0);
  const busySecretRef = useRef(false);
  const pendingSecretRefreshRef = useRef(false);
  const selfEmittingSecretRef = useRef(false);
  const aiEditSeqRef = useRef(0);
  const aiWriteSeqRef = useRef(0);
  const colorModeWriteSeqRef = useRef(0);
  const themeAccentWriteSeqRef = useRef(0);
  const lastPersistedColorModeRef = useRef<ColorModePreference>(colorModePref);
  const lastPersistedThemeAccentRef = useRef<ResolvedThemeMode>(themeMode);
  const dirtyRef = useRef({ colorMode: false, themeAccent: false, ai: false });
  const busyBackupRef = useRef(false);

  const [providerPreset, setProviderPreset] = useState<AIProviderPreset>('openai');
  const [baseUrl, setBaseUrl] = useState('https://api.openai.com/v1');
  const [model, setModel] = useState('');
  const [apiKeyInput, setApiKeyInput] = useState('');
  const [secretStatus, setSecretStatus] = useState<AISecretStatus | null>(null);
  const [maskedKey, setMaskedKey] = useState<string | null>(null);
  const [busySecret, setBusySecret] = useState(false);
  const [demoOverride, setDemoOverride] = useState<boolean>(() => getDemoModeOverride());
  const [appearanceMessage, setAppearanceMessage] = useState<string | null>(null);
  const [aiMessage, setAiMessage] = useState<{ tone: 'info' | 'error'; text: string } | null>(null);

  const [lastBackupUri, setLastBackupUri] = useState('');
  const [backupMessage, setBackupMessage] = useState<string | null>(null);
  const [busyBackup, setBusyBackup] = useState(false);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  const notifySelfSecretChange = useCallback(() => {
    selfEmittingSecretRef.current = true;
    try {
      emitSecretChange();
    } finally {
      selfEmittingSecretRef.current = false;
    }
  }, []);

  const refreshSecretState = useCallback(async () => {
    if (busySecretRef.current) {
      pendingSecretRefreshRef.current = true;
      return;
    }
    const seq = secretSeqRef.current + 1;
    secretSeqRef.current = seq;
    try {
      const [status, preview] = await Promise.all([
        adapter.secrets.getApiKeyStatus(),
        adapter.secrets.getMaskedApiKeyPreview(),
      ]);
      if (!isMountedRef.current || seq !== secretSeqRef.current) {
        return;
      }
      setSecretStatus(status);
      setMaskedKey(preview);
    } catch {
      if (isMountedRef.current && seq === secretSeqRef.current) {
        setAiMessage({ tone: 'error', text: '读取密钥状态失败，请稍后重试' });
      }
    }
  }, [adapter]);

  const hydrateState = useCallback(
    async (force = false) => {
      const seq = hydrateSeqRef.current + 1;
      hydrateSeqRef.current = seq;
      try {
        const snap = await adapter.db.getSnapshot();
        if (!isMountedRef.current || seq !== hydrateSeqRef.current) {
          return;
        }
        const aiCfg = snap.settings?.ai;
        if (aiCfg && (force || !dirtyRef.current.ai)) {
          setProviderPreset(aiCfg.providerPreset);
          setBaseUrl(aiCfg.baseUrl ?? '');
          setModel(aiCfg.model ?? '');
        }
        const iface = snap.settings?.interface;
        if (iface?.colorModePref) {
          lastPersistedColorModeRef.current = iface.colorModePref;
          if (force || !dirtyRef.current.colorMode) {
            setColorModePref(iface.colorModePref);
          }
        }
        if (iface?.themeAccent) {
          lastPersistedThemeAccentRef.current = iface.themeAccent;
          if (force || !dirtyRef.current.themeAccent) {
            setThemeMode(iface.themeAccent);
          }
        }
      } catch {
        if (isMountedRef.current && seq === hydrateSeqRef.current) {
          setAiMessage({ tone: 'error', text: '读取本地设置失败，请稍后重试' });
        }
      }
    },
    [adapter, setColorModePref, setThemeMode],
  );

  useEffect(() => {
    void hydrateState(false);
    void refreshSecretState();
    const unsubDb = adapter.db.subscribe((event) => {
      if (event.collection === 'all') {
        dirtyRef.current = { colorMode: false, themeAccent: false, ai: false };
        aiEditSeqRef.current += 1;
        aiWriteSeqRef.current += 1;
        colorModeWriteSeqRef.current += 1;
        themeAccentWriteSeqRef.current += 1;
        setAppearanceMessage(null);
        void hydrateState(true);
      } else if (event.collection === 'settings') {
        void hydrateState(false);
      }
    });
    const unsubSecret = subscribeSecretChange(() => {
      if (selfEmittingSecretRef.current) {
        return;
      }
      void refreshSecretState();
    });
    const unsubDemo = subscribeDemoModeOverride(() => {
      setDemoOverride(getDemoModeOverride());
    });
    return () => {
      unsubDb();
      unsubSecret();
      unsubDemo();
    };
  }, [adapter, hydrateState, refreshSecretState]);

  const handleSelectColorMode = async (pref: ColorModePreference) => {
    hydrateSeqRef.current += 1;
    const writeSeq = colorModeWriteSeqRef.current + 1;
    colorModeWriteSeqRef.current = writeSeq;
    dirtyRef.current.colorMode = true;
    setAppearanceMessage(null);
    setColorModePref(pref);
    let failed = false;
    try {
      await adapter.db.updateSettings({
        interface: { colorModePref: pref },
      });
      if (writeSeq === colorModeWriteSeqRef.current) {
        lastPersistedColorModeRef.current = pref;
      }
    } catch {
      failed = true;
      if (isMountedRef.current && writeSeq === colorModeWriteSeqRef.current) {
        setAppearanceMessage('保存外观模式失败，请稍后重试');
        setColorModePref(lastPersistedColorModeRef.current);
      }
    } finally {
      if (writeSeq === colorModeWriteSeqRef.current) {
        dirtyRef.current.colorMode = false;
        if (failed && isMountedRef.current) {
          void hydrateState(false);
        }
      }
    }
  };

  const handleSelectThemeAccent = async (accent: ResolvedThemeMode) => {
    hydrateSeqRef.current += 1;
    const writeSeq = themeAccentWriteSeqRef.current + 1;
    themeAccentWriteSeqRef.current = writeSeq;
    dirtyRef.current.themeAccent = true;
    setAppearanceMessage(null);
    setThemeMode(accent);
    let failed = false;
    try {
      await adapter.db.updateSettings({
        interface: { themeAccent: accent },
      });
      if (writeSeq === themeAccentWriteSeqRef.current) {
        lastPersistedThemeAccentRef.current = accent;
      }
    } catch {
      failed = true;
      if (isMountedRef.current && writeSeq === themeAccentWriteSeqRef.current) {
        setAppearanceMessage('保存主题色失败，请稍后重试');
        setThemeMode(lastPersistedThemeAccentRef.current);
      }
    } finally {
      if (writeSeq === themeAccentWriteSeqRef.current) {
        dirtyRef.current.themeAccent = false;
        if (failed && isMountedRef.current) {
          void hydrateState(false);
        }
      }
    }
  };

  const handleSelectPreset = (option: PresetOption) => {
    aiEditSeqRef.current += 1;
    dirtyRef.current.ai = true;
    setProviderPreset(option.id);
    if (option.defaultBaseUrl) {
      setBaseUrl(option.defaultBaseUrl);
    }
    if (option.defaultModel && isEmptyOrPresetModel(model)) {
      setModel(option.defaultModel);
    }
    setAiMessage(null);
  };

  const handleSaveAiConfig = async () => {
    const editSeq = aiEditSeqRef.current;
    const writeSeq = aiWriteSeqRef.current + 1;
    aiWriteSeqRef.current = writeSeq;
    try {
      await adapter.db.updateSettings({
        ai: {
          providerPreset,
          baseUrl: baseUrl.trim(),
          model: model.trim(),
        },
      });
      if (aiEditSeqRef.current === editSeq && aiWriteSeqRef.current === writeSeq) {
        dirtyRef.current.ai = false;
        if (isMountedRef.current) {
          setAiMessage({ tone: 'info', text: '已保存接口地址与模型配置' });
        }
      }
    } catch {
      if (isMountedRef.current && aiWriteSeqRef.current === writeSeq) {
        setAiMessage({ tone: 'error', text: '保存接口配置失败，请稍后重试' });
      }
    }
  };

  const handleSaveApiKey = async () => {
    if (busySecretRef.current) {
      return;
    }
    const trimmed = apiKeyInput.trim();
    if (!trimmed) {
      setAiMessage({
        tone: 'error',
        text: secretStatus?.hasKey
          ? '请先输入新密钥；如需移除已存密钥，请点击「清除密钥」'
          : '请先输入 API 密钥后再保存',
      });
      return;
    }
    busySecretRef.current = true;
    setBusySecret(true);
    const seq = secretSeqRef.current + 1;
    secretSeqRef.current = seq;
    try {
      const status = await adapter.secrets.saveApiKey(trimmed);
      setDemoModeOverride(false);
      notifySelfSecretChange();
      if (!isMountedRef.current || seq !== secretSeqRef.current) {
        return;
      }
      const preview = await adapter.secrets.getMaskedApiKeyPreview();
      if (!isMountedRef.current || seq !== secretSeqRef.current) {
        return;
      }
      setSecretStatus(status);
      setMaskedKey(preview);
      setApiKeyInput('');
      if (status.hasKey) {
        setAiMessage({ tone: 'info', text: '密钥已安全保存至系统密钥库' });
      } else {
        setAiMessage({ tone: 'info', text: '密钥为空，已保持未配置状态' });
      }
    } catch {
      if (isMountedRef.current && seq === secretSeqRef.current) {
        setAiMessage({ tone: 'error', text: '保存密钥失败，请检查系统密钥库状态' });
      }
    } finally {
      busySecretRef.current = false;
      if (isMountedRef.current) {
        setBusySecret(false);
        if (pendingSecretRefreshRef.current) {
          pendingSecretRefreshRef.current = false;
          void refreshSecretState();
        }
      } else {
        pendingSecretRefreshRef.current = false;
      }
    }
  };

  const handleClearApiKey = async () => {
    if (busySecretRef.current) {
      return;
    }
    busySecretRef.current = true;
    setBusySecret(true);
    const seq = secretSeqRef.current + 1;
    secretSeqRef.current = seq;
    try {
      const status = await adapter.secrets.clearApiKey();
      setDemoModeOverride(false);
      notifySelfSecretChange();
      if (!isMountedRef.current || seq !== secretSeqRef.current) {
        return;
      }
      setSecretStatus(status);
      setMaskedKey(null);
      setApiKeyInput('');
      setAiMessage({ tone: 'info', text: '已清除本地保存的密钥' });
    } catch {
      if (isMountedRef.current && seq === secretSeqRef.current) {
        setAiMessage({ tone: 'error', text: '清除密钥失败，请稍后重试' });
      }
    } finally {
      busySecretRef.current = false;
      if (isMountedRef.current) {
        setBusySecret(false);
        if (pendingSecretRefreshRef.current) {
          pendingSecretRefreshRef.current = false;
          void refreshSecretState();
        }
      } else {
        pendingSecretRefreshRef.current = false;
      }
    }
  };

  const handleToggleDemoMode = (next: boolean) => {
    if (!secretStatus?.hasKey) {
      return;
    }
    setDemoModeOverride(next);
  };

  const handleExportZip = async () => {
    if (busyBackupRef.current || busyBackup) {
      return;
    }
    busyBackupRef.current = true;
    setBusyBackup(true);
    try {
      const res = await adapter.sync.exportBackupZip();
      if (!isMountedRef.current) {
        return;
      }
      if (res.ok && res.fileUri) {
        setLastBackupUri(res.fileUri);
        const kb = res.bytes ? Math.max(1, Math.round(res.bytes / 1024)) : 0;
        setBackupMessage(
          `已导出 ${res.fileName ?? '备份包'}（约 ${kb} KB，不含任何 API 密钥）`,
        );
      } else {
        setBackupMessage(res.message);
      }
    } catch {
      if (isMountedRef.current) {
        setBackupMessage('导出备份包失败，请稍后重试');
      }
    } finally {
      busyBackupRef.current = false;
      if (isMountedRef.current) {
        setBusyBackup(false);
      }
    }
  };

  const handleShareBackup = async () => {
    if (busyBackupRef.current || busyBackup) {
      return;
    }
    const uri = lastBackupUri.trim();
    if (!uri) {
      setBackupMessage('请先导出备份包后再分享');
      return;
    }
    busyBackupRef.current = true;
    setBusyBackup(true);
    try {
      const res = await adapter.media.shareFile(uri, '青竹离线备份包');
      if (isMountedRef.current) {
        setBackupMessage(res.message);
      }
    } catch {
      if (isMountedRef.current) {
        setBackupMessage('唤起系统分享失败，请稍后重试');
      }
    } finally {
      busyBackupRef.current = false;
      if (isMountedRef.current) {
        setBusyBackup(false);
      }
    }
  };

  const handleImportZip = async () => {
    if (busyBackupRef.current || busyBackup) {
      return;
    }
    busyBackupRef.current = true;
    setBusyBackup(true);
    try {
      let targetUri = lastBackupUri.trim();
      if (!targetUri) {
        try {
          const picker = (await import('expo-document-picker')) as unknown as DocumentPickerModuleLike;
          if (typeof picker.getDocumentAsync !== 'function') {
            setBackupMessage('请先导出备份包或填入备份文件地址后再恢复');
            return;
          }
          const picked = await picker.getDocumentAsync({
            type: ['application/zip', 'application/octet-stream', '*/*'],
            copyToCacheDirectory: true,
          });
          if (!isMountedRef.current) {
            return;
          }
          if (picked.canceled || !picked.assets?.[0]?.uri) {
            setBackupMessage('已取消选择备份文件');
            return;
          }
          targetUri = picked.assets[0].uri;
          setLastBackupUri(targetUri);
        } catch {
          if (isMountedRef.current) {
            setBackupMessage('请先导出备份包或填入备份文件地址后再恢复');
          }
          return;
        }
      }

      const res = await adapter.sync.importBackupZip(targetUri);
      if (!isMountedRef.current) {
        return;
      }
      setBackupMessage(res.message);
      if (res.ok) {
        dirtyRef.current = { colorMode: false, themeAccent: false, ai: false };
        aiEditSeqRef.current += 1;
        aiWriteSeqRef.current += 1;
        colorModeWriteSeqRef.current += 1;
        themeAccentWriteSeqRef.current += 1;
        setAppearanceMessage(null);
        await hydrateState(true);
      }
    } catch {
      if (isMountedRef.current) {
        setBackupMessage('恢复备份失败，请确认文件完整有效');
      }
    } finally {
      busyBackupRef.current = false;
      if (isMountedRef.current) {
        setBusyBackup(false);
      }
    }
  };

  const effectiveDemoMode = !secretStatus?.hasKey ? true : demoOverride;

  return (
    <PaperSurface testID="track-a-settings-screen">
      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
        style={styles.flex}
      >
        <ScrollView
          contentContainerStyle={styles.container}
          keyboardShouldPersistTaps="handled"
        >
          <View style={styles.headerRow}>
            {onBack ? (
              <PaperButton
                label="返回"
                icon="arrow-left"
                variant="outline"
                onPress={onBack}
                testID="settings-back-btn"
              />
            ) : null}
            <Text style={[styles.title, { color: tokens.text }]}>我的与设置</Text>
            {adapter.mode !== 'sqlite' ? (
              <PaperBadge label="演示模式" tone="neutral" />
            ) : null}
          </View>

          <PaperCard style={styles.sectionCard}>
            <View style={styles.sectionHeader}>
              <PaperIcon name="palette" size={18} color={tokens.accentStrong} />
              <Text style={[styles.cardTitle, { color: tokens.text }]}>外观</Text>
            </View>

            <View style={styles.rowWrap}>
              {COLOR_MODE_OPTIONS.map((option) => {
                const active = colorModePref === option.pref;
                return (
                  <PaperButton
                    key={option.pref}
                    label={option.label}
                    icon={option.icon}
                    variant={active ? 'secondary' : 'outline'}
                    onPress={() => void handleSelectColorMode(option.pref)}
                    testID={`settings-color-${option.pref}`}
                    style={
                      active
                        ? { borderColor: tokens.accentStrong, backgroundColor: tokens.accentSoft }
                        : undefined
                    }
                  />
                );
              })}
            </View>

            <View style={styles.swatchGrid}>
              {THEME_MODES.map((mode) => {
                const active = themeMode === mode;
                const swatchTokens = resolvePaperThemeTokens(colorMode, mode);
                return (
                  <Pressable
                    key={mode}
                    testID={`settings-theme-${mode}`}
                    accessibilityRole="button"
                    accessibilityLabel={PAPER_THEME_LABELS[mode]}
                    onPress={() => void handleSelectThemeAccent(mode)}
                    style={[
                      styles.swatchButton,
                      {
                        borderColor: active ? swatchTokens.accentStrong : tokens.lineStrong,
                        backgroundColor: active ? swatchTokens.accentSoft : tokens.surface,
                        borderRadius: tokens.radiusMd,
                      },
                    ]}
                  >
                    <View
                      style={[
                        styles.swatchDot,
                        {
                          backgroundColor: swatchTokens.accent,
                          borderColor: tokens.lineStrong,
                        },
                      ]}
                    />
                    <Text style={[styles.swatchLabel, { color: tokens.text }]}>
                      {PAPER_THEME_LABELS[mode]}
                    </Text>
                    {active ? (
                      <PaperIcon name="check" size={16} color={swatchTokens.accentStrong} />
                    ) : null}
                  </Pressable>
                );
              })}
            </View>

            {appearanceMessage ? (
              <Text
                testID="settings-appearance-message"
                style={[styles.feedbackText, { color: tokens.dangerStrong }]}
              >
                {appearanceMessage}
              </Text>
            ) : null}
          </PaperCard>

          <PaperCard style={styles.sectionCard}>
            <View style={styles.sectionHeader}>
              <PaperIcon name="sparkle" size={18} color={tokens.accentStrong} />
              <Text style={[styles.cardTitle, { color: tokens.text }]}>AI 密钥与模型</Text>
              <PaperBadge
                label={secretStatus?.hasKey ? '已配密钥' : '未配密钥'}
                tone={secretStatus?.hasKey ? 'accent' : 'warn'}
                testID="settings-key-status-badge"
              />
            </View>

            <View style={styles.rowWrap}>
              {PROVIDER_PRESET_OPTIONS.map((opt) => {
                const active = providerPreset === opt.id;
                return (
                  <PaperButton
                    key={opt.id}
                    label={opt.label}
                    icon={active ? 'check' : 'globe'}
                    variant={active ? 'secondary' : 'outline'}
                    onPress={() => handleSelectPreset(opt)}
                    testID={`settings-preset-${opt.id}`}
                    style={
                      active
                        ? { borderColor: tokens.accentStrong, backgroundColor: tokens.accentSoft }
                        : undefined
                    }
                  />
                );
              })}
            </View>

            <PaperFieldInput
              label="接口地址"
              value={baseUrl}
              onChangeText={(next) => {
                aiEditSeqRef.current += 1;
                dirtyRef.current.ai = true;
                setBaseUrl(next);
              }}
              placeholder="https://api.openai.com/v1"
              autoCapitalize="none"
              autoCorrect={false}
              testID="settings-ai-baseurl"
            />
            <PaperFieldInput
              label="模型名称"
              value={model}
              onChangeText={(next) => {
                aiEditSeqRef.current += 1;
                dirtyRef.current.ai = true;
                setModel(next);
              }}
              placeholder="例如 gpt-4.1-mini"
              autoCapitalize="none"
              autoCorrect={false}
              testID="settings-ai-model"
            />
            <PaperFieldInput
              label="API 密钥"
              value={apiKeyInput}
              onChangeText={setApiKeyInput}
              placeholder={maskedKey ? '重新输入可覆盖已存密钥' : '输入 API 密钥'}
              note={maskedKey ? `已保存密钥：${maskedKey}` : undefined}
              secureTextEntry
              autoCapitalize="none"
              autoCorrect={false}
              testID="settings-ai-apikey"
            />

            <PaperSwitchRow
              label="免密钥演示模式"
              value={effectiveDemoMode}
              onValueChange={handleToggleDemoMode}
              disabled={!secretStatus?.hasKey}
              testID="settings-demo-mode-switch"
            />

            <View style={styles.rowWrap}>
              <PaperButton
                label="保存密钥"
                icon="lock"
                variant="primary"
                disabled={busySecret}
                onPress={() => void handleSaveApiKey()}
                testID="settings-save-apikey-btn"
              />
              <PaperButton
                label="清除密钥"
                icon="trash"
                variant="outline"
                disabled={busySecret}
                onPress={() => void handleClearApiKey()}
                testID="settings-clear-apikey-btn"
              />
              <PaperButton
                label="保存接口配置"
                icon="save"
                variant="secondary"
                onPress={() => void handleSaveAiConfig()}
                testID="settings-save-ai-config-btn"
              />
            </View>

            {aiMessage ? (
              <Text
                testID="settings-ai-message"
                style={[
                  styles.feedbackText,
                  { color: aiMessage.tone === 'error' ? tokens.dangerStrong : tokens.accentStrong },
                ]}
              >
                {aiMessage.text}
              </Text>
            ) : null}
          </PaperCard>

          <PaperCard style={styles.sectionCard}>
            <View style={styles.sectionHeader}>
              <PaperIcon name="sync" size={18} color={tokens.accentStrong} />
              <Text style={[styles.cardTitle, { color: tokens.text }]}>同步与离线备份</Text>
            </View>

            <View style={styles.rowWrap}>
              <PaperButton
                label="同 Wi-Fi 同步"
                icon="sync"
                variant="secondary"
                onPress={() => router.push('/track-a/lan-sync')}
                testID="settings-open-lan-sync-btn"
              />
              <PaperButton
                label="导出 ZIP 备份"
                icon="download"
                variant="secondary"
                disabled={busyBackup}
                onPress={() => void handleExportZip()}
                testID="settings-export-zip-btn"
              />
              <PaperButton
                label="恢复 ZIP 备份"
                icon="upload"
                variant="outline"
                disabled={busyBackup}
                onPress={() => void handleImportZip()}
                testID="settings-import-zip-btn"
              />
              {lastBackupUri.trim() ? (
                <PaperButton
                  label="分享备份包"
                  icon="share"
                  variant="outline"
                  disabled={busyBackup}
                  onPress={() => void handleShareBackup()}
                  testID="settings-share-backup-btn"
                />
              ) : null}
            </View>

            <PaperFieldInput
              label="恢复文件地址"
              value={lastBackupUri}
              onChangeText={setLastBackupUri}
              placeholder="留空点击恢复可选择文件"
              note="兼容桌面端，不含任何 API 密钥"
              autoCapitalize="none"
              autoCorrect={false}
              testID="settings-backup-uri-input"
            />
            {lastBackupUri.trim() ? (
              <View style={styles.rowWrap}>
                <PaperButton
                  label="清除地址"
                  icon="close"
                  variant="outline"
                  disabled={busyBackup}
                  onPress={() => {
                    setLastBackupUri('');
                    setBackupMessage(null);
                  }}
                  testID="settings-clear-backup-uri-btn"
                />
              </View>
            ) : null}

            {backupMessage ? (
              <Text
                testID="settings-backup-message"
                style={[styles.feedbackText, { color: tokens.textSecondary }]}
              >
                {backupMessage}
              </Text>
            ) : null}
          </PaperCard>

          <PaperCard style={styles.sectionCard}>
            <View style={styles.sectionHeader}>
              <PaperIcon name="info" size={18} color={tokens.accentStrong} />
              <Text style={[styles.cardTitle, { color: tokens.text }]}>隐私与更多</Text>
            </View>

            <Text style={[styles.bodyText, { color: tokens.textSecondary }]}>
              业务记录与笔记保存在本机存储，API 密钥单独存入系统安全密钥库，不经第三方中转
            </Text>

            <View style={styles.rowWrap}>
              <PaperButton
                label="运行诊断"
                icon="wrench"
                variant="outline"
                onPress={() => router.push('/track-a/diagnostics')}
                testID="settings-open-diagnostics-btn"
              />
              <PaperButton
                label="关于青竹"
                icon="book"
                variant="outline"
                onPress={() => router.push('/track-a/about')}
                testID="settings-open-about-btn"
              />
            </View>
          </PaperCard>
        </ScrollView>
      </KeyboardAvoidingView>
    </PaperSurface>
  );
};

const styles = StyleSheet.create({
  flex: {
    flex: 1,
  },
  container: {
    padding: 16,
    gap: 20,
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
    flex: 1,
  },
  sectionCard: {
    gap: 12,
  },
  sectionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginBottom: 2,
  },
  cardTitle: {
    fontSize: 16,
    fontWeight: '600',
    flex: 1,
  },
  rowWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  swatchGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  swatchButton: {
    minHeight: 44,
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderWidth: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  swatchDot: {
    width: 14,
    height: 14,
    borderRadius: 7,
    borderWidth: 1,
  },
  swatchLabel: {
    fontSize: 14,
    fontWeight: '500',
  },
  bodyText: {
    fontSize: 14,
    lineHeight: 20,
  },
  feedbackText: {
    fontSize: 13,
    lineHeight: 18,
  },
});
