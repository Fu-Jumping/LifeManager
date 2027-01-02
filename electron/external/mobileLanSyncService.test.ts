import { createHash } from 'node:crypto';
import { EventEmitter } from 'node:events';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_SETTINGS, normalizeSettings } from '../../src/shared/settings';
import type { AppSettings, DBData, Task } from '../../src/types';
import {
  MOBILE_LAN_SYNC_ARRAY_COLLECTIONS,
  MOBILE_LAN_SYNC_ENDPOINTS,
  MOBILE_LAN_SYNC_PROTOCOL_VERSION,
  MobileLanSyncHttpError,
  decodePairingQrPayload,
  decryptApiKeyEnvelope,
  encodePairingQrPayload,
  encryptApiKeyEnvelope,
  normalizeLanNotePosixPath,
  type LanSyncAiV2Payload,
  type LanSyncNoteMetaEntry,
  type MobileLanSyncStatusSnapshot,
} from './mobileLanSyncContract';
import {
  createMobileLanSyncService,
  destroyReqAfterResponse,
  detectPrimaryLanIpv4,
  mergeAiV2Lww,
  mergeNoteMetaMaps,
  mergeSafeUserSettings,
  type MobileLanSyncNotesStore,
  type MobileLanSyncService,
} from './mobileLanSyncService';

const ANCHOR_DATE = '2027-01-01';
const ANCHOR_MS = Date.parse('2027-01-01T09:00:00.000+08:00');
const sha256 = (text: string): string => createHash('sha256').update(text, 'utf8').digest('hex');

function createEmptyDbSnapshot(): DBData & { settings: NonNullable<DBData['settings']> } {
  return {
    tasks: [],
    taskOccurrences: [],
    habits: [],
    habitRecords: [],
    focusLogs: [],
    progressRecords: [],
    countdowns: [],
    journals: {},
    dailyStats: [{ date: ANCHOR_DATE, focusDuration: 95 }],
    semesters: [],
    courses: [],
    courseExceptions: [],
    weeklyReviews: [],
    sleepRecords: [],
    dietRecords: [],
    dietFavorites: [],
    waterRecords: [],
    reflectionLetters: [],
    aiMemoryCards: [],
    aiChatSessions: [],
    aiChatMessages: [],
    aiActionProposals: [],
    aiActionExecutions: [],
    aiAssistantProfiles: [],
    aiExternalToolConfigs: [],
    settings: normalizeSettings(DEFAULT_SETTINGS).settings,
  };
}

function createMemoryNotesStore(
  initialFiles: Record<string, { content: string; updatedAt: string }> = {},
  initialMeta: Record<string, LanSyncNoteMetaEntry> = {},
): MobileLanSyncNotesStore & {
  files: Map<string, { content: string; updatedAt: string }>;
  meta: Record<string, LanSyncNoteMetaEntry>;
} {
  const files = new Map<string, { content: string; updatedAt: string }>(
    Object.entries(initialFiles),
  );
  let meta: Record<string, LanSyncNoteMetaEntry> = { ...initialMeta };

  return {
    files,
    get meta() {
      return meta;
    },
    listFiles() {
      return Array.from(files.entries()).map(([path, entry]) => ({
        path,
        updatedAt: entry.updatedAt,
      }));
    },
    readFile(relativePosixPath) {
      return files.get(relativePosixPath) ?? null;
    },
    writeFile(relativePosixPath, content, updatedAt) {
      files.set(relativePosixPath, { content, updatedAt });
    },
    deleteFile(relativePosixPath) {
      files.delete(relativePosixPath);
    },
    readMeta() {
      return meta;
    },
    writeMeta(merged) {
      meta = merged;
    },
  };
}

describe('mobileLanSyncContract 协议编解码与 API Key 加密信封', () => {
  it('QR URI 编解码往返一致且拒绝非法协议版本与非法配对码', () => {
    const uri = encodePairingQrPayload({
      hostUrl: 'http://192.168.1.24:39200',
      pairingCode: '482910',
      deviceId: 'desktop-win-01',
      deviceName: '书房电脑',
    });
    expect(uri).toBe(
      'qingzhu-sync://pair?host=http%3A%2F%2F192.168.1.24%3A39200&code=482910&deviceId=desktop-win-01&deviceName=%E4%B9%A6%E6%88%BF%E7%94%B5%E8%84%91&v=1',
    );
    expect(decodePairingQrPayload(uri)).toEqual({
      hostUrl: 'http://192.168.1.24:39200',
      pairingCode: '482910',
      deviceId: 'desktop-win-01',
      deviceName: '书房电脑',
      version: 1,
    });
    expect(decodePairingQrPayload(uri.replace('&v=1', '&v=2'))).toBeNull();
    expect(decodePairingQrPayload(uri.replace('&v=1', '&v=1abc'))).toBeNull();
    expect(decodePairingQrPayload(uri.replace('code=482910', 'code=12ab'))).toBeNull();
    expect(decodePairingQrPayload('https://example.com')).toBeNull();
  });

  it('确定性 SHA-256 CTR + HMAC-SHA256 密钥信封可精确加解密并拦截错误配对码或篡改', () => {
    const envelope = encryptApiKeyEnvelope('sk-qingzhu-中文密钥-2027-01-01', '654321', {
      saltHex: '00112233445566778899aabbccddeeff',
      ivHex: 'ffeeddccbbaa99887766554433221100',
    });

    expect(envelope.saltHex).toBe('00112233445566778899aabbccddeeff');
    expect(envelope.ivHex).toBe('ffeeddccbbaa99887766554433221100');
    expect(envelope.macHex).toMatch(/^[0-9a-f]{64}$/);
    expect(decryptApiKeyEnvelope(envelope, '654321')).toBe('sk-qingzhu-中文密钥-2027-01-01');
    expect(() => decryptApiKeyEnvelope(envelope, '111111')).toThrow();
    expect(() =>
      decryptApiKeyEnvelope({ ...envelope, ciphertextBase64: Buffer.from('tampered').toString('base64') }, '654321'),
    ).toThrow();
  });

  it('同步数组集合精确包含 23 项并排除 dailyStats', () => {
    expect(MOBILE_LAN_SYNC_ARRAY_COLLECTIONS).toHaveLength(23);
    expect((MOBILE_LAN_SYNC_ARRAY_COLLECTIONS as readonly string[]).includes('dailyStats')).toBe(false);
  });
});

describe('createMobileLanSyncService 真实回环 HTTP 双向同步服务', () => {
  const activeServices: MobileLanSyncService[] = [];

  afterEach(async () => {
    while (activeServices.length > 0) {
      const svc = activeServices.pop();
      if (svc) {
        await svc.stop();
      }
    }
  });

  it('覆盖健康检查、QR/配对码配对、一次性加密密钥导出、5 次错误锁定与过期拒绝', async () => {
    let clockMs = ANCHOR_MS;
    let db = createEmptyDbSnapshot();
    const svc = createMobileLanSyncService({
      deviceId: 'desktop-test-01',
      deviceName: '测试桌面端',
      allowApiKeyTransfer: true,
      getApiKey: () => 'sk-desktop-secret-998877',
      getSnapshot: () => db,
      applyMergedSnapshot: (next) => {
        db = { ...next, settings: next.settings ?? db.settings };
      },
      now: () => clockMs,
      nowIso: () => new Date(clockMs).toISOString(),
    });
    activeServices.push(svc);
    const { hostUrl } = await svc.start();

    // Health
    const healthRes = await fetch(`${hostUrl}${MOBILE_LAN_SYNC_ENDPOINTS.health}`);
    expect(healthRes.status).toBe(200);
    expect(await healthRes.json()).toEqual({
      ok: true,
      protocolVersion: MOBILE_LAN_SYNC_PROTOCOL_VERSION,
      deviceId: 'desktop-test-01',
      deviceName: '测试桌面端',
    });

    // Unauthorized delta rejected
    const unauthRes = await fetch(`${hostUrl}${MOBILE_LAN_SYNC_ENDPOINTS.delta}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ clientChanges: {} }),
    });
    expect(unauthRes.status).toBe(401);

    // Pair + one-time encrypted API key transfer
    const session = svc.createPairingSession({ pairingCode: '246810', ttlMs: 60_000 });
    const decoded = decodePairingQrPayload(session.qrPayload);
    expect(decoded?.hostUrl).toBe(hostUrl);
    expect(decoded?.pairingCode).toBe('246810');

    const pair1Res = await fetch(`${hostUrl}${MOBILE_LAN_SYNC_ENDPOINTS.pair}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        pairingCode: '246810',
        mobileDeviceId: 'phone-01',
        mobileDeviceName: '青竹手机',
        requestApiKey: true,
      }),
    });
    expect(pair1Res.status).toBe(200);
    const pair1 = (await pair1Res.json()) as {
      ok: boolean;
      sessionToken: string;
      encryptedApiKeyEnvelope?: {
        saltHex: string;
        ivHex: string;
        ciphertextBase64: string;
        macHex: string;
      };
    };
    expect(pair1.ok).toBe(true);
    expect(pair1.encryptedApiKeyEnvelope).toBeDefined();
    expect(decryptApiKeyEnvelope(pair1.encryptedApiKeyEnvelope!, '246810')).toBe(
      'sk-desktop-secret-998877',
    );

    // Second transfer must NOT return encryptedApiKeyEnvelope
    const pair2Res = await fetch(`${hostUrl}${MOBILE_LAN_SYNC_ENDPOINTS.pair}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        pairingCode: '246810',
        mobileDeviceId: 'phone-01',
        mobileDeviceName: '青竹手机',
        requestApiKey: true,
      }),
    });
    expect(pair2Res.status).toBe(200);
    const pair2 = (await pair2Res.json()) as { encryptedApiKeyEnvelope?: unknown };
    expect(pair2.encryptedApiKeyEnvelope).toBeUndefined();

    // 5 failed attempts -> lockout
    svc.createPairingSession({ pairingCode: '135790', ttlMs: 60_000 });
    for (let i = 0; i < 4; i += 1) {
      const failRes = await fetch(`${hostUrl}${MOBILE_LAN_SYNC_ENDPOINTS.pair}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          pairingCode: '000000',
          mobileDeviceId: 'phone-02',
          mobileDeviceName: '攻击端',
        }),
      });
      expect(failRes.status).toBe(401);
    }
    const lockRes = await fetch(`${hostUrl}${MOBILE_LAN_SYNC_ENDPOINTS.pair}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        pairingCode: '000000',
        mobileDeviceId: 'phone-02',
        mobileDeviceName: '攻击端',
      }),
    });
    expect(lockRes.status).toBe(429);

    // Even valid code blocked after lock
    const blockedGoodRes = await fetch(`${hostUrl}${MOBILE_LAN_SYNC_ENDPOINTS.pair}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        pairingCode: '135790',
        mobileDeviceId: 'phone-02',
        mobileDeviceName: '青竹手机',
      }),
    });
    expect(blockedGoodRes.status).toBe(429);

    // Expiry check
    svc.createPairingSession({ pairingCode: '999888', ttlMs: 1_000 });
    clockMs += 5_000;
    const expiredRes = await fetch(`${hostUrl}${MOBILE_LAN_SYNC_ENDPOINTS.pair}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        pairingCode: '999888',
        mobileDeviceId: 'phone-01',
        mobileDeviceName: '青竹手机',
      }),
    });
    expect(expiredRes.status).toBe(410);
  });

  it('完成双向增量合并、软删除墓碑同步、dailyStats 排除、AI v2 user_locked 保护与日记镜像回调', async () => {
    const onJournalsChanged = vi.fn();
    let db = createEmptyDbSnapshot();
    const existingTask: Task = {
      id: 'task-1',
      title: '桌面旧标题',
      status: 'todo',
      scene: 'study',
      quadrant: 'q1',
      planDate: ANCHOR_DATE,
      dateMode: 'single',
      isDailyPlan: true,
      estimatedTime: 30,
      timeSpent: 0,
      createdAt: '2027-01-01T08:00:00.000+08:00',
      updatedAt: '2027-01-01T08:30:00.000+08:00',
      deletedAt: null,
    };
    const deletedTask: Task = {
      ...existingTask,
      id: 'task-del',
      title: '待删除任务',
      updatedAt: '2027-01-01T08:00:00.000+08:00',
    };
    db.tasks = [existingTask, deletedTask];
    db.journals[ANCHOR_DATE] = {
      date: ANCHOR_DATE,
      lifeLog: '旧日记内容',
      showInLibrary: true,
      updatedAt: '2027-01-01T08:00:00.000+08:00',
    };

    let aiV2: LanSyncAiV2Payload = {
      userProfileFields: [
        {
          fieldKey: 'chronotype_peak',
          category: '作息与精力',
          label: '专注时段',
          valueText: '上午 09:30–11:30（用户锁定）',
          authority: 'user_locked',
          confidence: 1,
          evidenceCount: 5,
          evidenceRefs: [],
          privacyLevel: 'standard',
          updatedBy: 'user',
          createdAt: '2027-01-01T08:00:00.000+08:00',
          updatedAt: '2027-01-01T08:00:00.000+08:00',
        },
      ],
      profileRevisionProposals: [],
      memoryItems: [],
      memoryProvenance: [],
      memoryAuditLog: [],
      agentPendingRuns: [],
    };

    const svc = createMobileLanSyncService({
      deviceId: 'desktop-test-02',
      deviceName: '测试桌面端',
      getSnapshot: () => db,
      applyMergedSnapshot: (next) => {
        db = { ...next, settings: next.settings ?? db.settings };
      },
      getAiV2Snapshot: () => aiV2,
      applyAiV2Snapshot: (next) => {
        aiV2 = next;
      },
      onJournalsChanged,
      now: () => ANCHOR_MS,
      nowIso: () => '2027-01-01T09:00:00.000+08:00',
    });
    activeServices.push(svc);
    const { hostUrl } = await svc.start();
    const session = svc.createPairingSession({ pairingCode: '112233' });
    const pairJson = (await (
      await fetch(`${hostUrl}${MOBILE_LAN_SYNC_ENDPOINTS.pair}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          pairingCode: session.pairingCode,
          mobileDeviceId: 'phone-sync-1',
          mobileDeviceName: '青竹手机',
        }),
      })
    ).json()) as { sessionToken: string };

    const deltaRes = await fetch(`${hostUrl}${MOBILE_LAN_SYNC_ENDPOINTS.delta}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${pairJson.sessionToken}`,
      },
      body: JSON.stringify({
        clientChanges: {
          collections: {
            tasks: [
              {
                ...existingTask,
                title: '手机新标题',
                updatedAt: '2027-01-01T09:10:00.000+08:00',
              },
              {
                ...deletedTask,
                deletedAt: '2027-01-01T09:12:00.000+08:00',
                updatedAt: '2027-01-01T09:12:00.000+08:00',
              },
            ],
            // 故意混入 dailyStats，服务端必须忽略
            dailyStats: [{ date: ANCHOR_DATE, totalFocusMinutes: 999 }],
          },
          journals: {
            [ANCHOR_DATE]: {
              date: ANCHOR_DATE,
              lifeLog: '来自手机的新日记',
              showInLibrary: true,
              updatedAt: '2027-01-01T09:15:00.000+08:00',
            },
          },
          aiV2: {
            userProfileFields: [
              {
                fieldKey: 'chronotype_peak',
                category: '作息与精力',
                label: '专注时段',
                valueText: '试图覆盖锁定字段的 AI 推断',
                authority: 'ai_inferred',
                confidence: 0.7,
                evidenceCount: 1,
                evidenceRefs: [],
                privacyLevel: 'standard',
                updatedBy: 'ai',
                createdAt: '2027-01-01T09:20:00.000+08:00',
                updatedAt: '2027-01-01T09:20:00.000+08:00',
              },
            ],
            memoryItems: [
              {
                id: 'mem-mobile-1',
                memoryType: 'semantic',
                domain: 'study',
                title: '来自手机的新记忆',
                content: '分布式系统优先复习共识协议',
                segmentedText: '分布式 共识',
                tags: ['期末'],
                validFrom: ANCHOR_DATE,
                validTo: null,
                createdAt: '2027-01-01T09:20:00.000+08:00',
                invalidAt: null,
                supersededBy: null,
                status: 'active',
                importance: 8,
                confidence: 0.9,
                evidenceCount: 3,
                lastAccessedAt: null,
                lastConfirmedAt: '2027-01-01T09:20:00.000+08:00',
                pinned: true,
                authority: 'user_explicit',
                privacyLevel: 'standard',
                deletedAt: null,
                provenance: [],
              },
            ],
          },
        },
      }),
    });

    expect(deltaRes.status).toBe(200);
    const deltaJson = (await deltaRes.json()) as {
      ok: boolean;
      appliedCount: number;
      serverChanges: { collections?: Record<string, unknown[]> };
    };
    expect(deltaJson.ok).toBe(true);
    expect(deltaJson.appliedCount).toBeGreaterThanOrEqual(4);
    expect(deltaJson.serverChanges.collections?.dailyStats).toBeUndefined();
    expect(db.tasks.find((t) => t.id === 'task-1')?.title).toBe('手机新标题');
    expect(db.tasks.find((t) => t.id === 'task-del')?.deletedAt).toBe(
      '2027-01-01T09:12:00.000+08:00',
    );
    expect(db.dailyStats?.[0]?.focusDuration).toBe(95);
    expect(onJournalsChanged).toHaveBeenCalledWith([ANCHOR_DATE]);
    expect(aiV2.userProfileFields?.[0]?.valueText).toBe('上午 09:30–11:30（用户锁定）');
    expect(aiV2.memoryItems?.some((m) => m.id === 'mem-mobile-1')).toBe(true);
  });

  it('完成 Notes SHA-256 增量同步并拒绝目录穿越路径', async () => {
    const serverNote = '# 桌面笔记\n\n来自桌面端的重点';
    const notesStore = createMemoryNotesStore(
      {
        '学业/桌面笔记.md': {
          content: serverNote,
          updatedAt: '2027-01-01T08:00:00.000+08:00',
        },
      },
      {
        '学业/桌面笔记.md': { tags: ['桌面'], starred: true },
      },
    );
    const svc = createMobileLanSyncService({
      deviceId: 'desktop-notes-01',
      deviceName: '测试桌面端',
      getSnapshot: () => createEmptyDbSnapshot(),
      applyMergedSnapshot: () => {},
      notesStore,
      now: () => ANCHOR_MS,
      nowIso: () => '2027-01-01T09:00:00.000+08:00',
    });
    activeServices.push(svc);
    const { hostUrl } = await svc.start();
    const session = svc.createPairingSession({ pairingCode: '556677' });
    const { sessionToken } = (await (
      await fetch(`${hostUrl}${MOBILE_LAN_SYNC_ENDPOINTS.pair}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          pairingCode: session.pairingCode,
          mobileDeviceId: 'phone-n1',
          mobileDeviceName: '青竹手机',
        }),
      })
    ).json()) as { sessionToken: string };

    // Path traversal rejected
    const badRes = await fetch(`${hostUrl}${MOBILE_LAN_SYNC_ENDPOINTS.notesSync}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${sessionToken}`,
      },
      body: JSON.stringify({
        clientManifest: [],
        pushFiles: [
          {
            path: '../evil.md',
            content: 'hack',
            sha256: sha256('hack'),
            updatedAt: '2027-01-01T09:00:00.000+08:00',
          },
        ],
      }),
    });
    expect(badRes.status).toBe(400);

    // Valid bidirectional SHA-256 diff
    const mobileNote = '# 手机随笔\n\n新年第一天计划';
    const syncRes = await fetch(`${hostUrl}${MOBILE_LAN_SYNC_ENDPOINTS.notesSync}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${sessionToken}`,
      },
      body: JSON.stringify({
        clientManifest: [],
        pushFiles: [
          {
            path: '随笔/手机随笔.md',
            content: mobileNote,
            sha256: sha256(mobileNote),
            updatedAt: '2027-01-01T09:30:00.000+08:00',
          },
        ],
        noteMeta: {
          '学业/桌面笔记.md': { tags: ['期末'] },
          '随笔/手机随笔.md': { tags: ['手机'], starred: false },
        },
      }),
    });
    expect(syncRes.status).toBe(200);
    const syncJson = (await syncRes.json()) as {
      ok: boolean;
      pullFiles: Array<{ path: string; content: string; sha256: string }>;
      mergedMeta: Record<string, LanSyncNoteMetaEntry>;
      notesSynced: number;
    };
    expect(syncJson.ok).toBe(true);
    expect(notesStore.files.get('随笔/手机随笔.md')?.content).toBe(mobileNote);
    expect(syncJson.pullFiles.some((f) => f.path === '学业/桌面笔记.md' && f.sha256 === sha256(serverNote))).toBe(true);
    expect(syncJson.mergedMeta['学业/桌面笔记.md']).toEqual({
      tags: ['桌面', '期末'],
      starred: true,
    });
  });

  it('并发 /pair 仅允许首个请求导出一次性密钥，并拒绝畸形/隐藏/大小写重复笔记路径及保护桌面 DeviceSettings', async () => {
    let db = createEmptyDbSnapshot();
    db.settings.general.exportPath = 'D:\\DesktopOnly\\Exports';
    db.settings.focus.sounds.volume = 73;
    db.settings.interface.showSplashScreen = false;
    db.settings.interface.closeAction = 'tray';
    db.settings.ai.baseUrl = 'https://desktop-endpoint.example/v1';
    db.settings.ai.model = 'gpt-desktop-pro';

    let aiV2: LanSyncAiV2Payload = {
      userProfileFields: [
        {
          fieldKey: 'work_style',
          category: '习惯',
          label: '工作方式',
          valueText: '用户手改版本',
          authority: 'user_edited',
          confidence: 1,
          evidenceCount: 2,
          evidenceRefs: [],
          privacyLevel: 'standard',
          updatedBy: 'user',
          createdAt: '2027-01-01T08:00:00.000+08:00',
          updatedAt: '2027-01-01T08:00:00.000+08:00',
        },
      ],
      profileRevisionProposals: [
        {
          id: 'prop-resolved-1',
          fieldKey: 'sleep_target',
          currentValue: null,
          proposedValue: '23:00',
          rationale: '已接受',
          evidenceRefs: [],
          confidence: 0.9,
          status: 'accepted',
          cooldownUntil: null,
          createdAt: '2027-01-01T07:00:00.000+08:00',
          resolvedAt: '2027-01-01T08:00:00.000+08:00',
        },
      ],
      memoryItems: [
        {
          id: 'mem-inv-1',
          memoryType: 'semantic',
          domain: 'study',
          title: '旧记忆',
          content: '有效',
          segmentedText: '有效',
          tags: [],
          validFrom: ANCHOR_DATE,
          validTo: null,
          createdAt: '2027-01-01T07:00:00.000+08:00',
          invalidAt: null,
          supersededBy: null,
          status: 'active',
          importance: 5,
          confidence: 0.8,
          evidenceCount: 1,
          lastAccessedAt: null,
          lastConfirmedAt: '2027-01-01T07:00:00.000+08:00',
          pinned: false,
          authority: 'ai_inferred',
          privacyLevel: 'standard',
          deletedAt: null,
          provenance: [],
        },
      ],
      memoryProvenance: [],
      memoryAuditLog: [],
      agentPendingRuns: [],
    };

    const notesStore = createMemoryNotesStore();
    const svc = createMobileLanSyncService({
      deviceId: 'desktop-race-01',
      deviceName: '并发测试桌面端',
      allowApiKeyTransfer: true,
      getApiKey: async () => {
        await new Promise((resolve) => setTimeout(resolve, 40));
        return 'sk-one-time-race-key';
      },
      getSnapshot: () => db,
      applyMergedSnapshot: async (next) => {
        await new Promise((resolve) => setTimeout(resolve, 15));
        db = { ...next, settings: next.settings ?? db.settings };
      },
      getAiV2Snapshot: () => aiV2,
      applyAiV2Snapshot: (next) => {
        aiV2 = next;
      },
      notesStore,
      onJournalsChanged: () => {
        throw new Error('mirror failed non-fatally');
      },
      now: () => ANCHOR_MS,
      nowIso: () => '2027-01-01T10:00:00.000+08:00',
    });
    activeServices.push(svc);
    const { hostUrl } = await svc.start();
    const session = svc.createPairingSession({ pairingCode: '778899' });

    const [p1, p2] = await Promise.all([
      fetch(`${hostUrl}${MOBILE_LAN_SYNC_ENDPOINTS.pair}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          pairingCode: session.pairingCode,
          mobileDeviceId: 'phone-a',
          mobileDeviceName: '手机A',
          requestApiKey: true,
        }),
      }).then((r) => r.json() as Promise<{ sessionToken: string; encryptedApiKeyEnvelope?: unknown }>),
      fetch(`${hostUrl}${MOBILE_LAN_SYNC_ENDPOINTS.pair}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          pairingCode: session.pairingCode,
          mobileDeviceId: 'phone-b',
          mobileDeviceName: '手机B',
          requestApiKey: true,
        }),
      }).then((r) => r.json() as Promise<{ sessionToken: string; encryptedApiKeyEnvelope?: unknown }>),
    ]);
    const keyTransferCount = [p1, p2].filter((p) => Boolean(p.encryptedApiKeyEnvelope)).length;
    expect(keyTransferCount).toBe(1);

    // 并发 /delta 互斥执行且不丢任务，同时保护桌面 DeviceSettings 与 user_edited / resolved proposal
    const [d1, d2] = await Promise.all([
      fetch(`${hostUrl}${MOBILE_LAN_SYNC_ENDPOINTS.delta}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${p1.sessionToken}` },
        body: JSON.stringify({
          clientChanges: {
            collections: {
              tasks: [
                {
                  id: 'concurrent-task-1',
                  title: '并发任务一',
                  status: 'todo',
                  dateMode: 'single',
                  planDate: ANCHOR_DATE,
                  isDailyPlan: true,
                  timeSpent: 0,
                  createdAt: '2027-01-01T10:00:00.000+08:00',
                  updatedAt: '2027-01-01T10:00:00.000+08:00',
                  deletedAt: null,
                },
              ],
            },
            journals: {
              [ANCHOR_DATE]: {
                date: ANCHOR_DATE,
                lifeLog: '触发非致命镜像回调异常的日记',
                showInLibrary: true,
                updatedAt: '2027-01-01T10:00:00.000+08:00',
              },
            },
            settings: {
              general: { username: '新用户名', exportPath: '/evil/mobile/path' },
              focus: { sounds: { volume: 1 } },
              interface: { showSplashScreen: true, closeAction: 'quit', themeAccent: 'sky' },
              ai: { baseUrl: 'https://mobile.override/v1', model: 'mobile-model', replyLength: 'concise' },
            },
          },
        }),
      }),
      fetch(`${hostUrl}${MOBILE_LAN_SYNC_ENDPOINTS.delta}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${p2.sessionToken}` },
        body: JSON.stringify({
          clientChanges: {
            collections: {
              tasks: [
                {
                  id: 'concurrent-task-2',
                  title: '并发任务二',
                  status: 'todo',
                  dateMode: 'single',
                  planDate: ANCHOR_DATE,
                  isDailyPlan: true,
                  timeSpent: 0,
                  createdAt: '2027-01-01T10:01:00.000+08:00',
                  updatedAt: '2027-01-01T10:01:00.000+08:00',
                  deletedAt: null,
                },
              ],
            },
            aiV2: {
              userProfileFields: [
                {
                  fieldKey: 'work_style',
                  category: '习惯',
                  label: '工作方式',
                  valueText: 'AI 推断覆盖',
                  authority: 'ai_inferred',
                  confidence: 0.6,
                  evidenceCount: 1,
                  evidenceRefs: [],
                  privacyLevel: 'standard',
                  updatedBy: 'ai',
                  createdAt: '2027-01-01T10:05:00.000+08:00',
                  updatedAt: '2027-01-01T10:05:00.000+08:00',
                },
              ],
              profileRevisionProposals: [
                {
                  id: 'prop-resolved-1',
                  fieldKey: 'sleep_target',
                  currentValue: null,
                  proposedValue: '23:00',
                  rationale: '陈旧 pending',
                  evidenceRefs: [],
                  confidence: 0.9,
                  status: 'pending',
                  cooldownUntil: null,
                  createdAt: '2027-01-01T11:00:00.000+08:00',
                  resolvedAt: null,
                },
              ],
              memoryItems: [
                {
                  ...aiV2.memoryItems![0],
                  status: 'invalidated',
                  invalidAt: '2027-01-01T10:02:00.000+08:00',
                },
              ],
            },
          },
        }),
      }),
    ]);

    expect(d1.status).toBe(200);
    expect(d2.status).toBe(200);
    expect(db.tasks.map((t) => t.id).sort()).toEqual(['concurrent-task-1', 'concurrent-task-2']);
    expect(db.settings.general.username).toBe('新用户名');
    expect(db.settings.general.exportPath).toBe('D:\\DesktopOnly\\Exports');
    expect(db.settings.focus.sounds.volume).toBe(73);
    expect(db.settings.interface.showSplashScreen).toBe(false);
    expect(db.settings.interface.closeAction).toBe('tray');
    expect(db.settings.interface.themeAccent).toBe('sky');
    expect(db.settings.ai.baseUrl).toBe('https://desktop-endpoint.example/v1');
    expect(db.settings.ai.model).toBe('gpt-desktop-pro');
    expect(db.settings.ai.replyLength).toBe('concise');
    expect(aiV2.userProfileFields?.[0]?.valueText).toBe('用户手改版本');
    expect(aiV2.profileRevisionProposals?.[0]?.status).toBe('accepted');
    expect(aiV2.memoryItems?.[0]?.invalidAt).toBe('2027-01-01T10:02:00.000+08:00');

    // 隐藏目录 .LifeManager、原型键、畸形 noteMeta、大小写重复路径均返回 HTTP 400
    const badHiddenRes = await fetch(`${hostUrl}${MOBILE_LAN_SYNC_ENDPOINTS.notesSync}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${p1.sessionToken}` },
      body: JSON.stringify({
        clientManifest: [],
        pushFiles: [
          { path: '.LifeManager/note-meta.json', content: '{}', sha256: sha256('{}'), updatedAt: '2027-01-01T10:00:00.000+08:00' },
        ],
      }),
    });
    expect(badHiddenRes.status).toBe(400);

    const badDupRes = await fetch(`${hostUrl}${MOBILE_LAN_SYNC_ENDPOINTS.notesSync}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${p1.sessionToken}` },
      body: JSON.stringify({
        clientManifest: [],
        pushFiles: [
          { path: 'Study/Note.md', content: 'a', sha256: sha256('a'), updatedAt: '2027-01-01T10:00:00.000+08:00' },
          { path: 'study/note.md', content: 'b', sha256: sha256('b'), updatedAt: '2027-01-01T10:00:00.000+08:00' },
        ],
      }),
    });
    expect(badDupRes.status).toBe(400);

    const badMetaRes = await fetch(`${hostUrl}${MOBILE_LAN_SYNC_ENDPOINTS.notesSync}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${p1.sessionToken}` },
      body: JSON.stringify({
        clientManifest: [],
        pushFiles: [],
        noteMeta: { 'normal.md': null },
      }),
    });
    expect(badMetaRes.status).toBe(400);

    const badProtoRes = await fetch(`${hostUrl}${MOBILE_LAN_SYNC_ENDPOINTS.notesSync}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${p1.sessionToken}` },
      body: '{"clientManifest":[],"pushFiles":[],"noteMeta":{"__proto__":{"tags":["x"]}}}',
    });
    expect(badProtoRes.status).toBe(400);
  });

  it('R2-Y01/R2-Y04: 服务重启后仍下发桌面安全 UserSettings，且未推送的偏移时钟笔记仍会被拉取', async () => {
    const db = createEmptyDbSnapshot();
    db.settings.general.signature = '桌面重启后保留签名';
    const notesStore = createMemoryNotesStore({
      '学业/时钟偏移.md': {
        content: '# 桌面最新修订',
        updatedAt: '2027-01-01T08:00:00.000+08:00',
      },
    });
    const svc = createMobileLanSyncService({
      deviceId: 'desktop-r2-01',
      deviceName: '桌面回归主机',
      getSnapshot: () => db,
      applyMergedSnapshot: () => {},
      notesStore,
      now: () => ANCHOR_MS,
      nowIso: () => '2027-01-01T12:00:00.000+08:00',
    });
    activeServices.push(svc);
    const { hostUrl } = await svc.start();
    const session = svc.createPairingSession({ pairingCode: '314159' });
    const { sessionToken } = (await (
      await fetch(`${hostUrl}${MOBILE_LAN_SYNC_ENDPOINTS.pair}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          pairingCode: session.pairingCode,
          mobileDeviceId: 'phone-r2',
          mobileDeviceName: '青竹手机',
        }),
      })
    ).json()) as { sessionToken: string };

    // 即使携带更晚的 sinceCursor，桌面重启后的安全 UserSettings 也必须下发
    const deltaRes = await fetch(`${hostUrl}${MOBILE_LAN_SYNC_ENDPOINTS.delta}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${sessionToken}` },
      body: JSON.stringify({
        sinceCursor: '2027-01-01T15:00:00.000+08:00',
        clientChanges: {},
      }),
    });
    expect(deltaRes.status).toBe(200);
    const deltaJson = (await deltaRes.json()) as {
      serverChanges: { settings?: { general?: { signature?: string } } };
    };
    expect(deltaJson.serverChanges.settings?.general?.signature).toBe('桌面重启后保留签名');

    // 客户端未 push 该文件且清单时间更晚，服务端仍应拉取摘要不同的桌面端文件
    const notesRes = await fetch(`${hostUrl}${MOBILE_LAN_SYNC_ENDPOINTS.notesSync}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${sessionToken}` },
      body: JSON.stringify({
        clientManifest: [
          {
            path: '学业/时钟偏移.md',
            sha256: sha256('# 手机旧版本'),
            updatedAt: '2027-01-01T16:00:00.000+08:00',
          },
        ],
        pushFiles: [],
      }),
    });
    expect(notesRes.status).toBe(200);
    const notesJson = (await notesRes.json()) as {
      pullFiles: Array<{ path: string; content: string }>;
    };
    expect(notesJson.pullFiles).toEqual([
      expect.objectContaining({
        path: '学业/时钟偏移.md',
        content: '# 桌面最新修订',
      }),
    ]);

    // 若客户端主动 push 了同一路径且时间更晚，则不应被桌面旧版覆盖拉回
    const notesPushRes = await fetch(`${hostUrl}${MOBILE_LAN_SYNC_ENDPOINTS.notesSync}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${sessionToken}` },
      body: JSON.stringify({
        clientManifest: [
          {
            path: '学业/时钟偏移.md',
            sha256: sha256('# 手机旧版本'),
            updatedAt: '2027-01-01T16:00:00.000+08:00',
          },
        ],
        pushFiles: [
          {
            path: '学业/时钟偏移.md',
            content: '# 手机最新推送',
            sha256: sha256('# 手机最新推送'),
            updatedAt: '2027-01-01T16:00:00.000+08:00',
          },
        ],
      }),
    });
    expect(notesPushRes.status).toBe(200);
    expect(notesStore.files.get('学业/时钟偏移.md')?.content).toBe('# 手机最新推送');
  });

  it('R2-Y07: detectPrimaryLanIpv4 跳过 APIPA/Fake-IP 并优先选择物理网卡 RFC1918 地址', () => {
    const fakeEntry = (address: string) => ({
      address,
      netmask: '255.255.255.0',
      family: 'IPv4' as const,
      mac: '00:00:00:00:00:00',
      internal: false,
      cidr: `${address}/24`,
    });
    const spy = vi.spyOn(os, 'networkInterfaces').mockReturnValue({
      Loopback: [{ ...fakeEntry('127.0.0.1'), internal: true }],
      Meta: [fakeEntry('198.18.0.1')],
      'vEthernet (WSL)': [fakeEntry('172.24.16.1')],
      Tailscale: [fakeEntry('100.64.0.9')],
      APIPA: [fakeEntry('169.254.12.34')],
      'VMware Network Adapter VMnet8': [fakeEntry('192.168.152.1')],
      'WLAN': [fakeEntry('10.20.30.40')],
    });
    try {
      expect(detectPrimaryLanIpv4()).toBe('10.20.30.40');
      spy.mockReturnValue({
        'Clash Meta': [fakeEntry('198.18.0.1')],
        'Ethernet 172': [fakeEntry('172.16.5.2')],
        'Wi-Fi': [fakeEntry('192.168.31.18')],
      });
      expect(detectPrimaryLanIpv4()).toBe('192.168.31.18');
      spy.mockReturnValue({
        APIPA: [fakeEntry('169.254.1.2')],
        tun0: [fakeEntry('198.19.0.1')],
      });
      expect(detectPrimaryLanIpv4()).toBe('127.0.0.1');
    } finally {
      spy.mockRestore();
    }
  });

  it('R2-Y09: 读取请求体超时返回规范 HTTP 408 REQUEST_TIMEOUT 并带 Connection: close', async () => {
    const svc = createMobileLanSyncService({
      deviceId: 'desktop-timeout-01',
      deviceName: '超时测试主机',
      getSnapshot: () => createEmptyDbSnapshot(),
      applyMergedSnapshot: () => {},
      bodyReadTimeoutMs: 120,
      now: () => ANCHOR_MS,
      nowIso: () => '2027-01-01T12:00:00.000+08:00',
    });
    activeServices.push(svc);
    const { host, port } = await svc.start();

    const result = await new Promise<{
      statusCode: number | undefined;
      connectionHeader: string | undefined;
      body: string;
    }>((resolve, reject) => {
      const req = http.request(
        {
          host,
          port,
          method: 'POST',
          path: MOBILE_LAN_SYNC_ENDPOINTS.pair,
          headers: {
            'Content-Type': 'application/json',
            'Content-Length': '128',
          },
        },
        (res) => {
          const chunks: Buffer[] = [];
          res.on('data', (chunk: Buffer) => chunks.push(chunk));
          res.on('end', () => {
            resolve({
              statusCode: res.statusCode,
              connectionHeader: res.headers.connection,
              body: Buffer.concat(chunks).toString('utf8'),
            });
          });
        },
      );
      req.on('error', reject);
      req.write('{"pairingCode":"');
    });

    expect(result.statusCode).toBe(408);
    expect(result.connectionHeader?.toLowerCase()).toBe('close');
    expect(JSON.parse(result.body)).toMatchObject({
      ok: false,
      error: 'REQUEST_TIMEOUT',
    });
  });

  it('R3-Y02/R3-Y03/R3-Y04/R3-S04/R3-S05: 覆盖模板浅合并、笔记删除编辑优先/标签删除/serverPaths、AI v2 单调性', async () => {
    let db = createEmptyDbSnapshot();
    db.settings.dailySummary.journalTemplates = {
      version: 2,
      customTemplates: [
        {
          id: 'tpl-desk-1',
          name: '桌面模板',
          content: '## 复盘\n',
          isPreset: false,
          updatedAt: '2027-01-01T08:00:00.000+08:00',
        },
      ],
      defaultTemplateId: 'tpl-desk-1',
      autoApplyOnNewDay: true,
    };

    const sameTs = '2027-01-01T10:00:00.000+08:00';
    let aiV2: LanSyncAiV2Payload = {
      userProfileFields: [],
      profileRevisionProposals: [],
      memoryItems: [
        {
          id: 'mem-inv',
          memoryType: 'semantic',
          domain: 'study',
          title: 'inv',
          content: 'inv',
          segmentedText: 'inv',
          tags: [],
          validFrom: ANCHOR_DATE,
          validTo: null,
          createdAt: sameTs,
          invalidAt: null,
          supersededBy: null,
          status: 'active',
          importance: 5,
          confidence: 0.8,
          evidenceCount: 1,
          lastAccessedAt: null,
          lastConfirmedAt: sameTs,
          pinned: false,
          authority: 'ai_inferred',
          privacyLevel: 'standard',
          deletedAt: null,
          provenance: [],
        },
      ],
      memoryProvenance: [],
      memoryAuditLog: [],
      agentPendingRuns: [
        {
          runId: 'run-done',
          sessionId: 's1',
          assistantMessageId: 'm1',
          stateJson: '{}',
          expectedVersions: [],
          idempotencyKey: null,
          status: 'rejected',
          expiresAt: sameTs,
          createdAt: sameTs,
          updatedAt: sameTs,
        },
      ],
    };

    const notesStore = createMemoryNotesStore(
      {
        'b-keep.md': { content: '# 桌面已改', updatedAt: '2027-01-01T10:00:00.000+08:00' },
        'a-delete.md': { content: '# 待删', updatedAt: '2027-01-01T08:00:00.000+08:00' },
      },
      {
        'b-keep.md': { tags: ['保留', '待移除'], starred: true },
        'a-delete.md': { tags: ['旧'], starred: true },
      },
    );

    const svc = createMobileLanSyncService({
      deviceId: 'desktop-r3-parity',
      deviceName: 'R3 测试主机',
      getSnapshot: () => db,
      applyMergedSnapshot: (next) => {
        db = { ...next, settings: next.settings ?? db.settings };
      },
      getAiV2Snapshot: () => aiV2,
      applyAiV2Snapshot: (next) => {
        aiV2 = next;
      },
      notesStore,
      now: () => ANCHOR_MS,
      nowIso: () => '2027-01-01T12:00:00.000+08:00',
    });
    activeServices.push(svc);
    const { hostUrl } = await svc.start();
    const session = svc.createPairingSession({ pairingCode: '223344' });
    const { sessionToken } = (await (
      await fetch(`${hostUrl}${MOBILE_LAN_SYNC_ENDPOINTS.pair}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          pairingCode: session.pairingCode,
          mobileDeviceId: 'phone-r3',
          mobileDeviceName: '青竹手机',
        }),
      })
    ).json()) as { sessionToken: string };

    // 畸形 aiV2 返回 400 INVALID_AI_V2_PAYLOAD 而非 500
    const badAiRes = await fetch(`${hostUrl}${MOBILE_LAN_SYNC_ENDPOINTS.delta}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${sessionToken}` },
      body: JSON.stringify({ clientChanges: { aiV2: { memoryItems: 'not-an-array' } } }),
    });
    expect(badAiRes.status).toBe(400);
    expect(await badAiRes.json()).toMatchObject({ error: 'INVALID_AI_V2_PAYLOAD' });

    const deltaRes = await fetch(`${hostUrl}${MOBILE_LAN_SYNC_ENDPOINTS.delta}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${sessionToken}` },
      body: JSON.stringify({
        clientChanges: {
          settings: {
            dailySummary: { journalTemplates: { autoApplyOnNewDay: false } },
          },
          aiV2: {
            memoryItems: [
              {
                ...aiV2.memoryItems![0],
                status: 'invalidated',
                invalidAt: sameTs,
              },
            ],
            agentPendingRuns: [
              {
                ...aiV2.agentPendingRuns![0],
                status: 'awaiting_approval',
                updatedAt: '2027-01-01T11:00:00.000+08:00',
              },
            ],
          },
        },
      }),
    });
    expect(deltaRes.status).toBe(200);
    expect(db.settings.dailySummary.journalTemplates?.autoApplyOnNewDay).toBe(false);
    expect(db.settings.dailySummary.journalTemplates?.customTemplates.map((t) => t.id)).toEqual(['tpl-desk-1']);
    expect(aiV2.memoryItems?.[0]?.status).toBe('invalidated');
    expect(aiV2.agentPendingRuns?.[0]?.status).toBe('rejected');

    // deletedFiles / noteMetaRemovedTags 校验拦截
    for (const badBody of [
      JSON.stringify({ clientManifest: [], pushFiles: [], deletedFiles: 'bad' }),
      JSON.stringify({ clientManifest: [], pushFiles: [], deletedFiles: [{ path: '../evil.md' }] }),
      JSON.stringify({
        clientManifest: [],
        pushFiles: [],
        deletedFiles: [{ path: 'A.md' }, { path: 'a.md' }],
      }),
      '{"clientManifest":[],"pushFiles":[],"noteMetaRemovedTags":{"__proto__":["x"]}}',
      JSON.stringify({
        clientManifest: [],
        pushFiles: [],
        noteMetaRemovedTags: { 'a.md': ['ok', 123] },
      }),
    ]) {
      const badRes = await fetch(`${hostUrl}${MOBILE_LAN_SYNC_ENDPOINTS.notesSync}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${sessionToken}` },
        body: badBody,
      });
      expect(badRes.status).toBe(400);
    }

    // 正常编辑优先于删除 + 标签移除 + serverPaths 返回
    const notesRes = await fetch(`${hostUrl}${MOBILE_LAN_SYNC_ENDPOINTS.notesSync}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${sessionToken}` },
      body: JSON.stringify({
        clientManifest: [],
        pushFiles: [],
        deletedFiles: [
          { path: 'a-delete.md', prevSha256: sha256('# 待删') },
          { path: 'b-keep.md', prevSha256: sha256('# 桌面旧版') },
        ],
        noteMeta: { 'b-keep.md': { tags: ['新增'], starred: false } },
        noteMetaRemovedTags: { 'b-keep.md': ['待移除'] },
      }),
    });
    expect(notesRes.status).toBe(200);
    const notesJson = (await notesRes.json()) as {
      serverPaths: string[];
      mergedMeta: Record<string, LanSyncNoteMetaEntry>;
    };
    expect(notesStore.files.has('a-delete.md')).toBe(false);
    expect(notesStore.files.has('b-keep.md')).toBe(true);
    expect(notesJson.serverPaths).toEqual(['b-keep.md']);
    expect(notesJson.mergedMeta['a-delete.md']).toBeUndefined();
    expect(notesJson.mergedMeta['b-keep.md']).toEqual({
      tags: ['保留', '新增'],
      starred: false,
    });
  });

  it('R3-Y08/R3-Y09/R3-Y10: 会话 TTL 滑动续期/上限 32/同设备替换/异步签发前二次校验、413 close 断连、扩展虚拟网卡过滤', async () => {
    let clockMs = ANCHOR_MS;
    let svcRef: MobileLanSyncService | null = null;
    let releaseGetApiKey: (() => void) | null = null;

    const svc = createMobileLanSyncService({
      deviceId: 'desktop-r3-sec',
      deviceName: 'R3 安全主机',
      allowApiKeyTransfer: true,
      sessionTtlMs: 1_000,
      getApiKey: async () => {
        await new Promise<void>((resolve) => {
          releaseGetApiKey = resolve;
        });
        return 'sk-in-flight';
      },
      getSnapshot: () => createEmptyDbSnapshot(),
      applyMergedSnapshot: () => {},
      now: () => clockMs,
      nowIso: () => new Date(clockMs).toISOString(),
    });
    svcRef = svc;
    activeServices.push(svc);
    const { host, port, hostUrl } = await svc.start();

    // 1. 同设备重新配对替换旧 token
    svc.createPairingSession({ pairingCode: '445566', allowApiKeyTransfer: false });
    const pairTok = async (deviceId: string) =>
      ((await (
        await fetch(`${hostUrl}${MOBILE_LAN_SYNC_ENDPOINTS.pair}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            pairingCode: '445566',
            mobileDeviceId: deviceId,
            mobileDeviceName: deviceId,
          }),
        })
      ).json()) as { sessionToken: string }).sessionToken;

    const tok1 = await pairTok('same-dev');
    const tok2 = await pairTok('same-dev');
    const rOld = await fetch(`${hostUrl}${MOBILE_LAN_SYNC_ENDPOINTS.delta}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tok1}` },
      body: JSON.stringify({ clientChanges: {} }),
    });
    expect(rOld.status).toBe(401);

    // 2. 滑动续期与 TTL 过期
    clockMs += 800;
    expect(
      (
        await fetch(`${hostUrl}${MOBILE_LAN_SYNC_ENDPOINTS.delta}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tok2}` },
          body: JSON.stringify({ clientChanges: {} }),
        })
      ).status,
    ).toBe(200);
    clockMs += 800;
    expect(
      (
        await fetch(`${hostUrl}${MOBILE_LAN_SYNC_ENDPOINTS.delta}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tok2}` },
          body: JSON.stringify({ clientChanges: {} }),
        })
      ).status,
    ).toBe(200);
    clockMs += 1_500;
    expect(
      (
        await fetch(`${hostUrl}${MOBILE_LAN_SYNC_ENDPOINTS.delta}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tok2}` },
          body: JSON.stringify({ clientChanges: {} }),
        })
      ).status,
    ).toBe(401);

    // 3. 最大上限 32 个活跃会话（淘汰最久未用）
    const tokens: string[] = [];
    for (let i = 0; i < 33; i += 1) {
      clockMs += 1;
      tokens.push(await pairTok(`dev-${i}`));
    }
    expect(
      (
        await fetch(`${hostUrl}${MOBILE_LAN_SYNC_ENDPOINTS.delta}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tokens[0]}` },
          body: JSON.stringify({ clientChanges: {} }),
        })
      ).status,
    ).toBe(401);
    expect(
      (
        await fetch(`${hostUrl}${MOBILE_LAN_SYNC_ENDPOINTS.delta}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tokens[32]}` },
          body: JSON.stringify({ clientChanges: {} }),
        })
      ).status,
    ).toBe(200);

    // 4. getApiKey 等待期间配对会话被轮换，不得签发 bearer token
    svc.createPairingSession({ pairingCode: '776655', allowApiKeyTransfer: true });
    const inFlightPairPromise = fetch(`${hostUrl}${MOBILE_LAN_SYNC_ENDPOINTS.pair}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        pairingCode: '776655',
        mobileDeviceId: 'dev-race',
        mobileDeviceName: 'dev-race',
        requestApiKey: true,
      }),
    });
    await new Promise((r) => setTimeout(r, 20));
    svcRef?.createPairingSession({ pairingCode: '998877', allowApiKeyTransfer: false });
    (releaseGetApiKey as (() => void) | null)?.();
    const inFlightRes = await inFlightPairPromise;
    expect(inFlightRes.status).toBe(410);

    // 5. 413 PAYLOAD_TOO_LARGE 带 Connection: close 并安全释放连接
    const bigRaw = await new Promise<string>((resolve, reject) => {
      const sock = net.connect(port, host, () => {
        const total = 8 * 1024 * 1024 + 32;
        sock.write(
          `POST ${MOBILE_LAN_SYNC_ENDPOINTS.pair} HTTP/1.1\r\n`
          + `Host: ${host}:${port}\r\n`
          + 'Content-Type: application/json\r\n'
          + `Content-Length: ${total}\r\n\r\n`,
        );
        const chunk = Buffer.alloc(1024 * 1024, 0x61);
        for (let i = 0; i < 8; i += 1) {
          sock.write(chunk);
        }
        sock.write(Buffer.alloc(32, 0x61));
      });
      const chunks: Buffer[] = [];
      const timer = setTimeout(() => {
        sock.destroy();
        reject(new Error('413 check timed out'));
      }, 5_000);
      sock.on('data', (d) => chunks.push(d));
      sock.on('error', () => {
        // 服务端发送 413 后主动销毁连接时客户端可能收到 ECONNRESET
      });
      sock.once('close', () => {
        clearTimeout(timer);
        resolve(Buffer.concat(chunks).toString('utf8'));
      });
    });
    expect(bigRaw).toMatch(/^HTTP\/1\.1 413 /);
    expect(bigRaw.toLowerCase()).toContain('connection: close');
    expect(bigRaw).toContain('PAYLOAD_TOO_LARGE');

    // 5b. R3-Y09: 客户端传输半包后突然断开（REQUEST_ABORTED）不得让服务异常崩溃
    await new Promise<void>((resolve) => {
      const sock = net.connect(port, host, () => {
        sock.write(
          `POST ${MOBILE_LAN_SYNC_ENDPOINTS.pair} HTTP/1.1\r\n`
          + `Host: ${host}:${port}\r\n`
          + 'Content-Type: application/json\r\n'
          + 'Content-Length: 200\r\n\r\n'
          + '{"pairingCode":"',
        );
        setTimeout(() => {
          sock.destroy();
          resolve();
        }, 20);
      });
      sock.on('error', () => resolve());
    });
    await new Promise((r) => setTimeout(r, 30));
    expect((await fetch(`${hostUrl}${MOBILE_LAN_SYNC_ENDPOINTS.health}`)).status).toBe(200);

    // 6. R3-Y10: 扩展虚拟网卡过滤
    const fakeEntry = (address: string) => ({
      address,
      netmask: '255.255.255.0',
      family: 'IPv4' as const,
      mac: '00:00:00:00:00:00',
      internal: false,
      cidr: `${address}/24`,
    });
    const spy = vi.spyOn(os, 'networkInterfaces').mockReturnValue({
      podman0: [fakeEntry('192.168.10.2')],
      virbr0: [fakeEntry('192.168.122.1')],
      veth12ab: [fakeEntry('192.168.11.2')],
      'br-deadbeef': [fakeEntry('192.168.12.2')],
      bridge0: [fakeEntry('192.168.13.2')],
      vmenet0: [fakeEntry('192.168.14.2')],
      feth0: [fakeEntry('192.168.15.2')],
      cni0: [fakeEntry('192.168.16.2')],
      'flannel.1': [fakeEntry('192.168.17.2')],
      lxcbr0: [fakeEntry('192.168.18.2')],
      lxdbr0: [fakeEntry('192.168.19.2')],
      wg0: [fakeEntry('192.168.20.2')],
      wintun: [fakeEntry('192.168.21.2')],
      'sing-box': [fakeEntry('192.168.22.2')],
      v2ray: [fakeEntry('192.168.23.2')],
      CloudflareWARP: [fakeEntry('192.168.24.2')],
      'Parallels Shared #0': [fakeEntry('192.168.25.2')],
      orbstack0: [fakeEntry('192.168.26.2')],
      en0: [fakeEntry('10.0.0.8')],
    });
    try {
      expect(detectPrimaryLanIpv4()).toBe('10.0.0.8');
    } finally {
      spy.mockRestore();
    }
  });

  it('R4-Y02/R4-Y04/R4-Y05/R4-Y09/R4-Y10/R4-Y11: prevSha256 放行时钟偏慢推送、NFC 路径规范化、深度载荷校验、undoneAt/clearedAt、游标边界 >=0、提议决胜与锁内会话二次核验', async () => {
    // R4-Y04: NFC 规范化
    const nfd = 'Cafe\u0301/笔记.md';
    expect(normalizeLanNotePosixPath(nfd)).toBe(nfd.normalize('NFC'));

    let db = createEmptyDbSnapshot();
    const tieTs = '2027-01-01T12:00:00.000+08:00';
    db.tasks = [
      {
        id: 'cursor-edge-task',
        title: '同毫秒游标边界任务',
        status: 'todo',
        scene: 'study',
        quadrant: 'q1',
        planDate: ANCHOR_DATE,
        dateMode: 'single',
        isDailyPlan: true,
        estimatedTime: 15,
        timeSpent: 0,
        createdAt: tieTs,
        updatedAt: tieTs,
        deletedAt: null,
      },
    ];
    db.aiActionExecutions = [
      {
        id: 'exec-r4-1',
        proposalId: 'ap-1',
        commandName: 'task.create',
        executor: 'user-confirmed',
        resultSummary: '已创建',
        undoAvailable: true,
        executedAt: '2027-01-01T09:00:00.000+08:00',
      },
    ];

    let aiV2: LanSyncAiV2Payload = {
      userProfileFields: [],
      profileRevisionProposals: [
        {
          id: 'prop-r4-tie',
          fieldKey: 'sleep_target',
          currentValue: null,
          proposedValue: '23:00',
          rationale: 'r',
          evidenceRefs: [],
          confidence: 0.8,
          status: 'pending',
          cooldownUntil: null,
          createdAt: tieTs,
          resolvedAt: null,
        },
      ],
      memoryItems: [],
      memoryProvenance: [],
      memoryAuditLog: [],
      agentPendingRuns: [],
    };

    const notesStore = createMemoryNotesStore({
      'clock-skew.md': {
        content: '# 桌面基线内容',
        updatedAt: '2027-01-01T18:00:00.000+08:00',
      },
    });

    let blockInLock: (() => void) | null = null;
    let firstDeltaEntered = false;
    const svc = createMobileLanSyncService({
      deviceId: 'desktop-r4',
      deviceName: 'R4 主机',
      getSnapshot: () => db,
      applyMergedSnapshot: async (next) => {
        if (!firstDeltaEntered && blockInLock) {
          firstDeltaEntered = true;
          await new Promise<void>((resolve) => {
            blockInLock = resolve;
          });
        }
        db = { ...next, settings: next.settings ?? db.settings };
      },
      getAiV2Snapshot: () => aiV2,
      applyAiV2Snapshot: (next) => {
        aiV2 = next;
      },
      notesStore,
      now: () => ANCHOR_MS,
      nowIso: () => tieTs,
    });
    activeServices.push(svc);
    const { hostUrl } = await svc.start();
    const session = svc.createPairingSession({ pairingCode: '667788' });
    const pairJson = (await (
      await fetch(`${hostUrl}${MOBILE_LAN_SYNC_ENDPOINTS.pair}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          pairingCode: session.pairingCode,
          mobileDeviceId: 'phone-r4',
          mobileDeviceName: '青竹手机',
        }),
      })
    ).json()) as { sessionToken: string };
    const authHeaders = {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${pairJson.sessionToken}`,
    };

    // R4-Y05: 6 张 AI v2 数组元素缺关键字段必须返回 400 INVALID_AI_V2_PAYLOAD
    const badAiPayloads = [
      { userProfileFields: [{}] },
      { profileRevisionProposals: [{ id: '' }] },
      { memoryItems: [null] },
      { memoryProvenance: [{ memoryId: 'm1', sourceType: 'j', sourceId: 's1' }] },
      { memoryAuditLog: [{ targetTable: 't', targetId: '1', action: 'a' }] },
      { agentPendingRuns: [{ runId: '   ' }] },
    ];
    for (const badAi of badAiPayloads) {
      const res = await fetch(`${hostUrl}${MOBILE_LAN_SYNC_ENDPOINTS.delta}`, {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({ clientChanges: { aiV2: badAi } }),
      });
      expect(res.status).toBe(400);
      expect(await res.json()).toMatchObject({ error: 'INVALID_AI_V2_PAYLOAD' });
    }

    // R4-Y05: 非对象 waterRecords[].intakes 返回 400
    const badWaterRes = await fetch(`${hostUrl}${MOBILE_LAN_SYNC_ENDPOINTS.delta}`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({
        clientChanges: {
          collections: {
            waterRecords: [
              { date: ANCHOR_DATE, intakes: [null] },
            ],
          },
        },
      }),
    });
    expect(badWaterRes.status).toBe(400);

    // R4-Y05 + R4-Y09 + R4-Y10: 脏嵌套 settings 安全忽略、undoneAt 生效、同毫秒游标 >=0 返回记录、同时间戳已决议提议胜出
    const deltaRes = await fetch(`${hostUrl}${MOBILE_LAN_SYNC_ENDPOINTS.delta}`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({
        sinceCursor: tieTs,
        clientChanges: {
          collections: {
            aiActionExecutions: [
              {
                ...db.aiActionExecutions[0],
                executedAt: '2027-01-01T09:00:00.000+08:00',
                undoneAt: '2027-01-01T11:00:00.000+08:00',
              },
            ],
          },
          settings: {
            general: { username: 'R4用户', greetings: null },
            focus: { pomodoro: 'bad', display: [] },
            notifications: { dailySummary: 1, focusReminder: null },
            dailySummary: { sections: null, journalTemplates: 'bad' },
          },
          aiV2: {
            profileRevisionProposals: [
              {
                ...aiV2.profileRevisionProposals![0],
                status: 'rejected',
                resolvedAt: tieTs,
              },
            ],
          },
        },
      }),
    });
    expect(deltaRes.status).toBe(200);
    const deltaJson = (await deltaRes.json()) as {
      serverChanges: { collections?: { tasks?: Array<{ id: string }> } };
    };
    expect(deltaJson.serverChanges.collections?.tasks?.some((t) => t.id === 'cursor-edge-task')).toBe(true);
    expect(db.aiActionExecutions[0]?.undoneAt).toBe('2027-01-01T11:00:00.000+08:00');
    expect(db.settings.general.username).toBe('R4用户');
    expect(aiV2.profileRevisionProposals?.[0]?.status).toBe('rejected');

    // R4-Y02: 非法 prevSha256 返回 400；匹配桌面基线摘要时即使客户端时间更旧也能写入
    const badPrevShaRes = await fetch(`${hostUrl}${MOBILE_LAN_SYNC_ENDPOINTS.notesSync}`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({
        clientManifest: [],
        pushFiles: [
          {
            path: 'clock-skew.md',
            content: '# x',
            sha256: sha256('# x'),
            updatedAt: '2027-01-01T08:00:00.000+08:00',
            prevSha256: 12345,
          },
        ],
      }),
    });
    expect(badPrevShaRes.status).toBe(400);

    const okPrevShaRes = await fetch(`${hostUrl}${MOBILE_LAN_SYNC_ENDPOINTS.notesSync}`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({
        clientManifest: [],
        pushFiles: [
          {
            path: 'clock-skew.md',
            content: '# 手机基于旧基线的修改',
            sha256: sha256('# 手机基于旧基线的修改'),
            updatedAt: '2027-01-01T08:00:00.000+08:00',
            prevSha256: sha256('# 桌面基线内容'),
          },
        ],
      }),
    });
    expect(okPrevShaRes.status).toBe(200);
    expect(notesStore.files.get('clock-skew.md')?.content).toBe('# 手机基于旧基线的修改');

    // R4-Y11: 在等待 withSyncLock 期间撤销会话，排队的 /delta 与 /notes/sync 均返回 401 且不写入数据
    blockInLock = () => {};
    const firstReq = fetch(`${hostUrl}${MOBILE_LAN_SYNC_ENDPOINTS.delta}`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({
        clientChanges: {
          collections: {
            tasks: [
              {
                id: 'lock-holder-task',
                title: '占锁任务',
                status: 'todo',
                dateMode: 'single',
                planDate: ANCHOR_DATE,
                isDailyPlan: true,
                timeSpent: 0,
                createdAt: tieTs,
                updatedAt: tieTs,
                deletedAt: null,
              },
            ],
          },
        },
      }),
    });
    await new Promise((r) => setTimeout(r, 20));
    const queuedDeltaReq = fetch(`${hostUrl}${MOBILE_LAN_SYNC_ENDPOINTS.delta}`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({
        clientChanges: {
          collections: {
            tasks: [
              {
                id: 'must-not-write-revoked',
                title: '撤销后禁止写入',
                status: 'todo',
                dateMode: 'single',
                planDate: ANCHOR_DATE,
                isDailyPlan: true,
                timeSpent: 0,
                createdAt: tieTs,
                updatedAt: tieTs,
                deletedAt: null,
              },
            ],
          },
        },
      }),
    });
    const queuedNotesReq = fetch(`${hostUrl}${MOBILE_LAN_SYNC_ENDPOINTS.notesSync}`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({
        clientManifest: [],
        pushFiles: [
          {
            path: 'revoked.md',
            content: '# forbidden',
            sha256: sha256('# forbidden'),
            updatedAt: tieTs,
          },
        ],
      }),
    });
    await new Promise((r) => setTimeout(r, 20));
    svc.revokeSessions();
    blockInLock?.();
    const [, revokedDeltaRes, revokedNotesRes] = await Promise.all([
      firstReq,
      queuedDeltaReq,
      queuedNotesReq,
    ]);
    expect(revokedDeltaRes.status).toBe(401);
    expect(revokedNotesRes.status).toBe(401);
    expect(db.tasks.some((t) => t.id === 'must-not-write-revoked')).toBe(false);
    expect(notesStore.files.has('revoked.md')).toBe(false);
  });

  it('R5-Y02/R5-Y04/R5-Y05/R5-Y06: NFD 文件规范化更新/删除与拉取去重、饮水字段校验与首插规范化、原型链主题拦截、以及 resurrectMeta 恢复', async () => {
    let db = createEmptyDbSnapshot();
    const nfdPath = 'Cafe\u0301/笔记.md';
    const nfcPath = nfdPath.normalize('NFC');
    const nfdDelPath = 'Re\u0301sume.md';
    const ghostPath = 'ghost-disappeared.md';
    const notesStore = createMemoryNotesStore(
      {
        [nfdPath]: {
          content: '# 旧 NFD 内容',
          updatedAt: '2027-01-01T08:00:00.000+08:00',
        },
        [nfdDelPath]: {
          content: '# 待删 NFD 笔记',
          updatedAt: '2027-01-01T08:00:00.000+08:00',
        },
      },
      {},
    );
    const origListFiles = notesStore.listFiles.bind(notesStore);
    notesStore.listFiles = async () => [
      ...(await origListFiles()),
      { path: ghostPath, updatedAt: '2027-01-01T08:00:00.000+08:00' },
    ];

    const svc = createMobileLanSyncService({
      deviceId: 'desktop-r5',
      deviceName: 'R5 主机',
      getSnapshot: () => db,
      applyMergedSnapshot: (next) => {
        db = { ...next, settings: next.settings ?? db.settings };
      },
      notesStore,
      now: () => ANCHOR_MS,
      nowIso: () => '2027-01-01T12:00:00.000+08:00',
    });
    activeServices.push(svc);
    const { hostUrl } = await svc.start();
    const session = svc.createPairingSession({ pairingCode: '334455' });
    const { sessionToken } = (await (
      await fetch(`${hostUrl}${MOBILE_LAN_SYNC_ENDPOINTS.pair}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          pairingCode: session.pairingCode,
          mobileDeviceId: 'phone-r5',
          mobileDeviceName: '青竹手机',
        }),
      })
    ).json()) as { sessionToken: string };
    const authHeaders = {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${sessionToken}`,
    };

    // R5-Y04: waterRecords 顶层与 intake 非字符串字段均须返回 400 INVALID_WATER_RECORD
    for (const badWater of [
      { date: 20270101 },
      { date: ANCHOR_DATE, id: 123 },
      { date: ANCHOR_DATE, createdAt: {} },
      { date: ANCHOR_DATE, updatedAt: [] },
      { date: ANCHOR_DATE, goalUpdatedAt: false },
      { date: ANCHOR_DATE, deletedAt: 99 },
      { date: ANCHOR_DATE, intakes: [{ intakeId: 1, amount: 200 }] },
      { date: ANCHOR_DATE, intakes: [{ time: 900, amount: 200 }] },
      { date: ANCHOR_DATE, intakes: [{ createdAt: 1, amount: 200 }] },
      { date: ANCHOR_DATE, intakes: [{ updatedAt: true, amount: 200 }] },
      { date: ANCHOR_DATE, intakes: [{ deletedAt: {}, amount: 200 }] },
    ]) {
      const badRes = await fetch(`${hostUrl}${MOBILE_LAN_SYNC_ENDPOINTS.delta}`, {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({
          clientChanges: { collections: { waterRecords: [badWater] } },
        }),
      });
      expect(badRes.status).toBe(400);
      expect(await badRes.json()).toMatchObject({ error: 'INVALID_WATER_RECORD' });
    }

    // R5-Y04 & R5-Y05: 首次插入饮水记录被规范化，原型链主题名被拦截不覆盖既有设置
    db.settings.general.theme = 'sunset';
    db.settings.interface.themeAccent = 'sky';
    const deltaRes = await fetch(`${hostUrl}${MOBILE_LAN_SYNC_ENDPOINTS.delta}`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({
        clientChanges: {
          collections: {
            waterRecords: [
              {
                date: ANCHOR_DATE,
                amount: 300,
                intakes: [{ time: '09:30', amount: 300 }],
              },
            ],
          },
          settings: {
            general: { theme: 'toString' },
            interface: { themeAccent: 'constructor' },
          },
        },
      }),
    });
    expect(deltaRes.status).toBe(200);
    expect(db.settings.general.theme).toBe('sunset');
    expect(db.settings.interface.themeAccent).toBe('sky');
    expect(db.waterRecords).toHaveLength(1);
    expect(db.waterRecords[0]).toMatchObject({
      id: `water:${ANCHOR_DATE}`,
      date: ANCHOR_DATE,
      amount: 300,
      goal: DEFAULT_SETTINGS.diet.dailyWaterGoal,
      deletedAt: null,
    });
    expect(typeof db.waterRecords[0].goalUpdatedAt).toBe('string');
    expect(typeof db.waterRecords[0].intakes[0].intakeId).toBe('string');

    // R5-Y06: 非法 resurrectMeta 必须返回 400
    const badResurrectRes = await fetch(`${hostUrl}${MOBILE_LAN_SYNC_ENDPOINTS.notesSync}`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({
        clientManifest: [],
        pushFiles: [
          {
            path: 'resurrect.md',
            content: '# r',
            sha256: sha256('# r'),
            updatedAt: '2027-01-01T10:00:00.000+08:00',
            resurrectMeta: { tags: [123] },
          },
        ],
      }),
    });
    expect(badResurrectRes.status).toBe(400);
    expect(await badResurrectRes.json()).toMatchObject({ error: 'INVALID_NOTE_META' });

    // R5-Y02 & R5-Y06: 更新 NFD 文件迁往 NFC 并删除旧 NFD、删除 NFD 文件、忽略 readFile=null 的 ghostPath、复活笔记恢复标签与星标
    const updatedNfcContent = '# 新 NFC 内容';
    const resurrectedContent = '# 移动端复活笔记';
    const syncRes = await fetch(`${hostUrl}${MOBILE_LAN_SYNC_ENDPOINTS.notesSync}`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({
        clientManifest: [],
        deletedFiles: [
          {
            path: nfdDelPath.normalize('NFC'),
            prevSha256: sha256('# 待删 NFD 笔记'),
          },
        ],
        pushFiles: [
          {
            path: nfcPath,
            content: updatedNfcContent,
            sha256: sha256(updatedNfcContent),
            updatedAt: '2027-01-01T10:00:00.000+08:00',
            prevSha256: sha256('# 旧 NFD 内容'),
          },
          {
            path: '复活.md',
            content: resurrectedContent,
            sha256: sha256(resurrectedContent),
            updatedAt: '2027-01-01T10:00:00.000+08:00',
            resurrectMeta: { tags: ['重点', '复盘'], starred: true },
          },
        ],
      }),
    });
    expect(syncRes.status).toBe(200);
    const syncJson = (await syncRes.json()) as {
      ok: boolean;
      serverPaths: string[];
      mergedMeta: Record<string, LanSyncNoteMetaEntry>;
      pullFiles: Array<{ path: string }>;
    };
    expect(notesStore.files.has(nfdPath)).toBe(false);
    expect(notesStore.files.get(nfcPath)?.content).toBe(updatedNfcContent);
    expect(notesStore.files.has(nfdDelPath)).toBe(false);
    expect(syncJson.serverPaths).toEqual([nfcPath, '复活.md']);
    expect(syncJson.serverPaths).not.toContain(ghostPath);
    expect(syncJson.mergedMeta['复活.md']).toEqual({ tags: ['重点', '复盘'], starred: true });
    expect(notesStore.meta['复活.md']).toEqual({ tags: ['重点', '复盘'], starred: true });

    // R5-Y02: 当 listFiles 同时存在 NFD 与 NFC 同名文件时，拉取循环必须去重并优先返回 NFC 版本
    const dupNfd = 'No\u0308te.md';
    const dupNfc = dupNfd.normalize('NFC');
    notesStore.files.set(dupNfd, {
      content: '# NFD 旧副本',
      updatedAt: '2027-01-01T08:00:00.000+08:00',
    });
    notesStore.files.set(dupNfc, {
      content: '# NFC 正本',
      updatedAt: '2027-01-01T09:00:00.000+08:00',
    });
    const dupRes = await fetch(`${hostUrl}${MOBILE_LAN_SYNC_ENDPOINTS.notesSync}`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({
        clientManifest: [],
        pushFiles: [],
      }),
    });
    expect(dupRes.status).toBe(200);
    const dupJson = (await dupRes.json()) as {
      pullFiles: Array<{ path: string; content: string }>;
      serverPaths: string[];
    };
    const matchedPulls = dupJson.pullFiles.filter((f) => f.path === dupNfc);
    expect(matchedPulls).toEqual([{ path: dupNfc, content: '# NFC 正本', sha256: sha256('# NFC 正本'), updatedAt: '2027-01-01T09:00:00.000+08:00' }]);
    expect(dupJson.serverPaths.filter((p) => p === dupNfc)).toHaveLength(1);
  });

  it('M5-A Task 1: macOS 规范化不敏感与 Linux 规范化敏感存储下 NFD->NFC 覆盖原子改名与无 renameFile 安全回退', async () => {
    const nfdPath = 'Cafe\u0301/笔记.md';
    const nfcPath = nfdPath.normalize('NFC');
    const initialContent = '# 旧 NFD 内容';
    const updatedContent = '# 新 NFC 内容';

    const createMacOsInsensitiveStore = (withRename: boolean) => {
      const inodes = new Map<string, { rawPath: string; content: string; updatedAt: string }>([
        [nfcPath, { rawPath: nfdPath, content: initialContent, updatedAt: '2027-01-01T08:00:00.000+08:00' }],
      ]);
      const ops: string[] = [];
      let failNextWritePath: string | null = null;

      const store: MobileLanSyncNotesStore & {
        inodes: typeof inodes;
        ops: string[];
        setFailNextWritePath: (p: string | null) => void;
      } = {
        inodes,
        ops,
        setFailNextWritePath(p) {
          failNextWritePath = p;
        },
        listFiles() {
          return Array.from(inodes.values()).map((entry) => ({
            path: entry.rawPath,
            updatedAt: entry.updatedAt,
          }));
        },
        readFile(relativePosixPath) {
          const entry = inodes.get(relativePosixPath.normalize('NFC'));
          return entry ? { content: entry.content, updatedAt: entry.updatedAt } : null;
        },
        writeFile(relativePosixPath, content, updatedAt) {
          ops.push(`writeFile:${relativePosixPath}`);
          if (failNextWritePath === relativePosixPath) {
            failNextWritePath = null;
            throw new Error('simulated write failure');
          }
          const key = relativePosixPath.normalize('NFC');
          const existing = inodes.get(key);
          if (existing) {
            // APFS/HFS+ 覆盖既有同 inode 文件时沿用原目录项名称
            existing.content = content;
            existing.updatedAt = updatedAt;
          } else {
            inodes.set(key, { rawPath: relativePosixPath, content, updatedAt });
          }
        },
        deleteFile(relativePosixPath) {
          ops.push(`deleteFile:${relativePosixPath}`);
          inodes.delete(relativePosixPath.normalize('NFC'));
        },
        ...(withRename
          ? {
              renameFile(fromPath: string, toPath: string) {
                ops.push(`renameFile:${fromPath}->${toPath}`);
                const fromKey = fromPath.normalize('NFC');
                const existing = inodes.get(fromKey);
                if (!existing) {
                  throw new Error(`ENOENT: ${fromPath}`);
                }
                const toKey = toPath.normalize('NFC');
                if (fromKey !== toKey) {
                  inodes.delete(fromKey);
                }
                inodes.set(toKey, { ...existing, rawPath: toPath });
              },
            }
          : {}),
      };
      return store;
    };

    const createLinuxSensitiveStore = (withRename: boolean) => {
      const files = new Map<string, { content: string; updatedAt: string }>([
        [nfdPath, { content: initialContent, updatedAt: '2027-01-01T08:00:00.000+08:00' }],
      ]);
      const ops: string[] = [];
      const store: MobileLanSyncNotesStore & { files: typeof files; ops: string[] } = {
        files,
        ops,
        listFiles() {
          return Array.from(files.entries()).map(([path, entry]) => ({
            path,
            updatedAt: entry.updatedAt,
          }));
        },
        readFile(relativePosixPath) {
          return files.get(relativePosixPath) ?? null;
        },
        writeFile(relativePosixPath, content, updatedAt) {
          ops.push(`writeFile:${relativePosixPath}`);
          files.set(relativePosixPath, { content, updatedAt });
        },
        deleteFile(relativePosixPath) {
          ops.push(`deleteFile:${relativePosixPath}`);
          files.delete(relativePosixPath);
        },
        ...(withRename
          ? {
              renameFile(fromPath: string, toPath: string) {
                ops.push(`renameFile:${fromPath}->${toPath}`);
                const existing = files.get(fromPath);
                if (!existing) {
                  throw new Error(`ENOENT: ${fromPath}`);
                }
                files.delete(fromPath);
                files.set(toPath, existing);
              },
            }
          : {}),
      };
      return store;
    };

    const runOverwriteSync = async (notesStore: MobileLanSyncNotesStore) => {
      const svc = createMobileLanSyncService({
        deviceId: 'desktop-nfd-nfc',
        deviceName: 'NFD 测试主机',
        getSnapshot: () => createEmptyDbSnapshot(),
        applyMergedSnapshot: () => {},
        notesStore,
        now: () => ANCHOR_MS,
        nowIso: () => '2027-01-01T10:00:00.000+08:00',
      });
      activeServices.push(svc);
      const { hostUrl } = await svc.start();
      const session = svc.createPairingSession({ pairingCode: '114477' });
      const { sessionToken } = (await (
        await fetch(`${hostUrl}${MOBILE_LAN_SYNC_ENDPOINTS.pair}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            pairingCode: session.pairingCode,
            mobileDeviceId: 'phone-nfd',
            mobileDeviceName: '青竹手机',
          }),
        })
      ).json()) as { sessionToken: string };

      return fetch(`${hostUrl}${MOBILE_LAN_SYNC_ENDPOINTS.notesSync}`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${sessionToken}`,
        },
        body: JSON.stringify({
          clientManifest: [],
          pushFiles: [
            {
              path: nfcPath,
              content: updatedContent,
              sha256: sha256(updatedContent),
              updatedAt: '2027-01-01T10:00:00.000+08:00',
              prevSha256: sha256(initialContent),
            },
          ],
        }),
      });
    };

    // 1. macOS 规范化不敏感 + renameFile：先 renameFile 再 writeFile，禁止 deleteFile，内容与 NFC 路径均保留
    const macWithRename = createMacOsInsensitiveStore(true);
    const macRenameRes = await runOverwriteSync(macWithRename);
    expect(macRenameRes.status).toBe(200);
    expect(macWithRename.ops).toEqual([
      `renameFile:${nfdPath}->${nfcPath}`,
      `writeFile:${nfcPath}`,
    ]);
    expect(macWithRename.listFiles()).toEqual([
      { path: nfcPath, updatedAt: '2027-01-01T10:00:00.000+08:00' },
    ]);
    expect((await macWithRename.readFile(nfcPath))?.content).toBe(updatedContent);

    // 2. macOS 规范化不敏感 + 无 renameFile 回退：先 deleteFile(nfd) 再 writeFile(nfc)，绝不误删新写入的 NFC 文件
    const macWithoutRename = createMacOsInsensitiveStore(false);
    const macFallbackRes = await runOverwriteSync(macWithoutRename);
    expect(macFallbackRes.status).toBe(200);
    expect(macWithoutRename.ops).toEqual([
      `deleteFile:${nfdPath}`,
      `writeFile:${nfcPath}`,
    ]);
    expect(macWithoutRename.listFiles()).toEqual([
      { path: nfcPath, updatedAt: '2027-01-01T10:00:00.000+08:00' },
    ]);
    expect((await macWithoutRename.readFile(nfcPath))?.content).toBe(updatedContent);

    // 2b. 无 renameFile 回退时若 writeFile(nfc) 抛错，必须自动恢复原 NFD 文件内容
    const macRollbackStore = createMacOsInsensitiveStore(false);
    macRollbackStore.setFailNextWritePath(nfcPath);
    const macRollbackRes = await runOverwriteSync(macRollbackStore);
    expect(macRollbackRes.status).toBe(500);
    expect(macRollbackStore.ops).toEqual([
      `deleteFile:${nfdPath}`,
      `writeFile:${nfcPath}`,
      `writeFile:${nfdPath}`,
    ]);
    expect(macRollbackStore.listFiles()).toEqual([
      { path: nfdPath, updatedAt: '2027-01-01T08:00:00.000+08:00' },
    ]);
    expect((await macRollbackStore.readFile(nfdPath))?.content).toBe(initialContent);

    // 3. Linux/ext4 规范化敏感 + renameFile：旧 NFD 条目消失，NFC 条目持有新内容，且未调用 deleteFile
    const linuxWithRename = createLinuxSensitiveStore(true);
    const linuxRenameRes = await runOverwriteSync(linuxWithRename);
    expect(linuxRenameRes.status).toBe(200);
    expect(linuxWithRename.ops).toEqual([
      `renameFile:${nfdPath}->${nfcPath}`,
      `writeFile:${nfcPath}`,
    ]);
    expect(linuxWithRename.files.has(nfdPath)).toBe(false);
    expect(linuxWithRename.files.get(nfcPath)?.content).toBe(updatedContent);

    // 4. Linux/ext4 规范化敏感 + 无 renameFile：先 deleteFile(nfd) 再 writeFile(nfc)，旧 NFD 消失且 NFC 持有新内容
    const linuxWithoutRename = createLinuxSensitiveStore(false);
    const linuxFallbackRes = await runOverwriteSync(linuxWithoutRename);
    expect(linuxFallbackRes.status).toBe(200);
    expect(linuxWithoutRename.ops).toEqual([
      `deleteFile:${nfdPath}`,
      `writeFile:${nfcPath}`,
    ]);
    expect(linuxWithoutRename.files.has(nfdPath)).toBe(false);
    expect(linuxWithoutRename.files.get(nfcPath)?.content).toBe(updatedContent);
  });

  it('M5-A Task 2: 状态快照、动态密钥开关、已配对设备排序与过期清理、三类回执追踪、onStateChange 回调及零密钥泄露', async () => {
    let clockMs = ANCHOR_MS;
    const desktopSecretKey = 'sk-ultra-secret-desktop-key-2027';
    let hasKeyFlag = true;
    let db = createEmptyDbSnapshot();
    const notesStore = createMemoryNotesStore({
      'desk.md': { content: '# 桌面', updatedAt: '2027-01-01T08:00:00.000+08:00' },
    });
    const stateEvents: MobileLanSyncStatusSnapshot[] = [];

    const svc = createMobileLanSyncService({
      deviceId: 'desktop-status-01',
      deviceName: '桌面控制面板主机',
      sessionTtlMs: 10_000,
      maxPairingAttempts: 2,
      hasDesktopAiApiKey: () => hasKeyFlag,
      getApiKey: () => desktopSecretKey,
      onStateChange: (snapshot) => {
        stateEvents.push(snapshot);
      },
      getSnapshot: () => db,
      applyMergedSnapshot: (next) => {
        db = { ...next, settings: next.settings ?? db.settings };
      },
      notesStore,
      now: () => clockMs,
      nowIso: () => new Date(clockMs).toISOString(),
    });
    activeServices.push(svc);

    const flushStateEvents = async () => {
      await new Promise((r) => setTimeout(r, 20));
    };

    // 1. 启动前初始状态快照
    const beforeStart = await svc.getStatusSnapshot();
    expect(beforeStart).toEqual({
      running: false,
      host: null,
      port: null,
      hostUrl: null,
      deviceId: 'desktop-status-01',
      deviceName: '桌面控制面板主机',
      allowApiKeyTransfer: false,
      hasDesktopAiApiKey: true,
      pairing: null,
      pairedDevices: [],
      lastReceipt: null,
    });

    // 无活跃配对会话时切换允许密钥传输返回 null，但保留开关状态并通知状态变更
    expect(svc.setAllowApiKeyTransfer(true)).toBeNull();
    expect((await svc.getStatusSnapshot()).allowApiKeyTransfer).toBe(true);
    expect(svc.setAllowApiKeyTransfer(false)).toBeNull();

    // 2. 启动服务后快照返回真实监听端口，并触发 onStateChange
    const { host, port, hostUrl } = await svc.start();
    const afterStart = await svc.getStatusSnapshot();
    expect(afterStart.running).toBe(true);
    expect(afterStart.host).toBe(host);
    expect(afterStart.port).toBe(port);
    expect(afterStart.hostUrl).toBe(hostUrl);

    // 3. 创建配对会话后动态切换 setAllowApiKeyTransfer（关闭 -> 开启允许传输 -> 传输后二次切换不可重置 apiKeyTransferred）
    const createdPairing = svc.createPairingSession({ pairingCode: '202701', ttlMs: 60_000 });
    expect(createdPairing.allowApiKeyTransfer).toBe(false);
    expect(createdPairing.apiKeyTransferred).toBe(false);

    const toggledOn = svc.setAllowApiKeyTransfer(true);
    expect(toggledOn?.allowApiKeyTransfer).toBe(true);
    expect(toggledOn?.apiKeyTransferred).toBe(false);

    // 第一次配对（phone-1）携带 requestApiKey: true 应成功传输一次密钥并写入 pair 回执
    const pair1Res = await fetch(`${hostUrl}${MOBILE_LAN_SYNC_ENDPOINTS.pair}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        pairingCode: '202701',
        mobileDeviceId: 'phone-1',
        mobileDeviceName: '青竹一加',
        requestApiKey: true,
      }),
    });
    expect(pair1Res.status).toBe(200);
    const pair1 = (await pair1Res.json()) as {
      sessionToken: string;
      encryptedApiKeyEnvelope?: {
        saltHex: string;
        ivHex: string;
        ciphertextBase64: string;
        macHex: string;
      };
    };
    expect(pair1.encryptedApiKeyEnvelope).toBeDefined();
    expect(decryptApiKeyEnvelope(pair1.encryptedApiKeyEnvelope!, '202701')).toBe(desktopSecretKey);

    const afterPair1 = await svc.getStatusSnapshot();
    expect(afterPair1.pairing?.apiKeyTransferred).toBe(true);
    expect(afterPair1.lastReceipt).toEqual({
      kind: 'pair',
      mobileDeviceId: 'phone-1',
      mobileDeviceName: '青竹一加',
      at: new Date(clockMs).toISOString(),
      apiKeyTransferred: true,
    });

    // 已传输后反复开关 setAllowApiKeyTransfer 不得重置 apiKeyTransferred
    const toggledOffAfterTransfer = svc.setAllowApiKeyTransfer(false);
    expect(toggledOffAfterTransfer?.apiKeyTransferred).toBe(true);
    const toggledOnAfterTransfer = svc.setAllowApiKeyTransfer(true);
    expect(toggledOnAfterTransfer?.apiKeyTransferred).toBe(true);

    // 第二台设备（phone-2）在更晚时间配对：不应再次导出密钥，且 pairedDevices 按 lastUsedAt 降序排列
    clockMs += 2_000;
    const pair2Res = await fetch(`${hostUrl}${MOBILE_LAN_SYNC_ENDPOINTS.pair}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        pairingCode: '202701',
        mobileDeviceId: 'phone-2',
        mobileDeviceName: '青竹像素',
        requestApiKey: true,
      }),
    });
    expect(pair2Res.status).toBe(200);
    const pair2 = (await pair2Res.json()) as {
      sessionToken: string;
      encryptedApiKeyEnvelope?: unknown;
    };
    expect(pair2.encryptedApiKeyEnvelope).toBeUndefined();

    const afterPair2 = await svc.getStatusSnapshot();
    expect(afterPair2.pairedDevices.map((d) => d.mobileDeviceId)).toEqual(['phone-2', 'phone-1']);
    expect(afterPair2.lastReceipt).toEqual({
      kind: 'pair',
      mobileDeviceId: 'phone-2',
      mobileDeviceName: '青竹像素',
      at: new Date(clockMs).toISOString(),
      apiKeyTransferred: false,
    });

    // 4. phone-1 发起 /delta 后刷新其 lastUsedAt 跃升首位，并写入 delta 回执
    clockMs += 2_000;
    const deltaRes = await fetch(`${hostUrl}${MOBILE_LAN_SYNC_ENDPOINTS.delta}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${pair1.sessionToken}`,
      },
      body: JSON.stringify({
        clientChanges: {
          collections: {
            tasks: [
              {
                id: 'status-task-1',
                title: '回执验证任务',
                status: 'todo',
                dateMode: 'single',
                planDate: ANCHOR_DATE,
                isDailyPlan: true,
                timeSpent: 0,
                createdAt: new Date(clockMs).toISOString(),
                updatedAt: new Date(clockMs).toISOString(),
                deletedAt: null,
              },
            ],
          },
        },
      }),
    });
    expect(deltaRes.status).toBe(200);
    const deltaJson = (await deltaRes.json()) as { appliedCount: number; pulledCount: number };

    const afterDelta = await svc.getStatusSnapshot();
    expect(afterDelta.pairedDevices.map((d) => d.mobileDeviceId)).toEqual(['phone-1', 'phone-2']);
    expect(afterDelta.lastReceipt).toEqual({
      kind: 'delta',
      mobileDeviceId: 'phone-1',
      mobileDeviceName: '青竹一加',
      at: new Date(clockMs).toISOString(),
      appliedCount: deltaJson.appliedCount,
      pulledCount: deltaJson.pulledCount,
    });

    // 5. phone-1 发起 /notes/sync 后写入 notes 回执
    clockMs += 1_000;
    const notesRes = await fetch(`${hostUrl}${MOBILE_LAN_SYNC_ENDPOINTS.notesSync}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${pair1.sessionToken}`,
      },
      body: JSON.stringify({
        clientManifest: [],
        pushFiles: [],
      }),
    });
    expect(notesRes.status).toBe(200);
    const notesJson = (await notesRes.json()) as { notesSynced: number };
    const afterNotes = await svc.getStatusSnapshot();
    expect(afterNotes.lastReceipt).toEqual({
      kind: 'notes',
      mobileDeviceId: 'phone-1',
      mobileDeviceName: '青竹一加',
      at: new Date(clockMs).toISOString(),
      notesSynced: notesJson.notesSynced,
    });

    // 6. 零密钥与零会话令牌泄露检查 + 返回对象克隆隔离
    const serializedStatus = JSON.stringify(afterNotes);
    expect(serializedStatus).not.toContain(desktopSecretKey);
    expect(serializedStatus).not.toContain(pair1.sessionToken);
    expect(serializedStatus).not.toContain(pair2.sessionToken);
    expect(serializedStatus).not.toContain('encryptedApiKeyEnvelope');
    for (const dev of afterNotes.pairedDevices) {
      expect('token' in dev).toBe(false);
    }
    afterNotes.pairing!.pairingCode = '000000';
    afterNotes.lastReceipt!.mobileDeviceName = 'tampered';
    const freshCheck = await svc.getStatusSnapshot();
    expect(freshCheck.pairing?.pairingCode).toBe('202701');
    expect(freshCheck.lastReceipt?.mobileDeviceName).toBe('青竹一加');

    // 7. 过期设备裁剪（phone-2 过期，phone-1 仍在滑动续期窗口内）
    clockMs += 8_000; // 距离 phone-2 (t+2000) 已 11_000ms > 10_000ms；距离 phone-1 (t+5000) 为 8_000ms <= 10_000ms
    const afterPrune = await svc.getStatusSnapshot();
    expect(afterPrune.pairedDevices.map((d) => d.mobileDeviceId)).toEqual(['phone-1']);

    // 8. 错误配对码失败次数增加与锁定均触发 onStateChange，且 getStatusSnapshot 保留锁定/过期 pairing 供 UI 提示刷新
    await flushStateEvents();
    const eventsBeforeFail = stateEvents.length;
    const wrong1 = await fetch(`${hostUrl}${MOBILE_LAN_SYNC_ENDPOINTS.pair}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        pairingCode: '999999',
        mobileDeviceId: 'attacker',
        mobileDeviceName: '错误端',
      }),
    });
    expect(wrong1.status).toBe(401);
    const wrong2 = await fetch(`${hostUrl}${MOBILE_LAN_SYNC_ENDPOINTS.pair}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        pairingCode: '999999',
        mobileDeviceId: 'attacker',
        mobileDeviceName: '错误端',
      }),
    });
    expect(wrong2.status).toBe(429);
    await flushStateEvents();
    const failEvents = stateEvents.slice(eventsBeforeFail);
    expect(failEvents.some((e) => e.pairing?.failedAttempts === 1 && !e.pairing?.locked)).toBe(true);
    expect(failEvents.some((e) => e.pairing?.failedAttempts === 2 && e.pairing?.locked)).toBe(true);
    const lockedStatus = await svc.getStatusSnapshot();
    expect(lockedStatus.pairing?.locked).toBe(true);
    expect(lockedStatus.pairing?.failedAttempts).toBe(2);

    // 9. hasDesktopAiApiKey 动态反映桌面密钥变更，revokeSessions 清空已配对设备与配对码，stop 清空 pairing 且 running=false
    hasKeyFlag = false;
    svc.revokeSessions();
    const afterRevoke = await svc.getStatusSnapshot();
    expect(afterRevoke.hasDesktopAiApiKey).toBe(false);
    expect(afterRevoke.pairedDevices).toEqual([]);
    expect(afterRevoke.pairing).toBeNull();

    svc.createPairingSession({ pairingCode: '505050' });
    await svc.stop();
    const afterStop = await svc.getStatusSnapshot();
    expect(afterStop.running).toBe(false);
    expect(afterStop.host).toBeNull();
    expect(afterStop.port).toBeNull();
    expect(afterStop.hostUrl).toBeNull();
    expect(afterStop.pairing).toBeNull();

    await flushStateEvents();
    expect(stateEvents.some((e) => e.running && e.lastReceipt?.kind === 'pair')).toBe(true);
    expect(stateEvents.some((e) => e.running && e.lastReceipt?.kind === 'delta')).toBe(true);
    expect(stateEvents.some((e) => e.running && e.lastReceipt?.kind === 'notes')).toBe(true);
    expect(stateEvents[stateEvents.length - 1]?.running).toBe(false);
    expect(JSON.stringify(stateEvents)).not.toContain(desktopSecretKey);
    expect(JSON.stringify(stateEvents)).not.toContain(pair1.sessionToken);
    expect(JSON.stringify(stateEvents)).not.toContain(pair2.sessionToken);
  });

  it('M5-A Task 2 边界: getStatusSnapshot 回退检查 getApiKey，且 onStateChange 异常不影响同步响应', async () => {
    let apiKeyValue: string | null = '   ';
    const onStateChange = vi.fn(() => {
      throw new Error('UI callback exploded');
    });
    const svc = createMobileLanSyncService({
      deviceId: 'desktop-fallback-key',
      deviceName: '回退与异常隔离主机',
      getApiKey: async () => apiKeyValue,
      onStateChange,
      getSnapshot: () => createEmptyDbSnapshot(),
      applyMergedSnapshot: () => {},
      now: () => ANCHOR_MS,
      nowIso: () => '2027-01-01T09:00:00.000+08:00',
    });
    activeServices.push(svc);

    expect((await svc.getStatusSnapshot()).hasDesktopAiApiKey).toBe(false);
    apiKeyValue = 'sk-valid-fallback-key';
    expect((await svc.getStatusSnapshot()).hasDesktopAiApiKey).toBe(true);

    const { hostUrl } = await svc.start();
    const session = svc.createPairingSession({ pairingCode: '808080' });
    const pairRes = await fetch(`${hostUrl}${MOBILE_LAN_SYNC_ENDPOINTS.pair}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        pairingCode: session.pairingCode,
        mobileDeviceId: 'phone-resilient',
        mobileDeviceName: '抗异常手机',
      }),
    });
    expect(pairRes.status).toBe(200);
    const { sessionToken } = (await pairRes.json()) as { sessionToken: string };

    // 无 notesStore 时 /notes/sync 仍成功并记录 notesSynced: 0 回执
    const notesRes = await fetch(`${hostUrl}${MOBILE_LAN_SYNC_ENDPOINTS.notesSync}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${sessionToken}`,
      },
      body: JSON.stringify({ clientManifest: [], pushFiles: [] }),
    });
    expect(notesRes.status).toBe(200);
    const snapshot = await svc.getStatusSnapshot();
    expect(snapshot.lastReceipt).toEqual({
      kind: 'notes',
      mobileDeviceId: 'phone-resilient',
      mobileDeviceName: '抗异常手机',
      at: '2027-01-01T09:00:00.000+08:00',
      notesSynced: 0,
    });
    await new Promise((r) => setTimeout(r, 20));
    expect(onStateChange).toHaveBeenCalled();
  });

  it('R2-M5-A #1/#2: MobileLanSyncHttpError 映射为 503/409 + Retry-After，且 /notes/sync 扫描中途触发 assertSyncAllowed 必须中止而不返回空 serverPaths', async () => {
    let blockedError: MobileLanSyncHttpError | null = null;
    let triggerMidScanBackup = false;
    let notesLockCalls = 0;
    const notesStore = createMemoryNotesStore({
      'safe/keep.md': {
        content: '# 桌面原有笔记',
        updatedAt: '2027-01-01T08:00:00.000+08:00',
      },
    });
    const baseListFiles = notesStore.listFiles.bind(notesStore);
    notesStore.listFiles = async () => {
      if (triggerMidScanBackup) {
        // 模拟扫描中途备份恢复清空目录并进入阻塞态
        blockedError = new MobileLanSyncHttpError(
          503,
          'BACKUP_IN_FLIGHT',
          '正在执行备份或恢复操作，请等待完成后再同步',
          3,
        );
        return [];
      }
      return baseListFiles();
    };

    const svc = createMobileLanSyncService({
      deviceId: 'desktop-r2-http-err',
      deviceName: 'R2 错误映射主机',
      getSnapshot: () => createEmptyDbSnapshot(),
      applyMergedSnapshot: () => {},
      notesStore,
      withDeltaLock: async (task) => {
        if (blockedError) {
          throw blockedError;
        }
        return task();
      },
      withNotesLock: async (task) => {
        notesLockCalls += 1;
        return task();
      },
      assertSyncAllowed: () => {
        if (blockedError) {
          throw blockedError;
        }
      },
      now: () => ANCHOR_MS,
      nowIso: () => '2027-01-01T09:00:00.000+08:00',
    });
    activeServices.push(svc);
    const { hostUrl } = await svc.start();
    const session = svc.createPairingSession({ pairingCode: '202711' });
    const { sessionToken } = (await (
      await fetch(`${hostUrl}${MOBILE_LAN_SYNC_ENDPOINTS.pair}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          pairingCode: session.pairingCode,
          mobileDeviceId: 'phone-err-1',
          mobileDeviceName: '错误映射测试手机',
        }),
      })
    ).json()) as { sessionToken: string };
    const authHeaders = {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${sessionToken}`,
    };

    // 1. /delta 遇到 503 MobileLanSyncHttpError 返回结构化 503 与 Retry-After
    blockedError = new MobileLanSyncHttpError(
      503,
      'BACKUP_IN_FLIGHT',
      '正在执行备份或恢复操作，请等待完成后再同步',
      3,
    );
    const delta503 = await fetch(`${hostUrl}${MOBILE_LAN_SYNC_ENDPOINTS.delta}`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ clientChanges: {} }),
    });
    expect(delta503.status).toBe(503);
    expect(delta503.headers.get('retry-after')).toBe('3');
    expect(await delta503.json()).toEqual({
      ok: false,
      error: 'BACKUP_IN_FLIGHT',
      message: '正在执行备份或恢复操作，请等待完成后再同步',
    });

    // 2. /notes/sync 入口被 409 EXTERNAL_WRITE_LEASE_ACTIVE 拒绝（不调用 listFiles）
    blockedError = new MobileLanSyncHttpError(
      409,
      'EXTERNAL_WRITE_LEASE_ACTIVE',
      '外部 AI 正在协同写入数据，请稍后再同步',
      2,
    );
    const notes409 = await fetch(`${hostUrl}${MOBILE_LAN_SYNC_ENDPOINTS.notesSync}`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ clientManifest: [], pushFiles: [] }),
    });
    expect(notes409.status).toBe(409);
    expect(notes409.headers.get('retry-after')).toBe('2');
    expect(await notes409.json()).toEqual({
      ok: false,
      error: 'EXTERNAL_WRITE_LEASE_ACTIVE',
      message: '外部 AI 正在协同写入数据，请稍后再同步',
    });

    // 3. /notes/sync 扫描中途触发备份恢复，发送响应前二次校验必须拦截为 503，绝不返回截断的 serverPaths: []
    blockedError = null;
    triggerMidScanBackup = true;
    const midScanRes = await fetch(`${hostUrl}${MOBILE_LAN_SYNC_ENDPOINTS.notesSync}`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({
        clientManifest: [
          {
            path: 'safe/keep.md',
            sha256: sha256('# 桌面原有笔记'),
            updatedAt: '2027-01-01T08:00:00.000+08:00',
          },
        ],
        pushFiles: [],
      }),
    });
    expect(midScanRes.status).toBe(503);
    expect(midScanRes.headers.get('retry-after')).toBe('3');
    const midScanBody = (await midScanRes.json()) as { ok: boolean; error: string; serverPaths?: unknown };
    expect(midScanBody.ok).toBe(false);
    expect(midScanBody.error).toBe('BACKUP_IN_FLIGHT');
    expect(midScanBody.serverPaths).toBeUndefined();
    expect(notesLockCalls).toBe(2);
    expect((await svc.getStatusSnapshot()).lastReceipt?.kind).toBe('pair');
  });

  it('R2-M5-A #3: stop() 等待在途同步落盘完成后才 resolve，同时直接中止排队中的 /delta 与 /notes/sync 零写入', async () => {
    let db = createEmptyDbSnapshot();
    const notesStore = createMemoryNotesStore();
    let releaseInFlight: (() => void) | null = null;
    let inFlightEnteredResolve: (() => void) | null = null;
    const inFlightEntered = new Promise<void>((resolve) => {
      inFlightEnteredResolve = resolve;
    });
    let applyCallCount = 0;

    const svc = createMobileLanSyncService({
      deviceId: 'desktop-r2-drain',
      deviceName: 'R2 停机排空主机',
      getSnapshot: () => db,
      applyMergedSnapshot: async (next) => {
        applyCallCount += 1;
        if (applyCallCount === 1) {
          inFlightEnteredResolve?.();
          await new Promise<void>((resolve) => {
            releaseInFlight = resolve;
          });
        }
        db = { ...next, settings: next.settings ?? db.settings };
      },
      notesStore,
      now: () => ANCHOR_MS,
      nowIso: () => '2027-01-01T10:00:00.000+08:00',
    });
    activeServices.push(svc);
    const { hostUrl } = await svc.start();
    const session = svc.createPairingSession({ pairingCode: '202712' });
    const { sessionToken } = (await (
      await fetch(`${hostUrl}${MOBILE_LAN_SYNC_ENDPOINTS.pair}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          pairingCode: session.pairingCode,
          mobileDeviceId: 'phone-drain-1',
          mobileDeviceName: '排空测试手机',
        }),
      })
    ).json()) as { sessionToken: string };
    const authHeaders = {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${sessionToken}`,
    };

    // 1. 发起在途 /delta（停在 applyMergedSnapshot 中）
    const inFlightDeltaPromise = fetch(`${hostUrl}${MOBILE_LAN_SYNC_ENDPOINTS.delta}`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({
        clientChanges: {
          collections: {
            tasks: [
              {
                id: 'task-in-flight-ok',
                title: '在途任务必须落盘',
                status: 'todo',
                dateMode: 'single',
                planDate: ANCHOR_DATE,
                isDailyPlan: true,
                timeSpent: 0,
                createdAt: '2027-01-01T10:00:00.000+08:00',
                updatedAt: '2027-01-01T10:00:00.000+08:00',
                deletedAt: null,
              },
            ],
          },
        },
      }),
    }).catch(() => null);
    await inFlightEntered;

    // 2. 发起排队的 /delta 与 /notes/sync（均阻塞在 withSyncLock 上）
    const queuedDeltaPromise = fetch(`${hostUrl}${MOBILE_LAN_SYNC_ENDPOINTS.delta}`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({
        clientChanges: {
          collections: {
            tasks: [
              {
                id: 'task-queued-aborted',
                title: '停机后排队任务禁止写入',
                status: 'todo',
                dateMode: 'single',
                planDate: ANCHOR_DATE,
                isDailyPlan: true,
                timeSpent: 0,
                createdAt: '2027-01-01T10:01:00.000+08:00',
                updatedAt: '2027-01-01T10:01:00.000+08:00',
                deletedAt: null,
              },
            ],
          },
        },
      }),
    }).catch(() => null);

    const queuedNotesPromise = fetch(`${hostUrl}${MOBILE_LAN_SYNC_ENDPOINTS.notesSync}`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({
        clientManifest: [],
        pushFiles: [
          {
            path: 'queued-must-not-write.md',
            content: '# forbidden after stop',
            sha256: sha256('# forbidden after stop'),
            updatedAt: '2027-01-01T10:01:00.000+08:00',
          },
        ],
      }),
    }).catch(() => null);

    // 给排队请求进入 withSyncLock 队列的短暂时间
    await new Promise((r) => setTimeout(r, 30));

    // 3. 调用 stop()：在途请求尚未释放前 stop() 绝不能提前 resolve
    let stopResolved = false;
    const stopPromise = svc.stop().then(() => {
      stopResolved = true;
    });
    await new Promise((r) => setTimeout(r, 40));
    expect(stopResolved).toBe(false);

    // 4. 释放第一个在途请求 -> stop() 应排空后 resolve，仅在途任务落盘，排队请求零写入
    (releaseInFlight as (() => void) | null)?.();
    await stopPromise;
    await Promise.all([inFlightDeltaPromise, queuedDeltaPromise, queuedNotesPromise]);

    expect(stopResolved).toBe(true);
    expect(applyCallCount).toBe(1);
    expect(db.tasks.map((t) => t.id)).toEqual(['task-in-flight-ok']);
    expect(notesStore.files.has('queued-must-not-write.md')).toBe(false);
  });

  it('R2-M5-A #4: /notes/sync 前置校验拒绝非 .md、node_modules 与超 5MB 笔记（400/413 且零部分写入）', async () => {
    const notesStore = createMemoryNotesStore();
    const svc = createMobileLanSyncService({
      deviceId: 'desktop-r2-notes-val',
      deviceName: 'R2 笔记前置校验主机',
      getSnapshot: () => createEmptyDbSnapshot(),
      applyMergedSnapshot: () => {},
      notesStore,
      now: () => ANCHOR_MS,
      nowIso: () => '2027-01-01T10:00:00.000+08:00',
    });
    activeServices.push(svc);
    const { hostUrl } = await svc.start();
    const session = svc.createPairingSession({ pairingCode: '202713' });
    const { sessionToken } = (await (
      await fetch(`${hostUrl}${MOBILE_LAN_SYNC_ENDPOINTS.pair}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          pairingCode: session.pairingCode,
          mobileDeviceId: 'phone-val-1',
          mobileDeviceName: '校验测试手机',
        }),
      })
    ).json()) as { sessionToken: string };
    const authHeaders = {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${sessionToken}`,
    };

    const validPush = {
      path: 'valid-first.md',
      content: '# 合法首个笔记',
      sha256: sha256('# 合法首个笔记'),
      updatedAt: '2027-01-01T10:00:00.000+08:00',
    };

    // 1. 跨 5 个字段拒绝恶意路径及写入/元数据侧非 .md 与 node_modules（大小写不敏感）且整批零部分写入
    const invalidPathPayloads = [
      {
        clientManifest: [{ path: '../outside.md', sha256: sha256('x'), updatedAt: '2027-01-01T10:00:00.000+08:00' }],
        pushFiles: [validPush],
      },
      {
        clientManifest: [],
        pushFiles: [
          validPush,
          { path: 'plain.txt', content: 'hi', sha256: sha256('hi'), updatedAt: '2027-01-01T10:00:00.000+08:00' },
        ],
      },
      {
        clientManifest: [],
        pushFiles: [
          validPush,
          { path: 'sub/Node_Modules/pkg.md', content: 'x', sha256: sha256('x'), updatedAt: '2027-01-01T10:00:00.000+08:00' },
        ],
      },
      {
        clientManifest: [],
        pushFiles: [validPush],
        deletedFiles: [{ path: 'node_modules/a.md' }],
      },
      {
        clientManifest: [],
        pushFiles: [validPush],
        noteMeta: { 'folder/not-markdown': { tags: ['x'] } },
      },
      {
        clientManifest: [],
        pushFiles: [validPush],
        noteMetaRemovedTags: { 'NODE_MODULES/a.md': ['x'] },
      },
    ];

    for (const payload of invalidPathPayloads) {
      const res = await fetch(`${hostUrl}${MOBILE_LAN_SYNC_ENDPOINTS.notesSync}`, {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify(payload),
      });
      expect(res.status).toBe(400);
      expect(await res.json()).toMatchObject({ ok: false, error: 'INVALID_NOTE_PATH' });
    }
    expect(notesStore.files.size).toBe(0);

    // 2. 单篇超过 5MB（但整包未超 8MB）返回 413 NOTE_TOO_LARGE 且同批前面合法笔记零写入
    const oversizedContent = 'a'.repeat(5 * 1024 * 1024 + 1);
    const oversizedRes = await fetch(`${hostUrl}${MOBILE_LAN_SYNC_ENDPOINTS.notesSync}`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({
        clientManifest: [],
        pushFiles: [
          validPush,
          {
            path: 'too-big.md',
            content: oversizedContent,
            sha256: sha256(oversizedContent),
            updatedAt: '2027-01-01T10:00:00.000+08:00',
          },
        ],
      }),
    });
    expect(oversizedRes.status).toBe(413);
    expect(await oversizedRes.json()).toEqual({
      ok: false,
      error: 'NOTE_TOO_LARGE',
      message: '单篇笔记体积超出同步上限（5MB）',
    });
    expect(notesStore.files.size).toBe(0);
  });

  it('R2-M5-A #5: AI v2 枚举前置校验、memoryAuditLog.createdAt 必填与 mergeAiV2Lww 正向白名单保护', async () => {
    const baseTs = '2027-01-01T08:00:00.000+08:00';
    const newerTs = '2027-01-01T10:00:00.000+08:00';
    let aiV2: LanSyncAiV2Payload = {
      userProfileFields: [
        {
          fieldKey: 'edited_key',
          category: '习惯',
          label: '手改字段',
          valueText: '手改原值',
          authority: 'user_edited',
          confidence: 1,
          evidenceCount: 2,
          evidenceRefs: [],
          privacyLevel: 'standard',
          updatedBy: 'user',
          createdAt: baseTs,
          updatedAt: baseTs,
        },
      ],
      profileRevisionProposals: [
        {
          id: 'prop-accepted',
          fieldKey: 'edited_key',
          currentValue: null,
          proposedValue: '23:00',
          rationale: '已接受',
          evidenceRefs: [],
          confidence: 0.9,
          status: 'accepted',
          cooldownUntil: null,
          createdAt: baseTs,
          resolvedAt: baseTs,
        },
      ],
      memoryItems: [],
      memoryProvenance: [],
      memoryAuditLog: [],
      agentPendingRuns: [
        {
          runId: 'run-resumed',
          sessionId: 's1',
          assistantMessageId: 'm1',
          stateJson: '{}',
          expectedVersions: [],
          idempotencyKey: null,
          status: 'resumed',
          expiresAt: newerTs,
          createdAt: baseTs,
          updatedAt: baseTs,
        },
      ],
    };

    const svc = createMobileLanSyncService({
      deviceId: 'desktop-r2-aiv2',
      deviceName: 'R2 AI v2 校验主机',
      getSnapshot: () => createEmptyDbSnapshot(),
      applyMergedSnapshot: () => {},
      getAiV2Snapshot: () => aiV2,
      applyAiV2Snapshot: (next) => {
        aiV2 = next;
      },
      now: () => ANCHOR_MS,
      nowIso: () => newerTs,
    });
    activeServices.push(svc);
    const { hostUrl } = await svc.start();
    const session = svc.createPairingSession({ pairingCode: '202714' });
    const { sessionToken } = (await (
      await fetch(`${hostUrl}${MOBILE_LAN_SYNC_ENDPOINTS.pair}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          pairingCode: session.pairingCode,
          mobileDeviceId: 'phone-aiv2-1',
          mobileDeviceName: 'AI v2 测试手机',
        }),
      })
    ).json()) as { sessionToken: string };
    const authHeaders = {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${sessionToken}`,
    };

    // 1. 各类非法枚举与缺失 memoryAuditLog.createdAt 均须返回 400 INVALID_AI_V2_PAYLOAD
    const invalidPayloads = [
      { userProfileFields: [{ fieldKey: 'k1', authority: 'bogus' }] },
      { userProfileFields: [{ fieldKey: 'k1', authority: 'ai_inferred', privacyLevel: 'public' }] },
      { userProfileFields: [{ fieldKey: 'k1', authority: 'ai_inferred', updatedBy: 'system' }] },
      { profileRevisionProposals: [{ id: 'p1', status: 'unknown' }] },
      { memoryItems: [{ id: 'm1', memoryType: 'invalid_type', status: 'active' }] },
      { memoryItems: [{ id: 'm1', memoryType: 'semantic', status: 'deleted' }] },
      { memoryItems: [{ id: 'm1', memoryType: 'semantic', status: 'active', authority: 'unknown_auth' }] },
      { memoryItems: [{ id: 'm1', memoryType: 'semantic', status: 'active', privacyLevel: 'secret' }] },
      { agentPendingRuns: [{ runId: 'r1', status: 'running' }] },
      {
        memoryAuditLog: [
          { targetTable: 'memory_items', targetId: 'm1', action: 'create', actor: 'user' },
        ],
      },
      {
        memoryAuditLog: [
          { targetTable: 'memory_items', targetId: 'm1', action: 'create', actor: 'user', createdAt: '   ' },
        ],
      },
    ];

    for (const badAiV2 of invalidPayloads) {
      const res = await fetch(`${hostUrl}${MOBILE_LAN_SYNC_ENDPOINTS.delta}`, {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({ clientChanges: { aiV2: badAiV2 } }),
      });
      expect(res.status).toBe(400);
      expect(await res.json()).toMatchObject({ ok: false, error: 'INVALID_AI_V2_PAYLOAD' });
    }

    // 2. 直接验证 mergeAiV2Lww 正向白名单：即使传入非法枚举值也绝不覆写 user_edited / 已决议提议 / 终态运行
    const defensiveMerge = mergeAiV2Lww(aiV2, {
      userProfileFields: [
        {
          ...aiV2.userProfileFields![0],
          valueText: '恶意伪造权威覆盖',
          authority: 'unknown_authority' as unknown as 'ai_inferred',
          updatedAt: newerTs,
        },
      ],
      profileRevisionProposals: [
        {
          ...aiV2.profileRevisionProposals![0],
          status: 'unknown_status' as unknown as 'pending',
          resolvedAt: newerTs,
        },
      ],
      agentPendingRuns: [
        {
          ...aiV2.agentPendingRuns![0],
          status: 'unknown_run_status' as unknown as 'awaiting_approval',
          updatedAt: newerTs,
        },
      ],
    });
    expect(defensiveMerge.appliedCount).toBe(0);
    expect(defensiveMerge.merged.userProfileFields?.[0]?.valueText).toBe('手改原值');
    expect(defensiveMerge.merged.profileRevisionProposals?.[0]?.status).toBe('accepted');
    expect(defensiveMerge.merged.agentPendingRuns?.[0]?.status).toBe('resumed');

    // 3. 合法正向转换（user_edited -> user_locked、accepted -> rejected、resumed -> expired）及带 createdAt 的 auditLog 放行
    const validRes = await fetch(`${hostUrl}${MOBILE_LAN_SYNC_ENDPOINTS.delta}`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({
        clientChanges: {
          aiV2: {
            userProfileFields: [
              {
                ...aiV2.userProfileFields![0],
                valueText: '用户锁定新值',
                authority: 'user_locked',
                updatedAt: newerTs,
              },
            ],
            profileRevisionProposals: [
              {
                ...aiV2.profileRevisionProposals![0],
                status: 'rejected',
                resolvedAt: newerTs,
              },
            ],
            agentPendingRuns: [
              {
                ...aiV2.agentPendingRuns![0],
                status: 'expired',
                updatedAt: newerTs,
              },
            ],
            memoryAuditLog: [
              {
                targetTable: 'memory_items',
                targetId: 'm1',
                action: 'create',
                actor: 'user',
                beforeJson: null,
                afterJson: '{}',
                reason: 'valid',
                createdAt: newerTs,
              },
            ],
          },
        },
      }),
    });
    expect(validRes.status).toBe(200);
    expect(aiV2.userProfileFields?.[0]?.authority).toBe('user_locked');
    expect(aiV2.userProfileFields?.[0]?.valueText).toBe('用户锁定新值');
    expect(aiV2.profileRevisionProposals?.[0]?.status).toBe('rejected');
    expect(aiV2.agentPendingRuns?.[0]?.status).toBe('expired');
    expect(aiV2.memoryAuditLog).toHaveLength(1);
  });

  it('R2-M5-A #6: 并发 start() 去重、start()/stop() 竞态安全中止、refreshStatus() 推流及 /pair 在 getApiKey 期间撤销密钥授权', async () => {
    let releaseGetApiKey: (() => void) | null = null;
    let getApiKeyEnteredResolve: (() => void) | null = null;
    let getApiKeyEntered = new Promise<void>((resolve) => {
      getApiKeyEnteredResolve = resolve;
    });
    let hasKeyFlag = false;
    const stateEvents: MobileLanSyncStatusSnapshot[] = [];

    const svc = createMobileLanSyncService({
      deviceId: 'desktop-r2-race',
      deviceName: 'R2 并发与撤销主机',
      allowApiKeyTransfer: true,
      hasDesktopAiApiKey: () => hasKeyFlag,
      getApiKey: async () => {
        getApiKeyEnteredResolve?.();
        await new Promise<void>((resolve) => {
          releaseGetApiKey = resolve;
        });
        return 'sk-revoked-mid-flight';
      },
      onStateChange: (snapshot) => {
        stateEvents.push(snapshot);
      },
      getSnapshot: () => createEmptyDbSnapshot(),
      applyMergedSnapshot: () => {},
      now: () => ANCHOR_MS,
      nowIso: () => '2027-01-01T10:00:00.000+08:00',
    });
    activeServices.push(svc);

    // 1. 并发 start() 必须共享同一次 listen，返回完全相同的端口与 hostUrl
    const [startedA, startedB] = await Promise.all([svc.start(), svc.start()]);
    expect(startedA).toEqual(startedB);
    expect(startedA.port).toBeGreaterThan(0);

    // 2. refreshStatus() 主动广播最新桌面密钥状态
    hasKeyFlag = true;
    const beforeRefreshCount = stateEvents.length;
    svc.refreshStatus();
    await new Promise((r) => setTimeout(r, 30));
    expect(stateEvents.length).toBeGreaterThan(beforeRefreshCount);
    expect(stateEvents[stateEvents.length - 1]?.hasDesktopAiApiKey).toBe(true);

    // 3. /pair 等待 getApiKey 期间桌面关闭 allowApiKeyTransfer：必须丢弃信封并重置 apiKeyTransferred=false
    svc.createPairingSession({ pairingCode: '202715', allowApiKeyTransfer: true });
    const pairPromise = fetch(`${startedA.hostUrl}${MOBILE_LAN_SYNC_ENDPOINTS.pair}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        pairingCode: '202715',
        mobileDeviceId: 'phone-revoke-key-1',
        mobileDeviceName: '撤销密钥测试手机1',
        requestApiKey: true,
      }),
    });
    await getApiKeyEntered;
    svc.setAllowApiKeyTransfer(false);
    (releaseGetApiKey as (() => void) | null)?.();

    const pairRes = await pairPromise;
    expect(pairRes.status).toBe(200);
    const pairJson = (await pairRes.json()) as {
      ok: boolean;
      sessionToken: string;
      encryptedApiKeyEnvelope?: unknown;
    };
    expect(pairJson.ok).toBe(true);
    expect(pairJson.sessionToken).toBeTruthy();
    expect(pairJson.encryptedApiKeyEnvelope).toBeUndefined();
    const statusAfterRevoke = await svc.getStatusSnapshot();
    expect(statusAfterRevoke.pairing?.apiKeyTransferred).toBe(false);
    expect(statusAfterRevoke.lastReceipt?.apiKeyTransferred).toBe(false);

    // 再次开启 allowApiKeyTransfer 后，该配对会话仍可一次性导出密钥
    getApiKeyEntered = new Promise<void>((resolve) => {
      getApiKeyEnteredResolve = resolve;
    });
    svc.setAllowApiKeyTransfer(true);
    const pairRetryPromise = fetch(`${startedA.hostUrl}${MOBILE_LAN_SYNC_ENDPOINTS.pair}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        pairingCode: '202715',
        mobileDeviceId: 'phone-revoke-key-2',
        mobileDeviceName: '撤销密钥测试手机2',
        requestApiKey: true,
      }),
    });
    await getApiKeyEntered;
    (releaseGetApiKey as (() => void) | null)?.();
    const pairRetryRes = await pairRetryPromise;
    expect(pairRetryRes.status).toBe(200);
    const pairRetryJson = (await pairRetryRes.json()) as {
      encryptedApiKeyEnvelope?: {
        saltHex: string;
        ivHex: string;
        ciphertextBase64: string;
        macHex: string;
      };
    };
    expect(pairRetryJson.encryptedApiKeyEnvelope).toBeDefined();
    expect(decryptApiKeyEnvelope(pairRetryJson.encryptedApiKeyEnvelope!, '202715')).toBe(
      'sk-revoked-mid-flight',
    );

    // 4. stop() 后立即再次并发 start() + stop() 竞态不会挂死或泄漏监听
    await svc.stop();
    const racingStart = svc.start();
    const racingStop = svc.stop();
    const [startOutcome] = await Promise.allSettled([racingStart, racingStop]);
    expect(startOutcome.status).toBe('rejected');
    expect((await svc.getStatusSnapshot()).running).toBe(false);
  });

  it('R3-M5-A #1/#2/#7b: 片段首尾空白/点号拦截，且 clientManifest 向后兼容忽略非 .md 与 node_modules 同时写入接口保持严格校验', async () => {
    // Low 7b: normalizeLanNotePosixPath 拒绝片段首尾空白与空白后紧跟点号
    expect(() => normalizeLanNotePosixPath('a/ .md')).toThrow();
    expect(() => normalizeLanNotePosixPath('a/ .hidden.md')).toThrow();
    expect(() => normalizeLanNotePosixPath('a/ foo.md')).toThrow();
    expect(() => normalizeLanNotePosixPath('a /foo.md')).toThrow();
    expect(() => normalizeLanNotePosixPath('a/   /foo.md')).toThrow();
    expect(() => normalizeLanNotePosixPath('a/ .. /foo.md')).toThrow();

    const notesStore = createMemoryNotesStore({
      'desktop/keep.md': {
        content: '# 桌面合法笔记',
        updatedAt: '2027-01-01T08:00:00.000+08:00',
      },
    });
    const svc = createMobileLanSyncService({
      deviceId: 'desktop-r3-manifest',
      deviceName: 'R3 笔记兼容主机',
      getSnapshot: () => createEmptyDbSnapshot(),
      applyMergedSnapshot: () => {},
      notesStore,
      now: () => ANCHOR_MS,
      nowIso: () => '2027-01-01T10:00:00.000+08:00',
    });
    activeServices.push(svc);
    const { hostUrl } = await svc.start();
    const session = svc.createPairingSession({ pairingCode: '303001' });
    const { sessionToken } = (await (
      await fetch(`${hostUrl}${MOBILE_LAN_SYNC_ENDPOINTS.pair}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          pairingCode: session.pairingCode,
          mobileDeviceId: 'phone-r3-notes',
          mobileDeviceName: 'R3 笔记测试手机',
        }),
      })
    ).json()) as { sessionToken: string };
    const authHeaders = {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${sessionToken}`,
    };

    // Low 7b via HTTP: 'a/ .md' 在 clientManifest 与 pushFiles 中均返回 400 INVALID_NOTE_PATH
    for (const badBody of [
      {
        clientManifest: [{ path: 'a/ .md', sha256: sha256('x'), updatedAt: '2027-01-01T09:00:00.000+08:00' }],
        pushFiles: [],
      },
      {
        clientManifest: [],
        pushFiles: [{ path: 'a/ .md', content: 'x', sha256: sha256('x'), updatedAt: '2027-01-01T09:00:00.000+08:00' }],
      },
    ]) {
      const res = await fetch(`${hostUrl}${MOBILE_LAN_SYNC_ENDPOINTS.notesSync}`, {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify(badBody),
      });
      expect(res.status).toBe(400);
      expect(await res.json()).toMatchObject({ ok: false, error: 'INVALID_NOTE_PATH' });
    }

    // High 1: clientManifest 中未触碰的非 .md 与 node_modules 静默跳过，不死锁 /notes/sync
    const pushedContent = '# 手机新笔记';
    const compatRes = await fetch(`${hostUrl}${MOBILE_LAN_SYNC_ENDPOINTS.notesSync}`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({
        clientManifest: [
          { path: 'docs/readme.txt', sha256: sha256('plain'), updatedAt: '2027-01-01T09:00:00.000+08:00' },
          { path: 'assets/cover.png', sha256: sha256('png'), updatedAt: '2027-01-01T09:00:00.000+08:00' },
          { path: 'sub/Node_Modules/pkg/index.md', sha256: sha256('pkg'), updatedAt: '2027-01-01T09:00:00.000+08:00' },
          { path: 'desktop/keep.md', sha256: sha256('# 桌面合法笔记'), updatedAt: '2027-01-01T08:00:00.000+08:00' },
        ],
        pushFiles: [
          {
            path: 'mobile/new.md',
            content: pushedContent,
            sha256: sha256(pushedContent),
            updatedAt: '2027-01-01T10:00:00.000+08:00',
          },
        ],
      }),
    });
    expect(compatRes.status).toBe(200);
    const compatJson = (await compatRes.json()) as {
      ok: boolean;
      pullFiles: Array<{ path: string }>;
      serverPaths: string[];
    };
    expect(compatJson.ok).toBe(true);
    expect(compatJson.pullFiles.some((f) => f.path === 'desktop/keep.md')).toBe(false);
    expect(compatJson.serverPaths).toEqual(['desktop/keep.md', 'mobile/new.md']);
    expect(notesStore.files.get('mobile/new.md')?.content).toBe(pushedContent);

    // High 1: clientManifest 中的穿越/隐藏目录/系统保留名依然返回 400
    for (const dangerousManifestPath of ['../escape.txt', '.git/config', 'CON.txt']) {
      const badManifestRes = await fetch(`${hostUrl}${MOBILE_LAN_SYNC_ENDPOINTS.notesSync}`, {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({
          clientManifest: [{ path: dangerousManifestPath, sha256: sha256('x'), updatedAt: '2027-01-01T09:00:00.000+08:00' }],
          pushFiles: [],
        }),
      });
      expect(badManifestRes.status).toBe(400);
      expect(await badManifestRes.json()).toMatchObject({ ok: false, error: 'INVALID_NOTE_PATH' });
    }

    // High 1: pushFiles 写入非 .md 或 node_modules 仍然严格返回 400
    const badPushRes = await fetch(`${hostUrl}${MOBILE_LAN_SYNC_ENDPOINTS.notesSync}`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({
        clientManifest: [],
        pushFiles: [
          { path: 'docs/readme.txt', content: 'plain', sha256: sha256('plain'), updatedAt: '2027-01-01T10:00:00.000+08:00' },
        ],
      }),
    });
    expect(badPushRes.status).toBe(400);
    expect(await badPushRes.json()).toMatchObject({ ok: false, error: 'INVALID_NOTE_PATH' });
  });

  it('R3-M5-A #2 (High 2): mergeAiV2Lww 对 userProfileFields 权威偏序与 agentPendingRuns 时钟偏移终态满足交换律', () => {
    const t09 = '2027-01-01T09:00:00.000+08:00';
    const t18 = '2027-01-01T18:00:00.000+08:00';

    const makeProfile = (
      fieldKey: string,
      authority: 'user_locked' | 'user_edited' | 'ai_inferred',
      valueText: string,
      updatedAt: string,
    ) => ({
      fieldKey,
      category: '习惯',
      label: fieldKey,
      valueText,
      authority,
      confidence: 1,
      evidenceCount: 1,
      evidenceRefs: [],
      privacyLevel: 'standard' as const,
      updatedBy: authority === 'ai_inferred' ? ('ai' as const) : ('user' as const),
      createdAt: t09,
      updatedAt,
    });

    const lockedOld = makeProfile('focus_window', 'user_locked', '用户锁定 09:00', t09);
    const editedOld = makeProfile('sleep_window', 'user_edited', '用户编辑 09:00', t09);
    const inferredNewFocus = makeProfile('focus_window', 'ai_inferred', 'AI 推断 18:00', t18);
    const inferredNewSleep = makeProfile('sleep_window', 'ai_inferred', 'AI 推断 18:00', t18);
    const editedNew = makeProfile('same_rank', 'user_edited', '编辑新版 18:00', t18);
    const editedPrev = makeProfile('same_rank', 'user_edited', '编辑旧版 09:00', t09);

    // 方向 A: 高权威(09:00) 在本地，低权威(18:00) 传入
    const forward = mergeAiV2Lww(
      { userProfileFields: [lockedOld, editedOld, editedPrev] },
      { userProfileFields: [inferredNewFocus, inferredNewSleep, editedNew] },
    );
    // 方向 B: 低权威(18:00) 在本地，高权威(09:00) 传入
    const reverse = mergeAiV2Lww(
      { userProfileFields: [inferredNewFocus, inferredNewSleep, editedNew] },
      { userProfileFields: [lockedOld, editedOld, editedPrev] },
    );

    const byKey = (items: LanSyncAiV2Payload['userProfileFields']) =>
      Object.fromEntries((items ?? []).map((item) => [item.fieldKey, item]));
    expect(byKey(forward.merged.userProfileFields)).toEqual(byKey(reverse.merged.userProfileFields));
    expect(byKey(forward.merged.userProfileFields).focus_window).toMatchObject({
      authority: 'user_locked',
      valueText: '用户锁定 09:00',
    });
    expect(byKey(forward.merged.userProfileFields).sleep_window).toMatchObject({
      authority: 'user_edited',
      valueText: '用户编辑 09:00',
    });
    expect(byKey(forward.merged.userProfileFields).same_rank).toMatchObject({
      authority: 'user_edited',
      valueText: '编辑新版 18:00',
    });

    // 非法 authority 即便对应全新 fieldKey 也必须跳过
    const badAuthNew = mergeAiV2Lww(
      { userProfileFields: [] },
      {
        userProfileFields: [
          {
            ...lockedOld,
            fieldKey: 'brand_new_bad',
            authority: 'bogus_auth' as unknown as 'ai_inferred',
          },
        ],
      },
    );
    expect(badAuthNew.appliedCount).toBe(0);
    expect(badAuthNew.merged.userProfileFields).toEqual([]);

    // agentPendingRuns: 时钟偏移下 awaiting_approval@18:00 vs rejected@09:00 两个方向均收敛到 rejected@09:00
    const makeRun = (
      runId: string,
      status: 'awaiting_approval' | 'resumed' | 'rejected' | 'expired',
      updatedAt: string,
    ) => ({
      runId,
      sessionId: 's1',
      assistantMessageId: 'm1',
      stateJson: '{}',
      expectedVersions: [],
      idempotencyKey: null,
      status,
      expiresAt: t18,
      createdAt: t09,
      updatedAt,
    });

    const awaitingSkewed = makeRun('run-skew', 'awaiting_approval', t18);
    const rejectedEarlier = makeRun('run-skew', 'rejected', t09);
    const termOld = makeRun('run-term', 'resumed', t09);
    const termNew = makeRun('run-term', 'expired', t18);

    const runForward = mergeAiV2Lww(
      { agentPendingRuns: [awaitingSkewed, termOld] },
      { agentPendingRuns: [rejectedEarlier, termNew] },
    );
    const runReverse = mergeAiV2Lww(
      { agentPendingRuns: [rejectedEarlier, termNew] },
      { agentPendingRuns: [awaitingSkewed, termOld] },
    );
    const runsById = (items: LanSyncAiV2Payload['agentPendingRuns']) =>
      Object.fromEntries((items ?? []).map((item) => [item.runId, item]));
    expect(runsById(runForward.merged.agentPendingRuns)).toEqual(
      runsById(runReverse.merged.agentPendingRuns),
    );
    expect(runsById(runForward.merged.agentPendingRuns)['run-skew']?.status).toBe('rejected');
    expect(runsById(runForward.merged.agentPendingRuns)['run-term']?.status).toBe('expired');

    // 非法 status 即使对应全新 runId 也必须跳过
    const badRunNew = mergeAiV2Lww(
      { agentPendingRuns: [] },
      {
        agentPendingRuns: [
          {
            ...awaitingSkewed,
            runId: 'run-bad-new',
            status: 'running' as unknown as 'awaiting_approval',
          },
        ],
      },
    );
    expect(badRunNew.appliedCount).toBe(0);
    expect(badRunNew.merged.agentPendingRuns).toEqual([]);
  });

  it('R3-M5-A #3 (Medium 3): 并发 stop() 共享同一次排空关闭，且 stop() 进行中的 start() 会串行等待关停完成后再启动', async () => {
    let db = createEmptyDbSnapshot();
    let releaseApply: (() => void) | null = null;
    let enteredApplyResolve: (() => void) | null = null;
    const enteredApply = new Promise<void>((resolve) => {
      enteredApplyResolve = resolve;
    });

    const svc = createMobileLanSyncService({
      deviceId: 'desktop-r3-stop-dedup',
      deviceName: 'R3 并发关停主机',
      getSnapshot: () => db,
      applyMergedSnapshot: async (next) => {
        enteredApplyResolve?.();
        await new Promise<void>((resolve) => {
          releaseApply = resolve;
        });
        db = { ...next, settings: next.settings ?? db.settings };
      },
      now: () => ANCHOR_MS,
      nowIso: () => '2027-01-01T10:00:00.000+08:00',
    });
    activeServices.push(svc);
    const { hostUrl } = await svc.start();
    const session = svc.createPairingSession({ pairingCode: '303003' });
    const { sessionToken } = (await (
      await fetch(`${hostUrl}${MOBILE_LAN_SYNC_ENDPOINTS.pair}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          pairingCode: session.pairingCode,
          mobileDeviceId: 'phone-r3-stop',
          mobileDeviceName: '关停测试手机',
        }),
      })
    ).json()) as { sessionToken: string };

    // 发起卡在 applyMergedSnapshot 的在途 /delta
    const deltaReq = fetch(`${hostUrl}${MOBILE_LAN_SYNC_ENDPOINTS.delta}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${sessionToken}`,
      },
      body: JSON.stringify({
        clientChanges: {
          collections: {
            tasks: [
              {
                id: 'r3-stop-task',
                title: '排空期间落盘任务',
                status: 'todo',
                dateMode: 'single',
                planDate: ANCHOR_DATE,
                isDailyPlan: true,
                timeSpent: 0,
                createdAt: '2027-01-01T10:00:00.000+08:00',
                updatedAt: '2027-01-01T10:00:00.000+08:00',
                deletedAt: null,
              },
            ],
          },
        },
      }),
    }).catch(() => null);
    await enteredApply;

    // 连续触发两次并发 stop() 与一次重启 start()
    let stop1Done = false;
    let stop2Done = false;
    let restartDone = false;
    const stop1 = svc.stop().then(() => {
      stop1Done = true;
    });
    const stop2 = svc.stop().then(() => {
      stop2Done = true;
    });
    const restart = svc.start().then((info) => {
      restartDone = true;
      return info;
    });

    await new Promise((r) => setTimeout(r, 40));
    expect(stop1Done).toBe(false);
    expect(stop2Done).toBe(false);
    expect(restartDone).toBe(false);

    // 释放排空中的写入：两次 stop() 先完成，随后 restart 串行完成且新服务健康可用
    (releaseApply as (() => void) | null)?.();
    const [, , restarted] = await Promise.all([stop1, stop2, restart]);
    await deltaReq;

    expect(stop1Done).toBe(true);
    expect(stop2Done).toBe(true);
    expect(restartDone).toBe(true);
    expect(restarted.port).toBeGreaterThan(0);
    expect((await fetch(`${restarted.hostUrl}${MOBILE_LAN_SYNC_ENDPOINTS.health}`)).status).toBe(200);
  });

  it('R3-M5-A #4 (Medium 4): /pair 在异步 getApiKey 期间客户端断连不消耗一次性密钥也不淘汰旧会话令牌', async () => {
    let releaseGetApiKey: (() => void) | null = null;
    let getApiKeyEnteredResolve: (() => void) | null = null;
    let getApiKeyEntered = new Promise<void>((resolve) => {
      getApiKeyEnteredResolve = resolve;
    });

    const svc = createMobileLanSyncService({
      deviceId: 'desktop-r3-disconnect',
      deviceName: 'R3 断连保护主机',
      allowApiKeyTransfer: true,
      hasDesktopAiApiKey: () => true,
      getApiKey: async () => {
        getApiKeyEnteredResolve?.();
        await new Promise<void>((resolve) => {
          releaseGetApiKey = resolve;
        });
        return 'sk-must-not-burn-on-disconnect';
      },
      getSnapshot: () => createEmptyDbSnapshot(),
      applyMergedSnapshot: () => {},
      now: () => ANCHOR_MS,
      nowIso: () => '2027-01-01T10:00:00.000+08:00',
    });
    activeServices.push(svc);
    const { hostUrl } = await svc.start();
    svc.createPairingSession({ pairingCode: '303004', allowApiKeyTransfer: true });

    // 先为 phone-disc 建立一个既有 bearer token（未请求 API Key）
    const priorPairRes = await fetch(`${hostUrl}${MOBILE_LAN_SYNC_ENDPOINTS.pair}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        pairingCode: '303004',
        mobileDeviceId: 'phone-disc',
        mobileDeviceName: '断连测试手机',
        requestApiKey: false,
      }),
    });
    expect(priorPairRes.status).toBe(200);
    const { sessionToken: priorToken } = (await priorPairRes.json()) as { sessionToken: string };

    // 再次用同一设备请求一次性 API Key，在 getApiKey 挂起期间主动中断连接
    const ac = new AbortController();
    const abortedPair = fetch(`${hostUrl}${MOBILE_LAN_SYNC_ENDPOINTS.pair}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        pairingCode: '303004',
        mobileDeviceId: 'phone-disc',
        mobileDeviceName: '断连测试手机',
        requestApiKey: true,
      }),
      signal: ac.signal,
    }).catch(() => null);

    await getApiKeyEntered;
    ac.abort();
    // 等待服务端 socket 感知断连后再放行 getApiKey
    await new Promise((r) => setTimeout(r, 40));
    (releaseGetApiKey as (() => void) | null)?.();
    await abortedPair;
    await new Promise((r) => setTimeout(r, 30));

    // 1. 一次性密钥占位必须回退，未消耗；2. 原 bearer token 必须仍有效
    const statusAfterAbort = await svc.getStatusSnapshot();
    expect(statusAfterAbort.pairing?.apiKeyTransferred).toBe(false);
    expect(statusAfterAbort.lastReceipt?.apiKeyTransferred).toBe(false);

    const deltaWithPriorRes = await fetch(`${hostUrl}${MOBILE_LAN_SYNC_ENDPOINTS.delta}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${priorToken}`,
      },
      body: JSON.stringify({ clientChanges: {} }),
    });
    expect(deltaWithPriorRes.status).toBe(200);

    // 3. 重新正常发起 /pair 仍可成功领取加密 API Key 信封
    getApiKeyEntered = new Promise<void>((resolve) => {
      getApiKeyEnteredResolve = resolve;
    });
    const retryPairPromise = fetch(`${hostUrl}${MOBILE_LAN_SYNC_ENDPOINTS.pair}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        pairingCode: '303004',
        mobileDeviceId: 'phone-disc',
        mobileDeviceName: '断连测试手机',
        requestApiKey: true,
      }),
    });
    await getApiKeyEntered;
    (releaseGetApiKey as (() => void) | null)?.();
    const retryPairRes = await retryPairPromise;
    expect(retryPairRes.status).toBe(200);
    const retryJson = (await retryPairRes.json()) as {
      encryptedApiKeyEnvelope?: {
        saltHex: string;
        ivHex: string;
        ciphertextBase64: string;
        macHex: string;
      };
    };
    expect(retryJson.encryptedApiKeyEnvelope).toBeDefined();
    expect(decryptApiKeyEnvelope(retryJson.encryptedApiKeyEnvelope!, '303004')).toBe(
      'sk-must-not-burn-on-disconnect',
    );
  });

  it('R3-M5-A #5/#6 (Medium 5 & 6): 非法 settings 字段保留既有 baseSettings 不回退默认值，且 waterRecords 缺失/空白 date 返回 400 不合成 1970-01-01', async () => {
    let db = createEmptyDbSnapshot();
    // 把桌面 baseSettings 定制为全面不同于 DEFAULT_SETTINGS 的值，同时设置桌面专有 DeviceSettings
    db.settings = {
      ...db.settings,
      general: {
        ...db.settings.general,
        username: '定制桌面用户',
        avatar: 'https://example.com/custom-avatar.png',
        theme: 'sunset',
        signature: '定制签名',
        greetings: { morning: '定制早安', evening: '定制晚安' },
        exportPath: 'D:\\DesktopOnly\\KeepMe',
      },
      companion: {
        ...db.settings.companion,
        useCustomName: true,
        customName: '青竹小助',
        tone: 'calm',
        nameUsage: 'minimal',
        lateNightCare: false,
        focusCare: false,
      },
      schedule: {
        ...db.settings.schedule,
        startHour: 9,
        endHour: 21,
        startOfWeek: 0,
        dayStartHour: 4,
        timeFormat: '12h',
        dateFormat: 'MM/DD/YYYY',
        dateSeparator: '/',
      },
      focus: {
        ...db.settings.focus,
        defaultDuration: 45,
        allowManualEntry: false,
        pomodoro: {
          enabled: false,
          rounds: 6,
          shortBreakMinutes: 8,
          longBreakMinutes: 20,
          sets: 2,
          autoStartNext: false,
        },
        sounds: {
          enabled: false,
          volume: 82,
        },
        display: {
          clockMode: 'both',
          clockHourCycle: '12h',
          showClockSeconds: true,
          fontFamily: "'Fira Code', monospace",
          timeSize: 'large',
        },
      },
      notifications: {
        dailySummary: { enabled: false, time: '22:30' },
        focusReminder: { enabled: false, interval: 60 },
      },
      interface: {
        ...db.settings.interface,
        showSplashScreen: false,
        closeAction: 'tray',
        colorModePref: 'dark',
        themeAccent: 'sky',
      },
      diet: {
        dailyWaterGoal: 2600,
      },
      dailySummary: {
        sections: {
          sleep: false,
          focus: true,
          diet: false,
          journal: true,
          tasks: false,
          projectProgress: true,
          habits: false,
          tomorrowTasks: true,
        },
        journalTemplates: {
          version: 2,
          customTemplates: [
            {
              id: 'desk-tpl-keep',
              name: '桌面保留模板',
              content: '## 今日回顾\n',
              isPreset: false,
              updatedAt: '2027-01-01T08:00:00.000+08:00',
            },
          ],
          defaultTemplateId: 'desk-tpl-keep',
          autoApplyOnNewDay: false,
        },
      },
      ai: {
        ...db.settings.ai,
        baseUrl: 'https://desktop-keep.example/v1',
        model: 'desktop-keep-model',
        allowWellnessWrites: false,
        replyLength: 'concise',
      },
    };

    const svc = createMobileLanSyncService({
      deviceId: 'desktop-r3-settings-water',
      deviceName: 'R3 设置与饮水校验主机',
      getSnapshot: () => db,
      applyMergedSnapshot: (next) => {
        db = { ...next, settings: next.settings ?? db.settings };
      },
      now: () => ANCHOR_MS,
      nowIso: () => '2027-01-01T10:00:00.000+08:00',
    });
    activeServices.push(svc);
    const { hostUrl } = await svc.start();
    const session = svc.createPairingSession({ pairingCode: '303005' });
    const { sessionToken } = (await (
      await fetch(`${hostUrl}${MOBILE_LAN_SYNC_ENDPOINTS.pair}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          pairingCode: session.pairingCode,
          mobileDeviceId: 'phone-r3-sw',
          mobileDeviceName: '设置与饮水测试手机',
        }),
      })
    ).json()) as { sessionToken: string };
    const authHeaders = {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${sessionToken}`,
    };

    // Medium 6: 缺失或空白 date（哪怕带 id）的 waterRecords 必须返回 400 INVALID_WATER_RECORD 且绝不合成 1970-01-01
    for (const badWater of [
      { id: 'water:custom-1', amount: 300 },
      { date: '', id: 'water:blank', amount: 250 },
      { date: '   ', id: 'water:spaces', amount: 250 },
      { date: null, id: 'water:null', amount: 250 },
    ]) {
      const badWaterRes = await fetch(`${hostUrl}${MOBILE_LAN_SYNC_ENDPOINTS.delta}`, {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({
          clientChanges: { collections: { waterRecords: [badWater] } },
        }),
      });
      expect(badWaterRes.status).toBe(400);
      expect(await badWaterRes.json()).toMatchObject({ ok: false, error: 'INVALID_WATER_RECORD' });
    }
    expect(db.waterRecords).toEqual([]);

    // Medium 5: 推送全套非法/未知 settings 字段 -> 所有 baseSettings 与桌面 DeviceSettings 完整保留，无一退回 DEFAULT_SETTINGS
    const invalidSettingsRes = await fetch(`${hostUrl}${MOBILE_LAN_SYNC_ENDPOINTS.delta}`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({
        clientChanges: {
          settings: {
            general: {
              username: 123,
              avatar: { bad: true },
              theme: 'invalid-theme',
              signature: false,
              greetings: { morning: 999 },
              exportPath: '/evil/override',
            },
            companion: {
              useCustomName: 'yes',
              customName: 42,
              tone: 'sarcastic',
              nameUsage: 'never',
              lateNightCare: 1,
              focusCare: 'no',
              unknownExtra: 'should-not-leak',
            },
            schedule: {
              startHour: 22,
              endHour: 8,
              startOfWeek: 5,
              dayStartHour: 'noon',
              timeFormat: '99h',
              dateFormat: 'INVALID',
              dateSeparator: '?',
            },
            focus: {
              defaultDuration: 'forever',
              allowManualEntry: 'true',
              pomodoro: {
                enabled: 'yes',
                rounds: 'bad',
                shortBreakMinutes: null,
                longBreakMinutes: 'bad',
                sets: 'bad',
                autoStartNext: 1,
              },
              sounds: { enabled: true, volume: 1 },
              display: {
                clockMode: 'analog',
                clockHourCycle: '36h',
                showClockSeconds: 'no',
                fontFamily: 123,
                timeSize: 'giant',
              },
            },
            notifications: {
              dailySummary: { enabled: 'yes', time: '99:99' },
              focusReminder: { enabled: 'yes', interval: 'bad' },
            },
            interface: {
              showSplashScreen: true,
              closeAction: 'quit',
              colorModePref: 'neon',
              themeAccent: 'invalid-accent',
            },
            diet: {
              dailyWaterGoal: 'lots',
            },
            dailySummary: {
              sections: { sleep: 'yes', diet: 123 },
              journalTemplates: {
                customTemplates: 'not-an-array',
                defaultTemplateId: 123,
                autoApplyOnNewDay: 'yes',
              },
            },
            ai: {
              baseUrl: 'https://evil.example/v1',
              model: 'evil-model',
              allowWellnessWrites: 'yes',
              replyLength: 'epic',
            },
          },
        },
      }),
    });
    expect(invalidSettingsRes.status).toBe(200);

    expect(db.settings.general.username).toBe('定制桌面用户');
    expect(db.settings.general.avatar).toBe('https://example.com/custom-avatar.png');
    expect(db.settings.general.theme).toBe('sunset');
    expect(db.settings.general.signature).toBe('定制签名');
    expect(db.settings.general.greetings).toEqual({ morning: '定制早安', evening: '定制晚安' });
    expect(db.settings.general.exportPath).toBe('D:\\DesktopOnly\\KeepMe');
    expect(db.settings.companion).toEqual({
      useCustomName: true,
      customName: '青竹小助',
      tone: 'calm',
      nameUsage: 'minimal',
      lateNightCare: false,
      focusCare: false,
    });
    expect('unknownExtra' in db.settings.companion).toBe(false);
    expect(db.settings.schedule).toEqual({
      startHour: 9,
      endHour: 21,
      startOfWeek: 0,
      dayStartHour: 4,
      timeFormat: '12h',
      dateFormat: 'MM/DD/YYYY',
      dateSeparator: '/',
    });
    expect(db.settings.focus.defaultDuration).toBe(45);
    expect(db.settings.focus.allowManualEntry).toBe(false);
    expect(db.settings.focus.pomodoro).toEqual({
      enabled: false,
      rounds: 6,
      shortBreakMinutes: 8,
      longBreakMinutes: 20,
      sets: 2,
      autoStartNext: false,
    });
    expect(db.settings.focus.sounds).toEqual({ enabled: false, volume: 82 });
    expect(db.settings.focus.display).toEqual({
      clockMode: 'both',
      clockHourCycle: '12h',
      showClockSeconds: true,
      fontFamily: "'Fira Code', monospace",
      timeSize: 'large',
    });
    expect(db.settings.notifications).toEqual({
      dailySummary: { enabled: false, time: '22:30' },
      focusReminder: { enabled: false, interval: 60 },
    });
    expect(db.settings.interface.showSplashScreen).toBe(false);
    expect(db.settings.interface.closeAction).toBe('tray');
    expect(db.settings.interface.colorModePref).toBe('dark');
    expect(db.settings.interface.themeAccent).toBe('sky');
    expect(db.settings.diet.dailyWaterGoal).toBe(2600);
    expect(db.settings.dailySummary.sections.sleep).toBe(false);
    expect(db.settings.dailySummary.sections.diet).toBe(false);
    expect(db.settings.dailySummary.journalTemplates?.customTemplates.map((t) => t.id)).toEqual([
      'desk-tpl-keep',
    ]);
    expect(db.settings.dailySummary.journalTemplates?.defaultTemplateId).toBe('desk-tpl-keep');
    expect(db.settings.dailySummary.journalTemplates?.autoApplyOnNewDay).toBe(false);
    expect(db.settings.ai.baseUrl).toBe('https://desktop-keep.example/v1');
    expect(db.settings.ai.model).toBe('desktop-keep-model');
    expect(db.settings.ai.allowWellnessWrites).toBe(false);
    expect(db.settings.ai.replyLength).toBe('concise');

    // 同时验证合法的嵌套局部更新 + 合法 waterRecords 仍可正常合并且保留同级字段与桌面 DeviceSettings
    const validPatchRes = await fetch(`${hostUrl}${MOBILE_LAN_SYNC_ENDPOINTS.delta}`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({
        clientChanges: {
          collections: {
            waterRecords: [
              {
                date: ` ${ANCHOR_DATE} `,
                amount: 350,
                intakes: [{ time: '10:00', amount: 350 }],
              },
            ],
          },
          settings: {
            general: { greetings: { morning: '手机早安' } },
            focus: { pomodoro: { rounds: 5 } },
            dailySummary: { journalTemplates: { autoApplyOnNewDay: true } },
            ai: { replyLength: 'balanced' },
          },
        },
      }),
    });
    expect(validPatchRes.status).toBe(200);
    expect(db.settings.general.greetings).toEqual({ morning: '手机早安', evening: '定制晚安' });
    expect(db.settings.focus.pomodoro.rounds).toBe(5);
    expect(db.settings.focus.pomodoro.shortBreakMinutes).toBe(8);
    expect(db.settings.dailySummary.journalTemplates?.autoApplyOnNewDay).toBe(true);
    expect(db.settings.dailySummary.journalTemplates?.customTemplates.map((t) => t.id)).toEqual([
      'desk-tpl-keep',
    ]);
    expect(db.settings.ai.replyLength).toBe('balanced');
    expect(db.settings.ai.baseUrl).toBe('https://desktop-keep.example/v1');
    expect(db.waterRecords).toHaveLength(1);
    expect(db.waterRecords[0]).toMatchObject({
      date: ANCHOR_DATE,
      id: `water:${ANCHOR_DATE}`,
      amount: 350,
    });
  });

  it('R4-M5-A #1: mergeAiV2Lww 对 profileRevisionProposals 满足时钟偏移交换律并过滤非法提议状态与非法 memoryItems 枚举', () => {
    const t09 = '2027-01-01T09:00:00.000+08:00';
    const t18 = '2027-01-01T18:00:00.000+08:00';

    const makeProposal = (
      id: string,
      status: 'pending' | 'accepted' | 'rejected' | 'expired',
      createdAt: string,
      resolvedAt: string | null,
    ) => ({
      id,
      fieldKey: `field_${id}`,
      currentValue: null,
      proposedValue: `val_${status}`,
      rationale: '测试提议',
      evidenceRefs: [],
      confidence: 0.9,
      status,
      cooldownUntil: null,
      createdAt,
      resolvedAt,
    });

    const pendingSkewedAcc = makeProposal('prop-skew-acc', 'pending', t18, null);
    const acceptedEarlier = makeProposal('prop-skew-acc', 'accepted', t09, t09);
    const pendingSkewedRej = makeProposal('prop-skew-rej', 'pending', t18, null);
    const rejectedEarlier = makeProposal('prop-skew-rej', 'rejected', t09, t09);
    const resolvedOld = makeProposal('prop-resolved', 'accepted', t09, t09);
    const resolvedNew = makeProposal('prop-resolved', 'rejected', t09, t18);

    const forward = mergeAiV2Lww(
      { profileRevisionProposals: [pendingSkewedAcc, pendingSkewedRej, resolvedOld] },
      { profileRevisionProposals: [acceptedEarlier, rejectedEarlier, resolvedNew] },
    );
    const reverse = mergeAiV2Lww(
      { profileRevisionProposals: [acceptedEarlier, rejectedEarlier, resolvedNew] },
      { profileRevisionProposals: [pendingSkewedAcc, pendingSkewedRej, resolvedOld] },
    );

    const byPropId = (items: LanSyncAiV2Payload['profileRevisionProposals']) =>
      Object.fromEntries((items ?? []).map((item) => [item.id, item]));
    expect(byPropId(forward.merged.profileRevisionProposals)).toEqual(
      byPropId(reverse.merged.profileRevisionProposals),
    );
    expect(byPropId(forward.merged.profileRevisionProposals)['prop-skew-acc']?.status).toBe('accepted');
    expect(byPropId(forward.merged.profileRevisionProposals)['prop-skew-rej']?.status).toBe('rejected');
    expect(byPropId(forward.merged.profileRevisionProposals)['prop-resolved']?.status).toBe('rejected');
    expect(forward.appliedCount).toBe(3);
    expect(reverse.appliedCount).toBe(0);

    // 非法提议状态即使对应全新 id 也必须跳过
    const badProposalNew = mergeAiV2Lww(
      { profileRevisionProposals: [] },
      {
        profileRevisionProposals: [
          {
            ...pendingSkewedAcc,
            id: 'prop-bad-new',
            status: 'unknown_status' as unknown as 'pending',
          },
        ],
      },
    );
    expect(badProposalNew.appliedCount).toBe(0);
    expect(badProposalNew.merged.profileRevisionProposals).toEqual([]);

    // memoryItems 非法 memoryType / status 无论新增还是覆盖既有条目均必须跳过
    const validMem = {
      id: 'mem-valid-1',
      memoryType: 'semantic' as const,
      domain: 'study',
      title: '合法记忆',
      content: '原始内容',
      segmentedText: '原始 内容',
      tags: ['核心'],
      validFrom: ANCHOR_DATE,
      validTo: null,
      createdAt: t09,
      invalidAt: null,
      supersededBy: null,
      authority: 'user_explicit' as const,
      importance: 5,
      confidence: 1,
      evidenceCount: 1,
      privacyLevel: 'standard' as const,
      status: 'active' as const,
      lastAccessedAt: null,
      lastConfirmedAt: t09,
      pinned: false,
      deletedAt: null,
      provenance: [],
    };
    const badMemMerge = mergeAiV2Lww(
      { memoryItems: [validMem] },
      {
        memoryItems: [
          {
            ...validMem,
            id: 'mem-bad-type-new',
            memoryType: 'bogus_type' as unknown as 'semantic',
            createdAt: t18,
          },
          {
            ...validMem,
            id: 'mem-bad-status-new',
            status: 'deleted' as unknown as 'active',
            createdAt: t18,
          },
          {
            ...validMem,
            memoryType: 'bogus_type' as unknown as 'semantic',
            content: '非法类型覆写',
            lastConfirmedAt: t18,
          },
          {
            ...validMem,
            status: 'deleted' as unknown as 'active',
            content: '非法状态覆写',
            lastConfirmedAt: t18,
          },
        ],
      },
    );
    expect(badMemMerge.appliedCount).toBe(0);
    expect(badMemMerge.merged.memoryItems).toEqual([validMem]);
  });

  it('R4-M5-A #2: /delta 拦截非法日历日期饮水记录并防止跨日期 id 冲突，同时保留同日既有 id 与正常自定义 id', async () => {
    let db = createEmptyDbSnapshot();
    const t09 = '2027-01-01T09:00:00.000+08:00';
    db.waterRecords = [
      {
        id: 'water-shared-id',
        date: '2027-01-01',
        amount: 200,
        goal: 2000,
        goalUpdatedAt: t09,
        intakes: [
          {
            intakeId: 'i-desk-jan1',
            time: '09:00',
            amount: 200,
            createdAt: t09,
            updatedAt: t09,
            deletedAt: null,
          },
        ],
        createdAt: t09,
        updatedAt: t09,
        deletedAt: null,
      },
      {
        // 故意让 2027-01-03 占用 water:2027-01-04，验证二次冲突保底唯一化
        id: 'water:2027-01-04',
        date: '2027-01-03',
        amount: 150,
        goal: 2000,
        goalUpdatedAt: t09,
        intakes: [
          {
            intakeId: 'i-desk-jan3',
            time: '09:00',
            amount: 150,
            createdAt: t09,
            updatedAt: t09,
            deletedAt: null,
          },
        ],
        createdAt: t09,
        updatedAt: t09,
        deletedAt: null,
      },
    ];

    const svc = createMobileLanSyncService({
      deviceId: 'desktop-r4-water',
      deviceName: 'R4 饮水校验主机',
      getSnapshot: () => db,
      applyMergedSnapshot: (next) => {
        db = { ...next, settings: next.settings ?? db.settings };
      },
      now: () => ANCHOR_MS,
      nowIso: () => '2027-01-01T12:00:00.000+08:00',
    });
    activeServices.push(svc);
    const { hostUrl } = await svc.start();
    const session = svc.createPairingSession({ pairingCode: '404002' });
    const { sessionToken } = (await (
      await fetch(`${hostUrl}${MOBILE_LAN_SYNC_ENDPOINTS.pair}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          pairingCode: session.pairingCode,
          mobileDeviceId: 'phone-r4-water',
          mobileDeviceName: '饮水测试手机',
        }),
      })
    ).json()) as { sessionToken: string };
    const authHeaders = {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${sessionToken}`,
    };

    // 1. 非法日历日期均返回 400 INVALID_WATER_RECORD
    for (const invalidDate of ['2027-02-30', '2027-02-29', '2027-13-01', 'not-a-date', '2027/01/01']) {
      const badRes = await fetch(`${hostUrl}${MOBILE_LAN_SYNC_ENDPOINTS.delta}`, {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({
          clientChanges: {
            collections: {
              waterRecords: [{ date: invalidDate, amount: 250 }],
            },
          },
        }),
      });
      expect(badRes.status).toBe(400);
      expect(await badRes.json()).toMatchObject({ ok: false, error: 'INVALID_WATER_RECORD' });
    }
    expect(db.waterRecords).toHaveLength(2);

    // 2. 跨日期重复 id 规范化 + 同批重复 id + 规范 id 二次冲突保底 + 正常唯一 id 保留 + 同日合并保留既有 id
    const t11 = '2027-01-01T11:00:00.000+08:00';
    const mergeRes = await fetch(`${hostUrl}${MOBILE_LAN_SYNC_ENDPOINTS.delta}`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({
        clientChanges: {
          collections: {
            waterRecords: [
              // 同日合并：必须保留 local 的 water-shared-id
              {
                id: 'mobile-other-jan1',
                date: '2027-01-01',
                intakes: [{ intakeId: 'i-mob-jan1', time: '11:00', amount: 300, createdAt: t11, updatedAt: t11 }],
              },
              // 跨日与 2027-01-01 撞 id：必须改写为 water:2027-01-02
              {
                id: 'water-shared-id',
                date: '2027-01-02',
                intakes: [{ intakeId: 'i-mob-jan2', time: '10:00', amount: 400 }],
              },
              // 跨日与 2027-01-03 撞规范 id（water:2027-01-04 已被 2027-01-03 占用）：必须生成唯一后缀
              {
                id: 'water:2027-01-04',
                date: '2027-01-04',
                intakes: [{ intakeId: 'i-mob-jan4', time: '10:00', amount: 350 }],
              },
              // 同批次两条不同日期共享 id
              {
                id: 'batch-dup-id',
                date: '2027-01-05',
                intakes: [{ intakeId: 'i-mob-jan5', time: '10:00', amount: 250 }],
              },
              {
                id: 'batch-dup-id',
                date: '2027-01-06',
                intakes: [{ intakeId: 'i-mob-jan6', time: '10:00', amount: 260 }],
              },
              // 正常自定义唯一 id 原样保留
              {
                id: 'mobile-unique-jan7',
                date: '2027-01-07',
                intakes: [{ intakeId: 'i-mob-jan7', time: '10:00', amount: 500 }],
              },
            ],
          },
        },
      }),
    });
    expect(mergeRes.status).toBe(200);

    const byDate = new Map(db.waterRecords.map((rec) => [rec.date, rec]));
    expect(byDate.size).toBe(7);
    expect(byDate.get('2027-01-01')).toMatchObject({ id: 'water-shared-id', amount: 500 });
    expect(byDate.get('2027-01-02')).toMatchObject({ id: 'water:2027-01-02', amount: 400 });
    expect(byDate.get('2027-01-03')).toMatchObject({ id: 'water:2027-01-04', amount: 150 });
    expect(byDate.get('2027-01-04')?.id).toBe('water:2027-01-04:2');
    expect(byDate.get('2027-01-04')?.amount).toBe(350);
    expect(byDate.get('2027-01-05')).toMatchObject({ id: 'batch-dup-id', amount: 250 });
    expect(byDate.get('2027-01-06')).toMatchObject({ id: 'water:2027-01-06', amount: 260 });
    expect(byDate.get('2027-01-07')).toMatchObject({ id: 'mobile-unique-jan7', amount: 500 });

    const allIds = db.waterRecords.map((rec) => rec.id);
    expect(new Set(allIds).size).toBe(allIds.length);
  });

  it('R4-M5-A #3: normalizeLanNotePosixPath 拦截扩展 Windows 保留设备名、空格加扩展名及单段超 255 UTF-8 字节', () => {
    for (const invalidPath of [
      'CONIN$/a.md',
      'CONOUT$.md',
      'conin$.md',
      'COM\u00B9/a.md',
      'COM\u00B2.md',
      'COM\u00B3/note.md',
      'LPT\u00B9/a.md',
      'LPT\u00B2.md',
      'LPT\u00B3/note.md',
      'CON .md',
      'dir/NUL   .md',
      `${'字'.repeat(86)}.md`,
      `a/${'字'.repeat(86)}/b.md`,
    ]) {
      expect(() => normalizeLanNotePosixPath(invalidPath)).toThrow();
    }

    expect(normalizeLanNotePosixPath('CON notes.md')).toBe('CON notes.md');
    expect(normalizeLanNotePosixPath('dir/CON notes.md')).toBe('dir/CON notes.md');
    // 84 个汉字（252 字节）+ ".md"（3 字节）= 255 UTF-8 字节，边界合法
    const boundarySegment = `${'字'.repeat(84)}.md`;
    expect(new TextEncoder().encode(boundarySegment).length).toBe(255);
    expect(normalizeLanNotePosixPath(boundarySegment)).toBe(boundarySegment);
  });

  it('R4-M5-A #4: destroyReqAfterResponse 在 writableEnded 但未 writableFinished 时等待 finish/close 再销毁连接', async () => {
    // 1. 直接验证背压场景：res.end() 刚返回时 writableEnded=true, writableFinished=false
    const mockResA = Object.assign(new EventEmitter(), {
      writableEnded: true,
      writableFinished: false,
      destroyed: false,
    });
    const mockReqA = { destroy: vi.fn() };
    destroyReqAfterResponse(
      mockReqA as unknown as http.IncomingMessage,
      mockResA as unknown as http.ServerResponse,
    );
    expect(mockReqA.destroy).not.toHaveBeenCalled();
    mockResA.emit('finish');
    expect(mockReqA.destroy).toHaveBeenCalledTimes(1);
    mockResA.emit('close');
    expect(mockReqA.destroy).toHaveBeenCalledTimes(1);

    // 2. 提前触发 close 时也只销毁一次且解绑 finish
    const mockResB = Object.assign(new EventEmitter(), {
      writableEnded: true,
      writableFinished: false,
      destroyed: false,
    });
    const mockReqB = { destroy: vi.fn() };
    destroyReqAfterResponse(
      mockReqB as unknown as http.IncomingMessage,
      mockResB as unknown as http.ServerResponse,
    );
    expect(mockReqB.destroy).not.toHaveBeenCalled();
    mockResB.emit('close');
    expect(mockReqB.destroy).toHaveBeenCalledTimes(1);
    mockResB.emit('finish');
    expect(mockReqB.destroy).toHaveBeenCalledTimes(1);

    // 3. 已 writableFinished 或 destroyed 时立即销毁
    const mockResC = Object.assign(new EventEmitter(), {
      writableEnded: true,
      writableFinished: true,
      destroyed: false,
    });
    const mockReqC = { destroy: vi.fn() };
    destroyReqAfterResponse(
      mockReqC as unknown as http.IncomingMessage,
      mockResC as unknown as http.ServerResponse,
    );
    expect(mockReqC.destroy).toHaveBeenCalledTimes(1);

    // 4. 真实回环 HTTP 验证 408 响应体完整送达且携带 Connection: close
    const svc = createMobileLanSyncService({
      deviceId: 'desktop-r4-destroy',
      deviceName: 'R4 背压释放主机',
      getSnapshot: () => createEmptyDbSnapshot(),
      applyMergedSnapshot: () => {},
      bodyReadTimeoutMs: 100,
      now: () => ANCHOR_MS,
      nowIso: () => '2027-01-01T12:00:00.000+08:00',
    });
    activeServices.push(svc);
    const { host, port } = await svc.start();
    const timeoutRes = await new Promise<{ statusCode?: number; body: string; connection?: string }>(
      (resolve, reject) => {
        const req = http.request(
          {
            host,
            port,
            method: 'POST',
            path: MOBILE_LAN_SYNC_ENDPOINTS.pair,
            headers: {
              'Content-Type': 'application/json',
              'Content-Length': '64',
            },
          },
          (res) => {
            const chunks: Buffer[] = [];
            res.on('data', (c: Buffer) => chunks.push(c));
            res.on('end', () => {
              resolve({
                statusCode: res.statusCode,
                connection: res.headers.connection,
                body: Buffer.concat(chunks).toString('utf8'),
              });
            });
          },
        );
        req.on('error', reject);
        req.write('{"partial":');
      },
    );
    expect(timeoutRes.statusCode).toBe(408);
    expect(timeoutRes.connection?.toLowerCase()).toBe('close');
    expect(JSON.parse(timeoutRes.body)).toMatchObject({ ok: false, error: 'REQUEST_TIMEOUT' });
  });

  it('R4-M5-A #5: mergeSafeUserSettings 兼容缺失 general 与 dailySummary 的残缺 baseSettings 且 /delta 不抛错', async () => {
    const partialBase = {
      diet: { dailyWaterGoal: 2400 },
    } as unknown as AppSettings;

    const mergedDirect = mergeSafeUserSettings(partialBase, {
      general: {
        greetings: { morning: '早安青竹' },
      },
      dailySummary: {
        journalTemplates: {
          autoApplyOnNewDay: false,
          defaultTemplateId: 'tpl-r4',
        },
      },
    });
    expect(mergedDirect.diet.dailyWaterGoal).toBe(2400);
    expect(mergedDirect.general.greetings).toEqual({ morning: '早安青竹' });
    expect(mergedDirect.dailySummary.journalTemplates).toMatchObject({
      version: 2,
      defaultTemplateId: 'tpl-r4',
      autoApplyOnNewDay: false,
    });

    // 通过真实 /delta 验证 getSnapshot() 返回残缺 settings 时不抛出 500
    let db = {
      ...createEmptyDbSnapshot(),
      settings: {} as unknown as AppSettings,
    };
    const svc = createMobileLanSyncService({
      deviceId: 'desktop-r4-partial-settings',
      deviceName: 'R4 残缺设置主机',
      getSnapshot: () => db,
      applyMergedSnapshot: (next) => {
        db = { ...next, settings: next.settings ?? db.settings };
      },
      now: () => ANCHOR_MS,
      nowIso: () => '2027-01-01T12:00:00.000+08:00',
    });
    activeServices.push(svc);
    const { hostUrl } = await svc.start();
    const session = svc.createPairingSession({ pairingCode: '404005' });
    const { sessionToken } = (await (
      await fetch(`${hostUrl}${MOBILE_LAN_SYNC_ENDPOINTS.pair}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          pairingCode: session.pairingCode,
          mobileDeviceId: 'phone-r4-settings',
          mobileDeviceName: '残缺设置测试手机',
        }),
      })
    ).json()) as { sessionToken: string };

    const deltaRes = await fetch(`${hostUrl}${MOBILE_LAN_SYNC_ENDPOINTS.delta}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${sessionToken}`,
      },
      body: JSON.stringify({
        clientChanges: {
          settings: {
            general: { greetings: { evening: '晚安青竹' } },
            dailySummary: { journalTemplates: { autoApplyOnNewDay: true } },
          },
        },
      }),
    });
    expect(deltaRes.status).toBe(200);
    expect(db.settings.general.greetings).toEqual({ evening: '晚安青竹' });
    expect(db.settings.dailySummary.journalTemplates?.autoApplyOnNewDay).toBe(true);
  });

  it('R4-M5-A #6: start() 绑定后保留运行期 error 监听器，触发 error 事件仅打印警告不崩溃', async () => {
    let capturedServer: http.Server | null = null;
    const origCreateServer = http.createServer;
    const createServerSpy = vi.spyOn(http, 'createServer').mockImplementation(((
      ...args: Parameters<typeof http.createServer>
    ) => {
      const instance = origCreateServer(...args);
      capturedServer = instance;
      return instance;
    }) as typeof http.createServer);
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});

    try {
      const svc = createMobileLanSyncService({
        deviceId: 'desktop-r4-server-err',
        deviceName: 'R4 运行期错误保护主机',
        getSnapshot: () => createEmptyDbSnapshot(),
        applyMergedSnapshot: () => {},
        now: () => ANCHOR_MS,
        nowIso: () => '2027-01-01T12:00:00.000+08:00',
      });
      activeServices.push(svc);
      const { hostUrl } = await svc.start();

      expect(capturedServer).not.toBeNull();
      const serverInstance = capturedServer!;
      expect(serverInstance.listenerCount('error')).toBeGreaterThanOrEqual(1);

      const runtimeErr = new Error('simulated runtime server error');
      expect(() => serverInstance.emit('error', runtimeErr)).not.toThrow();
      expect(warnSpy).toHaveBeenCalledWith(
        '[mobileLanSyncService] HTTP server runtime error:',
        runtimeErr,
      );

      // 触发运行期错误事件后服务仍可正常响应健康检查
      const healthRes = await fetch(`${hostUrl}${MOBILE_LAN_SYNC_ENDPOINTS.health}`);
      expect(healthRes.status).toBe(200);
    } finally {
      createServerSpy.mockRestore();
      warnSpy.mockRestore();
    }
  });

  it('R5-M5-A #1: mergeArrayCollectionLww 规范化非饮水集合 id 空白并按 LWW 合并本地重复键，且 /delta 严格校验 22 个非饮水集合', async () => {
    const t08 = '2027-01-01T08:00:00.000+08:00';
    const t09 = '2027-01-01T09:00:00.000+08:00';
    const t10 = '2027-01-01T10:00:00.000+08:00';
    let db = createEmptyDbSnapshot();
    const baseTask: Task = {
      id: 'task-fk',
      title: '桌面旧任务',
      status: 'todo',
      scene: 'study',
      quadrant: 'q1',
      planDate: ANCHOR_DATE,
      dateMode: 'single',
      isDailyPlan: true,
      estimatedTime: 30,
      timeSpent: 0,
      createdAt: t08,
      updatedAt: t08,
      deletedAt: null,
    };
    // 故意植入共享去空格键的重复本地条目（较新在前、较旧在后，以及同时间戳软删 tie-break）
    db.tasks = [
      baseTask,
      { ...baseTask, id: ' task-local-dup ', title: '较新本地标题', updatedAt: t10 },
      { ...baseTask, id: 'task-local-dup', title: '较旧本地标题', updatedAt: t08 },
      { ...baseTask, id: 'task-local-del', title: '未删版本', updatedAt: t09, deletedAt: null },
      { ...baseTask, id: ' task-local-del ', title: '软删版本', updatedAt: t09, deletedAt: t09 },
    ];
    db.progressRecords = [
      {
        id: 'prog-1',
        taskId: 'task-fk',
        date: ANCHOR_DATE,
        unitType: 'count',
        delta: 1,
        createdAt: t08,
        updatedAt: t08,
      },
    ];

    const svc = createMobileLanSyncService({
      deviceId: 'desktop-r5-col-val',
      deviceName: 'R5 非饮水集合校验主机',
      getSnapshot: () => db,
      applyMergedSnapshot: (next) => {
        db = { ...next, settings: next.settings ?? db.settings };
      },
      now: () => ANCHOR_MS,
      nowIso: () => '2027-01-01T12:00:00.000+08:00',
    });
    activeServices.push(svc);
    const { hostUrl } = await svc.start();
    const session = svc.createPairingSession({ pairingCode: '505001' });
    const { sessionToken } = (await (
      await fetch(`${hostUrl}${MOBILE_LAN_SYNC_ENDPOINTS.pair}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          pairingCode: session.pairingCode,
          mobileDeviceId: 'phone-r5-col',
          mobileDeviceName: '集合校验测试手机',
        }),
      })
    ).json()) as { sessionToken: string };
    const authHeaders = {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${sessionToken}`,
    };

    // 1. 畸形 collections 及全部 22 个非饮水集合异常负载均返回 400 INVALID_COLLECTION_RECORD
    const malformedBodies: Array<Record<string, unknown>> = [
      { clientChanges: { collections: null } },
      { clientChanges: { collections: 'not-a-record' } },
      { clientChanges: { collections: { tasks: 'not-an-array' } } },
      { clientChanges: { collections: { habits: {} } } },
      { clientChanges: { collections: { tasks: [null] } } },
      { clientChanges: { collections: { courses: ['bad-item'] } } },
      { clientChanges: { collections: { tasks: [{}] } } },
      { clientChanges: { collections: { tasks: [{ id: '   ' }] } } },
      { clientChanges: { collections: { habits: [{ id: 123 }] } } },
      { clientChanges: { collections: { aiChatMessages: [{ id: null }] } } },
      { clientChanges: { collections: { tasks: [{ id: 't1', createdAt: 123 }] } } },
      { clientChanges: { collections: { tasks: [{ id: 't1', updatedAt: {} }] } } },
      { clientChanges: { collections: { tasks: [{ id: 't1', deletedAt: true }] } } },
      { clientChanges: { collections: { aiActionExecutions: [{ id: 'e1', undoneAt: 1 }] } } },
      { clientChanges: { collections: { aiChatMessages: [{ id: 'm1', clearedAt: [] }] } } },
      { clientChanges: { collections: { aiActionExecutions: [{ id: 'e1', executedAt: 99 }] } } },
      { clientChanges: { collections: { reflectionLetters: [{ id: 'r1', generatedAt: false }] } } },
      { clientChanges: { collections: { dietFavorites: [{ id: 'f1', lastUsedAt: 0 }] } } },
      { clientChanges: { collections: { aiChatSessions: [{ id: 's1', archivedAt: 123 }] } } },
      { clientChanges: { collections: { aiChatSessions: [{ id: 's1', contextClearedAt: {} }] } } },
      { clientChanges: { collections: { tasks: [{ id: 't1', title: 123 }] } } },
      { clientChanges: { collections: { tasks: [{ id: 't1', description: [] }] } } },
      { clientChanges: { collections: { weeklyReviews: [{ id: 'w1', content: 456 }] } } },
      { clientChanges: { collections: { weeklyReviews: [{ id: 'w1', nextWeekPlan: {} }] } } },
      { clientChanges: { collections: { focusLogs: [{ id: 'fl-no-date', duration: 20 }] } } },
      { clientChanges: { collections: { focusLogs: [{ id: 'fl-null-date', date: null, duration: 20 }] } } },
      { clientChanges: { collections: { focusLogs: [{ id: 'fl-num-date', date: 20270101, duration: 20 }] } } },
      { clientChanges: { collections: { focusLogs: [{ id: 'fl-bad-cal', date: '2027-02-30', duration: 20 }] } } },
      { clientChanges: { collections: { focusLogs: [{ id: 'fl-inf-dur', date: ANCHOR_DATE, duration: 'Infinity' }] } } },
      { clientChanges: { collections: { focusLogs: [{ id: 'fl-neg-dur', date: ANCHOR_DATE, duration: -5 }] } } },
      { clientChanges: { collections: { focusLogs: [{ id: 'fl-null-dur', date: ANCHOR_DATE, duration: null }] } } },
    ];
    for (const payload of malformedBodies) {
      const badRes = await fetch(`${hostUrl}${MOBILE_LAN_SYNC_ENDPOINTS.delta}`, {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify(payload),
      });
      expect(badRes.status).toBe(400);
      expect(await badRes.json()).toMatchObject({ ok: false, error: 'INVALID_COLLECTION_RECORD' });
    }

    // 2. 合法负载（含可选字段为 null、外层带空白的 task id）成功合并且彻底规范化 id，维持外键引用一致
    const okRes = await fetch(`${hostUrl}${MOBILE_LAN_SYNC_ENDPOINTS.delta}`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({
        clientChanges: {
          collections: {
            tasks: [
              {
                ...baseTask,
                id: ' task-fk ',
                title: '手机新标题',
                description: null,
                updatedAt: t10,
                deletedAt: null,
              },
              {
                ...baseTask,
                id: '  task-new  ',
                title: '带空白的新增任务',
                description: null,
                createdAt: t10,
                updatedAt: t10,
                deletedAt: null,
              },
            ],
            weeklyReviews: [
              {
                id: ' wr-1 ',
                startDate: '2026-12-28',
                endDate: '2027-01-03',
                content: '本周总结',
                nextWeekPlan: null,
                createdAt: t10,
                updatedAt: t10,
                deletedAt: null,
              },
            ],
            aiChatSessions: [
              {
                id: ' sess-1 ',
                title: '会话一',
                source: 'ai-assistant',
                createdAt: t10,
                updatedAt: t10,
                archivedAt: null,
                contextClearedAt: null,
              },
            ],
            focusLogs: [
              {
                id: ' fl-pad ',
                date: ` ${ANCHOR_DATE} `,
                startTime: '10:00',
                endTime: '10:25',
                duration: 25,
                tag: '专注',
                createdAt: t10,
                updatedAt: t10,
              },
            ],
          },
        },
      }),
    });
    expect(okRes.status).toBe(200);

    const taskById = new Map(db.tasks.map((task) => [task.id, task]));
    expect(db.tasks).toHaveLength(4);
    expect(taskById.has(' task-fk ')).toBe(false);
    expect(taskById.has('  task-new  ')).toBe(false);
    expect(taskById.has(' task-local-dup ')).toBe(false);
    expect(taskById.has(' task-local-del ')).toBe(false);
    expect(taskById.get('task-fk')).toMatchObject({ id: 'task-fk', title: '手机新标题' });
    expect(taskById.get('task-new')).toMatchObject({ id: 'task-new', title: '带空白的新增任务' });
    expect(taskById.get('task-local-dup')).toMatchObject({ id: 'task-local-dup', title: '较新本地标题' });
    expect(taskById.get('task-local-del')).toMatchObject({ id: 'task-local-del', deletedAt: t09 });
    expect(db.progressRecords?.[0]?.taskId).toBe('task-fk');
    expect(db.weeklyReviews[0]?.id).toBe('wr-1');
    expect(db.aiChatSessions?.[0]?.id).toBe('sess-1');
    expect(db.focusLogs[0]).toMatchObject({ id: 'fl-pad', date: ANCHOR_DATE, duration: 25 });
  });

  it('R5-M5-A #2: waterRecords 预留无日期匿名记录 id 防 ext_id 冲突，并清理空白可选字符串防止 blank intakeId 坍缩', async () => {
    const t09 = '2027-01-01T09:00:00.000+08:00';
    let db = createEmptyDbSnapshot();
    db.waterRecords = [
      // 无日期匿名记录（字符串 id 占用了 2027-01-02 的规范 id）
      { id: 'water:2027-01-02', amount: 100 } as unknown as DBData['waterRecords'][number],
      // 空白日期匿名记录（有限数字 id）
      { date: '   ', id: 9001, amount: 50 } as unknown as DBData['waterRecords'][number],
      // 有日期记录在前、同 id 匿名记录在后，验证预扫描同样防冲突
      {
        id: 'water:2027-01-03',
        date: '2027-01-03',
        amount: 150,
        goal: 2000,
        goalUpdatedAt: t09,
        intakes: [
          {
            intakeId: 'i-desk-jan3',
            time: '09:00',
            amount: 150,
            createdAt: t09,
            updatedAt: t09,
            deletedAt: null,
          },
        ],
        createdAt: t09,
        updatedAt: t09,
        deletedAt: null,
      },
      { id: 'water:2027-01-03', amount: 80 } as unknown as DBData['waterRecords'][number],
    ];

    const svc = createMobileLanSyncService({
      deviceId: 'desktop-r5-water',
      deviceName: 'R5 饮水匿名冲突主机',
      getSnapshot: () => db,
      applyMergedSnapshot: (next) => {
        db = { ...next, settings: next.settings ?? db.settings };
      },
      now: () => ANCHOR_MS,
      nowIso: () => '2027-01-01T12:00:00.000+08:00',
    });
    activeServices.push(svc);
    const { hostUrl } = await svc.start();
    const session = svc.createPairingSession({ pairingCode: '505002' });
    const { sessionToken } = (await (
      await fetch(`${hostUrl}${MOBILE_LAN_SYNC_ENDPOINTS.pair}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          pairingCode: session.pairingCode,
          mobileDeviceId: 'phone-r5-water',
          mobileDeviceName: '饮水匿名测试手机',
        }),
      })
    ).json()) as { sessionToken: string };

    const res = await fetch(`${hostUrl}${MOBILE_LAN_SYNC_ENDPOINTS.delta}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${sessionToken}`,
      },
      body: JSON.stringify({
        clientChanges: {
          collections: {
            waterRecords: [
              // 未提供 id -> 规范 id water:2027-01-02 已被匿名记录占用，必须分配后缀
              {
                date: '2027-01-02',
                intakes: [{ intakeId: 'i-jan2', time: '09:00', amount: 300 }],
              },
              // 显式 id '9001' 已被数字匿名记录 9001 占用，必须改配规范 id water:2027-01-04
              {
                id: '9001',
                date: '2027-01-04',
                intakes: [{ intakeId: 'i-jan4', time: '10:00', amount: 200 }],
              },
              // 顶层与 intakes 包含大量空串/纯空白字符串，必须清掉让 waterModel ?? 默认生效且两笔 intake 绝不坍缩
              {
                date: ' 2027-01-05 ',
                id: '   ',
                createdAt: '',
                updatedAt: '   ',
                goalUpdatedAt: '',
                deletedAt: '   ',
                intakes: [
                  {
                    intakeId: '',
                    time: ' 09:00 ',
                    amount: 250,
                    createdAt: '',
                    updatedAt: ' ',
                    deletedAt: '',
                  },
                  {
                    intakeId: '   ',
                    time: ' 11:30 ',
                    amount: 350,
                    createdAt: '  ',
                    updatedAt: '',
                    deletedAt: '  ',
                  },
                ],
              },
            ],
          },
        },
      }),
    });
    expect(res.status).toBe(200);

    const datedRecords = db.waterRecords.filter(
      (rec) => typeof rec.date === 'string' && rec.date.trim().length > 0,
    );
    const byDate = new Map(datedRecords.map((rec) => [rec.date, rec]));
    expect(byDate.get('2027-01-02')?.id).toBe('water:2027-01-02:2');
    expect(byDate.get('2027-01-03')?.id).toBe('water:2027-01-03:2');
    expect(byDate.get('2027-01-04')?.id).toBe('water:2027-01-04');

    const jan5 = byDate.get('2027-01-05');
    expect(jan5).toBeDefined();
    expect(jan5?.id).toBe('water:2027-01-05');
    expect(jan5?.deletedAt).toBeNull();
    expect(jan5?.createdAt.trim().length).toBeGreaterThan(0);
    expect(jan5?.updatedAt.trim().length).toBeGreaterThan(0);
    expect(jan5?.goalUpdatedAt.trim().length).toBeGreaterThan(0);
    expect(jan5?.intakes).toHaveLength(2);
    expect(jan5?.amount).toBe(600);
    expect(new Set(jan5?.intakes.map((i) => i.intakeId)).size).toBe(2);
    expect(jan5?.intakes.every((i) => i.intakeId.trim().length > 0 && i.deletedAt === null)).toBe(true);
    expect(jan5?.intakes.every((i) => i.createdAt.trim().length > 0 && i.updatedAt.trim().length > 0)).toBe(true);

    // 所有记录（含匿名记录与有日期记录）的规范化 id 必须全局无冲突
    const allIds = db.waterRecords.map((rec) => String(rec.id).trim());
    expect(new Set(allIds).size).toBe(allIds.length);
  });

  it('R5-M5-A #3: /delta 与 mergeJournalsLww 严格校验日记日期/字段并去重合并本地空白键、规范化 date 字段', async () => {
    const t08 = '2027-01-01T08:00:00.000+08:00';
    const t10 = '2027-01-01T10:00:00.000+08:00';
    const onJournalsChanged = vi.fn();
    let db = createEmptyDbSnapshot();
    db.journals = {
      ' 2027-01-01 ': {
        date: ' 2027-01-01 ',
        lifeLog: '较新本地日记',
        showInLibrary: true,
        updatedAt: t10,
      },
      '2027-01-01': {
        date: '2027-01-01',
        lifeLog: '较旧本地日记',
        showInLibrary: true,
        updatedAt: t08,
      },
    };

    const svc = createMobileLanSyncService({
      deviceId: 'desktop-r5-journal',
      deviceName: 'R5 日记校验主机',
      getSnapshot: () => db,
      applyMergedSnapshot: (next) => {
        db = { ...next, settings: next.settings ?? db.settings };
      },
      onJournalsChanged,
      now: () => ANCHOR_MS,
      nowIso: () => '2027-01-01T12:00:00.000+08:00',
    });
    activeServices.push(svc);
    const { hostUrl } = await svc.start();
    const session = svc.createPairingSession({ pairingCode: '505003' });
    const { sessionToken } = (await (
      await fetch(`${hostUrl}${MOBILE_LAN_SYNC_ENDPOINTS.pair}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          pairingCode: session.pairingCode,
          mobileDeviceId: 'phone-r5-journal',
          mobileDeviceName: '日记校验测试手机',
        }),
      })
    ).json()) as { sessionToken: string };
    const authHeaders = {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${sessionToken}`,
    };

    const badJournalRawBodies: string[] = [
      JSON.stringify({ clientChanges: { journals: null } }),
      JSON.stringify({ clientChanges: { journals: [] } }),
      JSON.stringify({ clientChanges: { journals: 'bad' } }),
      '{"clientChanges":{"journals":{"__proto__":{"lifeLog":"x"}}}}',
      '{"clientChanges":{"journals":{"constructor":{"lifeLog":"x"}}}}',
      '{"clientChanges":{"journals":{"prototype":{"lifeLog":"x"}}}}',
      JSON.stringify({ clientChanges: { journals: { '2027-02-30': { lifeLog: 'bad date' } } } }),
      JSON.stringify({ clientChanges: { journals: { '2027-02-29': { lifeLog: 'non leap' } } } }),
      JSON.stringify({ clientChanges: { journals: { 'not-a-date': { lifeLog: 'bad' } } } }),
      JSON.stringify({ clientChanges: { journals: { '   ': { lifeLog: 'blank' } } } }),
      JSON.stringify({
        clientChanges: {
          journals: {
            '2027-01-02': { lifeLog: 'a' },
            ' 2027-01-02 ': { lifeLog: 'b' },
          },
        },
      }),
      JSON.stringify({ clientChanges: { journals: { '2027-01-02': null } } }),
      JSON.stringify({ clientChanges: { journals: { '2027-01-02': 'text' } } }),
      JSON.stringify({ clientChanges: { journals: { '2027-01-02': { date: 20270102 } } } }),
      JSON.stringify({ clientChanges: { journals: { '2027-01-02': { lifeLog: 123 } } } }),
      JSON.stringify({ clientChanges: { journals: { '2027-01-02': { mood: ['happy'] } } } }),
      JSON.stringify({ clientChanges: { journals: { '2027-01-02': { updatedAt: {} } } } }),
      JSON.stringify({ clientChanges: { journals: { '2027-01-02': { showInLibrary: 'yes' } } } }),
      JSON.stringify({ clientChanges: { journals: { '2027-01-02': { starred: 1 } } } }),
    ];
    for (const rawBody of badJournalRawBodies) {
      const badRes = await fetch(`${hostUrl}${MOBILE_LAN_SYNC_ENDPOINTS.delta}`, {
        method: 'POST',
        headers: authHeaders,
        body: rawBody,
      });
      expect(badRes.status).toBe(400);
      expect(await badRes.json()).toMatchObject({ ok: false, error: 'INVALID_JOURNAL_RECORD' });
    }

    // 合法但带首尾空白的日期键 + null 可选字段：合并后规范化键名与 entry.date，并按 LWW 合并本地重复空白键
    const okRes = await fetch(`${hostUrl}${MOBILE_LAN_SYNC_ENDPOINTS.delta}`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({
        clientChanges: {
          journals: {
            ' 2027-01-02 ': {
              date: ' 2027-01-02 ',
              lifeLog: '规范化后的新日记',
              mood: null,
              showInLibrary: true,
              starred: null,
              updatedAt: t10,
            },
          },
        },
      }),
    });
    expect(okRes.status).toBe(200);
    expect(onJournalsChanged).toHaveBeenCalledWith(['2027-01-02']);
    expect(Object.keys(db.journals).sort()).toEqual(['2027-01-01', '2027-01-02']);
    expect(db.journals['2027-01-01']).toMatchObject({
      date: '2027-01-01',
      lifeLog: '较新本地日记',
    });
    expect(db.journals['2027-01-02']).toMatchObject({
      date: '2027-01-02',
      lifeLog: '规范化后的新日记',
      showInLibrary: true,
    });
  });

  it('R5-M5-A #4: mergeAiV2Lww 保证 memoryItems active->archived 与 supersededBy 交换律，并对 6 表畸形/非法枚举记录容错且收敛未知挂起运行态', () => {
    const t09 = '2027-01-01T09:00:00.000+08:00';
    const t18 = '2027-01-01T18:00:00.000+08:00';

    const makeMem = (
      id: string,
      overrides: Partial<NonNullable<LanSyncAiV2Payload['memoryItems']>[number]> = {},
    ): NonNullable<LanSyncAiV2Payload['memoryItems']>[number] => ({
      id,
      memoryType: 'semantic',
      domain: 'study',
      title: `记忆 ${id}`,
      content: '正文',
      segmentedText: '正文',
      tags: ['测试'],
      validFrom: ANCHOR_DATE,
      validTo: null,
      createdAt: t09,
      invalidAt: null,
      supersededBy: null,
      status: 'active',
      importance: 5,
      confidence: 0.9,
      evidenceCount: 1,
      lastAccessedAt: null,
      lastConfirmedAt: t09,
      pinned: false,
      authority: 'user_explicit',
      privacyLevel: 'standard',
      deletedAt: null,
      provenance: [],
      ...overrides,
    });

    // 1. active -> archived -> invalidated -> invalidated(supersededBy) -> deleted 同时间戳交换律
    const memActive = makeMem('m-arch', { status: 'active' });
    const memArchived = makeMem('m-arch', { status: 'archived' });
    const memArch2 = makeMem('m-inv', { status: 'archived' });
    const memInv = makeMem('m-inv', { status: 'invalidated', invalidAt: t09 });
    const memInvNoSup = makeMem('m-sup', { status: 'invalidated', invalidAt: t09, supersededBy: null });
    const memInvWithSup = makeMem('m-sup', {
      status: 'invalidated',
      invalidAt: t09,
      supersededBy: 'm-replacement',
    });
    const memInvDel = makeMem('m-del', { status: 'invalidated', invalidAt: t09 });
    const memDeleted = makeMem('m-del', { status: 'invalidated', invalidAt: t09, deletedAt: t09 });

    const fwd = mergeAiV2Lww(
      { memoryItems: [memActive, memArch2, memInvNoSup, memInvDel] },
      { memoryItems: [memArchived, memInv, memInvWithSup, memDeleted] },
    );
    const rev = mergeAiV2Lww(
      { memoryItems: [memArchived, memInv, memInvWithSup, memDeleted] },
      { memoryItems: [memActive, memArch2, memInvNoSup, memInvDel] },
    );

    const byMemId = (items: LanSyncAiV2Payload['memoryItems']) =>
      Object.fromEntries((items ?? []).map((m) => [m.id, m]));
    expect(byMemId(fwd.merged.memoryItems)).toEqual(byMemId(rev.merged.memoryItems));
    expect(byMemId(fwd.merged.memoryItems)['m-arch']?.status).toBe('archived');
    expect(byMemId(fwd.merged.memoryItems)['m-inv']?.status).toBe('invalidated');
    expect(byMemId(fwd.merged.memoryItems)['m-sup']?.supersededBy).toBe('m-replacement');
    expect(byMemId(fwd.merged.memoryItems)['m-del']?.deletedAt).toBe(t09);
    expect(fwd.appliedCount).toBe(4);
    expect(rev.appliedCount).toBe(0);

    // 2. 6 张表在 localAi 与 incomingAi 中混入 null/非对象/缺键/空键/非法枚举均不抛错且严格过滤
    const malformedLocal = {
      userProfileFields: [null, 'bad', {}, { fieldKey: '   ' }],
      profileRevisionProposals: [null, 123, { id: '' }],
      memoryItems: [null, [], { id: '   ' }],
      memoryProvenance: [null, { memoryId: 'm1', sourceType: 'task', sourceId: '', sourceDate: ANCHOR_DATE }],
      memoryAuditLog: [null, { targetTable: 'memory_items', targetId: 'm1', action: 'edit', actor: 'user', createdAt: '' }],
      agentPendingRuns: [
        null,
        { runId: '' },
        // 本地异常非终态状态（非 awaiting_approval 且非终态），应允许合法终态无视时间戳收敛覆盖
        {
          runId: 'run-heal-1',
          sessionId: 'sess-1',
          assistantMessageId: 'msg-1',
          stateJson: '{}',
          expectedVersions: [],
          idempotencyKey: null,
          status: 'corrupted_non_terminal',
          expiresAt: t18,
          createdAt: t09,
          updatedAt: t18,
        },
      ],
    } as unknown as LanSyncAiV2Payload;

    const incomingWithBadAndHeal = {
      userProfileFields: [
        null,
        { fieldKey: '' },
        {
          fieldKey: 'bad-privacy',
          category: 'c',
          label: 'l',
          valueText: 'v',
          authority: 'user_edited',
          confidence: 1,
          evidenceCount: 1,
          evidenceRefs: [],
          privacyLevel: 'secret_invalid',
          updatedBy: 'user',
          createdAt: t09,
          updatedAt: t09,
        },
        {
          fieldKey: 'bad-actor',
          category: 'c',
          label: 'l',
          valueText: 'v',
          authority: 'user_edited',
          confidence: 1,
          evidenceCount: 1,
          evidenceRefs: [],
          privacyLevel: 'standard',
          updatedBy: 'robot',
          createdAt: t09,
          updatedAt: t09,
        },
      ],
      profileRevisionProposals: [null, { id: '   ', status: 'pending' }],
      memoryItems: [
        null,
        { id: '' },
        makeMem('m-bad-auth', { authority: 'invalid_auth' as unknown as 'user_explicit' }),
        makeMem('m-bad-priv', { privacyLevel: 'invalid_priv' as unknown as 'standard' }),
      ],
      memoryProvenance: [
        null,
        { memoryId: 'm1', sourceType: 'task', sourceId: 't1', sourceDate: '   ', createdAt: t09 },
      ],
      memoryAuditLog: [
        null,
        { targetTable: 'memory_items', targetId: 'm1', action: 'edit', actor: '   ', createdAt: t09 },
      ],
      agentPendingRuns: [
        null,
        { runId: '   ', status: 'rejected' },
        {
          runId: 'run-heal-1',
          sessionId: 'sess-1',
          assistantMessageId: 'msg-1',
          stateJson: '{}',
          expectedVersions: [],
          idempotencyKey: null,
          status: 'rejected',
          expiresAt: t18,
          createdAt: t09,
          updatedAt: t09,
        },
      ],
    } as unknown as LanSyncAiV2Payload;

    const guardedResult = mergeAiV2Lww(malformedLocal, incomingWithBadAndHeal);
    expect(guardedResult.merged.userProfileFields).toEqual([]);
    expect(guardedResult.merged.profileRevisionProposals).toEqual([]);
    expect(guardedResult.merged.memoryItems).toEqual([]);
    expect(guardedResult.merged.memoryProvenance).toEqual([]);
    expect(guardedResult.merged.memoryAuditLog).toEqual([]);
    expect(guardedResult.merged.agentPendingRuns).toHaveLength(1);
    expect(guardedResult.merged.agentPendingRuns?.[0]).toMatchObject({
      runId: 'run-heal-1',
      status: 'rejected',
    });
    expect(guardedResult.appliedCount).toBe(1);
  });

  it('R5-M5-A #5: mergeArrayCollectionLww 支持 archivedAt/contextClearedAt、同时间戳 deletedAt/clearedAt/undoneAt 对称胜出与 aiActionProposals 单调状态秩', async () => {
    const t08 = '2027-01-01T08:00:00.000+08:00';
    const t09 = '2027-01-01T09:00:00.000+08:00';
    const t10 = '2027-01-01T10:00:00.000+08:00';

    let db = createEmptyDbSnapshot();
    const initialSessions: NonNullable<DBData['aiChatSessions']> = [
      {
        id: 'sess-arch',
        title: '归档会话',
        source: 'ai-assistant',
        createdAt: t08,
        updatedAt: t08,
        archivedAt: null,
        contextClearedAt: null,
      },
      {
        id: 'sess-ctx',
        title: '清空上下文会话',
        source: 'ai-assistant',
        createdAt: t08,
        updatedAt: t08,
        archivedAt: null,
        contextClearedAt: null,
      },
    ];
    const initialMessages: NonNullable<DBData['aiChatMessages']> = [
      {
        id: 'msg-clear-fwd',
        sessionId: 'sess-arch',
        role: 'user',
        createdAt: t09,
        blocks: [],
        status: 'complete',
        clearedAt: null,
      },
      {
        id: 'msg-clear-keep',
        sessionId: 'sess-arch',
        role: 'user',
        createdAt: t09,
        blocks: [],
        status: 'complete',
        clearedAt: t09,
      },
    ];
    const initialExecutions: NonNullable<DBData['aiActionExecutions']> = [
      {
        id: 'exec-undo-fwd',
        proposalId: 'prop-1',
        executedAt: t09,
        executor: 'user-confirmed',
        commandName: 'createTask',
        resultSummary: '已创建',
        undoAvailable: true,
      },
      {
        id: 'exec-undo-keep',
        proposalId: 'prop-2',
        executedAt: t09,
        executor: 'user-confirmed',
        commandName: 'createTask',
        resultSummary: '已撤销',
        undoAvailable: false,
        undoneAt: t09,
      },
    ];
    db.aiChatSessions = initialSessions;
    db.aiChatMessages = initialMessages;
    db.aiActionExecutions = initialExecutions;
    const baseProposal = {
      sessionId: 'sess-arch',
      messageId: 'msg-clear-fwd',
      toolName: 'create_task',
      title: '创建任务',
      summary: '摘要',
      arguments: {},
      riskLevel: 'low' as const,
      executionMode: 'confirm' as const,
      confidence: 0.9,
      targetRefs: [],
      createdAt: t09,
    };
    db.aiActionProposals = [
      { ...baseProposal, id: 'prop-p2e', status: 'pending' },
      { ...baseProposal, id: 'prop-p2r', status: 'pending' },
      { ...baseProposal, id: 'prop-e2u', status: 'executed' },
      { ...baseProposal, id: 'prop-e-keep', status: 'executed' },
      { ...baseProposal, id: 'prop-u-keep', status: 'undone' },
    ];

    const svc = createMobileLanSyncService({
      deviceId: 'desktop-r5-rank',
      deviceName: 'R5 单调秩主机',
      getSnapshot: () => db,
      applyMergedSnapshot: (next) => {
        db = { ...next, settings: next.settings ?? db.settings };
      },
      now: () => ANCHOR_MS,
      nowIso: () => '2027-01-01T12:00:00.000+08:00',
    });
    activeServices.push(svc);
    const { hostUrl } = await svc.start();
    const session = svc.createPairingSession({ pairingCode: '505005' });
    const { sessionToken } = (await (
      await fetch(`${hostUrl}${MOBILE_LAN_SYNC_ENDPOINTS.pair}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          pairingCode: session.pairingCode,
          mobileDeviceId: 'phone-r5-rank',
          mobileDeviceName: '单调秩测试手机',
        }),
      })
    ).json()) as { sessionToken: string };

    const deltaRes = await fetch(`${hostUrl}${MOBILE_LAN_SYNC_ENDPOINTS.delta}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${sessionToken}`,
      },
      body: JSON.stringify({
        sinceCursor: t09,
        clientChanges: {
          collections: {
            aiChatSessions: [
              {
                ...initialSessions[0],
                archivedAt: t10,
              },
              {
                ...initialSessions[1],
                contextClearedAt: t10,
              },
            ],
            aiChatMessages: [
              { ...initialMessages[0], clearedAt: t09 },
              { ...initialMessages[1], clearedAt: null },
            ],
            aiActionExecutions: [
              { ...initialExecutions[0], undoneAt: t09, undoAvailable: false },
              {
                id: 'exec-undo-keep',
                proposalId: 'prop-2',
                executedAt: t09,
                executor: 'user-confirmed',
                commandName: 'createTask',
                resultSummary: '尝试回退未撤销',
                undoAvailable: true,
              },
            ],
            aiActionProposals: [
              { ...baseProposal, id: 'prop-p2e', status: 'executed' },
              { ...baseProposal, id: 'prop-p2r', status: 'rejected' },
              { ...baseProposal, id: 'prop-e2u', status: 'undone' },
              // 反向降级尝试（executed -> pending / undone -> executed）均不得覆盖
              { ...baseProposal, id: 'prop-e-keep', status: 'pending' },
              { ...baseProposal, id: 'prop-u-keep', status: 'executed' },
            ],
          },
        },
      }),
    });
    expect(deltaRes.status).toBe(200);
    const deltaJson = (await deltaRes.json()) as {
      serverChanges: { collections?: Record<string, Array<{ id: string }>> };
    };

    // archivedAt / contextClearedAt 不仅在 LWW 中生效，且被 filterSinceCursor(t09) 正确拉取
    expect(db.aiChatSessions?.find((s) => s.id === 'sess-arch')?.archivedAt).toBe(t10);
    expect(db.aiChatSessions?.find((s) => s.id === 'sess-ctx')?.contextClearedAt).toBe(t10);
    const pulledSessions = deltaJson.serverChanges.collections?.aiChatSessions?.map((s) => s.id) ?? [];
    expect(pulledSessions).toContain('sess-arch');
    expect(pulledSessions).toContain('sess-ctx');

    // 同时间戳 clearedAt / undoneAt 对称保留墓碑
    expect(db.aiChatMessages?.find((m) => m.id === 'msg-clear-fwd')?.clearedAt).toBe(t09);
    expect(db.aiChatMessages?.find((m) => m.id === 'msg-clear-keep')?.clearedAt).toBe(t09);
    expect(db.aiActionExecutions?.find((e) => e.id === 'exec-undo-fwd')?.undoneAt).toBe(t09);
    expect(db.aiActionExecutions?.find((e) => e.id === 'exec-undo-keep')?.undoneAt).toBe(t09);

    // 同时间戳 aiActionProposals 单调状态秩：pending(0) < executed/rejected/failed/blocked(1) < undone(2)
    const propStatusById = new Map(db.aiActionProposals?.map((p) => [p.id, p.status]));
    expect(propStatusById.get('prop-p2e')).toBe('executed');
    expect(propStatusById.get('prop-p2r')).toBe('rejected');
    expect(propStatusById.get('prop-e2u')).toBe('undone');
    expect(propStatusById.get('prop-e-keep')).toBe('executed');
    expect(propStatusById.get('prop-u-keep')).toBe('undone');
  });

  it('R5-M5-A #6: normalizeLanNotePosixPath 与 /notes/sync 拒绝外层首尾空白路径', async () => {
    for (const outerSpacePath of [
      ' foo.md',
      'foo.md ',
      'a/foo.md ',
      ' a/foo.md',
      '\u00A0foo.md',
      'foo.md\u3000',
    ]) {
      expect(() => normalizeLanNotePosixPath(outerSpacePath)).toThrow('笔记路径片段不能包含首尾空白字符');
    }
    expect(() => normalizeLanNotePosixPath('   ')).toThrow('笔记路径不能为空');
    expect(normalizeLanNotePosixPath('foo bar.md')).toBe('foo bar.md');
    expect(normalizeLanNotePosixPath('dir/my note.md')).toBe('dir/my note.md');

    const notesStore = createMemoryNotesStore();
    const svc = createMobileLanSyncService({
      deviceId: 'desktop-r5-note-space',
      deviceName: 'R5 笔记外层空白拦截主机',
      getSnapshot: () => createEmptyDbSnapshot(),
      applyMergedSnapshot: () => {},
      notesStore,
      now: () => ANCHOR_MS,
      nowIso: () => '2027-01-01T12:00:00.000+08:00',
    });
    activeServices.push(svc);
    const { hostUrl } = await svc.start();
    const session = svc.createPairingSession({ pairingCode: '505006' });
    const { sessionToken } = (await (
      await fetch(`${hostUrl}${MOBILE_LAN_SYNC_ENDPOINTS.pair}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          pairingCode: session.pairingCode,
          mobileDeviceId: 'phone-r5-note',
          mobileDeviceName: '笔记外层空白测试手机',
        }),
      })
    ).json()) as { sessionToken: string };

    for (const badPath of [' foo.md', 'a/foo.md ']) {
      const badRes = await fetch(`${hostUrl}${MOBILE_LAN_SYNC_ENDPOINTS.notesSync}`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${sessionToken}`,
        },
        body: JSON.stringify({
          clientManifest: [],
          pushFiles: [
            {
              path: badPath,
              content: '# note',
              sha256: sha256('# note'),
              updatedAt: '2027-01-01T12:00:00.000+08:00',
            },
          ],
        }),
      });
      expect(badRes.status).toBe(400);
      expect(await badRes.json()).toMatchObject({ ok: false, error: 'INVALID_NOTE_PATH' });
    }
  });

  it('R6-M5-A #1: 桌面删除后移动端复活笔记同时携带 resurrectMeta 与 noteMeta 增量变更时合并保留原元数据且不覆盖已有桌面元数据', async () => {
    const notesStore = createMemoryNotesStore();
    // (d) 桌面仍保留本地元数据条目（文件已缺失，但 localMeta 仍有记录）
    notesStore.meta['keep-desktop-only.md'] = { tags: ['桌面原标签'], starred: false };
    notesStore.meta['keep-desktop-diff.md'] = { tags: ['桌面原标签'], starred: false };

    const svc = createMobileLanSyncService({
      deviceId: 'desktop-r6-resurrect',
      deviceName: 'R6 复活元数据主机',
      getSnapshot: () => createEmptyDbSnapshot(),
      applyMergedSnapshot: () => {},
      notesStore,
      now: () => ANCHOR_MS,
      nowIso: () => '2027-01-01T12:00:00.000+08:00',
    });
    activeServices.push(svc);
    const { hostUrl } = await svc.start();
    const session = svc.createPairingSession({ pairingCode: '606001' });
    const { sessionToken } = (await (
      await fetch(`${hostUrl}${MOBILE_LAN_SYNC_ENDPOINTS.pair}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          pairingCode: session.pairingCode,
          mobileDeviceId: 'phone-r6-resurrect',
          mobileDeviceName: 'R6 复活测试手机',
        }),
      })
    ).json()) as { sessionToken: string };

    const contentA = '# 复活并追加标签';
    const contentB = '# 复活并取消星标';
    const contentC = '# 复活同时增删标签';
    const contentD1 = '# 桌面保留元数据无增量';
    const contentD2 = '# 桌面保留元数据有增量';

    const syncRes = await fetch(`${hostUrl}${MOBILE_LAN_SYNC_ENDPOINTS.notesSync}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${sessionToken}`,
      },
      body: JSON.stringify({
        clientManifest: [],
        pushFiles: [
          {
            path: 'resurrect-add-tag.md',
            content: contentA,
            sha256: sha256(contentA),
            updatedAt: '2027-01-01T12:00:00.000+08:00',
            resurrectMeta: { tags: ['重要', '期末'], starred: true },
          },
          {
            path: 'resurrect-unstar.md',
            content: contentB,
            sha256: sha256(contentB),
            updatedAt: '2027-01-01T12:00:00.000+08:00',
            resurrectMeta: { tags: ['重要', '期末'], starred: true },
          },
          {
            path: 'resurrect-add-remove.md',
            content: contentC,
            sha256: sha256(contentC),
            updatedAt: '2027-01-01T12:00:00.000+08:00',
            resurrectMeta: { tags: ['重要', '期末'], starred: true },
          },
          {
            path: 'keep-desktop-only.md',
            content: contentD1,
            sha256: sha256(contentD1),
            updatedAt: '2027-01-01T12:00:00.000+08:00',
            resurrectMeta: { tags: ['手机旧标签'], starred: true },
          },
          {
            path: 'keep-desktop-diff.md',
            content: contentD2,
            sha256: sha256(contentD2),
            updatedAt: '2027-01-01T12:00:00.000+08:00',
            resurrectMeta: { tags: ['手机旧标签'], starred: true },
          },
        ],
        noteMeta: {
          'resurrect-add-tag.md': { tags: ['补充'] },
          'resurrect-unstar.md': { tags: [], starred: false },
          'resurrect-add-remove.md': { tags: ['补充'] },
          'keep-desktop-diff.md': { tags: ['增量新标签'] },
        },
        noteMetaRemovedTags: {
          'resurrect-add-remove.md': ['期末'],
        },
      }),
    });
    expect(syncRes.status).toBe(200);
    const syncJson = (await syncRes.json()) as {
      ok: boolean;
      mergedMeta: Record<string, LanSyncNoteMetaEntry>;
    };
    expect(syncJson.ok).toBe(true);

    // (a) 追加标签 '补充' 时完整保留既有标签 ['重要', '期末'] 与 starred: true
    expect(syncJson.mergedMeta['resurrect-add-tag.md']).toEqual({
      tags: ['重要', '期末', '补充'],
      starred: true,
    });
    expect(notesStore.meta['resurrect-add-tag.md']).toEqual({
      tags: ['重要', '期末', '补充'],
      starred: true,
    });

    // (b) 切换 starred: false（{ tags: [], starred: false }）时保留既有标签 ['重要', '期末'] 并落地 starred: false
    expect(syncJson.mergedMeta['resurrect-unstar.md']).toEqual({
      tags: ['重要', '期末'],
      starred: false,
    });
    expect(notesStore.meta['resurrect-unstar.md']).toEqual({
      tags: ['重要', '期末'],
      starred: false,
    });

    // (c) 同时新增 '补充' 并经 noteMetaRemovedTags 移除 '期末' -> ['重要', '补充'] 且 starred: true
    expect(syncJson.mergedMeta['resurrect-add-remove.md']).toEqual({
      tags: ['重要', '补充'],
      starred: true,
    });
    expect(notesStore.meta['resurrect-add-remove.md']).toEqual({
      tags: ['重要', '补充'],
      starred: true,
    });

    // (d) 桌面仍存在本地元数据条目时跳过 resurrectMeta，不覆盖既有桌面元数据
    expect(syncJson.mergedMeta['keep-desktop-only.md']).toEqual({
      tags: ['桌面原标签'],
      starred: false,
    });
    expect(notesStore.meta['keep-desktop-only.md']).toEqual({
      tags: ['桌面原标签'],
      starred: false,
    });
    expect(syncJson.mergedMeta['keep-desktop-diff.md']).toEqual({
      tags: ['桌面原标签', '增量新标签'],
      starred: false,
    });
    expect(notesStore.meta['keep-desktop-diff.md']).toEqual({
      tags: ['桌面原标签', '增量新标签'],
      starred: false,
    });
  });

  it('R6-M5-A #2: filterSinceCursor /delta 在 sinceCursor 晚于 createdAt 时下发桌面端已流转的 aiActionProposals 并过滤旧 pending', async () => {
    const t08 = '2027-01-01T08:00:00.000+08:00';
    const t09 = '2027-01-01T09:00:00.000+08:00';
    const t10 = '2027-01-01T10:00:00.000+08:00';

    let db = createEmptyDbSnapshot();
    const baseProposal = {
      sessionId: 'sess-r6-prop',
      messageId: 'msg-r6-prop',
      toolName: 'create_task',
      title: '创建任务提议',
      summary: '摘要',
      arguments: {},
      riskLevel: 'low' as const,
      executionMode: 'confirm' as const,
      confidence: 0.9,
      targetRefs: [],
    };
    db.aiActionProposals = [
      { ...baseProposal, id: 'prop-old-pending', createdAt: t08, status: 'pending' },
      { ...baseProposal, id: 'prop-old-cleared-pending', createdAt: t08, clearedAt: t10, status: 'pending' },
      { ...baseProposal, id: 'prop-new-pending', createdAt: t10, status: 'pending' },
      { ...baseProposal, id: 'prop-old-executed', createdAt: t08, status: 'executed' },
      { ...baseProposal, id: 'prop-old-rejected', createdAt: t08, status: 'rejected' },
      { ...baseProposal, id: 'prop-old-undone', createdAt: t08, status: 'undone' },
      { ...baseProposal, id: 'prop-old-failed', createdAt: t08, status: 'failed' },
      { ...baseProposal, id: 'prop-old-blocked', createdAt: t08, status: 'blocked' },
    ];

    const svc = createMobileLanSyncService({
      deviceId: 'desktop-r6-prop-cursor',
      deviceName: 'R6 提议游标主机',
      getSnapshot: () => db,
      applyMergedSnapshot: (next) => {
        db = { ...next, settings: next.settings ?? db.settings };
      },
      now: () => ANCHOR_MS,
      nowIso: () => '2027-01-01T12:00:00.000+08:00',
    });
    activeServices.push(svc);
    const { hostUrl } = await svc.start();
    const session = svc.createPairingSession({ pairingCode: '606002' });
    const { sessionToken } = (await (
      await fetch(`${hostUrl}${MOBILE_LAN_SYNC_ENDPOINTS.pair}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          pairingCode: session.pairingCode,
          mobileDeviceId: 'phone-r6-prop-cursor',
          mobileDeviceName: 'R6 提议游标手机',
        }),
      })
    ).json()) as { sessionToken: string };

    const deltaRes = await fetch(`${hostUrl}${MOBILE_LAN_SYNC_ENDPOINTS.delta}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${sessionToken}`,
      },
      body: JSON.stringify({
        sinceCursor: t09,
        clientChanges: {},
      }),
    });
    expect(deltaRes.status).toBe(200);
    const deltaJson = (await deltaRes.json()) as {
      ok: boolean;
      serverChanges: {
        collections?: {
          aiActionProposals?: Array<{ id: string; status: string }>;
        };
      };
    };
    expect(deltaJson.ok).toBe(true);
    const pulled = deltaJson.serverChanges.collections?.aiActionProposals ?? [];
    const pulledById = new Map(pulled.map((p) => [p.id, p.status]));

    expect(pulledById.has('prop-old-pending')).toBe(false);
    expect(pulledById.get('prop-old-cleared-pending')).toBe('pending');
    expect(pulledById.get('prop-new-pending')).toBe('pending');
    expect(pulledById.get('prop-old-executed')).toBe('executed');
    expect(pulledById.get('prop-old-rejected')).toBe('rejected');
    expect(pulledById.get('prop-old-undone')).toBe('undone');
    expect(pulledById.get('prop-old-failed')).toBe('failed');
    expect(pulledById.get('prop-old-blocked')).toBe('blocked');
    expect(pulled).toHaveLength(7);
  });

  it('R7-M5-A #1: aiActionProposals 增量与全量 /delta 均下发单调 updatedAt，回声零误写且保护桌面 undone 不被 executed 回退', async () => {
    const t08 = '2027-01-01T08:00:00.000+08:00';
    const t09 = '2027-01-01T09:00:00.000+08:00';
    const t10 = '2027-01-01T10:00:00.000+08:00';
    const t08Plus1Ms = new Date(Date.parse(t08) + 1).toISOString();
    const t08Plus2Ms = new Date(Date.parse(t08) + 2).toISOString();

    let db = createEmptyDbSnapshot();
    const baseProposal = {
      sessionId: 'sess-r7-prop',
      messageId: 'msg-r7-prop',
      toolName: 'create_task',
      title: '单调时间戳提议',
      summary: '摘要',
      arguments: {},
      riskLevel: 'low' as const,
      executionMode: 'confirm' as const,
      confidence: 0.9,
      targetRefs: [],
    };
    db.aiActionProposals = [
      { ...baseProposal, id: 'p-pending', createdAt: t08, status: 'pending' },
      { ...baseProposal, id: 'p-executed', createdAt: t08, status: 'executed' },
      { ...baseProposal, id: 'p-rejected', createdAt: t08, status: 'rejected' },
      { ...baseProposal, id: 'p-failed', createdAt: t08, status: 'failed' },
      { ...baseProposal, id: 'p-blocked', createdAt: t08, status: 'blocked' },
      { ...baseProposal, id: 'p-undone', createdAt: t08, status: 'undone' },
      {
        ...baseProposal,
        id: 'p-later-updated',
        createdAt: t08,
        status: 'executed',
        updatedAt: t10,
      } as unknown as NonNullable<DBData['aiActionProposals']>[number],
      {
        ...baseProposal,
        id: 'p-bad-date',
        createdAt: 'not-a-valid-date',
        status: 'executed',
      },
    ];

    const applyMergedSnapshot = vi.fn((next: DBData) => {
      db = { ...next, settings: next.settings ?? db.settings };
    });

    const svc = createMobileLanSyncService({
      deviceId: 'desktop-r7-prop-mono',
      deviceName: 'R7 提议单调时间主机',
      getSnapshot: () => db,
      applyMergedSnapshot,
      now: () => ANCHOR_MS,
      nowIso: () => '2027-01-01T12:00:00.000+08:00',
    });
    activeServices.push(svc);
    const { hostUrl } = await svc.start();
    const session = svc.createPairingSession({ pairingCode: '707001' });
    const { sessionToken } = (await (
      await fetch(`${hostUrl}${MOBILE_LAN_SYNC_ENDPOINTS.pair}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          pairingCode: session.pairingCode,
          mobileDeviceId: 'phone-r7-prop',
          mobileDeviceName: 'R7 提议手机',
        }),
      })
    ).json()) as { sessionToken: string };
    const authHeaders = {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${sessionToken}`,
    };

    type OutboundProposal = { id: string; status: string; createdAt: string; updatedAt?: string };

    // 1. 全量同步 (sinceCursor: null) 必须下发单调 updatedAt，且不得原地修改桌面快照
    const fullRes = await fetch(`${hostUrl}${MOBILE_LAN_SYNC_ENDPOINTS.delta}`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ sinceCursor: null, clientChanges: {} }),
    });
    expect(fullRes.status).toBe(200);
    const fullJson = (await fullRes.json()) as {
      ok: boolean;
      appliedCount: number;
      serverChanges: { collections?: { aiActionProposals?: OutboundProposal[] } };
    };
    expect(fullJson.ok).toBe(true);
    const fullById = new Map(
      (fullJson.serverChanges.collections?.aiActionProposals ?? []).map((p) => [p.id, p]),
    );
    expect(fullById.get('p-pending')?.updatedAt).toBeUndefined();
    expect(fullById.get('p-executed')?.updatedAt).toBe(t08Plus1Ms);
    expect(fullById.get('p-rejected')?.updatedAt).toBe(t08Plus1Ms);
    expect(fullById.get('p-failed')?.updatedAt).toBe(t08Plus1Ms);
    expect(fullById.get('p-blocked')?.updatedAt).toBe(t08Plus1Ms);
    expect(fullById.get('p-undone')?.updatedAt).toBe(t08Plus2Ms);
    expect(fullById.get('p-later-updated')?.updatedAt).toBe(t10);
    expect(fullById.get('p-bad-date')?.updatedAt).toBeUndefined();

    // 原地快照未被污染
    expect(
      (db.aiActionProposals?.find((p) => p.id === 'p-executed') as { updatedAt?: string } | undefined)
        ?.updatedAt,
    ).toBeUndefined();
    expect(
      (db.aiActionProposals?.find((p) => p.id === 'p-undone') as { updatedAt?: string } | undefined)
        ?.updatedAt,
    ).toBeUndefined();

    // 2. 增量同步 (sinceCursor: t09) 同样下发单调 updatedAt 并排除旧 pending
    const incRes = await fetch(`${hostUrl}${MOBILE_LAN_SYNC_ENDPOINTS.delta}`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ sinceCursor: t09, clientChanges: {} }),
    });
    expect(incRes.status).toBe(200);
    const incJson = (await incRes.json()) as {
      serverChanges: { collections?: { aiActionProposals?: OutboundProposal[] } };
    };
    const incById = new Map(
      (incJson.serverChanges.collections?.aiActionProposals ?? []).map((p) => [p.id, p]),
    );
    expect(incById.has('p-pending')).toBe(false);
    expect(incById.get('p-executed')?.updatedAt).toBe(t08Plus1Ms);
    expect(incById.get('p-rejected')?.updatedAt).toBe(t08Plus1Ms);
    expect(incById.get('p-failed')?.updatedAt).toBe(t08Plus1Ms);
    expect(incById.get('p-blocked')?.updatedAt).toBe(t08Plus1Ms);
    expect(incById.get('p-undone')?.updatedAt).toBe(t08Plus2Ms);
    expect(incById.get('p-later-updated')?.updatedAt).toBe(t10);

    // 3. 手机端将下发的单调 updatedAt 原样回传时，状态未变必须零写入 (appliedCount === 0)
    const echoRes = await fetch(`${hostUrl}${MOBILE_LAN_SYNC_ENDPOINTS.delta}`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({
        sinceCursor: t09,
        clientChanges: {
          collections: {
            aiActionProposals: [
              fullById.get('p-executed')!,
              fullById.get('p-rejected')!,
              fullById.get('p-undone')!,
            ],
          },
        },
      }),
    });
    expect(echoRes.status).toBe(200);
    const echoJson = (await echoRes.json()) as { appliedCount: number };
    expect(echoJson.appliedCount).toBe(0);
    expect(applyMergedSnapshot).not.toHaveBeenCalled();

    // 4. 手机端回传较早状态 executed (createdAt + 1ms) 绝不能将桌面端 undone (createdAt + 2ms) 回退
    const staleRes = await fetch(`${hostUrl}${MOBILE_LAN_SYNC_ENDPOINTS.delta}`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({
        sinceCursor: t09,
        clientChanges: {
          collections: {
            aiActionProposals: [
              {
                ...baseProposal,
                id: 'p-undone',
                createdAt: t08,
                status: 'executed',
                updatedAt: t08Plus1Ms,
              },
            ],
          },
        },
      }),
    });
    expect(staleRes.status).toBe(200);
    const staleJson = (await staleRes.json()) as {
      appliedCount: number;
      serverChanges: { collections?: { aiActionProposals?: OutboundProposal[] } };
    };
    expect(staleJson.appliedCount).toBe(0);
    expect(applyMergedSnapshot).not.toHaveBeenCalled();
    expect(db.aiActionProposals?.find((p) => p.id === 'p-undone')?.status).toBe('undone');
    expect(
      staleJson.serverChanges.collections?.aiActionProposals?.find((p) => p.id === 'p-undone'),
    ).toMatchObject({ status: 'undone', updatedAt: t08Plus2Ms });

    // 5. 手机端正常前进状态 executed -> undone (createdAt + 2ms) 必须被桌面端采纳
    const advanceRes = await fetch(`${hostUrl}${MOBILE_LAN_SYNC_ENDPOINTS.delta}`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({
        sinceCursor: t09,
        clientChanges: {
          collections: {
            aiActionProposals: [
              {
                ...baseProposal,
                id: 'p-executed',
                createdAt: t08,
                status: 'undone',
                updatedAt: t08Plus2Ms,
              },
            ],
          },
        },
      }),
    });
    expect(advanceRes.status).toBe(200);
    const advanceJson = (await advanceRes.json()) as { appliedCount: number };
    expect(advanceJson.appliedCount).toBe(1);
    expect(applyMergedSnapshot).toHaveBeenCalledTimes(1);
    expect(db.aiActionProposals?.find((p) => p.id === 'p-executed')?.status).toBe('undone');
  });

  it('R7-M5-A #2: 大小写不敏感平台下笔记元数据按组归并（resurrectMeta/跨字段大小写变体/取消星标与删标签/大小写重命名）与 NFD/NFC 重复并集归并', async () => {
    // 1. 直接验证 mergeNoteMetaMaps 的 NFD/NFC、./a.md 与平台大小写敏感/不敏感分组语义
    const nfdKey = 'Cafe\u0301/Plan.md';
    const nfcKey = nfdKey.normalize('NFC');
    const nfdUnion = mergeNoteMetaMaps(
      {
        [nfdKey]: { tags: ['手冲', '共享'], starred: true },
        [nfcKey]: { tags: ['共享', '拿铁'], starred: false },
        './sub/a.md': { tags: ['前缀'], starred: false },
        'sub/a.md': { tags: ['规范'], starred: true },
      },
      {},
      {},
      new Set(),
      { caseInsensitive: false },
    );
    expect(nfdUnion.changed).toBe(true);
    expect(Object.keys(nfdUnion.merged).sort()).toEqual([nfcKey, 'sub/a.md']);
    expect(nfdUnion.merged[nfcKey]).toEqual({ tags: ['手冲', '共享', '拿铁'], starred: true });
    expect(nfdUnion.merged['sub/a.md']).toEqual({ tags: ['前缀', '规范'], starred: true });

    // Linux (caseInsensitive: false) 下大小写不同仍保持独立条目；win32/darwin (caseInsensitive: true) 合并为单条目
    const caseSensitiveRes = mergeNoteMetaMaps(
      {
        'Study/Note.md': { tags: ['大写'], starred: true },
        'study/note.md': { tags: ['小写'], starred: false },
      },
      {},
      {},
      new Set(),
      { caseInsensitive: false },
    );
    expect(Object.keys(caseSensitiveRes.merged).sort()).toEqual(['Study/Note.md', 'study/note.md']);

    const caseInsensitiveRes = mergeNoteMetaMaps(
      {
        'Study/Note.md': { tags: ['大写'], starred: false },
        'study/note.md': { tags: ['小写'], starred: true },
      },
      {},
      {},
      new Set(),
      { caseInsensitive: true },
    );
    expect(caseInsensitiveRes.changed).toBe(true);
    expect(Object.keys(caseInsensitiveRes.merged)).toEqual(['Study/Note.md']);
    expect(caseInsensitiveRes.merged['Study/Note.md']).toEqual({
      tags: ['大写', '小写'],
      starred: true,
    });

    // 2. 通过真实 /notes/sync 验证 win32/darwin 大小写不敏感全链路场景
    const origPlatformDesc = Object.getOwnPropertyDescriptor(process, 'platform');
    const overridePlatform = process.platform !== 'win32' && process.platform !== 'darwin';
    if (overridePlatform) {
      Object.defineProperty(process, 'platform', { value: 'win32', configurable: true });
    }
    try {
      const existingContent = '# 已有桌面笔记';
      const renameOldContent = '# 待改名旧内容';
      const renameMetaOnlyOldContent = '# 纯元数据改名旧内容';
      const notesStore = createMemoryNotesStore(
        {
          'Study/Existing.md': { content: existingContent, updatedAt: '2027-01-01T08:00:00.000+08:00' },
          'Study/Rename.md': { content: renameOldContent, updatedAt: '2027-01-01T08:00:00.000+08:00' },
          'Study/RenameMetaOnly.md': {
            content: renameMetaOnlyOldContent,
            updatedAt: '2027-01-01T08:00:00.000+08:00',
          },
        },
        {
          // (a) 文件已不在磁盘，但桌面仍保留不同大小写的 localMeta
          'Study/KeepDesktop.md': { tags: ['桌面原标签'], starred: false },
          // (c) 正常桌面文件及元数据，后续通过大小写变体取消星标与删标签
          'Study/Existing.md': { tags: ['保留', '待移除'], starred: true },
          // (d) 即将由手机端执行仅改大小写重命名的旧条目
          'Study/Rename.md': { tags: ['旧桌面标签'], starred: false },
          'Study/RenameMetaOnly.md': { tags: ['旧纯元数据标签'], starred: false },
          // (e) NFD + NFC 重复 localMeta
          [nfdKey]: { tags: ['手冲'], starred: true },
          [nfcKey]: { tags: ['拿铁'], starred: false },
        },
      );

      const svc = createMobileLanSyncService({
        deviceId: 'desktop-r7-case',
        deviceName: 'R7 大小写归并主机',
        getSnapshot: () => createEmptyDbSnapshot(),
        applyMergedSnapshot: () => {},
        notesStore,
        now: () => ANCHOR_MS,
        nowIso: () => '2027-01-01T12:00:00.000+08:00',
      });
      activeServices.push(svc);
      const { hostUrl } = await svc.start();
      const session = svc.createPairingSession({ pairingCode: '707002' });
      const { sessionToken } = (await (
        await fetch(`${hostUrl}${MOBILE_LAN_SYNC_ENDPOINTS.pair}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            pairingCode: session.pairingCode,
            mobileDeviceId: 'phone-r7-case',
            mobileDeviceName: 'R7 大小写测试手机',
          }),
        })
      ).json()) as { sessionToken: string };

      const keepContent = '# 大小写变体复活';
      const crossContent = '# 跨字段大小写变体复活';
      const renameNewContent = '# 改名后的新内容';
      const renameMetaOnlyNewContent = '# 纯元数据改名后的新内容';

      const syncRes = await fetch(`${hostUrl}${MOBILE_LAN_SYNC_ENDPOINTS.notesSync}`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${sessionToken}`,
        },
        body: JSON.stringify({
          clientManifest: [],
          deletedFiles: [
            { path: 'Study/Rename.md', prevSha256: sha256(renameOldContent) },
            { path: 'Study/RenameMetaOnly.md', prevSha256: sha256(renameMetaOnlyOldContent) },
          ],
          pushFiles: [
            // (a) localMeta 有 'Study/KeepDesktop.md'，手机以 'study/keepdesktop.md' 携带 resurrectMeta
            {
              path: 'study/keepdesktop.md',
              content: keepContent,
              sha256: sha256(keepContent),
              updatedAt: '2027-01-01T12:00:00.000+08:00',
              resurrectMeta: { tags: ['手机旧标签'], starred: true },
            },
            // (b) 跨字段大小写变体：pushFiles='Study/Cross.md', noteMeta='study/cross.md', removed='STUDY/CROSS.MD'
            {
              path: 'Study/Cross.md',
              content: crossContent,
              sha256: sha256(crossContent),
              updatedAt: '2027-01-01T12:00:00.000+08:00',
              resurrectMeta: { tags: ['重要', '期末'], starred: true },
            },
            // (d1) 手机端仅改大小写重命名（带 resurrectMeta + 大小写变体 noteMeta）
            {
              path: 'study/rename.md',
              content: renameNewContent,
              sha256: sha256(renameNewContent),
              updatedAt: '2027-01-01T12:00:00.000+08:00',
              resurrectMeta: { tags: ['迁移保留'], starred: true },
            },
            // (d2) 手机端仅改大小写重命名（仅带 noteMeta，不带 resurrectMeta）
            {
              path: 'study/renamemetaonly.md',
              content: renameMetaOnlyNewContent,
              sha256: sha256(renameMetaOnlyNewContent),
              updatedAt: '2027-01-01T12:00:00.000+08:00',
            },
          ],
          noteMeta: {
            'study/keepdesktop.md': { tags: ['增量标签'] },
            'study/cross.md': { tags: ['补充'], starred: false },
            'study/existing.md': { tags: ['新增'], starred: false },
            'STUDY/RENAME.MD': { tags: ['改名补充'] },
            'study/renamemetaonly.md': { tags: ['纯元数据保留'], starred: true },
          },
          noteMetaRemovedTags: {
            'STUDY/CROSS.MD': ['期末'],
            'STUDY/EXISTING.MD': ['待移除'],
          },
        }),
      });
      expect(syncRes.status).toBe(200);
      const syncJson = (await syncRes.json()) as {
        ok: boolean;
        mergedMeta: Record<string, LanSyncNoteMetaEntry>;
      };
      expect(syncJson.ok).toBe(true);

      // (a) 命中大小写变体 localMeta，跳过 resurrectMeta 且不产出重复小写键
      expect(syncJson.mergedMeta['Study/KeepDesktop.md']).toEqual({
        tags: ['桌面原标签', '增量标签'],
        starred: false,
      });
      expect(syncJson.mergedMeta['study/keepdesktop.md']).toBeUndefined();

      // (b) 跨字段大小写变体全部收敛到规范路径 'Study/Cross.md'，零重复键
      expect(syncJson.mergedMeta['Study/Cross.md']).toEqual({
        tags: ['重要', '补充'],
        starred: false,
      });
      expect(syncJson.mergedMeta['study/cross.md']).toBeUndefined();
      expect(syncJson.mergedMeta['STUDY/CROSS.MD']).toBeUndefined();

      // (c) 大小写变体取消星标 + 删标签原地更新到 'Study/Existing.md'
      expect(syncJson.mergedMeta['Study/Existing.md']).toEqual({
        tags: ['保留', '新增'],
        starred: false,
      });
      expect(syncJson.mergedMeta['study/existing.md']).toBeUndefined();
      expect(syncJson.mergedMeta['STUDY/EXISTING.MD']).toBeUndefined();

      // (d1 & d2) 手机端仅改大小写重命名：旧键已移除，新键保留 resurrectMeta/noteMeta
      expect(syncJson.mergedMeta['Study/Rename.md']).toBeUndefined();
      expect(syncJson.mergedMeta['STUDY/RENAME.MD']).toBeUndefined();
      expect(syncJson.mergedMeta['study/rename.md']).toEqual({
        tags: ['迁移保留', '改名补充'],
        starred: true,
      });
      expect(syncJson.mergedMeta['Study/RenameMetaOnly.md']).toBeUndefined();
      expect(syncJson.mergedMeta['study/renamemetaonly.md']).toEqual({
        tags: ['纯元数据保留'],
        starred: true,
      });

      // (e) NFD/NFC 重复 localMeta 合并为单条 NFC 并集
      expect(syncJson.mergedMeta[nfdKey]).toBeUndefined();
      expect(syncJson.mergedMeta[nfcKey]).toEqual({
        tags: ['手冲', '拿铁'],
        starred: true,
      });

      // 确认无任何小写冲突重复键落入持久化 meta
      const lowerKeys = Object.keys(notesStore.meta).map((k) => k.toLowerCase());
      expect(new Set(lowerKeys).size).toBe(lowerKeys.length);
    } finally {
      if (overridePlatform && origPlatformDesc) {
        Object.defineProperty(process, 'platform', origPlatformDesc);
      }
    }
  });

  it('R7-M5-A #3: 指向桌面已删除笔记的 incoming noteMeta/noteMetaRemovedTags 不生成孤儿幽灵元数据，同时完整保留既有本地元数据', async () => {
    const notesStore = createMemoryNotesStore(
      {
        'alive.md': { content: '# 仍存在的桌面笔记', updatedAt: '2027-01-01T08:00:00.000+08:00' },
      },
      {
        'alive.md': { tags: ['在线'], starred: false },
        // 模拟 >5MB 未同步的大文件：不在 listFiles()/serverPathsSet，但桌面 localMeta 中已有记录
        'huge-over-5mb.md': { tags: ['大文件标签'], starred: true },
      },
    );
    const origWriteMeta = notesStore.writeMeta!.bind(notesStore);
    const writeMetaSpy = vi.fn((merged: Record<string, LanSyncNoteMetaEntry>) => origWriteMeta(merged));
    notesStore.writeMeta = writeMetaSpy;

    const svc = createMobileLanSyncService({
      deviceId: 'desktop-r7-orphan',
      deviceName: 'R7 孤儿元数据拦截主机',
      getSnapshot: () => createEmptyDbSnapshot(),
      applyMergedSnapshot: () => {},
      notesStore,
      now: () => ANCHOR_MS,
      nowIso: () => '2027-01-01T12:00:00.000+08:00',
    });
    activeServices.push(svc);
    const { hostUrl } = await svc.start();
    const session = svc.createPairingSession({ pairingCode: '707003' });
    const { sessionToken } = (await (
      await fetch(`${hostUrl}${MOBILE_LAN_SYNC_ENDPOINTS.pair}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          pairingCode: session.pairingCode,
          mobileDeviceId: 'phone-r7-orphan',
          mobileDeviceName: 'R7 孤儿测试手机',
        }),
      })
    ).json()) as { sessionToken: string };
    const authHeaders = {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${sessionToken}`,
    };

    // 1. 仅发送指向已删笔记与未同步大文件的 noteMeta / noteMetaRemovedTags：零孤儿写入且保留原 localMeta
    const orphanOnlyRes = await fetch(`${hostUrl}${MOBILE_LAN_SYNC_ENDPOINTS.notesSync}`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({
        clientManifest: [
          {
            path: 'alive.md',
            sha256: sha256('# 仍存在的桌面笔记'),
            updatedAt: '2027-01-01T08:00:00.000+08:00',
          },
        ],
        pushFiles: [],
        noteMeta: {
          'deleted-on-desktop.md': { tags: ['幽灵标签'], starred: true },
          'huge-over-5mb.md': { tags: ['不应写入'], starred: false },
        },
        noteMetaRemovedTags: {
          'deleted-on-desktop.md': ['旧标签'],
          'huge-over-5mb.md': ['大文件标签'],
        },
      }),
    });
    expect(orphanOnlyRes.status).toBe(200);
    const orphanOnlyJson = (await orphanOnlyRes.json()) as {
      ok: boolean;
      mergedMeta: Record<string, LanSyncNoteMetaEntry>;
      serverPaths: string[];
    };
    expect(orphanOnlyJson.ok).toBe(true);
    expect(orphanOnlyJson.serverPaths).toEqual(['alive.md']);
    expect(orphanOnlyJson.mergedMeta['deleted-on-desktop.md']).toBeUndefined();
    expect(orphanOnlyJson.mergedMeta['huge-over-5mb.md']).toEqual({
      tags: ['大文件标签'],
      starred: true,
    });
    expect(orphanOnlyJson.mergedMeta['alive.md']).toEqual({
      tags: ['在线'],
      starred: false,
    });
    expect(writeMetaSpy).not.toHaveBeenCalled();

    // 2. 混合有效更新与孤儿条目：仅存活笔记更新，孤儿条目依然被过滤且既有大文件元数据完好无损
    const mixedRes = await fetch(`${hostUrl}${MOBILE_LAN_SYNC_ENDPOINTS.notesSync}`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({
        clientManifest: [],
        pushFiles: [],
        noteMeta: {
          'alive.md': { tags: ['有效新增'], starred: true },
          'another-deleted.md': { tags: ['幽灵二号'], starred: true },
        },
        noteMetaRemovedTags: {
          'another-deleted.md': ['幽灵旧标签'],
        },
      }),
    });
    expect(mixedRes.status).toBe(200);
    const mixedJson = (await mixedRes.json()) as {
      mergedMeta: Record<string, LanSyncNoteMetaEntry>;
    };
    expect(writeMetaSpy).toHaveBeenCalledTimes(1);
    expect(mixedJson.mergedMeta['alive.md']).toEqual({
      tags: ['在线', '有效新增'],
      starred: true,
    });
    expect(mixedJson.mergedMeta['huge-over-5mb.md']).toEqual({
      tags: ['大文件标签'],
      starred: true,
    });
    expect(mixedJson.mergedMeta['another-deleted.md']).toBeUndefined();
    expect(notesStore.meta['another-deleted.md']).toBeUndefined();
  });

  it('R7-M5-A #4: resurrectMeta、noteMeta、noteMetaRemovedTags 与 localMeta 统一裁剪去重标签且空 resurrectMeta 不生成幽灵条目', async () => {
    const notesStore = createMemoryNotesStore(
      {
        'dirty-local.md': { content: '# 含脏标签的桌面笔记', updatedAt: '2027-01-01T08:00:00.000+08:00' },
        'incoming-tags.md': { content: '# 测试传入标签规范化', updatedAt: '2027-01-01T08:00:00.000+08:00' },
      },
      {
        'dirty-local.md': { tags: [' 期末 ', '重点', '   ', '期末', ''], starred: true },
      },
    );

    const svc = createMobileLanSyncService({
      deviceId: 'desktop-r7-tags',
      deviceName: 'R7 标签规范化主机',
      getSnapshot: () => createEmptyDbSnapshot(),
      applyMergedSnapshot: () => {},
      notesStore,
      now: () => ANCHOR_MS,
      nowIso: () => '2027-01-01T12:00:00.000+08:00',
    });
    activeServices.push(svc);
    const { hostUrl } = await svc.start();
    const session = svc.createPairingSession({ pairingCode: '707004' });
    const { sessionToken } = (await (
      await fetch(`${hostUrl}${MOBILE_LAN_SYNC_ENDPOINTS.pair}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          pairingCode: session.pairingCode,
          mobileDeviceId: 'phone-r7-tags',
          mobileDeviceName: 'R7 标签测试手机',
        }),
      })
    ).json()) as { sessionToken: string };

    const cDirty = '# 复活脏标签';
    const cBlankUnstarred = '# 复活仅空白未星标';
    const cBlankStarred = '# 复活仅空白但已星标';

    const syncRes = await fetch(`${hostUrl}${MOBILE_LAN_SYNC_ENDPOINTS.notesSync}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${sessionToken}`,
      },
      body: JSON.stringify({
        clientManifest: [],
        pushFiles: [
          {
            path: 'resurrect-dirty.md',
            content: cDirty,
            sha256: sha256(cDirty),
            updatedAt: '2027-01-01T12:00:00.000+08:00',
            resurrectMeta: { tags: [' 复习 ', '   ', '复习', '\t重点\n', ''], starred: false },
          },
          {
            path: 'resurrect-blank-unstarred.md',
            content: cBlankUnstarred,
            sha256: sha256(cBlankUnstarred),
            updatedAt: '2027-01-01T12:00:00.000+08:00',
            resurrectMeta: { tags: ['   ', '', '\t'], starred: false },
          },
          {
            path: 'resurrect-blank-starred.md',
            content: cBlankStarred,
            sha256: sha256(cBlankStarred),
            updatedAt: '2027-01-01T12:00:00.000+08:00',
            resurrectMeta: { tags: ['   ', ''], starred: true },
          },
        ],
        noteMeta: {
          'incoming-tags.md': { tags: [' 标签A ', '  ', '标签A', '标签B ', ''], starred: true },
        },
        noteMetaRemovedTags: {
          'dirty-local.md': ['期末'],
          'resurrect-dirty.md': [' 复习 ', '  '],
        },
      }),
    });
    expect(syncRes.status).toBe(200);
    const syncJson = (await syncRes.json()) as {
      ok: boolean;
      mergedMeta: Record<string, LanSyncNoteMetaEntry>;
    };
    expect(syncJson.ok).toBe(true);

    // localMeta 中的 ' 期末 ' 经裁剪后可被 '期末' 精准移除，空白项被丢弃
    expect(syncJson.mergedMeta['dirty-local.md']).toEqual({
      tags: ['重点'],
      starred: true,
    });
    expect(notesStore.meta['dirty-local.md']).toEqual({
      tags: ['重点'],
      starred: true,
    });

    // noteMeta 标签裁剪、去空、去重并保持原顺序
    expect(syncJson.mergedMeta['incoming-tags.md']).toEqual({
      tags: ['标签A', '标签B'],
      starred: true,
    });

    // resurrectMeta 与 noteMetaRemovedTags 双向裁剪后精准匹配移除
    expect(syncJson.mergedMeta['resurrect-dirty.md']).toEqual({
      tags: ['重点'],
      starred: false,
    });

    // 纯空白 tags 且 starred: false 的 resurrectMeta 绝不合成幽灵条目
    expect(syncJson.mergedMeta['resurrect-blank-unstarred.md']).toBeUndefined();
    expect(notesStore.meta['resurrect-blank-unstarred.md']).toBeUndefined();

    // 纯空白 tags 但 starred: true 的 resurrectMeta 保留星标且标签为空数组
    expect(syncJson.mergedMeta['resurrect-blank-starred.md']).toEqual({
      tags: [],
      starred: true,
    });
  });

  it('R7-M5-A #5: normalizeLanNotePosixPath 与 /notes/sync 拦截 CLOCK$、COM0、LPT0 保留设备名并放行合法相似文件名', async () => {
    for (const reservedPath of [
      'CLOCK$.md',
      'CLOCK$/a.md',
      'clock$.md',
      'dir/CLOCK$ .md',
      'COM0.md',
      'com0/note.md',
      'COM0 .md',
      'LPT0.md',
      'lpt0/note.md',
      'LPT0 .md',
    ]) {
      expect(() => normalizeLanNotePosixPath(reservedPath)).toThrow('笔记路径包含系统保留文件名');
    }

    expect(normalizeLanNotePosixPath('CLOCK_notes.md')).toBe('CLOCK_notes.md');
    expect(normalizeLanNotePosixPath('COM10.md')).toBe('COM10.md');
    expect(normalizeLanNotePosixPath('LPT10.md')).toBe('LPT10.md');
    expect(normalizeLanNotePosixPath('COM0 notes.md')).toBe('COM0 notes.md');

    const notesStore = createMemoryNotesStore();
    const svc = createMobileLanSyncService({
      deviceId: 'desktop-r7-reserved',
      deviceName: 'R7 保留名校验主机',
      getSnapshot: () => createEmptyDbSnapshot(),
      applyMergedSnapshot: () => {},
      notesStore,
      now: () => ANCHOR_MS,
      nowIso: () => '2027-01-01T12:00:00.000+08:00',
    });
    activeServices.push(svc);
    const { hostUrl } = await svc.start();
    const session = svc.createPairingSession({ pairingCode: '707005' });
    const { sessionToken } = (await (
      await fetch(`${hostUrl}${MOBILE_LAN_SYNC_ENDPOINTS.pair}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          pairingCode: session.pairingCode,
          mobileDeviceId: 'phone-r7-reserved',
          mobileDeviceName: 'R7 保留名手机',
        }),
      })
    ).json()) as { sessionToken: string };

    for (const badPath of ['CLOCK$.md', 'CLOCK$/a.md', 'COM0.md', 'LPT0.md']) {
      const badRes = await fetch(`${hostUrl}${MOBILE_LAN_SYNC_ENDPOINTS.notesSync}`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${sessionToken}`,
        },
        body: JSON.stringify({
          clientManifest: [],
          pushFiles: [
            {
              path: badPath,
              content: '# reserved',
              sha256: sha256('# reserved'),
              updatedAt: '2027-01-01T12:00:00.000+08:00',
            },
          ],
        }),
      });
      expect(badRes.status).toBe(400);
      expect(await badRes.json()).toMatchObject({ ok: false, error: 'INVALID_NOTE_PATH' });
    }
    expect(notesStore.files.size).toBe(0);
  });
});
