import type { AppSettings, DailyJournal } from '@desktop-core/types/index';
import type {
  MemoryAuditLogRecord,
  AgentPendingRunRecord,
  AiV2SyncMemoryRecord,
} from '@/storage/aiMemoryRepository';
import type {
  MemoryProvenanceView,
  ProfileRevisionProposalView,
  UserProfileFieldView,
} from '@desktop-core/types/aiMemory';
import { hmacSha256Bytes, hmacSha256Hex, sha256Bytes } from '@/storage/cryptoHash';
import { ARRAY_COLLECTIONS, SYNC_EXCLUDED_COLLECTIONS, type ArrayCollection } from '@/storage/schema';

export const MOBILE_LAN_SYNC_PROTOCOL_VERSION = 1;
export const PAIRING_QR_SCHEME = 'qingzhu-sync://pair';

/**
 * 参与双端局域网增量同步的 23 个数组业务集合（严格排除派生缓存 `dailyStats`）。
 */
export type SyncedArrayCollectionKey = Exclude<ArrayCollection, 'dailyStats'>;

export const SYNCED_ARRAY_COLLECTION_KEYS: readonly SyncedArrayCollectionKey[] =
  ARRAY_COLLECTIONS.filter(
    (key): key is SyncedArrayCollectionKey => !SYNC_EXCLUDED_COLLECTIONS.has(key),
  );

export interface EncryptedApiKeyEnvelope {
  saltHex: string;
  ivHex: string;
  ciphertextBase64: string;
  macHex: string;
}

export interface LanSyncAiV2Payload {
  userProfileFields: UserProfileFieldView[];
  profileRevisionProposals: ProfileRevisionProposalView[];
  memoryItems: AiV2SyncMemoryRecord[];
  memoryProvenance: MemoryProvenanceView[];
  memoryAuditLog: MemoryAuditLogRecord[];
  agentPendingRuns: AgentPendingRunRecord[];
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
  collections: Partial<Record<SyncedArrayCollectionKey, Array<Record<string, unknown>>>>;
  journals?: Record<string, DailyJournal>;
  settings?: AppSettings | LanSyncSettingsPayload;
  aiV2?: Partial<LanSyncAiV2Payload>;
}

export interface MobileLanSyncHealthResponse {
  ok: true;
  protocolVersion: number;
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
  ok: boolean;
  sessionToken?: string;
  deviceId?: string;
  deviceName?: string;
  protocolVersion?: number;
  encryptedApiKeyEnvelope?: EncryptedApiKeyEnvelope;
  error?: string;
}

export interface MobileLanSyncDeltaRequest {
  sinceCursor?: string | null;
  clientChanges: LanSyncDatasetPayload;
}

export interface MobileLanSyncDeltaResponse {
  ok: boolean;
  serverCursor?: string;
  serverChanges?: LanSyncDatasetPayload;
  appliedCount?: number;
  pulledCount?: number;
  error?: string;
}

export interface LanSyncNoteManifestEntry {
  path: string;
  sha256: string;
  updatedAt: string;
}

export interface LanSyncNoteFile {
  path: string;
  content: string;
  sha256: string;
  updatedAt: string;
  prevSha256?: string;
  resurrectMeta?: LanSyncNoteMeta;
}

export interface LanSyncNoteMeta {
  tags: string[];
  starred?: boolean;
}

export interface LanSyncDeletedNoteEntry {
  path: string;
  prevSha256?: string;
}

export interface MobileLanSyncNotesRequest {
  clientManifest: LanSyncNoteManifestEntry[];
  pushFiles: LanSyncNoteFile[];
  noteMeta?: Record<string, LanSyncNoteMeta>;
  noteMetaRemovedTags?: Record<string, string[]>;
  deletedFiles?: LanSyncDeletedNoteEntry[];
}

export interface MobileLanSyncNotesResponse {
  ok: boolean;
  pullFiles?: LanSyncNoteFile[];
  mergedMeta?: Record<string, LanSyncNoteMeta>;
  notesSynced?: number;
  serverPaths?: string[];
  error?: string;
}

export interface ParsedPairingQrPayload {
  hostUrl: string;
  pairingCode: string;
  deviceId: string;
  deviceName: string;
  version: number;
}

const PAIRING_CODE_REGEX = /^\d{6}$/;
const HEX_REGEX = /^[0-9a-f]+$/i;
const DIGITS_ONLY_REGEX = /^\d+$/;
const BASE64_CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

export const isValidPairingCode = (code: string): boolean =>
  typeof code === 'string' && PAIRING_CODE_REGEX.test(code.trim());

export const normalizeLanHostUrl = (rawHost: string): string => {
  const trimmed = rawHost.trim().replace(/\/+$/, '');
  if (!trimmed) {
    throw new Error('桌面端地址不能为空');
  }
  if (!/^https?:\/\//i.test(trimmed)) {
    throw new Error('桌面端地址必须以 http:// 或 https:// 开头');
  }
  return trimmed;
};

const utf8Encode = (text: string): Uint8Array => {
  if (typeof TextEncoder !== 'undefined') {
    return new TextEncoder().encode(text);
  }
  const bytes: number[] = [];
  for (let i = 0; i < text.length; i += 1) {
    let code = text.charCodeAt(i);
    if (code >= 0xd800 && code <= 0xdbff && i + 1 < text.length) {
      const next = text.charCodeAt(i + 1);
      if (next >= 0xdc00 && next <= 0xdfff) {
        code = 0x10000 + ((code - 0xd800) << 10) + (next - 0xdc00);
        i += 1;
      }
    }
    if (code < 0x80) bytes.push(code);
    else if (code < 0x800) bytes.push(0xc0 | (code >> 6), 0x80 | (code & 0x3f));
    else if (code < 0x10000) {
      bytes.push(0xe0 | (code >> 12), 0x80 | ((code >> 6) & 0x3f), 0x80 | (code & 0x3f));
    } else {
      bytes.push(
        0xf0 | (code >> 18),
        0x80 | ((code >> 12) & 0x3f),
        0x80 | ((code >> 6) & 0x3f),
        0x80 | (code & 0x3f),
      );
    }
  }
  return Uint8Array.from(bytes);
};

const utf8Decode = (bytes: Uint8Array): string => {
  if (typeof TextDecoder !== 'undefined') {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  }
  let out = '';
  let i = 0;
  while (i < bytes.length) {
    const b1 = bytes[i];
    if (b1 < 0x80) {
      out += String.fromCharCode(b1);
      i += 1;
    } else if ((b1 & 0xe0) === 0xc0 && i + 1 < bytes.length) {
      out += String.fromCharCode(((b1 & 0x1f) << 6) | (bytes[i + 1] & 0x3f));
      i += 2;
    } else if ((b1 & 0xf0) === 0xe0 && i + 2 < bytes.length) {
      out += String.fromCharCode(
        ((b1 & 0x0f) << 12) | ((bytes[i + 1] & 0x3f) << 6) | (bytes[i + 2] & 0x3f),
      );
      i += 3;
    } else if ((b1 & 0xf8) === 0xf0 && i + 3 < bytes.length) {
      const code =
        ((b1 & 0x07) << 18)
        | ((bytes[i + 1] & 0x3f) << 12)
        | ((bytes[i + 2] & 0x3f) << 6)
        | (bytes[i + 3] & 0x3f);
      const adj = code - 0x10000;
      out += String.fromCharCode(0xd800 + (adj >> 10), 0xdc00 + (adj & 0x3ff));
      i += 4;
    } else {
      throw new Error('UTF-8 解码失败');
    }
  }
  return out;
};

/** 纯 TS 字节数组转 Base64（无 Buffer / Node 依赖，兼容 Hermes）。 */
export const bytesToBase64 = (bytes: Uint8Array): string => {
  let out = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const b0 = bytes[i];
    const b1 = i + 1 < bytes.length ? bytes[i + 1] : 0;
    const b2 = i + 2 < bytes.length ? bytes[i + 2] : 0;
    const triplet = (b0 << 16) | (b1 << 8) | b2;
    out += BASE64_CHARS[(triplet >> 18) & 0x3f];
    out += BASE64_CHARS[(triplet >> 12) & 0x3f];
    out += i + 1 < bytes.length ? BASE64_CHARS[(triplet >> 6) & 0x3f] : '=';
    out += i + 2 < bytes.length ? BASE64_CHARS[triplet & 0x3f] : '=';
  }
  return out;
};

/** 纯 TS Base64 转字节数组（无 Buffer / Node 依赖，兼容 Hermes）。 */
export const base64ToBytes = (base64: string): Uint8Array => {
  const cleaned = base64.replace(/\s+/g, '');
  if (!cleaned) {
    return new Uint8Array(0);
  }
  if (cleaned.length % 4 !== 0) {
    throw new Error('Base64 长度非法');
  }
  const padding = cleaned.endsWith('==') ? 2 : cleaned.endsWith('=') ? 1 : 0;
  const outputLen = (cleaned.length / 4) * 3 - padding;
  const out = new Uint8Array(outputLen);
  let outIdx = 0;
  for (let i = 0; i < cleaned.length; i += 4) {
    const ch0 = cleaned[i];
    const ch1 = cleaned[i + 1];
    const ch2 = cleaned[i + 2];
    const ch3 = cleaned[i + 3];
    const isFinalBlock = i + 4 === cleaned.length;

    if (ch0 === '=' || ch1 === '=') {
      throw new Error('Base64 填充位置非法');
    }
    if (!isFinalBlock && (ch2 === '=' || ch3 === '=')) {
      throw new Error('Base64 中间包含非法填充字符');
    }
    if (ch2 === '=' && ch3 !== '=') {
      throw new Error('Base64 填充格式非法');
    }

    const c0 = BASE64_CHARS.indexOf(ch0);
    const c1 = BASE64_CHARS.indexOf(ch1);
    const c2 = ch2 === '=' ? 0 : BASE64_CHARS.indexOf(ch2);
    const c3 = ch3 === '=' ? 0 : BASE64_CHARS.indexOf(ch3);
    if (c0 < 0 || c1 < 0 || c2 < 0 || c3 < 0) {
      throw new Error('Base64 包含非法字符');
    }
    const triplet = (c0 << 18) | (c1 << 12) | (c2 << 6) | c3;
    if (outIdx < outputLen) {
      out[outIdx] = (triplet >> 16) & 0xff;
      outIdx += 1;
    }
    if (outIdx < outputLen) {
      out[outIdx] = (triplet >> 8) & 0xff;
      outIdx += 1;
    }
    if (outIdx < outputLen) {
      out[outIdx] = triplet & 0xff;
      outIdx += 1;
    }
  }
  return out;
};

const bytesToHex = (bytes: Uint8Array): string => {
  let out = '';
  for (let i = 0; i < bytes.length; i += 1) {
    out += bytes[i].toString(16).padStart(2, '0');
  }
  return out;
};

const hexToBytes = (hex: string): Uint8Array => {
  const trimmed = hex.trim();
  if (!trimmed || trimmed.length % 2 !== 0 || !HEX_REGEX.test(trimmed)) {
    throw new Error('十六进制字符串格式非法');
  }
  const out = new Uint8Array(trimmed.length / 2);
  for (let i = 0; i < out.length; i += 1) {
    out[i] = Number.parseInt(trimmed.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
};

const concatBytes = (...arrays: readonly Uint8Array[]): Uint8Array => {
  const total = arrays.reduce((sum, arr) => sum + arr.length, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const arr of arrays) {
    out.set(arr, offset);
    offset += arr.length;
  }
  return out;
};

const uint32BeBytes = (value: number): Uint8Array => {
  const out = new Uint8Array(4);
  const view = new DataView(out.buffer);
  view.setUint32(0, value >>> 0, false);
  return out;
};

const constantTimeEqualHex = (leftHex: string, rightHex: string): boolean => {
  const left = leftHex.trim().toLowerCase();
  const right = rightHex.trim().toLowerCase();
  if (left.length !== right.length || left.length === 0) {
    return false;
  }
  let diff = 0;
  for (let i = 0; i < left.length; i += 1) {
    diff |= left.charCodeAt(i) ^ right.charCodeAt(i);
  }
  return diff === 0;
};

interface ExpoCryptoLike {
  getRandomBytes?: (byteCount: number) => Uint8Array;
}

let cachedExpoGetRandomBytes: ((byteCount: number) => Uint8Array) | null = null;

/**
 * 在缺少 Web Crypto 的原生环境下异步预热 `expo-crypto` 随机数生成器。
 */
export async function initExpoCryptoFallback(): Promise<boolean> {
  if (typeof globalThis.crypto?.getRandomValues === 'function') {
    return true;
  }
  if (cachedExpoGetRandomBytes) {
    return true;
  }
  try {
    const mod = (await import('expo-crypto')) as unknown as ExpoCryptoLike;
    if (typeof mod.getRandomBytes === 'function') {
      cachedExpoGetRandomBytes = mod.getRandomBytes;
      return true;
    }
  } catch {
    // 非 Expo 环境无该模块时交由调用方明确报错
  }
  return false;
}

const tryLoadExpoCryptoSync = (): ((byteCount: number) => Uint8Array) | null => {
  if (cachedExpoGetRandomBytes) {
    return cachedExpoGetRandomBytes;
  }
  const maybeRequire = (globalThis as { require?: (id: string) => unknown }).require;
  if (typeof maybeRequire !== 'function') {
    return null;
  }
  try {
    const mod = maybeRequire('expo-crypto') as ExpoCryptoLike | null | undefined;
    if (mod && typeof mod.getRandomBytes === 'function') {
      cachedExpoGetRandomBytes = mod.getRandomBytes;
      return cachedExpoGetRandomBytes;
    }
  } catch {
    // 模块不可用
  }
  return null;
};

export const generateRandomBytes = (length: number): Uint8Array => {
  if (typeof globalThis.crypto?.getRandomValues === 'function') {
    const out = new Uint8Array(length);
    globalThis.crypto.getRandomValues(out);
    return out;
  }
  const expoGetRandomBytes = tryLoadExpoCryptoSync();
  if (expoGetRandomBytes) {
    const generated = expoGetRandomBytes(length);
    if (generated instanceof Uint8Array && generated.length === length) {
      return generated;
    }
  }
  throw new Error('当前运行环境缺少安全随机数生成器（CSPRNG），已拒绝使用不安全随机数');
};

const deriveEnvelopeKeys = (
  pairingCode: string,
  saltHex: string,
): { encKey: Uint8Array; macKey: Uint8Array } => {
  const codeBytes = utf8Encode(pairingCode.trim());
  const normalizedSalt = saltHex.trim().toLowerCase();
  return {
    encKey: hmacSha256Bytes(codeBytes, utf8Encode(`enc:${normalizedSalt}`)),
    macKey: hmacSha256Bytes(codeBytes, utf8Encode(`mac:${normalizedSalt}`)),
  };
};

const xorSha256Ctr = (
  input: Uint8Array,
  encKey: Uint8Array,
  ivBytes: Uint8Array,
): Uint8Array => {
  const output = new Uint8Array(input.length);
  let blockIndex = 0;
  let keystream: Uint8Array = new Uint8Array(0);
  let keystreamPos = 0;
  for (let i = 0; i < input.length; i += 1) {
    if (keystreamPos >= keystream.length) {
      keystream = sha256Bytes(concatBytes(encKey, ivBytes, uint32BeBytes(blockIndex)));
      blockIndex += 1;
      keystreamPos = 0;
    }
    output[i] = input[i] ^ keystream[keystreamPos];
    keystreamPos += 1;
  }
  return output;
};

/**
 * 编码桌面端局域网配对二维码 URI。
 */
export const encodePairingQrPayload = (params: {
  hostUrl: string;
  pairingCode: string;
  deviceId: string;
  deviceName: string;
  version?: number;
}): string => {
  const host = normalizeLanHostUrl(params.hostUrl);
  const code = params.pairingCode.trim();
  if (!isValidPairingCode(code)) {
    throw new Error('配对码必须是 6 位数字');
  }
  const version = params.version ?? MOBILE_LAN_SYNC_PROTOCOL_VERSION;
  return `${PAIRING_QR_SCHEME}?host=${encodeURIComponent(host)}&code=${code}&deviceId=${encodeURIComponent(params.deviceId)}&deviceName=${encodeURIComponent(params.deviceName)}&v=${version}`;
};

/**
 * 解析局域网配对二维码 URI，并校验协议版本与 6 位数字配对码。
 */
export const parsePairingQrPayload = (rawUri: string): ParsedPairingQrPayload => {
  const trimmed = rawUri.trim();
  if (!trimmed.startsWith(`${PAIRING_QR_SCHEME}?`)) {
    throw new Error('二维码格式不正确，请使用青竹桌面端生成的局域网配对码');
  }
  const queryText = trimmed.slice(PAIRING_QR_SCHEME.length + 1);
  const params = new Map<string, string>();
  for (const part of queryText.split('&')) {
    if (!part) continue;
    const eqIdx = part.indexOf('=');
    const key = eqIdx >= 0 ? part.slice(0, eqIdx) : part;
    const val = eqIdx >= 0 ? part.slice(eqIdx + 1) : '';
    try {
      params.set(key, decodeURIComponent(val));
    } catch {
      throw new Error('二维码参数编码无效');
    }
  }

  const hostRaw = params.get('host') ?? '';
  const pairingCode = (params.get('code') ?? '').trim();
  const deviceId = (params.get('deviceId') ?? '').trim();
  const deviceName = (params.get('deviceName') ?? '').trim() || '青竹桌面端';
  const versionText = (params.get('v') ?? String(MOBILE_LAN_SYNC_PROTOCOL_VERSION)).trim();

  if (!hostRaw) {
    throw new Error('配对码缺少桌面端地址');
  }
  const hostUrl = normalizeLanHostUrl(hostRaw);
  if (!isValidPairingCode(pairingCode)) {
    throw new Error('配对码必须是 6 位数字');
  }
  if (!deviceId) {
    throw new Error('配对码缺少桌面设备标识');
  }
  if (!DIGITS_ONLY_REGEX.test(versionText)) {
    throw new Error(`同步协议版本格式无效（收到 v${versionText}）`);
  }
  const versionRaw = Number.parseInt(versionText, 10);
  if (versionRaw !== MOBILE_LAN_SYNC_PROTOCOL_VERSION) {
    throw new Error(`同步协议版本不兼容（收到 v${versionRaw}）`);
  }

  return {
    hostUrl,
    pairingCode,
    deviceId,
    deviceName,
    version: versionRaw,
  };
};

/**
 * 使用与桌面端 100% 字节级一致的 SHA-256 CTR + HMAC-SHA256（Encrypt-then-MAC）加密 API Key 信封。
 */
export const encryptApiKeyEnvelope = (
  plaintextApiKey: string,
  pairingCode: string,
  deterministic?: { saltHex?: string; ivHex?: string },
): EncryptedApiKeyEnvelope => {
  if (!isValidPairingCode(pairingCode)) {
    throw new Error('配对码必须是 6 位数字');
  }
  const saltHex = (deterministic?.saltHex ?? bytesToHex(generateRandomBytes(16))).toLowerCase();
  const ivHex = (deterministic?.ivHex ?? bytesToHex(generateRandomBytes(16))).toLowerCase();
  if (!HEX_REGEX.test(saltHex) || saltHex.length === 0 || saltHex.length % 2 !== 0) {
    throw new Error('saltHex 格式无效');
  }
  if (!HEX_REGEX.test(ivHex) || ivHex.length !== 32) {
    throw new Error('ivHex 格式无效（需为 32 位十六进制字符串）');
  }
  const ivBytes = hexToBytes(ivHex);
  const { encKey, macKey } = deriveEnvelopeKeys(pairingCode, saltHex);
  const plainBytes = utf8Encode(plaintextApiKey);
  const ciphertext = xorSha256Ctr(plainBytes, encKey, ivBytes);
  const macHex = hmacSha256Hex(macKey, concatBytes(ivBytes, ciphertext)).toLowerCase();
  return {
    saltHex,
    ivHex,
    ciphertextBase64: bytesToBase64(ciphertext),
    macHex,
  };
};

/**
 * 常量时间核验 MAC 后再执行 SHA-256 CTR 解密，任何篡改或配对码错误均立刻抛错拒收。
 */
export const decryptApiKeyEnvelope = (
  envelope: EncryptedApiKeyEnvelope,
  pairingCode: string,
): string => {
  if (!isValidPairingCode(pairingCode)) {
    throw new Error('配对码必须是 6 位数字');
  }
  if (
    !envelope
    || typeof envelope.saltHex !== 'string'
    || typeof envelope.ivHex !== 'string'
    || typeof envelope.ciphertextBase64 !== 'string'
    || typeof envelope.macHex !== 'string'
  ) {
    throw new Error('密钥传输信封不完整');
  }
  const saltHex = envelope.saltHex.trim().toLowerCase();
  const ivHex = envelope.ivHex.trim().toLowerCase();
  const macHex = envelope.macHex.trim().toLowerCase();
  if (!HEX_REGEX.test(saltHex) || saltHex.length === 0 || saltHex.length % 2 !== 0) {
    throw new Error('saltHex 格式无效');
  }
  if (!HEX_REGEX.test(ivHex) || ivHex.length !== 32) {
    throw new Error('ivHex 格式无效（需为 32 位十六进制字符串）');
  }
  if (!HEX_REGEX.test(macHex) || macHex.length !== 64) {
    throw new Error('macHex 格式无效（需为 64 位十六进制字符串）');
  }
  const ivBytes = hexToBytes(ivHex);
  const ciphertext = base64ToBytes(envelope.ciphertextBase64);
  const { encKey, macKey } = deriveEnvelopeKeys(pairingCode, saltHex);
  const expectedMac = hmacSha256Hex(macKey, concatBytes(ivBytes, ciphertext)).toLowerCase();
  if (!constantTimeEqualHex(expectedMac, macHex)) {
    throw new Error('密钥校验失败：配对码不匹配或数据已被篡改');
  }
  const plainBytes = xorSha256Ctr(ciphertext, encKey, ivBytes);
  return utf8Decode(plainBytes);
};
