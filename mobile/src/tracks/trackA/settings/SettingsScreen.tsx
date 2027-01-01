import React, { useCallback, useEffect, useState } from 'react';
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

/**
 * 我的与设置页：外观（浅/深/系统 + 6 套主题色）、AI 密钥与模型（仅写入安全密钥库）、局域网同步与不含密钥的 ZIP 备份。
 */
export const SettingsScreen: React.FC = () => {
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

  const [providerPreset, setProviderPreset] = useState<AIProviderPreset>('openai');
  const [baseUrl, setBaseUrl] = useState('https://api.openai.com/v1');
  const [model, setModel] = useState('');
  const [apiKeyInput, setApiKeyInput] = useState('');
  const [secretStatus, setSecretStatus] = useState<AISecretStatus | null>(null);
  const [maskedKey, setMaskedKey] = useState<string | null>(null);
  const [demoMode, setDemoMode] = useState(adapter.isDemoSandbox);
  const [aiMessage, setAiMessage] = useState<string | null>(null);

  const [lastBackupUri, setLastBackupUri] = useState('');
  const [backupMessage, setBackupMessage] = useState<string | null>(null);
  const [busyBackup, setBusyBackup] = useState(false);

  const loadInitialState = useCallback(async () => {
    const [snap, status, preview] = await Promise.all([
      adapter.db.getSnapshot(),
      adapter.secrets.getApiKeyStatus(),
      adapter.secrets.getMaskedApiKeyPreview(),
    ]);
    const aiCfg = snap.settings?.ai;
    if (aiCfg) {
      setProviderPreset(aiCfg.providerPreset);
      setBaseUrl(aiCfg.baseUrl ?? '');
      setModel(aiCfg.model ?? '');
    }
    const iface = snap.settings?.interface;
    if (iface?.colorModePref) {
      setColorModePref(iface.colorModePref);
    }
    if (iface?.themeAccent) {
      setThemeMode(iface.themeAccent);
    }
    setSecretStatus(status);
    setMaskedKey(preview);
    if (status.hasKey) {
      setDemoMode(false);
    }
  }, [adapter, setColorModePref, setThemeMode]);

  useEffect(() => {
    void loadInitialState();
  }, [loadInitialState]);

  const handleSelectColorMode = async (pref: ColorModePreference) => {
    setColorModePref(pref);
    await adapter.db.updateSettings({
      interface: { colorModePref: pref },
    });
  };

  const handleSelectThemeAccent = async (accent: ResolvedThemeMode) => {
    setThemeMode(accent);
    await adapter.db.updateSettings({
      interface: { themeAccent: accent },
    });
  };

  const handleSelectPreset = (option: PresetOption) => {
    setProviderPreset(option.id);
    if (option.defaultBaseUrl) {
      setBaseUrl(option.defaultBaseUrl);
    }
    if (!model.trim() && option.defaultModel) {
      setModel(option.defaultModel);
    }
    setAiMessage(null);
  };

  const handleSaveAiConfig = async () => {
    await adapter.db.updateSettings({
      ai: {
        providerPreset,
        baseUrl: baseUrl.trim(),
        model: model.trim() || undefined,
      },
    });
    setAiMessage('已保存接口地址与模型配置。');
  };

  const handleSaveApiKey = async () => {
    const status = await adapter.secrets.saveApiKey(apiKeyInput);
    const preview = await adapter.secrets.getMaskedApiKeyPreview();
    setSecretStatus(status);
    setMaskedKey(preview);
    setApiKeyInput('');
    if (status.hasKey) {
      setDemoMode(false);
      setAiMessage('密钥已安全保存至系统密钥库。');
    } else {
      setAiMessage('密钥为空，已保持未配置状态。');
    }
  };

  const handleClearApiKey = async () => {
    const status = await adapter.secrets.clearApiKey();
    setSecretStatus(status);
    setMaskedKey(null);
    setApiKeyInput('');
    setDemoMode(true);
    setAiMessage('已清除本地保存的密钥。');
  };

  const handleExportZip = async () => {
    setBusyBackup(true);
    try {
      const res = await adapter.sync.exportBackupZip();
      if (res.ok && res.fileUri) {
        setLastBackupUri(res.fileUri);
        const kb = res.bytes ? Math.max(1, Math.round(res.bytes / 1024)) : 0;
        setBackupMessage(
          `已导出 ${res.fileName ?? '备份包'}（约 ${kb} KB，不含任何 API 密钥）。`,
        );
      } else {
        setBackupMessage(res.message);
      }
    } finally {
      setBusyBackup(false);
    }
  };

  const handleImportZip = async () => {
    const targetUri = lastBackupUri.trim();
    if (!targetUri) {
      setBackupMessage('请先导出备份包或填入备份文件地址后再恢复。');
      return;
    }
    setBusyBackup(true);
    try {
      const res = await adapter.sync.importBackupZip(targetUri);
      setBackupMessage(res.message);
    } finally {
      setBusyBackup(false);
    }
  };

  return (
    <PaperSurface testID="track-a-settings-screen">
      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
        style={styles.flex}
      >
        <ScrollView contentContainerStyle={styles.container}>
          <View style={styles.headerRow}>
            <Text style={[styles.title, { color: tokens.text }]}>我的与设置</Text>
            <PaperBadge
              label={adapter.mode === 'sqlite' ? '本地库' : '演示模式'}
              tone={adapter.mode === 'sqlite' ? 'accent' : 'neutral'}
            />
          </View>

          <PaperCard>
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
                        ? { borderColor: tokens.accent, backgroundColor: tokens.accentSoft }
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
                        borderColor: active ? swatchTokens.accent : tokens.lineStrong,
                        backgroundColor: active ? swatchTokens.accentSoft : tokens.surface,
                        borderRadius: tokens.radiusMd,
                      },
                    ]}
                  >
                    <View
                      style={[
                        styles.swatchDot,
                        { backgroundColor: swatchTokens.accent },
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
          </PaperCard>

          <PaperCard>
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
                        ? { borderColor: tokens.accent, backgroundColor: tokens.accentSoft }
                        : undefined
                    }
                  />
                );
              })}
            </View>

            <PaperFieldInput
              label="接口地址"
              value={baseUrl}
              onChangeText={setBaseUrl}
              placeholder="https://api.openai.com/v1"
              testID="settings-ai-baseurl"
            />
            <PaperFieldInput
              label="模型名称"
              value={model}
              onChangeText={setModel}
              placeholder="例如 gpt-4.1-mini"
              testID="settings-ai-model"
            />
            <PaperFieldInput
              label="API 密钥"
              value={apiKeyInput}
              onChangeText={setApiKeyInput}
              placeholder={maskedKey ? `当前已存：${maskedKey}` : '输入后仅存系统安全密钥库'}
              note={maskedKey ? `已保存密钥：${maskedKey}` : '当前未保存任何 API 密钥'}
              testID="settings-ai-apikey"
            />

            <PaperSwitchRow
              label="免密钥演示模式"
              value={demoMode}
              onValueChange={setDemoMode}
              testID="settings-demo-mode-switch"
            />

            <View style={styles.rowWrap}>
              <PaperButton
                label="保存密钥"
                icon="lock"
                variant="primary"
                onPress={() => void handleSaveApiKey()}
                testID="settings-save-apikey-btn"
              />
              <PaperButton
                label="清除密钥"
                icon="trash"
                variant="outline"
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
                style={[styles.feedbackText, { color: tokens.accentStrong }]}
              >
                {aiMessage}
              </Text>
            ) : null}
          </PaperCard>

          <PaperCard>
            <View style={styles.sectionHeader}>
              <PaperIcon name="sync" size={18} color={tokens.accentStrong} />
              <Text style={[styles.cardTitle, { color: tokens.text }]}>同步与离线备份</Text>
            </View>

            <View style={styles.rowWrap}>
              <PaperButton
                label="同 Wi-Fi 同步"
                icon="sync"
                variant="primary"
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
            </View>

            <PaperFieldInput
              label="恢复文件地址"
              value={lastBackupUri}
              onChangeText={setLastBackupUri}
              placeholder="导出后自动填入，或手动输入备份文件地址"
              note="离线备份包兼容桌面端，不含任何 API 密钥。"
              testID="settings-backup-uri-input"
            />

            {backupMessage ? (
              <Text
                testID="settings-backup-message"
                style={[styles.feedbackText, { color: tokens.textSecondary }]}
              >
                {backupMessage}
              </Text>
            ) : null}
          </PaperCard>

          <PaperCard>
            <View style={styles.sectionHeader}>
              <PaperIcon name="info" size={18} color={tokens.accentStrong} />
              <Text style={[styles.cardTitle, { color: tokens.text }]}>隐私与更多</Text>
            </View>

            <Text style={[styles.bodyText, { color: tokens.textSecondary }]}>
              业务记录与笔记保存在本机存储，API 密钥单独存入系统安全密钥库，不经第三方中转。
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
  sectionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginBottom: 12,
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
    marginTop: 8,
  },
  swatchGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    marginTop: 12,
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
  },
  swatchLabel: {
    fontSize: 14,
    fontWeight: '500',
  },
  bodyText: {
    fontSize: 14,
    lineHeight: 20,
    marginBottom: 8,
  },
  feedbackText: {
    fontSize: 13,
    lineHeight: 18,
    marginTop: 10,
  },
});
