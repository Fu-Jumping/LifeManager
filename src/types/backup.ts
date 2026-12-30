export const BACKUP_FORMAT_VERSION = 1;

export interface BackupEntryDigest {
  bytes: number;
  sha256: string;
}

export interface BackupSummaryCounts {
  tasks: number;
  habits: number;
  journals: number;
  focusLogs: number;
  weeklyReviews: number;
  aiChatSessions: number;
  userProfileFields: number;
  memoryItems: number;
  notesFiles: number;
}

export interface BackupSafeStorePrefs {
  aiWebSearchConfig?: unknown;
  focusFloatingWindowDisplay?: unknown;
}

export interface BackupRendererPrefs {
  dailyJournalTemplate?: string;
  dailyJournalTemplatesV1?: string;
  focusSettings?: string;
  sidebarOrder?: string;
  sidebarOrderVersion?: string;
  sidebarCollapsed?: string;
  notesShowTags?: string;
  customBackgrounds?: string;
  customNoises?: string;
}

export interface BackupPreferencesPayload {
  store: BackupSafeStorePrefs;
  renderer: BackupRendererPrefs;
}

export interface BackupManifest {
  formatVersion: number;
  appVersion: string;
  exportedAt: string;
  storageBackend: 'sqlite' | 'json';
  schemaVersion: number;
  secretsExcluded: true;
  notesIncluded?: boolean;
  sourceNotesRootHint?: string;
  summary: BackupSummaryCounts;
  entries: Record<string, BackupEntryDigest>;
}

export interface BackupInspectionResult {
  valid: boolean;
  kind: 'zip' | 'json';
  filePath: string;
  error?: string;
  exportedAt?: string;
  appVersion?: string;
  schemaVersion?: number;
  storageBackend?: 'sqlite' | 'json';
  summary?: BackupSummaryCounts;
  includesNotes: boolean;
  includesPrefs: boolean;
  secretsExcluded: true;
  warnings: string[];
}

export interface BackupExportResult {
  canceled: boolean;
  filePath?: string;
  kind?: 'zip' | 'json';
  summary?: BackupSummaryCounts;
  bytes?: number;
  secretsExcluded: true;
}

export interface BackupRestoreResult {
  ok: boolean;
  kind: 'zip' | 'json';
  preRestoreBackupPath: string;
  restoredSummary: BackupSummaryCounts;
  rendererPrefs?: BackupRendererPrefs;
  apiKeysExcludedNotice: true;
  notesRestored?: boolean;
  warnings: string[];
}
