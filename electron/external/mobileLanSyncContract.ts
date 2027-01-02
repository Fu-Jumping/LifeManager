import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import type { AppSettings, DailyJournal } from '../../src/types';
import type {
  MemoryItemView,
  MemoryProvenanceView,
  ProfileRevisionProposalView,
  UserProfileFieldView,
} from '../../src/types/aiMemory';
import { ARRAY_COLLECTIONS, type ArrayCollection } from '../storage/schema';

export const MOBILE_LAN_SYNC_PROTOCOL_VERSION = 1 as const;

export class MobileLanSyncHttpError extends Error {
  readonly statusCode: number;
  readonly errorCode: string;
  readonly retryAfterSeconds?: number;

  constructor(
    statusCode: number,
    errorCode: string,
    message: string,
    retryAfterSeconds?: number,
  ) {
    super(message);
    this.name = 'MobileLanSyncHttpError';
    this.statusCode = statusCode;
    this.errorCode = errorCode;
    this.retryAfterSeconds = retryAfterSeconds;
  }
}

export const MOBILE_LAN_SYNC_ENDPOINTS = {
  health: '/api/mobile-sync/health',
  pair: '/api/mobile-sync/pair',
  delta: '/api/mobile-sync/delta',
  notesSync: '/api/mobile-sync/notes/sync',
} as const;

export const MOBILE_LAN_SYNC_IPC_CHANNELS = {
  getStatus: 'mobile-sync:get-status',
  start: 'mobile-sync:start',
  stop: 'mobile-sync:stop',
  refreshPairing: 'mobile-sync:refresh-pairing',
  setAllowApiKey: 'mobile-sync:set-allow-api-key',
  revokeSessions: 'mobile-sync:revoke-sessions',
  statusChanged: 'mobile-sync:status-changed',
} as const;

export interface MobileLanSyncPairedDevice {
  mobileDeviceId: string;
  mobileDeviceName: string;
  pairedAt: string;
  lastUsedAt: string;
  expiresAt: string;
}

export interface MobileLanSyncReceipt {
  kind: 'pair' | 'delta' | 'notes';
  mobileDeviceId: string;
  mobileDeviceName: string;
  at: string;
  appliedCount?: number;
  pulledCount?: number;
  notesSynced?: number;
  apiKeyTransferred?: boolean;
}

export interface MobileLanSyncStatusSnapshot {
  running: boolean;
  host: string | null;
  port: number | null;
  hostUrl: string | null;
  deviceId: string;
  deviceName: string;
  allowApiKeyTransfer: boolean;
  hasDesktopAiApiKey: boolean;
  pairing: MobileLanSyncPairingSession | null;
  pairedDevices: MobileLanSyncPairedDevice[];
  lastReceipt: MobileLanSyncReceipt | null;
  error?: string | null;
}

export interface MobileLanSyncStartOptions {
  allowApiKeyTransfer?: boolean;
}

export const MOBILE_LAN_SYNC_EXCLUDED_COLLECTIONS = ['dailyStats'] as const;

export type LanSyncArrayCollectionKey = Exclude<ArrayCollection, 'dailyStats'>;

export const MOBILE_LAN_SYNC_ARRAY_COLLECTIONS: readonly LanSyncArrayCollectionKey[] =
  ARRAY_COLLECTIONS.filter(
    (name): name is LanSyncArrayCollectionKey => name !== 'dailyStats',
  );

export interface EncryptedApiKeyEnvelope {
  saltHex: string;
  ivHex: string;
  ciphertextBase64: string;
  macHex: string;
}

export interface DecodedPairingQrPayload {
  hostUrl: string;
  pairingCode: string;
  deviceId: string;
  deviceName: string;
  version: number;
}

export interface MobileLanSyncPairingSession {
  hostUrl: string;
  pairingCode: string;
  qrPayload: string;
  deviceId: string;
  deviceName: string;
  createdAt: string;
  expiresAt: string;
  allowApiKeyTransfer: boolean;
  apiKeyTransferred: boolean;
  failedAttempts: number;
  locked: boolean;
}

export interface LanSyncMemoryItemRecord extends MemoryItemView {
  deletedAt?: string | null;
}

export interface LanSyncMemoryProvenanceRecord extends Omit<MemoryProvenanceView, 'id'> {
  id?: number;
}

export interface LanSyncMemoryAuditLogRecord {
  id?: number;
  targetTable: string;
  targetId: string;
  action: string;
  actor: string;
  beforeJson: string | null;
  afterJson: string | null;
  reason: string | null;
  createdAt: string;
}

export interface LanSyncPendingRunRecord {
  runId: string;
  sessionId: string;
  assistantMessageId: string;
  stateJson: string;
  expectedVersions: unknown[];
  idempotencyKey: string | null;
  status: 'awaiting_approval' | 'resumed' | 'rejected' | 'expired';
  expiresAt: string;
  createdAt: string;
  updatedAt: string;
}

export interface LanSyncAiV2Payload {
  userProfileFields?: UserProfileFieldView[];
  profileRevisionProposals?: ProfileRevisionProposalView[];
  memoryItems?: LanSyncMemoryItemRecord[];
  memoryProvenance?: LanSyncMemoryProvenanceRecord[];
  memoryAuditLog?: LanSyncMemoryAuditLogRecord[];
  agentPendingRuns?: LanSyncPendingRunRecord[];
}

export interface LanSyncSettingsPayload {
  general?: Partial<
    Pick<AppSettings['general'], 'username' | 'avatar' | 'theme' | 'signature' | 'greetings'>
  >;
  companion?: Partial<AppSettings['companion']>;
  schedule?: Partial<AppSettings['schedule']>;
  focus?: {
    defaultDuration?: AppSettings['focus']['defaultDuration'];
    allowManualEntry?: AppSettings['focus']['allowManualEntry'];
    pomodoro?: Partial<AppSettings['focus']['pomodoro']>;
    display?: Partial<AppSettings['focus']['display']>;
  };
  notifications?: {
    dailySummary?: Partial<AppSettings['notifications']['dailySummary']>;
    focusReminder?: Partial<AppSettings['notifications']['focusReminder']>;
  };
  diet?: Partial<AppSettings['diet']>;
  dailySummary?: {
    sections?: Partial<AppSettings['dailySummary']['sections']>;
    journalTemplates?: Partial<AppSettings['dailySummary']['journalTemplates']>;
  };
  interface?: Partial<Pick<AppSettings['interface'], 'themeAccent' | 'colorModePref'>>;
  ai?: Partial<Pick<AppSettings['ai'], 'allowWellnessWrites' | 'replyLength'>>;
}

export interface LanSyncDatasetPayload {
  collections?: Partial<Record<LanSyncArrayCollectionKey, unknown[]>>;
  journals?: Record<string, DailyJournal>;
  settings?: AppSettings | LanSyncSettingsPayload | null;
  aiV2?: LanSyncAiV2Payload;
}

export interface LanSyncNoteManifestEntry {
  path: string;
  sha256: string;
  updatedAt: string;
}

export interface LanSyncNoteFilePayload {
  path: string;
  content: string;
  sha256: string;
  updatedAt: string;
  prevSha256?: string;
  resurrectMeta?: LanSyncNoteMetaEntry;
}

export interface LanSyncNoteMetaEntry {
  tags: string[];
  starred?: boolean;
}

export interface MobileLanSyncHealthResponse {
  ok: true;
  protocolVersion: typeof MOBILE_LAN_SYNC_PROTOCOL_VERSION;
  deviceId: string;
  deviceName: string;
}

export interface MobileLanSyncPairRequest {
  pairingCode: string;
  mobileDeviceId: string;
  mobileDeviceName: string;
  requestApiKey?: boolean;
}

export interface MobileLanSyncPairResponse {
  ok: true;
  sessionToken: string;
  deviceId: string;
  deviceName: string;
  protocolVersion: typeof MOBILE_LAN_SYNC_PROTOCOL_VERSION;
  encryptedApiKeyEnvelope?: EncryptedApiKeyEnvelope;
}

export interface MobileLanSyncDeltaRequest {
  sinceCursor?: string | null;
  clientChanges: LanSyncDatasetPayload;
}

export interface MobileLanSyncDeltaResponse {
  ok: true;
  serverCursor: string;
  serverChanges: LanSyncDatasetPayload;
  appliedCount: number;
  pulledCount: number;
}

export interface LanSyncDeletedNoteEntry {
  path: string;
  prevSha256?: string;
}

export interface MobileLanSyncNotesRequest {
  clientManifest: LanSyncNoteManifestEntry[];
  pushFiles: LanSyncNoteFilePayload[];
  noteMeta?: Record<string, LanSyncNoteMetaEntry>;
  noteMetaRemovedTags?: Record<string, string[]>;
  deletedFiles?: LanSyncDeletedNoteEntry[];
}

export interface MobileLanSyncNotesResponse {
  ok: true;
  pullFiles: LanSyncNoteFilePayload[];
  mergedMeta: Record<string, LanSyncNoteMetaEntry>;
  notesSynced: number;
  serverPaths?: string[];
}

const PAIRING_CODE_PATTERN = /^\d{6}$/;
const HEX_PATTERN = /^[0-9a-f]+$/i;
const DIGITS_ONLY_PATTERN = /^\d+$/;
const CONTROL_CHAR_PATTERN = /\p{Cc}/u;
const DRIVE_PREFIX_PATTERN = /^[a-zA-Z]:/;
const SCHEME_PREFIX_PATTERN = /^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//;
const WINDOWS_ILLEGAL_CHAR_PATTERN = /[<>:"|?*]/;
const WINDOWS_TRAILING_DOT_OR_SPACE_PATTERN = /[. ]$/;
const WINDOWS_RESERVED_NAME_PATTERN =
  /^(CON|PRN|AUX|NUL|CONIN\$|CONOUT\$|CLOCK\$|COM[0-9\u00B9\u00B2\u00B3]|LPT[0-9\u00B9\u00B2\u00B3])(\s*\..*)?$/i;
const MAX_NOTE_POSIX_PATH_LENGTH = 255;
const UTF8_TEXT_ENCODER = new TextEncoder();

export const DANGEROUS_OBJECT_KEYS: ReadonlySet<string> = new Set([
  '__proto__',
  'constructor',
  'prototype',
]);

export function isValidPairingCode(rawCode: string): boolean {
  return typeof rawCode === 'string' && PAIRING_CODE_PATTERN.test(rawCode.trim());
}

export function normalizeLanNotePosixPath(rawPath: string): string {
  if (typeof rawPath !== 'string') {
    throw new Error('笔记路径必须是字符串');
  }
  const nfcPath = rawPath.normalize('NFC');
  if (CONTROL_CHAR_PATTERN.test(nfcPath)) {
    throw new Error('笔记路径包含非法控制字符');
  }
  if (!nfcPath.trim()) {
    throw new Error('笔记路径不能为空');
  }
  if (nfcPath !== nfcPath.trim()) {
    throw new Error('笔记路径片段不能包含首尾空白字符');
  }
  const slashNormalized = nfcPath.replace(/\\/g, '/');
  if (slashNormalized.startsWith('/')) {
    throw new Error('笔记路径不能是绝对路径');
  }
  if (DRIVE_PREFIX_PATTERN.test(slashNormalized)) {
    throw new Error('笔记路径不能包含盘符前缀');
  }
  if (SCHEME_PREFIX_PATTERN.test(slashNormalized)) {
    throw new Error('笔记路径不能包含协议前缀');
  }
  if (slashNormalized.endsWith('/')) {
    throw new Error('笔记文件路径不能以斜杠结尾');
  }

  let withoutLeadingDot = slashNormalized;
  while (withoutLeadingDot.startsWith('./')) {
    withoutLeadingDot = withoutLeadingDot.slice(2);
  }

  const segments: string[] = [];
  for (const segment of withoutLeadingDot.split('/')) {
    if (!segment || segment === '.') {
      continue;
    }
    const trimmedSegment = segment.trim();
    if (trimmedSegment === '..') {
      throw new Error('笔记路径禁止包含上级目录跳转（..）');
    }
    if (segment !== trimmedSegment) {
      throw new Error('笔记路径片段不能包含首尾空白字符');
    }
    if (DANGEROUS_OBJECT_KEYS.has(trimmedSegment)) {
      throw new Error('笔记路径包含非法保留键名');
    }
    if (trimmedSegment.startsWith('.')) {
      throw new Error('禁止直接同步隐藏目录或内部元数据路径');
    }
    if (WINDOWS_ILLEGAL_CHAR_PATTERN.test(segment)) {
      throw new Error('笔记路径包含操作系统非法字符');
    }
    if (WINDOWS_TRAILING_DOT_OR_SPACE_PATTERN.test(segment)) {
      throw new Error('笔记路径片段不能以点或空格结尾');
    }
    if (WINDOWS_RESERVED_NAME_PATTERN.test(segment)) {
      throw new Error('笔记路径包含系统保留文件名');
    }
    if (UTF8_TEXT_ENCODER.encode(segment).length > MAX_NOTE_POSIX_PATH_LENGTH) {
      throw new Error(`笔记路径片段字节长度超出限制（最多 ${MAX_NOTE_POSIX_PATH_LENGTH} 字节）`);
    }
    segments.push(segment);
  }

  if (segments.length === 0) {
    throw new Error('笔记路径不能为空');
  }

  const normalized = segments.join('/');
  if (normalized.length > MAX_NOTE_POSIX_PATH_LENGTH) {
    throw new Error(`笔记路径长度超出限制（最多 ${MAX_NOTE_POSIX_PATH_LENGTH} 个字符）`);
  }

  return normalized;
}

export function encodePairingQrPayload(input: {
  hostUrl: string;
  pairingCode: string;
  deviceId: string;
  deviceName: string;
  version?: number;
}): string {
  const hostUrl = input.hostUrl.trim();
  const pairingCode = input.pairingCode.trim();
  const deviceId = input.deviceId.trim();
  const deviceName = input.deviceName.trim();
  const version = input.version ?? MOBILE_LAN_SYNC_PROTOCOL_VERSION;

  if (!/^https?:\/\//i.test(hostUrl)) {
    throw new Error('局域网主机地址必须以 http:// 或 https:// 开头');
  }
  if (!isValidPairingCode(pairingCode)) {
    throw new Error('配对码必须为 6 位数字');
  }
  if (!deviceId || !deviceName) {
    throw new Error('设备标识与设备名称不能为空');
  }

  return (
    `qingzhu-sync://pair` +
    `?host=${encodeURIComponent(hostUrl)}` +
    `&code=${pairingCode}` +
    `&deviceId=${encodeURIComponent(deviceId)}` +
    `&deviceName=${encodeURIComponent(deviceName)}` +
    `&v=${encodeURIComponent(String(version))}`
  );
}

export function decodePairingQrPayload(raw: string): DecodedPairingQrPayload | null {
  if (typeof raw !== 'string') {
    return null;
  }
  const trimmed = raw.trim();
  if (!trimmed.startsWith('qingzhu-sync://pair?')) {
    return null;
  }

  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'qingzhu-sync:' || parsed.hostname !== 'pair') {
      return null;
    }
    const hostUrl = parsed.searchParams.get('host')?.trim() ?? '';
    const pairingCode = parsed.searchParams.get('code')?.trim() ?? '';
    const deviceId = parsed.searchParams.get('deviceId')?.trim() ?? '';
    const deviceName = parsed.searchParams.get('deviceName')?.trim() ?? '';
    const versionRaw = parsed.searchParams.get('v')?.trim() ?? String(MOBILE_LAN_SYNC_PROTOCOL_VERSION);
    if (!DIGITS_ONLY_PATTERN.test(versionRaw)) {
      return null;
    }
    const version = Number.parseInt(versionRaw, 10);

    if (!/^https?:\/\//i.test(hostUrl)) {
      return null;
    }
    if (!isValidPairingCode(pairingCode)) {
      return null;
    }
    if (!deviceId || !deviceName) {
      return null;
    }
    if (!Number.isInteger(version) || version !== MOBILE_LAN_SYNC_PROTOCOL_VERSION) {
      return null;
    }

    return {
      hostUrl,
      pairingCode,
      deviceId,
      deviceName,
      version,
    };
  } catch {
    return null;
  }
}

function deriveEnvelopeKeys(
  pairingCode: string,
  saltHex: string,
): { encKey: Buffer; macKey: Buffer } {
  const codeBytes = Buffer.from(pairingCode.trim(), 'utf8');
  const encKey = createHmac('sha256', codeBytes)
    .update(`enc:${saltHex}`, 'utf8')
    .digest();
  const macKey = createHmac('sha256', codeBytes)
    .update(`mac:${saltHex}`, 'utf8')
    .digest();
  return { encKey, macKey };
}

function xorWithSha256Ctr(
  input: Buffer,
  encKey: Buffer,
  ivBytes: Buffer,
): Buffer {
  const out = Buffer.alloc(input.length);
  const counter = Buffer.alloc(4);
  let blockIndex = 0;

  for (let offset = 0; offset < input.length; offset += 32) {
    counter.writeUInt32BE(blockIndex, 0);
    const keystream = createHash('sha256')
      .update(Buffer.concat([encKey, ivBytes, counter]))
      .digest();
    const chunkLen = Math.min(32, input.length - offset);
    for (let j = 0; j < chunkLen; j += 1) {
      out[offset + j] = input[offset + j] ^ keystream[j];
    }
    blockIndex += 1;
  }

  return out;
}

export function encryptApiKeyEnvelope(
  apiKey: string,
  pairingCode: string,
  options?: { saltHex?: string; ivHex?: string },
): EncryptedApiKeyEnvelope {
  if (!isValidPairingCode(pairingCode)) {
    throw new Error('配对码必须为 6 位数字');
  }
  const saltHex = (options?.saltHex ?? randomBytes(16).toString('hex')).toLowerCase();
  const ivHex = (options?.ivHex ?? randomBytes(16).toString('hex')).toLowerCase();

  if (!HEX_PATTERN.test(saltHex) || saltHex.length % 2 !== 0) {
    throw new Error('saltHex 格式无效');
  }
  if (!HEX_PATTERN.test(ivHex) || ivHex.length % 2 !== 0) {
    throw new Error('ivHex 格式无效');
  }

  const ivBytes = Buffer.from(ivHex, 'hex');
  const { encKey, macKey } = deriveEnvelopeKeys(pairingCode, saltHex);
  const plaintext = Buffer.from(apiKey, 'utf8');
  const ciphertext = xorWithSha256Ctr(plaintext, encKey, ivBytes);
  const macHex = createHmac('sha256', macKey)
    .update(Buffer.concat([ivBytes, ciphertext]))
    .digest('hex');

  return {
    saltHex,
    ivHex,
    ciphertextBase64: ciphertext.toString('base64'),
    macHex,
  };
}

export function decryptApiKeyEnvelope(
  envelope: EncryptedApiKeyEnvelope,
  pairingCode: string,
): string {
  if (!isValidPairingCode(pairingCode)) {
    throw new Error('配对码必须为 6 位数字');
  }
  const saltHex = envelope.saltHex.toLowerCase();
  const ivHex = envelope.ivHex.toLowerCase();
  const macHex = envelope.macHex.toLowerCase();

  if (!HEX_PATTERN.test(saltHex) || saltHex.length % 2 !== 0) {
    throw new Error('saltHex 格式无效');
  }
  if (!HEX_PATTERN.test(ivHex) || ivHex.length % 2 !== 0) {
    throw new Error('ivHex 格式无效');
  }
  if (!HEX_PATTERN.test(macHex) || macHex.length !== 64) {
    throw new Error('macHex 格式无效');
  }

  const ivBytes = Buffer.from(ivHex, 'hex');
  const ciphertext = Buffer.from(envelope.ciphertextBase64, 'base64');
  const { encKey, macKey } = deriveEnvelopeKeys(pairingCode, saltHex);

  const expectedMacBuf = createHmac('sha256', macKey)
    .update(Buffer.concat([ivBytes, ciphertext]))
    .digest();
  const providedMacBuf = Buffer.from(macHex, 'hex');

  if (
    expectedMacBuf.length !== providedMacBuf.length ||
    !timingSafeEqual(expectedMacBuf, providedMacBuf)
  ) {
    throw new Error('密钥信封校验失败，配对码错误或内容已被篡改');
  }

  const plaintext = xorWithSha256Ctr(ciphertext, encKey, ivBytes);
  return plaintext.toString('utf8');
}
