import { describe, expect, it, vi } from 'vitest';
import { MOBILE_ANCHOR_DATE } from '@/contracts/MobilePlatformAdapter';
import { DEFAULT_SETTINGS, normalizeSettings } from '@/shared/desktopCore';
import { sha256Hex } from '@/storage/cryptoHash';
import { createInMemoryNotesBackend, createNotesFilesystem } from '@/storage/notesFilesystem';
import { createInMemorySecretBackend, createMobileSecretStore } from '@/storage/secretStore';
import { createInMemorySqlDriver } from '@/storage/sqliteDriver';
import { createSqlitePlatformAdapter } from '@/storage/sqlitePlatformAdapter';
import { createMobileLanSyncClient } from '../lanSyncClient';
import {
  base64ToBytes,
  decryptApiKeyEnvelope,
  encodePairingQrPayload,
  encryptApiKeyEnvelope,
  generateRandomBytes,
  MOBILE_LAN_SYNC_PROTOCOL_VERSION,
  parsePairingQrPayload,
  SYNCED_ARRAY_COLLECTION_KEYS,
  type LanSyncDatasetPayload,
} from '../lanSyncProtocol';
import {
  diffSafeUserSettings,
  mergeDatasetPayloads,
  mergeNoteMetaRecords,
  mergeSettingsSafe,
  mergeSettingsThreeWay,
  planNotesSha256Diff,
} from '../mergeEngine';

const createHarness = (seedDemoData = false) => {
  const driver = createInMemorySqlDriver();
  const notesFs = createNotesFilesystem({
    backend: createInMemoryNotesBackend(),
    anchorDate: MOBILE_ANCHOR_DATE,
  });
  const secretStore = createMobileSecretStore({ backend: createInMemorySecretBackend() });
  const adapter = createSqlitePlatformAdapter({
    driver,
    notesFs,
    secretStore,
    anchorDate: MOBILE_ANCHOR_DATE,
    seedDemoData,
    now: () => `${MOBILE_ANCHOR_DATE}T12:00:00.000+08:00`,
  });
  return { adapter, secretStore, notesFs };
};

describe('LAN sync protocol, mergeEngine & client', () => {
  it('encodes/decodes pairing QR URI and rejects invalid codes', () => {
    const qr = encodePairingQrPayload({
      hostUrl: 'http://192.168.1.20:37821/',
      pairingCode: '482910',
      deviceId: 'desktop-win-1',
      deviceName: '青竹桌面端',
    });
    expect(qr).toContain('qingzhu-sync://pair?');
    const parsed = parsePairingQrPayload(qr);
    expect(parsed).toEqual({
      hostUrl: 'http://192.168.1.20:37821',
      pairingCode: '482910',
      deviceId: 'desktop-win-1',
      deviceName: '青竹桌面端',
      version: MOBILE_LAN_SYNC_PROTOCOL_VERSION,
    });
    expect(() => parsePairingQrPayload('https://evil.example/pair?code=123456')).toThrow();
    expect(() => parsePairingQrPayload(qr.replace('&v=1', '&v=1abc'))).toThrow();
    expect(() => base64ToBytes('AA==AAAA')).toThrow();
    const r1 = generateRandomBytes(16);
    const r2 = generateRandomBytes(16);
    expect(r1).toHaveLength(16);
    expect(r1).not.toEqual(r2);
  });

  it('encrypts & decrypts API key envelope deterministically and rejects wrong code or tampering', () => {
    const apiKey = 'sk-qingzhu-lan-sync-demo-secret-key-2027';
    const envelope = encryptApiKeyEnvelope(apiKey, '654321', {
      saltHex: '00112233445566778899aabbccddeeff',
      ivHex: 'ffeeddccbbaa99887766554433221100',
    });
    expect(decryptApiKeyEnvelope(envelope, '654321')).toBe(apiKey);
    expect(() => decryptApiKeyEnvelope(envelope, '111111')).toThrow();
    expect(() =>
      decryptApiKeyEnvelope({ ...envelope, macHex: `${'0'.repeat(64)}` }, '654321'),
    ).toThrow();
    expect(() => decryptApiKeyEnvelope({ ...envelope, ivHex: 'aabb' }, '654321')).toThrow();
    expect(() => decryptApiKeyEnvelope({ ...envelope, saltHex: 'abc' }, '654321')).toThrow();
  });

  it('excludes dailyStats, merges waterRecords, honors LWW tombstones, and protects user_locked profile fields', () => {
    expect(SYNCED_ARRAY_COLLECTION_KEYS.length).toBe(23);
    expect((SYNCED_ARRAY_COLLECTION_KEYS as readonly string[]).includes('dailyStats')).toBe(false);

    const local: LanSyncDatasetPayload = {
      collections: {
        tasks: [
          {
            id: 't1',
            title: '本地旧标题',
            updatedAt: `${MOBILE_ANCHOR_DATE}T09:00:00.000Z`,
            deletedAt: null,
          },
          {
            id: 't2',
            title: '待删任务',
            updatedAt: `${MOBILE_ANCHOR_DATE}T09:00:00.000Z`,
            deletedAt: null,
          },
        ],
        waterRecords: [
          {
            id: `water:${MOBILE_ANCHOR_DATE}`,
            date: MOBILE_ANCHOR_DATE,
            amount: 300,
            goal: 2000,
            goalUpdatedAt: `${MOBILE_ANCHOR_DATE}T08:00:00.000Z`,
            intakes: [
              {
                intakeId: 'wi-1',
                time: '09:00',
                amount: 300,
                createdAt: `${MOBILE_ANCHOR_DATE}T09:00:00.000Z`,
                updatedAt: `${MOBILE_ANCHOR_DATE}T09:00:00.000Z`,
              },
            ],
            createdAt: `${MOBILE_ANCHOR_DATE}T08:00:00.000Z`,
            updatedAt: `${MOBILE_ANCHOR_DATE}T09:00:00.000Z`,
          },
        ],
      },
      aiV2: {
        userProfileFields: [
          {
            fieldKey: 'chronotype_peak',
            category: '作息与精力',
            label: '高效时段',
            valueText: '09:30-11:30',
            authority: 'user_locked',
            confidence: 1,
            evidenceCount: 5,
            evidenceRefs: [],
            privacyLevel: 'standard',
            updatedBy: 'user',
            createdAt: `${MOBILE_ANCHOR_DATE}T08:00:00.000Z`,
            updatedAt: `${MOBILE_ANCHOR_DATE}T08:00:00.000Z`,
          },
        ],
      },
    };

    const remote: LanSyncDatasetPayload = {
      collections: {
        tasks: [
          {
            id: 't1',
            title: '远端新标题',
            updatedAt: `${MOBILE_ANCHOR_DATE}T11:00:00.000Z`,
            deletedAt: null,
          },
          {
            id: 't2',
            title: '待删任务',
            updatedAt: `${MOBILE_ANCHOR_DATE}T10:00:00.000Z`,
            deletedAt: `${MOBILE_ANCHOR_DATE}T10:00:00.000Z`,
          },
        ],
        waterRecords: [
          {
            id: `water:${MOBILE_ANCHOR_DATE}`,
            date: MOBILE_ANCHOR_DATE,
            amount: 500,
            goal: 2000,
            goalUpdatedAt: `${MOBILE_ANCHOR_DATE}T08:00:00.000Z`,
            intakes: [
              {
                intakeId: 'wi-2',
                time: '11:00',
                amount: 500,
                createdAt: `${MOBILE_ANCHOR_DATE}T11:00:00.000Z`,
                updatedAt: `${MOBILE_ANCHOR_DATE}T11:00:00.000Z`,
              },
            ],
            createdAt: `${MOBILE_ANCHOR_DATE}T08:00:00.000Z`,
            updatedAt: `${MOBILE_ANCHOR_DATE}T11:00:00.000Z`,
          },
        ],
      },
      aiV2: {
        userProfileFields: [
          {
            fieldKey: 'chronotype_peak',
            category: '作息与精力',
            label: '高效时段',
            valueText: '22:00-23:30',
            authority: 'ai_inferred',
            confidence: 0.7,
            evidenceCount: 2,
            evidenceRefs: [],
            privacyLevel: 'standard',
            updatedBy: 'ai',
            createdAt: `${MOBILE_ANCHOR_DATE}T09:00:00.000Z`,
            updatedAt: `${MOBILE_ANCHOR_DATE}T11:30:00.000Z`,
          },
        ],
      },
    };

    const result = mergeDatasetPayloads(local, remote);
    const mergedTasks = result.merged.collections.tasks ?? [];
    expect(mergedTasks.find((t) => t.id === 't1')?.title).toBe('远端新标题');
    expect(mergedTasks.find((t) => t.id === 't2')?.deletedAt).toBe(
      `${MOBILE_ANCHOR_DATE}T10:00:00.000Z`,
    );

    const water = result.merged.collections.waterRecords?.[0];
    expect(water?.amount).toBe(800);

    expect(result.skippedLockedProfileFields).toEqual(['chronotype_peak']);
    expect(result.merged.aiV2?.userProfileFields?.[0]?.valueText).toBe('09:30-11:30');
  });

  it('plans Notes SHA-256 diff accurately', () => {
    const plan = planNotesSha256Diff(
      [
        { path: 'same.md', content: 'ok', sha256: 'aaa', updatedAt: `${MOBILE_ANCHOR_DATE}T10:00:00.000Z` },
        { path: 'local-newer.md', content: 'new', sha256: 'bbb', updatedAt: `${MOBILE_ANCHOR_DATE}T11:00:00.000Z` },
        { path: 'local-older.md', content: 'old', sha256: 'ccc', updatedAt: `${MOBILE_ANCHOR_DATE}T08:00:00.000Z` },
      ],
      [
        { path: 'same.md', sha256: 'aaa', updatedAt: `${MOBILE_ANCHOR_DATE}T10:00:00.000Z` },
        { path: 'local-newer.md', sha256: 'xxx', updatedAt: `${MOBILE_ANCHOR_DATE}T09:00:00.000Z` },
        { path: 'local-older.md', sha256: 'yyy', updatedAt: `${MOBILE_ANCHOR_DATE}T12:00:00.000Z` },
        { path: 'remote-only.md', sha256: 'zzz', updatedAt: `${MOBILE_ANCHOR_DATE}T12:00:00.000Z` },
      ],
    );
    expect(plan.unchangedPaths).toEqual(['same.md']);
    expect(plan.pushFiles.map((f) => f.path)).toEqual(['local-newer.md']);
    expect(plan.needPullPaths).toEqual(['local-older.md', 'remote-only.md']);
  });

  it('completes full pair/sync/one-time-key/unpair flow storing secrets only in secretStore', async () => {
    const { adapter, secretStore, notesFs } = createHarness(false);
    await adapter.db.getSnapshot();
    const apiKeyPlain = 'sk-desktop-one-time-export-key-2027';
    let pairCalls = 0;

    const mockFetch: typeof fetch = async (input, init) => {
      const url = String(input);
      if (url.endsWith('/api/mobile-sync/pair')) {
        pairCalls += 1;
        const body = JSON.parse(String(init?.body ?? '{}')) as { pairingCode: string; requestApiKey?: boolean };
        if (body.pairingCode !== '246810') {
          return new Response(JSON.stringify({ ok: false, error: '配对码错误' }), { status: 401 });
        }
        const envelope =
          body.requestApiKey && pairCalls === 1
            ? encryptApiKeyEnvelope(apiKeyPlain, '246810', {
                saltHex: '11223344556677889900aabbccddeeff',
                ivHex: 'aabbccddeeff00112233445566778899',
              })
            : undefined;
        return new Response(
          JSON.stringify({
            ok: true,
            sessionToken: 'tok-lan-session-123',
            deviceId: 'desktop-mac-1',
            deviceName: '桌面工作站',
            protocolVersion: 1,
            encryptedApiKeyEnvelope: envelope,
          }),
          { status: 200 },
        );
      }
      if (url.endsWith('/api/mobile-sync/delta')) {
        return new Response(
          JSON.stringify({
            ok: true,
            serverCursor: `${MOBILE_ANCHOR_DATE}T12:05:00.000Z`,
            serverChanges: {
              collections: {
                tasks: [
                  {
                    id: 'desktop-task-1',
                    title: '来自桌面端的新任务',
                    status: 'todo',
                    isDailyPlan: true,
                    timeSpent: 0,
                    planDate: MOBILE_ANCHOR_DATE,
                    createdAt: `${MOBILE_ANCHOR_DATE}T11:00:00.000Z`,
                    updatedAt: `${MOBILE_ANCHOR_DATE}T11:00:00.000Z`,
                    deletedAt: null,
                  },
                ],
              },
            },
            appliedCount: 0,
            pulledCount: 1,
          }),
          { status: 200 },
        );
      }
      if (url.endsWith('/api/mobile-sync/notes/sync')) {
        return new Response(
          JSON.stringify({
            ok: true,
            pullFiles: [
              {
                path: '桌面笔记.md',
                content: '# 同步成功',
                sha256: sha256Hex('# 同步成功'),
                updatedAt: `${MOBILE_ANCHOR_DATE}T11:00:00.000Z`,
              },
            ],
            mergedMeta: { '桌面笔记.md': { tags: ['同步'], starred: true } },
            notesSynced: 1,
          }),
          { status: 200 },
        );
      }
      return new Response('not found', { status: 404 });
    };

    const client = createMobileLanSyncClient({
      internals: adapter.getInternals(),
      anchorDate: MOBILE_ANCHOR_DATE,
      fetchImpl: mockFetch,
    });

    const qr = encodePairingQrPayload({
      hostUrl: 'http://192.168.1.50:37821',
      pairingCode: '246810',
      deviceId: 'desktop-mac-1',
      deviceName: '桌面工作站',
    });
    const pairRes = await client.pairWithQrPayload(qr, { syncApiKey: true });
    expect(pairRes.ok).toBe(true);
    expect(pairRes.apiKeyImported).toBe(true);
    expect(pairRes.pulledCount).toBe(1);
    expect(pairRes.notesSynced).toBe(1);

    // 密钥仅在 secretStore 中，不在 sync_peers 表中
    expect(await secretStore.getRawApiKey()).toBe(apiKeyPlain);
    expect(await secretStore.getSyncToken('desktop-mac-1')).toBe('tok-lan-session-123');
    const peers = await adapter.getInternals().aiMemory.listSyncPeers();
    expect(JSON.stringify(peers)).not.toContain(apiKeyPlain);
    expect(JSON.stringify(peers)).not.toContain('tok-lan-session-123');

    const noteDoc = await notesFs.readNote('桌面笔记.md');
    expect(noteDoc?.content).toBe('# 同步成功');

    const syncRes = await client.syncNow();
    expect(syncRes.ok).toBe(true);
    expect(syncRes.apiKeyImported).toBe(false);

    const unpairRes = await client.unpair();
    expect(unpairRes.ok).toBe(true);
    expect(await secretStore.getSyncToken('desktop-mac-1')).toBeNull();
    expect((await client.getStatus()).paired).toBe(false);
  });

  it('protects DeviceSettings, user_edited, resolved proposals, invalidAt, note unstar, clock skew, and rejects tampered pulled notes', async () => {
    const localSettings = normalizeSettings({
      ...DEFAULT_SETTINGS,
      general: { ...DEFAULT_SETTINGS.general, exportPath: 'local-export', username: '本地用户' },
      focus: { ...DEFAULT_SETTINGS.focus, sounds: { enabled: true, volume: 42 } },
      interface: { ...DEFAULT_SETTINGS.interface, showSplashScreen: false, closeAction: 'tray', themeAccent: 'emerald' },
      ai: { ...DEFAULT_SETTINGS.ai, baseUrl: 'https://local.ai/v1', model: 'local-model', replyLength: 'detailed' },
    }).settings;
    const remoteSettings = normalizeSettings({
      ...DEFAULT_SETTINGS,
      general: { ...DEFAULT_SETTINGS.general, exportPath: 'remote-export', username: '远端用户' },
      focus: { ...DEFAULT_SETTINGS.focus, sounds: { enabled: false, volume: 99 } },
      interface: { ...DEFAULT_SETTINGS.interface, showSplashScreen: true, closeAction: 'quit', themeAccent: 'sunset' },
      ai: { ...DEFAULT_SETTINGS.ai, baseUrl: 'https://remote.ai/v1', model: 'remote-model', replyLength: 'concise' },
    }).settings;

    const mergedSettings = mergeSettingsSafe(localSettings, remoteSettings)!;
    expect(mergedSettings.general.username).toBe('远端用户');
    expect(mergedSettings.general.exportPath).toBe('local-export');
    expect(mergedSettings.focus.sounds.volume).toBe(42);
    expect(mergedSettings.interface.showSplashScreen).toBe(false);
    expect(mergedSettings.interface.closeAction).toBe('tray');
    expect(mergedSettings.interface.themeAccent).toBe('sunset');
    expect(mergedSettings.ai.baseUrl).toBe('https://local.ai/v1');
    expect(mergedSettings.ai.model).toBe('local-model');
    expect(mergedSettings.ai.replyLength).toBe('concise');

    const unstarred = mergeNoteMetaRecords(
      { 'a.md': { tags: ['旧'], starred: true } },
      { 'a.md': { tags: ['新'], starred: false } },
    );
    expect(unstarred['a.md']).toEqual({ tags: ['旧', '新'], starred: false });

    const { adapter, notesFs } = createHarness(false);
    await adapter.db.getSnapshot();
    await adapter.db.upsertEntity('tasks', {
      id: 'skew-task-local',
      title: '时钟偏慢但实际更新的本地任务',
      status: 'completed',
      dateMode: 'single',
      planDate: MOBILE_ANCHOR_DATE,
      isDailyPlan: true,
      timeSpent: 20,
      createdAt: `${MOBILE_ANCHOR_DATE}T08:00:00.000Z`,
      updatedAt: `${MOBILE_ANCHOR_DATE}T09:00:00.000Z`,
      deletedAt: null,
    });
    await adapter.getInternals().aiMemory.upsertSyncPeer({
      deviceId: 'desktop-skew-1',
      deviceName: '桌面端',
      hostUrl: 'http://192.168.1.99:37821',
      pairedAt: `${MOBILE_ANCHOR_DATE}T08:00:00.000Z`,
      lastSyncedAt: `${MOBILE_ANCHOR_DATE}T12:00:00.000Z`,
      syncCursor: `${MOBILE_ANCHOR_DATE}T15:00:00.000Z`,
      deviceFingerprint: null,
    });
    await adapter.getInternals().secretStore.saveSyncToken('desktop-skew-1', 'tok-skew');

    const notesPushLengths: number[] = [];
    let returnBadSha = false;

    const skewClient = createMobileLanSyncClient({
      internals: adapter.getInternals(),
      anchorDate: MOBILE_ANCHOR_DATE,
      fetchImpl: async (input, init) => {
        const url = String(input);
        if (url.endsWith('/api/mobile-sync/delta')) {
          return new Response(
            JSON.stringify({
              ok: true,
              serverCursor: `${MOBILE_ANCHOR_DATE}T16:00:00.000Z`,
              serverChanges: {
                collections: {
                  tasks: [
                    {
                      id: 'skew-task-local',
                      title: '桌面旧标题',
                      status: 'todo',
                      dateMode: 'single',
                      planDate: MOBILE_ANCHOR_DATE,
                      isDailyPlan: true,
                      timeSpent: 0,
                      createdAt: `${MOBILE_ANCHOR_DATE}T07:00:00.000Z`,
                      updatedAt: `${MOBILE_ANCHOR_DATE}T08:30:00.000Z`,
                      deletedAt: null,
                    },
                  ],
                },
              },
              pulledCount: 1,
            }),
            { status: 200 },
          );
        }
        if (url.endsWith('/api/mobile-sync/notes/sync')) {
          const reqBody = JSON.parse(String(init?.body ?? '{}')) as { pushFiles: unknown[] };
          notesPushLengths.push(reqBody.pushFiles.length);
          const content = '# 远端笔记';
          return new Response(
            JSON.stringify({
              ok: true,
              pullFiles: [
                {
                  path: '远端校验.md',
                  content,
                  sha256: returnBadSha ? '0'.repeat(64) : sha256Hex(content),
                  updatedAt: `${MOBILE_ANCHOR_DATE}T11:00:00.000Z`,
                },
              ],
              mergedMeta: {},
              notesSynced: 1,
            }),
            { status: 200 },
          );
        }
        return new Response('not found', { status: 404 });
      },
    });

    await notesFs.writeNote('本地笔记.md', '# 已同步');
    const first = await skewClient.syncNow();
    expect(first.ok).toBe(true);
    expect(notesPushLengths[0]).toBe(1);
    const snap = await adapter.db.getSnapshot();
    expect(snap.tasks.find((t) => t.id === 'skew-task-local')?.title).toBe('时钟偏慢但实际更新的本地任务');

    // 第二次同步不应重复上传未变化的笔记
    const second = await skewClient.syncNow();
    expect(second.ok).toBe(true);
    expect(notesPushLengths[1]).toBe(0);

    // 摘要篡改的拉取笔记必须被拒收且不落盘
    returnBadSha = true;
    const tampered = await skewClient.syncNow();
    expect(tampered.ok).toBe(false);
    expect(tampered.message).toMatch(/摘要不匹配/);
    expect((await notesFs.readNote('远端校验.md'))?.content).toBe('# 远端笔记');
  });

  it('rejects same-tick concurrent double syncNow() calls cleanly', async () => {
    const { adapter } = createHarness(false);
    await adapter.db.getSnapshot();
    await adapter.getInternals().aiMemory.upsertSyncPeer({
      deviceId: 'desktop-dup-sync',
      deviceName: '桌面端',
      hostUrl: 'http://192.168.1.88:37821',
      pairedAt: `${MOBILE_ANCHOR_DATE}T08:00:00.000Z`,
      lastSyncedAt: null,
      syncCursor: null,
      deviceFingerprint: null,
    });
    await adapter.getInternals().secretStore.saveSyncToken('desktop-dup-sync', 'tok-dup');

    let deltaCalls = 0;
    const client = createMobileLanSyncClient({
      internals: adapter.getInternals(),
      anchorDate: MOBILE_ANCHOR_DATE,
      fetchImpl: async (input) => {
        const url = String(input);
        if (url.endsWith('/api/mobile-sync/delta')) {
          deltaCalls += 1;
          await new Promise((resolve) => setTimeout(resolve, 25));
          return new Response(
            JSON.stringify({
              ok: true,
              serverCursor: `${MOBILE_ANCHOR_DATE}T12:10:00.000Z`,
              serverChanges: { collections: {} },
              pulledCount: 0,
            }),
            { status: 200 },
          );
        }
        if (url.endsWith('/api/mobile-sync/notes/sync')) {
          return new Response(
            JSON.stringify({
              ok: true,
              pullFiles: [],
              mergedMeta: {},
              notesSynced: 0,
            }),
            { status: 200 },
          );
        }
        return new Response('not found', { status: 404 });
      },
    });

    const [r1, r2] = await Promise.all([client.syncNow(), client.syncNow()]);
    expect(deltaCalls).toBe(1);
    const results = [r1, r2];
    expect(results.filter((r) => r.ok)).toHaveLength(1);
    expect(results.find((r) => !r.ok)?.error).toBe('sync_in_progress');
  });

  it('R2-Y01/R2-Y05/R2-Y06: 三路设置合并、provenance 并集去重与 deletedAt 规范化、noteMeta 基线差分防止撤销桌面取消星标', async () => {
    // 1. diffSafeUserSettings 与 mergeSettingsThreeWay 纯函数验证
    const baseSettings = normalizeSettings(DEFAULT_SETTINGS).settings;
    const localEdit = normalizeSettings({
      ...baseSettings,
      general: { ...baseSettings.general, username: '手机昵称', exportPath: 'mobile-only-path' },
      diet: { ...baseSettings.diet, dailyWaterGoal: 2500 },
    }).settings;
    expect(diffSafeUserSettings(baseSettings, baseSettings)).toBeUndefined();
    expect(diffSafeUserSettings(baseSettings, localEdit)).toEqual({
      general: { username: '手机昵称' },
      diet: { dailyWaterGoal: 2500 },
    });

    const remoteEdit = normalizeSettings({
      ...baseSettings,
      general: { ...baseSettings.general, signature: '桌面签名', exportPath: 'desktop-only-path' },
      interface: { ...baseSettings.interface, themeAccent: 'sky', closeAction: 'tray' },
    }).settings;
    const merged3 = mergeSettingsThreeWay(baseSettings, localEdit, remoteEdit)!;
    expect(merged3.general.username).toBe('手机昵称');
    expect(merged3.general.signature).toBe('桌面签名');
    expect(merged3.diet.dailyWaterGoal).toBe(2500);
    expect(merged3.interface.themeAccent).toBe('sky');
    expect(merged3.general.exportPath).toBe('mobile-only-path');
    expect(merged3.interface.closeAction).toBe(baseSettings.interface.closeAction);

    // 2. 客户端首轮空设置省略、三路合并、provenance 并集去重、deletedAt: null、noteMeta 差分与 unpair 清理
    const { adapter, notesFs } = createHarness(false);
    await adapter.db.getSnapshot();
    const peerId = 'desktop-r2-client';
    await adapter.getInternals().aiMemory.upsertSyncPeer({
      deviceId: peerId,
      deviceName: '桌面端',
      hostUrl: 'http://192.168.1.77:37821',
      pairedAt: `${MOBILE_ANCHOR_DATE}T08:00:00.000Z`,
      lastSyncedAt: null,
      syncCursor: null,
      deviceFingerprint: null,
    });
    await adapter.getInternals().secretStore.saveSyncToken(peerId, 'tok-r2');
    await notesFs.writeNote('星标测试.md', '# 星标测试');
    await notesFs.writeMeta('星标测试.md', { tags: ['初始'], starred: true });

    const seenDeltaBodies: Array<{ clientChanges?: { settings?: unknown } }> = [];
    const seenNoteMetas: Array<Record<string, { tags: string[]; starred?: boolean }>> = [];
    let desktopNoteStarred = true;
    let desktopSignature = '桌面首轮签名';

    const client = createMobileLanSyncClient({
      internals: adapter.getInternals(),
      anchorDate: MOBILE_ANCHOR_DATE,
      fetchImpl: async (input, init) => {
        const url = String(input);
        if (url.endsWith('/api/mobile-sync/delta')) {
          const reqBody = JSON.parse(String(init?.body ?? '{}')) as {
            clientChanges?: { settings?: { general?: { username?: string } } };
          };
          seenDeltaBodies.push(reqBody);
          const remoteUsername = reqBody.clientChanges?.settings?.general?.username ?? '用户';
          return new Response(
            JSON.stringify({
              ok: true,
              serverCursor: `${MOBILE_ANCHOR_DATE}T12:30:00.000Z`,
              serverChanges: {
                collections: {},
                settings: {
                  general: {
                    username: remoteUsername,
                    signature: desktopSignature,
                  },
                },
                aiV2: {
                  memoryItems: [
                    {
                      id: 'mem-union-1',
                      memoryType: 'semantic',
                      domain: 'study',
                      title: '溯源并集测试',
                      content: '同时来自内嵌与平铺 provenance',
                      segmentedText: '溯源 并集',
                      tags: ['R2'],
                      validFrom: MOBILE_ANCHOR_DATE,
                      validTo: null,
                      createdAt: `${MOBILE_ANCHOR_DATE}T10:00:00.000Z`,
                      invalidAt: null,
                      supersededBy: null,
                      status: 'active',
                      importance: 6,
                      confidence: 0.9,
                      evidenceCount: 2,
                      lastAccessedAt: null,
                      lastConfirmedAt: `${MOBILE_ANCHOR_DATE}T10:00:00.000Z`,
                      pinned: false,
                      authority: 'user_explicit',
                      privacyLevel: 'standard',
                      provenance: [
                        {
                          id: 1,
                          memoryId: 'mem-union-1',
                          sourceType: 'journals',
                          sourceId: 'j-1',
                          sourceDate: MOBILE_ANCHOR_DATE,
                          sourceExcerpt: '内嵌来源',
                          createdAt: `${MOBILE_ANCHOR_DATE}T10:00:00.000Z`,
                        },
                      ],
                    },
                  ],
                  memoryProvenance: [
                    {
                      id: 1,
                      memoryId: 'mem-union-1',
                      sourceType: 'journals',
                      sourceId: 'j-1',
                      sourceDate: MOBILE_ANCHOR_DATE,
                      sourceExcerpt: '内嵌来源',
                      createdAt: `${MOBILE_ANCHOR_DATE}T10:00:00.000Z`,
                    },
                    {
                      id: 2,
                      memoryId: 'mem-union-1',
                      sourceType: 'focusLogs',
                      sourceId: 'f-2',
                      sourceDate: MOBILE_ANCHOR_DATE,
                      sourceExcerpt: '平铺额外来源',
                      createdAt: `${MOBILE_ANCHOR_DATE}T10:05:00.000Z`,
                    },
                  ],
                },
              },
              pulledCount: 2,
            }),
            { status: 200 },
          );
        }
        if (url.endsWith('/api/mobile-sync/notes/sync')) {
          const reqBody = JSON.parse(String(init?.body ?? '{}')) as {
            noteMeta?: Record<string, { tags: string[]; starred?: boolean }>;
          };
          const incoming = reqBody.noteMeta ?? {};
          seenNoteMetas.push(incoming);
          if (incoming['星标测试.md']?.starred !== undefined) {
            desktopNoteStarred = incoming['星标测试.md'].starred;
          }
          return new Response(
            JSON.stringify({
              ok: true,
              pullFiles: [],
              mergedMeta: {
                '星标测试.md': {
                  tags: Array.from(new Set(['初始', ...(incoming['星标测试.md']?.tags ?? [])])),
                  starred: desktopNoteStarred,
                },
              },
              notesSynced: 0,
            }),
            { status: 200 },
          );
        }
        return new Response('not found', { status: 404 });
      },
    });

    // 首轮：默认设置必须省略 clientChanges.settings，接收桌面签名并并集写入两条 provenance（且 deletedAt === null）
    const rSync1 = await client.syncNow();
    expect(rSync1.ok).toBe(true);
    expect(Object.prototype.hasOwnProperty.call(seenDeltaBodies[0].clientChanges ?? {}, 'settings')).toBe(false);
    expect((await adapter.db.getSnapshot()).settings?.general.signature).toBe('桌面首轮签名');

    const memSnap = await adapter.getInternals().aiMemory.exportAiV2Snapshot();
    const unionMem = memSnap.memories.find((m) => m.id === 'mem-union-1');
    expect(unionMem?.deletedAt).toBeNull();
    expect(unionMem?.provenance.map((p) => p.sourceId).sort()).toEqual(['f-2', 'j-1']);

    // 第二轮：手机仅改 username 与新增笔记标签，桌面同时改 signature 并取消笔记星标
    await adapter.db.updateSettings({ general: { username: '手机改名' } });
    desktopSignature = '桌面二次签名';
    desktopNoteStarred = false;
    await notesFs.writeMeta('星标测试.md', { tags: ['初始', '手机标签'], starred: true });

    const rSync2 = await client.syncNow();
    expect(rSync2.ok).toBe(true);
    expect(seenDeltaBodies[1].clientChanges?.settings).toEqual({
      general: { username: '手机改名' },
    });
    const postSettings = (await adapter.db.getSnapshot()).settings;
    expect(postSettings?.general.username).toBe('手机改名');
    expect(postSettings?.general.signature).toBe('桌面二次签名');

    // noteMeta 请求不得再带未变更的 starred: true 或旧标签，避免撤销桌面取消星标或复活桌面删除的标签
    expect(seenNoteMetas[1]['星标测试.md']).toEqual({ tags: ['手机标签'] });
    expect((await notesFs.readMeta())['星标测试.md']?.starred).toBe(false);

    // unpair 后应清空全部三个 per-peer meta 基线键，同时保留跨设备设置基线键 mobile_sync_last_settings_baseline
    await client.unpair();
    const metaRows = await adapter
      .getInternals()
      .driver.getAllAsync<{ key: string }>('SELECT key FROM "meta"');
    const syncMetaKeys = metaRows.map((row) => row.key).filter((k) => k.startsWith('mobile_sync_'));
    expect(syncMetaKeys).toEqual(['mobile_sync_last_settings_baseline']);
  });

  it('R3-Y01/R3-Y02/R3-Y03/R3-Y04/R3-S04/R3-S05: 覆盖动态时间戳、模板浅合并、笔记删改/标签移除/取消星标三路合并与 AI v2 单调性', async () => {
    // 1. R3-Y01: 未传 now 时不再固定返回 anchorDateT12:00:00.000+08:00
    const { adapter: clockAdapter } = createHarness(false);
    await clockAdapter.db.getSnapshot();
    const clockClient = createMobileLanSyncClient({
      internals: clockAdapter.getInternals(),
      anchorDate: MOBILE_ANCHOR_DATE,
      fetchImpl: async () => new Response(JSON.stringify({ ok: false, error: 'pair_fail' }), { status: 400 }),
    });
    const clockRes = await clockClient.pairWithCode('http://192.168.1.20:39200', '123456');
    expect(clockRes.at).not.toBe(`${MOBILE_ANCHOR_DATE}T12:00:00.000+08:00`);
    expect(Number.isFinite(Date.parse(clockRes.at))).toBe(true);

    // 2. R3-Y02: mergeSettingsSafe & mergeSettingsThreeWay 浅合并 dailySummary.journalTemplates
    const baseWithTemplates = normalizeSettings({
      ...DEFAULT_SETTINGS,
      dailySummary: {
        ...DEFAULT_SETTINGS.dailySummary,
        journalTemplates: {
          version: 2,
          customTemplates: [
            {
              id: 'tpl-1',
              name: '每日复盘',
              content: '## 今日收获\n',
              isPreset: false,
              updatedAt: `${MOBILE_ANCHOR_DATE}T08:00:00.000Z`,
            },
          ],
          defaultTemplateId: 'tpl-1',
          autoApplyOnNewDay: true,
        },
      },
    }).settings;
    const safeMergedTpl = mergeSettingsSafe(baseWithTemplates, {
      dailySummary: {
        journalTemplates: {
          autoApplyOnNewDay: false,
        },
      },
    })!;
    expect(safeMergedTpl.dailySummary.journalTemplates?.autoApplyOnNewDay).toBe(false);
    expect(safeMergedTpl.dailySummary.journalTemplates?.defaultTemplateId).toBe('tpl-1');
    expect(safeMergedTpl.dailySummary.journalTemplates?.customTemplates.map((t) => t.id)).toEqual(['tpl-1']);

    const threeWayMergedTpl = mergeSettingsThreeWay(
      baseWithTemplates,
      baseWithTemplates,
      {
        dailySummary: {
          journalTemplates: {
            autoApplyOnNewDay: false,
          },
        },
      },
    )!;
    expect(threeWayMergedTpl.dailySummary.journalTemplates?.autoApplyOnNewDay).toBe(false);
    expect(threeWayMergedTpl.dailySummary.journalTemplates?.defaultTemplateId).toBe('tpl-1');
    expect(threeWayMergedTpl.dailySummary.journalTemplates?.customTemplates.map((t) => t.id)).toEqual(['tpl-1']);

    // 3. R3-Y03 & R3-Y04: 客户端推送 deletedFiles + noteMetaRemovedTags，按 serverPaths 删除远端已删且本地未改笔记，并清理空元数据
    const { adapter, notesFs } = createHarness(false);
    await adapter.db.getSnapshot();
    const peerId = 'desktop-r3-notes';
    await adapter.getInternals().aiMemory.upsertSyncPeer({
      deviceId: peerId,
      deviceName: '桌面端',
      hostUrl: 'http://192.168.1.90:39200',
      pairedAt: `${MOBILE_ANCHOR_DATE}T08:00:00.000Z`,
      lastSyncedAt: null,
      syncCursor: null,
      deviceFingerprint: null,
    });
    await adapter.getInternals().secretStore.saveSyncToken(peerId, 'tok-r3');

    await notesFs.writeNote('待本地删除.md', '# local del');
    await notesFs.writeNote('待远端删除.md', '# remote del');
    await notesFs.writeMeta('待远端删除.md', { tags: ['旧'], starred: true });
    await notesFs.writeNote('远端删但本地改.md', '# initial');
    await notesFs.writeNote('标签与星标.md', '# meta');
    await notesFs.writeMeta('标签与星标.md', { tags: ['保留', '待删'], starred: true });

    let round = 0;
    const capturedNoteReqs: Array<{
      deletedFiles?: Array<{ path: string; prevSha256?: string }>;
      noteMeta?: Record<string, { tags: string[]; starred?: boolean }>;
      noteMetaRemovedTags?: Record<string, string[]>;
    }> = [];

    const client = createMobileLanSyncClient({
      internals: adapter.getInternals(),
      now: () => `${MOBILE_ANCHOR_DATE}T12:00:00.000Z`,
      fetchImpl: async (input, init) => {
        const url = String(input);
        if (url.endsWith('/api/mobile-sync/delta')) {
          return new Response(
            JSON.stringify({
              ok: true,
              serverCursor: `${MOBILE_ANCHOR_DATE}T12:00:00.000Z`,
              serverChanges: { collections: {} },
              pulledCount: 0,
            }),
            { status: 200 },
          );
        }
        if (url.endsWith('/api/mobile-sync/notes/sync')) {
          round += 1;
          const body = JSON.parse(String(init?.body ?? '{}')) as {
            deletedFiles?: Array<{ path: string; prevSha256?: string }>;
            noteMeta?: Record<string, { tags: string[]; starred?: boolean }>;
            noteMetaRemovedTags?: Record<string, string[]>;
          };
          capturedNoteReqs.push(body);
          if (round === 1) {
            return new Response(
              JSON.stringify({
                ok: true,
                pullFiles: [],
                mergedMeta: {
                  '待远端删除.md': { tags: ['旧'], starred: true },
                  '标签与星标.md': { tags: ['保留', '待删'], starred: true },
                },
                serverPaths: ['待本地删除.md', '待远端删除.md', '远端删但本地改.md', '标签与星标.md'],
                notesSynced: 0,
              }),
              { status: 200 },
            );
          }
          // Round 2: 桌面删除了 '待远端删除.md' 和 '远端删但本地改.md'，并通过省略键清空 '标签与星标.md' 的星标与标签
          return new Response(
            JSON.stringify({
              ok: true,
              pullFiles: [],
              mergedMeta: {},
              serverPaths: ['标签与星标.md'],
              notesSynced: 1,
            }),
            { status: 200 },
          );
        }
        return new Response('not found', { status: 404 });
      },
    });

    expect((await client.syncNow()).ok).toBe(true);
    await notesFs.deleteNote('待本地删除.md');
    await notesFs.writeNote('远端删但本地改.md', '# modified locally');
    await notesFs.writeMeta('标签与星标.md', null);

    expect((await client.syncNow()).ok).toBe(true);
    expect(capturedNoteReqs[1].deletedFiles).toEqual([
      { path: '待本地删除.md', prevSha256: sha256Hex('# local del') },
    ]);
    expect(capturedNoteReqs[1].noteMeta?.['标签与星标.md']).toEqual({ tags: [], starred: false });
    expect(capturedNoteReqs[1].noteMetaRemovedTags?.['标签与星标.md']?.sort()).toEqual(['保留', '待删']);
    expect(await notesFs.readNote('待远端删除.md')).toBeNull();
    expect((await notesFs.readMeta())['待远端删除.md']).toBeUndefined();
    expect((await notesFs.readNote('远端删但本地改.md'))?.content).toBe('# modified locally');
    expect((await notesFs.readMeta())['标签与星标.md']).toBeUndefined();

    // 4. R3-S04 & R3-S05: mergeAiV2Payloads 终态单调性与 memoryItems 同时间戳优先级
    const { mergeAiV2Payloads } = await import('../mergeEngine');
    const sameTs = `${MOBILE_ANCHOR_DATE}T10:00:00.000Z`;
    const aiMerged = mergeAiV2Payloads(
      {
        agentPendingRuns: [
          {
            runId: 'run-term',
            sessionId: 's1',
            assistantMessageId: 'm1',
            stateJson: '{}',
            expectedVersions: [],
            idempotencyKey: null,
            status: 'resumed',
            expiresAt: sameTs,
            createdAt: sameTs,
            updatedAt: sameTs,
          },
          {
            runId: 'run-promote',
            sessionId: 's1',
            assistantMessageId: 'm2',
            stateJson: '{}',
            expectedVersions: [],
            idempotencyKey: null,
            status: 'awaiting_approval',
            expiresAt: sameTs,
            createdAt: sameTs,
            updatedAt: sameTs,
          },
        ],
        memoryItems: [
          {
            id: 'mem-inv-wins',
            memoryType: 'semantic',
            domain: 'study',
            title: 'm',
            content: 'c',
            segmentedText: 'm',
            tags: [],
            validFrom: MOBILE_ANCHOR_DATE,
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
            provenance: [],
            deletedAt: null,
          },
          {
            id: 'mem-del-wins',
            memoryType: 'semantic',
            domain: 'study',
            title: 'm2',
            content: 'c2',
            segmentedText: 'm2',
            tags: [],
            validFrom: MOBILE_ANCHOR_DATE,
            validTo: null,
            createdAt: sameTs,
            invalidAt: sameTs,
            supersededBy: null,
            status: 'invalidated',
            importance: 5,
            confidence: 0.8,
            evidenceCount: 1,
            lastAccessedAt: null,
            lastConfirmedAt: sameTs,
            pinned: false,
            authority: 'ai_inferred',
            privacyLevel: 'standard',
            provenance: [],
            deletedAt: null,
          },
        ],
      },
      {
        agentPendingRuns: [
          {
            runId: 'run-term',
            sessionId: 's1',
            assistantMessageId: 'm1',
            stateJson: '{}',
            expectedVersions: [],
            idempotencyKey: null,
            status: 'awaiting_approval',
            expiresAt: sameTs,
            createdAt: sameTs,
            updatedAt: `${MOBILE_ANCHOR_DATE}T11:00:00.000Z`,
          },
          {
            runId: 'run-promote',
            sessionId: 's1',
            assistantMessageId: 'm2',
            stateJson: '{}',
            expectedVersions: [],
            idempotencyKey: null,
            status: 'expired',
            expiresAt: sameTs,
            createdAt: sameTs,
            updatedAt: sameTs,
          },
        ],
        memoryItems: [
          {
            id: 'mem-inv-wins',
            memoryType: 'semantic',
            domain: 'study',
            title: 'm',
            content: 'c',
            segmentedText: 'm',
            tags: [],
            validFrom: MOBILE_ANCHOR_DATE,
            validTo: null,
            createdAt: sameTs,
            invalidAt: sameTs,
            supersededBy: null,
            status: 'invalidated',
            importance: 5,
            confidence: 0.8,
            evidenceCount: 1,
            lastAccessedAt: null,
            lastConfirmedAt: sameTs,
            pinned: false,
            authority: 'ai_inferred',
            privacyLevel: 'standard',
            provenance: [],
            deletedAt: null,
          },
          {
            id: 'mem-del-wins',
            memoryType: 'semantic',
            domain: 'study',
            title: 'm2',
            content: 'c2',
            segmentedText: 'm2',
            tags: [],
            validFrom: MOBILE_ANCHOR_DATE,
            validTo: null,
            createdAt: sameTs,
            invalidAt: sameTs,
            supersededBy: null,
            status: 'invalidated',
            importance: 5,
            confidence: 0.8,
            evidenceCount: 1,
            lastAccessedAt: null,
            lastConfirmedAt: sameTs,
            pinned: false,
            authority: 'ai_inferred',
            privacyLevel: 'standard',
            provenance: [],
            deletedAt: sameTs,
          },
        ],
      },
    );
    expect(aiMerged.merged.agentPendingRuns.find((r) => r.runId === 'run-term')?.status).toBe('resumed');
    expect(aiMerged.merged.agentPendingRuns.find((r) => r.runId === 'run-promote')?.status).toBe('expired');
    expect(aiMerged.merged.memoryItems.find((m) => m.id === 'mem-inv-wins')?.status).toBe('invalidated');
    expect(aiMerged.merged.memoryItems.find((m) => m.id === 'mem-del-wins')?.deletedAt).toBe(sameTs);
  });

  it('R4-Y01/R4-Y02/R4-Y03/R4-Y04/R4-Y12: 跨设备全局设置基线与多对端清理、prevSha256、复活笔记元数据、隐藏路径过滤与 pullFiles 整批前检', async () => {
    const { adapter, notesFs, secretStore } = createHarness(false);
    await adapter.db.getSnapshot();
    const internals = adapter.getInternals();
    const { LAST_SETTINGS_BASELINE_META_KEY } = await import('../lanSyncClient');

    // 先插入一个遗留旧对端 peer-stale，测试直接切换对端与 unpair 全量清理
    await internals.aiMemory.upsertSyncPeer({
      deviceId: 'peer-stale',
      deviceName: '旧桌面',
      hostUrl: 'http://192.168.1.10:39200',
      pairedAt: `${MOBILE_ANCHOR_DATE}T07:00:00.000Z`,
      lastSyncedAt: null,
      syncCursor: null,
      deviceFingerprint: null,
    });
    await secretStore.saveSyncToken('peer-stale', 'tok-stale');
    await internals.driver.runAsync(
      'INSERT OR REPLACE INTO "meta" (key, value) VALUES (?, ?)',
      [`mobile_sync_notes_manifest_${sha256Hex('peer-stale').slice(0, 24)}`, '{}'],
    );

    await notesFs.writeNote('普通笔记.md', '# v1');
    await notesFs.writeNote('复活笔记.md', '# v1');
    await notesFs.writeMeta('复活笔记.md', { tags: ['旧标签'], starred: true });
    // 模拟历史遗留在磁盘上的点号开头隐藏笔记（绕过 writeNote 新校验）
    const origReadAllRawFiles = notesFs.readAllRawFiles.bind(notesFs);
    const readAllSpy = vi.spyOn(notesFs, 'readAllRawFiles').mockImplementation(async () => [
      ...(await origReadAllRawFiles()),
      {
        path: '.hidden-legacy.md',
        content: '# hidden',
        sha256: sha256Hex('# hidden'),
        updatedAt: `${MOBILE_ANCHOR_DATE}T08:00:00.000Z`,
      },
    ]);

    let activePeer = 'peer-a';
    let notesRound = 0;
    const seenDeltaSettings: unknown[] = [];
    const seenNoteRequests: Array<{
      clientManifest: Array<{ path: string }>;
      pushFiles: Array<{ path: string; prevSha256?: string }>;
      deletedFiles?: Array<{ path: string; prevSha256?: string }>;
    }> = [];
    let sendMalformedPullBatch = false;

    const client = createMobileLanSyncClient({
      internals,
      now: () => `${MOBILE_ANCHOR_DATE}T12:00:00.000Z`,
      fetchImpl: async (input, init) => {
        const url = String(input);
        if (url.endsWith('/api/mobile-sync/pair')) {
          return new Response(
            JSON.stringify({
              ok: true,
              sessionToken: `tok-${activePeer}`,
              deviceId: activePeer,
              deviceName: activePeer === 'peer-a' ? '桌面A' : '桌面B',
              protocolVersion: 1,
            }),
            { status: 200 },
          );
        }
        if (url.endsWith('/api/mobile-sync/delta')) {
          const body = JSON.parse(String(init?.body ?? '{}')) as {
            clientChanges?: { settings?: unknown };
          };
          seenDeltaSettings.push(body.clientChanges?.settings);
          return new Response(
            JSON.stringify({
              ok: true,
              serverCursor: `${MOBILE_ANCHOR_DATE}T12:00:00.000Z`,
              serverChanges: {
                collections: {},
                settings: {
                  general: {
                    signature: activePeer === 'peer-a' ? '来自A的签名' : '来自B的签名',
                  },
                },
              },
              pulledCount: 1,
            }),
            { status: 200 },
          );
        }
        if (url.endsWith('/api/mobile-sync/notes/sync')) {
          notesRound += 1;
          const reqBody = JSON.parse(String(init?.body ?? '{}')) as {
            clientManifest: Array<{ path: string }>;
            pushFiles: Array<{ path: string; prevSha256?: string }>;
            deletedFiles?: Array<{ path: string; prevSha256?: string }>;
          };
          seenNoteRequests.push(reqBody);
          if (sendMalformedPullBatch) {
            return new Response(
              JSON.stringify({
                ok: true,
                pullFiles: [
                  {
                    path: '不应写入.md',
                    content: '# good entry before bad entry',
                    sha256: sha256Hex('# good entry before bad entry'),
                    updatedAt: `${MOBILE_ANCHOR_DATE}T12:00:00.000Z`,
                  },
                  {
                    path: '.secret/evil.md',
                    content: '# bad',
                    sha256: sha256Hex('# bad'),
                    updatedAt: `${MOBILE_ANCHOR_DATE}T12:00:00.000Z`,
                  },
                ],
                mergedMeta: {},
                notesSynced: 2,
              }),
              { status: 200 },
            );
          }
          if (notesRound === 2) {
            // 模拟“编辑优先于删除”：移动端已删复活笔记.md，但桌面端修改后回传并保留其标签与星标
            return new Response(
              JSON.stringify({
                ok: true,
                pullFiles: [
                  {
                    path: '复活笔记.md',
                    content: '# 桌面修改版',
                    sha256: sha256Hex('# 桌面修改版'),
                    updatedAt: `${MOBILE_ANCHOR_DATE}T12:05:00.000Z`,
                  },
                ],
                mergedMeta: {
                  '复活笔记.md': { tags: ['旧标签', '桌面新标签'], starred: true },
                },
                serverPaths: ['普通笔记.md', '复活笔记.md'],
                notesSynced: 1,
              }),
              { status: 200 },
            );
          }
          return new Response(
            JSON.stringify({
              ok: true,
              pullFiles: [],
              mergedMeta: {
                '复活笔记.md': { tags: ['旧标签'], starred: true },
              },
              serverPaths: ['普通笔记.md', '复活笔记.md'],
              notesSynced: 0,
            }),
            { status: 200 },
          );
        }
        return new Response('not found', { status: 404 });
      },
    });

    // 配对桌面A：应清掉 peer-stale，并排除 .hidden-legacy.md；写入全局设置基线
    expect((await client.pairWithCode('http://192.168.1.20:39200', '111111')).ok).toBe(true);
    expect((await internals.aiMemory.listSyncPeers()).map((p) => p.deviceId)).toEqual(['peer-a']);
    expect(await secretStore.getSyncToken('peer-stale')).toBeNull();
    expect(seenNoteRequests[0].clientManifest.some((e) => e.path === '.hidden-legacy.md')).toBe(false);
    expect(seenNoteRequests[0].pushFiles.some((e) => e.path === '.hidden-legacy.md')).toBe(false);
    expect((await adapter.db.getSnapshot()).settings?.general.signature).toBe('来自A的签名');

    // 修改普通笔记.md 并删除 复活笔记.md，再同步一次
    await notesFs.writeNote('普通笔记.md', '# v2');
    await notesFs.deleteNote('复活笔记.md');
    expect((await client.syncNow()).ok).toBe(true);

    // R4-Y02: pushFiles 必须附带 prevSha256
    const pushedRegular = seenNoteRequests[1].pushFiles.find((f) => f.path === '普通笔记.md');
    expect(pushedRegular?.prevSha256).toBe(sha256Hex('# v1'));
    // R4-Y03: 复活笔记.md 的桌面标签与星标不得被旧基线抹掉
    expect((await notesFs.readNote('复活笔记.md'))?.content).toBe('# 桌面修改版');
    expect((await notesFs.readMeta())['复活笔记.md']).toEqual({
      tags: ['旧标签', '桌面新标签'],
      starred: true,
    });

    // R4-Y04/R4-Y12: pullFiles 第二项路径非法时，第一项不得写入磁盘
    sendMalformedPullBatch = true;
    const badPull = await client.syncNow();
    expect(badPull.ok).toBe(false);
    expect(badPull.message).toMatch(/路径非法/);
    expect(await notesFs.readNote('不应写入.md')).toBeNull();
    sendMalformedPullBatch = false;

    // R4-Y01: 再解绑并切换到桌面B，桌面A的签名不得被当成本地改动覆写桌面B
    await internals.aiMemory.upsertSyncPeer({
      deviceId: 'peer-extra',
      deviceName: '额外桌面',
      hostUrl: 'http://192.168.1.30:39200',
      pairedAt: `${MOBILE_ANCHOR_DATE}T08:00:00.000Z`,
      lastSyncedAt: null,
      syncCursor: null,
      deviceFingerprint: null,
    });
    await secretStore.saveSyncToken('peer-extra', 'tok-extra');
    await client.unpair();
    expect(await internals.aiMemory.listSyncPeers()).toEqual([]);
    expect(await secretStore.getSyncToken('peer-a')).toBeNull();
    expect(await secretStore.getSyncToken('peer-extra')).toBeNull();
    const afterUnpairMeta = (
      await internals.driver.getAllAsync<{ key: string }>('SELECT key FROM "meta"')
    ).map((r) => r.key);
    expect(afterUnpairMeta).toContain(LAST_SETTINGS_BASELINE_META_KEY);

    activePeer = 'peer-b';
    expect((await client.pairWithCode('http://192.168.1.40:39200', '222222')).ok).toBe(true);
    expect(seenDeltaSettings[seenDeltaSettings.length - 1]).toBeUndefined();
    expect((await adapter.db.getSnapshot()).settings?.general.signature).toBe('来自B的签名');
    readAllSpy.mockRestore();
  });

  it('R4-Y05/R4-Y09/R4-Y10: waterRecords 非法 intake 过滤、settings 嵌套脏值防护、undoneAt/clearedAt LWW 与提议同时间戳决胜', async () => {
    const { extractSafeUserSettings, mergeAiV2Payloads } = await import('../mergeEngine');

    // R4-Y05: extractSafeUserSettings 忽略 null/数组/原始值嵌套节
    const dirtySafe = extractSafeUserSettings({
      general: { username: 'OK', greetings: null },
      companion: [],
      schedule: 'invalid',
      focus: { defaultDuration: 30, pomodoro: 'bad', display: null },
      notifications: { dailySummary: 42, focusReminder: [] },
      diet: null,
      dailySummary: { sections: null, journalTemplates: ['bad'] },
      interface: null,
      ai: 123,
    } as unknown as Parameters<typeof extractSafeUserSettings>[0]);
    expect(dirtySafe).toEqual({
      general: { username: 'OK' },
      focus: { defaultDuration: 30 },
      notifications: {},
      dailySummary: {},
    });

    // R4-Y05 + R4-Y09: waterRecords 非对象 intake 被过滤，undoneAt / clearedAt 参与 LWW
    const merged = mergeDatasetPayloads(
      {
        collections: {
          waterRecords: [
            {
              id: `water:${MOBILE_ANCHOR_DATE}`,
              date: MOBILE_ANCHOR_DATE,
              amount: 200,
              goal: 2000,
              goalUpdatedAt: `${MOBILE_ANCHOR_DATE}T08:00:00.000Z`,
              intakes: [
                null,
                'bad-intake',
                {
                  intakeId: 'wi-good',
                  time: '08:30',
                  amount: 200,
                  createdAt: `${MOBILE_ANCHOR_DATE}T08:30:00.000Z`,
                  updatedAt: `${MOBILE_ANCHOR_DATE}T08:30:00.000Z`,
                },
              ],
              createdAt: `${MOBILE_ANCHOR_DATE}T08:00:00.000Z`,
              updatedAt: `${MOBILE_ANCHOR_DATE}T08:30:00.000Z`,
            },
          ],
          aiActionExecutions: [
            {
              id: 'exec-1',
              status: 'executed',
              executedAt: `${MOBILE_ANCHOR_DATE}T09:00:00.000Z`,
            },
            {
              id: 'exec-2',
              status: 'active',
              createdAt: `${MOBILE_ANCHOR_DATE}T09:00:00.000Z`,
            },
          ],
        },
      },
      {
        collections: {
          waterRecords: [
            {
              id: `water:${MOBILE_ANCHOR_DATE}`,
              date: MOBILE_ANCHOR_DATE,
              amount: 300,
              goal: 2000,
              goalUpdatedAt: `${MOBILE_ANCHOR_DATE}T08:00:00.000Z`,
              intakes: [
                123,
                {
                  intakeId: 'wi-remote',
                  time: '10:00',
                  amount: 300,
                  createdAt: `${MOBILE_ANCHOR_DATE}T10:00:00.000Z`,
                  updatedAt: `${MOBILE_ANCHOR_DATE}T10:00:00.000Z`,
                },
              ],
              createdAt: `${MOBILE_ANCHOR_DATE}T08:00:00.000Z`,
              updatedAt: `${MOBILE_ANCHOR_DATE}T10:00:00.000Z`,
            },
          ],
          aiActionExecutions: [
            {
              id: 'exec-1',
              status: 'undone',
              executedAt: `${MOBILE_ANCHOR_DATE}T09:00:00.000Z`,
              undoneAt: `${MOBILE_ANCHOR_DATE}T10:00:00.000Z`,
            },
            {
              id: 'exec-2',
              status: 'cleared',
              createdAt: `${MOBILE_ANCHOR_DATE}T09:00:00.000Z`,
              clearedAt: `${MOBILE_ANCHOR_DATE}T10:30:00.000Z`,
            },
          ],
        },
      },
    );
    expect(merged.merged.collections.waterRecords?.[0]?.amount).toBe(500);
    expect(merged.merged.collections.aiActionExecutions?.find((e) => e.id === 'exec-1')?.status).toBe('undone');
    expect(merged.merged.collections.aiActionExecutions?.find((e) => e.id === 'exec-2')?.status).toBe('cleared');

    // R4-Y10: profileRevisionProposals 同时间戳下非 pending 胜出
    const tieTs = `${MOBILE_ANCHOR_DATE}T11:00:00.000Z`;
    const proposalMerge = mergeAiV2Payloads(
      {
        profileRevisionProposals: [
          {
            id: 'prop-tie',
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
      },
      {
        profileRevisionProposals: [
          {
            id: 'prop-tie',
            fieldKey: 'sleep_target',
            currentValue: null,
            proposedValue: '23:00',
            rationale: 'r',
            evidenceRefs: [],
            confidence: 0.8,
            status: 'accepted',
            cooldownUntil: null,
            createdAt: tieTs,
            resolvedAt: tieTs,
          },
        ],
      },
    );
    expect(proposalMerge.merged.profileRevisionProposals[0]?.status).toBe('accepted');
  });

  it('R5-Y03/R5-Y04/R5-Y05/R5-Y06/R5-Y07: NFC 规范化、脏饮水字段清洗、原型链主题名拦截、resurrectMeta 携带与信封先解再存', async () => {
    const { extractSafeUserSettings } = await import('../mergeEngine');

    // R5-Y05: 拦截原型链属性名作为 theme / themeAccent
    for (const evilTheme of ['toString', 'constructor', 'valueOf', '__proto__']) {
      const safe = extractSafeUserSettings({
        general: { username: 'U', theme: evilTheme },
        interface: { themeAccent: evilTheme, colorModePref: 'light' },
      } as unknown as Parameters<typeof extractSafeUserSettings>[0]);
      expect(safe?.general?.theme).toBeUndefined();
      expect(safe?.interface?.themeAccent).toBeUndefined();
      expect(safe?.interface?.colorModePref).toBe('light');
    }
    const goodSafe = extractSafeUserSettings({
      general: { theme: 'sunset' },
      interface: { themeAccent: 'soil' },
    } as unknown as Parameters<typeof extractSafeUserSettings>[0]);
    expect(goodSafe?.general?.theme).toBe('sunset');
    expect(goodSafe?.interface?.themeAccent).toBe('soil');

    // R5-Y04: waterRecords 首次插入也规范化，并丢弃非字符串 intakeId/time/createdAt/updatedAt/deletedAt
    const waterMerge = mergeDatasetPayloads(
      { collections: {} },
      {
        collections: {
          waterRecords: [
            {
              date: MOBILE_ANCHOR_DATE,
              amount: 250,
              createdAt: 12345,
              intakes: [
                {
                  intakeId: { bad: true },
                  time: 900,
                  amount: 250,
                  createdAt: 111,
                  updatedAt: 222,
                  deletedAt: false,
                },
              ],
            },
          ],
        },
      },
    );
    const normalizedWater = waterMerge.merged.collections.waterRecords?.[0] as {
      id: string;
      amount: number;
      goal: number;
      goalUpdatedAt: string;
      intakes: Array<{ intakeId: string; time: string; createdAt: string; updatedAt: string; deletedAt: null }>;
    };
    expect(normalizedWater.id).toBe(`water:${MOBILE_ANCHOR_DATE}`);
    expect(normalizedWater.amount).toBe(250);
    expect(normalizedWater.goal).toBe(2000);
    expect(typeof normalizedWater.goalUpdatedAt).toBe('string');
    expect(typeof normalizedWater.intakes[0].intakeId).toBe('string');
    expect(typeof normalizedWater.intakes[0].time).toBe('string');
    expect(typeof normalizedWater.intakes[0].createdAt).toBe('string');
    expect(typeof normalizedWater.intakes[0].updatedAt).toBe('string');
    expect(normalizedWater.intakes[0].deletedAt).toBeNull();

    // R5-Y03 & R5-Y06: NFC 路径与元数据键规范化 + pushFiles 携带 resurrectMeta
    const { adapter, notesFs, secretStore } = createHarness(false);
    await adapter.db.getSnapshot();
    const internals = adapter.getInternals();
    const nfdPath = 'Cafe\u0301/笔记.md';
    const nfcPath = nfdPath.normalize('NFC');
    await notesFs.writeNote(nfcPath, '# v1');
    await notesFs.writeMeta(nfcPath, { tags: ['咖啡'], starred: true });

    const peerId = 'peer-r5';
    await internals.aiMemory.upsertSyncPeer({
      deviceId: peerId,
      deviceName: '桌面R5',
      hostUrl: 'http://192.168.1.55:39200',
      pairedAt: `${MOBILE_ANCHOR_DATE}T08:00:00.000Z`,
      lastSyncedAt: null,
      syncCursor: null,
      deviceFingerprint: null,
    });
    await secretStore.saveSyncToken(peerId, 'tok-r5-working');

    // 写入包含 NFD 键与非法隐藏键的旧 manifest 缓存
    const manifestKey = `mobile_sync_notes_manifest_${sha256Hex(peerId).slice(0, 24)}`;
    await internals.driver.runAsync(
      'INSERT OR REPLACE INTO "meta" (key, value) VALUES (?, ?)',
      [
        manifestKey,
        JSON.stringify({
          [nfdPath]: sha256Hex('# v0'),
          '.hidden/ignored.md': sha256Hex('# x'),
        }),
      ],
    );

    const origReadAll = notesFs.readAllRawFiles.bind(notesFs);
    const readAllSpy = vi.spyOn(notesFs, 'readAllRawFiles').mockImplementation(async () =>
      (await origReadAll()).map((item) =>
        item.path === nfcPath ? { ...item, path: nfdPath } : item,
      ),
    );

    const capturedNotesReqs: Array<{
      pushFiles: Array<{ path: string; prevSha256?: string; resurrectMeta?: { tags: string[]; starred?: boolean } }>;
      deletedFiles?: Array<{ path: string }>;
    }> = [];
    const client = createMobileLanSyncClient({
      internals,
      now: () => `${MOBILE_ANCHOR_DATE}T12:00:00.000Z`,
      fetchImpl: async (input, init) => {
        const url = String(input);
        if (url.endsWith('/api/mobile-sync/delta')) {
          return new Response(
            JSON.stringify({
              ok: true,
              serverCursor: `${MOBILE_ANCHOR_DATE}T12:00:00.000Z`,
              serverChanges: { collections: {} },
              pulledCount: 0,
            }),
            { status: 200 },
          );
        }
        if (url.endsWith('/api/mobile-sync/notes/sync')) {
          capturedNotesReqs.push(
            JSON.parse(String(init?.body ?? '{}')) as (typeof capturedNotesReqs)[number],
          );
          return new Response(
            JSON.stringify({
              ok: true,
              pullFiles: [],
              serverPaths: [nfdPath],
              mergedMeta: {
                [nfdPath]: { tags: ['咖啡', '远端NFC'], starred: true },
              },
              notesSynced: 1,
            }),
            { status: 200 },
          );
        }
        if (url.endsWith('/api/mobile-sync/pair')) {
          return new Response(
            JSON.stringify({
              ok: true,
              sessionToken: 'tok-new-must-not-overwrite',
              deviceId: peerId,
              deviceName: '桌面R5',
              protocolVersion: 1,
              encryptedApiKeyEnvelope: {
                saltHex: '00112233445566778899aabbccddeeff',
                ivHex: 'ffeeddccbbaa99887766554433221100',
                ciphertextBase64: 'AAAA',
                macHex: '0'.repeat(64),
              },
            }),
            { status: 200 },
          );
        }
        return new Response('not found', { status: 404 });
      },
    });

    const syncRes = await client.syncNow();
    readAllSpy.mockRestore();
    expect(syncRes.ok).toBe(true);
    const capturedNotesReq = capturedNotesReqs[0];
    expect(capturedNotesReq).toBeDefined();
    expect(capturedNotesReq?.pushFiles).toHaveLength(1);
    expect(capturedNotesReq?.pushFiles[0]?.path).toBe(nfcPath);
    expect(capturedNotesReq?.pushFiles[0]?.prevSha256).toBe(sha256Hex('# v0'));
    expect(capturedNotesReq?.pushFiles[0]?.resurrectMeta).toEqual({
      tags: ['咖啡'],
      starred: true,
    });
    expect(capturedNotesReq?.deletedFiles).toBeUndefined();
    expect((await notesFs.readNote(nfcPath))?.content).toBe('# v1');
    expect((await notesFs.readMeta())[nfcPath]).toEqual({
      tags: ['咖啡', '远端NFC'],
      starred: true,
    });

    // R5-Y07: 配对返回的 API Key 信封被篡改时，绝不能覆盖现有可用令牌
    const badPair = await client.pairWithCode('http://192.168.1.55:39200', '123456', {
      syncApiKey: true,
    });
    expect(badPair.ok).toBe(false);
    expect(await secretStore.getSyncToken(peerId)).toBe('tok-r5-working');
    expect(await secretStore.getRawApiKey()).toBeNull();
  });
});
