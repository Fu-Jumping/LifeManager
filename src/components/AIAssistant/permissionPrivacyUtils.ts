export type AIOutboundPolicy = 'local-only' | 'query-only' | 'confirm-local';

export interface AIPermissionSnapshot {
  allowWellnessWrites: boolean;
  autoLowRiskWrites: boolean;
  allowLocalRecordsRead: boolean;
  notesReadOnly: boolean;
  enableWebSearch: boolean;
  outboundPolicy: AIOutboundPolicy;
}

export type AIPermissionPatch = Partial<AIPermissionSnapshot>;

export type AIPermissionPresetId = 'local' | 'standard' | 'full' | 'custom';

export interface AIPermissionPresetDefinition {
  id: Exclude<AIPermissionPresetId, 'custom'>;
  label: string;
  description: string;
  values: AIPermissionSnapshot;
}

export const PERMISSION_PRESETS: readonly AIPermissionPresetDefinition[] = [
  {
    id: 'local',
    label: '仅本地',
    description: '可读本机记录，禁止自动写入与联网',
    values: {
      allowLocalRecordsRead: true,
      autoLowRiskWrites: false,
      allowWellnessWrites: false,
      notesReadOnly: true,
      enableWebSearch: false,
      outboundPolicy: 'local-only',
    },
  },
  {
    id: 'standard',
    label: '标准',
    description: '可读写日常记录，仅外发当前提问',
    values: {
      allowLocalRecordsRead: true,
      autoLowRiskWrites: true,
      allowWellnessWrites: true,
      notesReadOnly: false,
      enableWebSearch: false,
      outboundPolicy: 'query-only',
    },
  },
  {
    id: 'full',
    label: '完整',
    description: '允许联网与协同写入，外发片段前确认',
    values: {
      allowLocalRecordsRead: true,
      autoLowRiskWrites: true,
      allowWellnessWrites: true,
      notesReadOnly: false,
      enableWebSearch: true,
      outboundPolicy: 'confirm-local',
    },
  },
];

export const OUTBOUND_POLICY_OPTIONS: ReadonlyArray<{
  value: AIOutboundPolicy;
  label: string;
  hint: string;
}> = [
  { value: 'local-only', label: '仅本地处理', hint: '不将本机记录内容附带到外部请求' },
  { value: 'query-only', label: '仅发送问题', hint: '只发送当前输入，按需读取最少背景' },
  { value: 'confirm-local', label: '确认后外发', hint: '涉及本机资料片段时先提示确认' },
];

export const resolveActivePermissionPreset = (
  snapshot: AIPermissionSnapshot,
): AIPermissionPresetId => {
  for (const preset of PERMISSION_PRESETS) {
    const v = preset.values;
    if (
      snapshot.allowLocalRecordsRead === v.allowLocalRecordsRead
      && snapshot.autoLowRiskWrites === v.autoLowRiskWrites
      && snapshot.allowWellnessWrites === v.allowWellnessWrites
      && snapshot.notesReadOnly === v.notesReadOnly
      && snapshot.enableWebSearch === v.enableWebSearch
      && snapshot.outboundPolicy === v.outboundPolicy
    ) {
      return preset.id;
    }
  }
  return 'custom';
};

export const getPermissionPresetLabel = (presetId: AIPermissionPresetId): string => {
  if (presetId === 'custom') {
    return '自定义';
  }
  return PERMISSION_PRESETS.find((item) => item.id === presetId)?.label ?? '标准';
};

export interface PermissionPatchSyncCallbacks {
  hasWebSearchPatch: boolean;
  onRollbackSettings: () => void;
  onRollbackToolState: () => void;
  onError: (error: unknown) => void;
}

/** 提交权限与隐私补丁并在落盘失败时同步回滚设置与工具栏联网状态，防止两处状态撕裂。 */
export const applyPermissionPatchWithRollback = async (
  persist: () => Promise<unknown>,
  callbacks: PermissionPatchSyncCallbacks,
): Promise<boolean> => {
  try {
    await persist();
    return true;
  } catch (error: unknown) {
    callbacks.onRollbackSettings();
    if (callbacks.hasWebSearchPatch) {
      callbacks.onRollbackToolState();
    }
    callbacks.onError(error);
    return false;
  }
};
