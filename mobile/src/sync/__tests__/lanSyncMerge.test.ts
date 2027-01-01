import { describe, expect, it } from 'vitest';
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
import { mergeDatasetPayloads, mergeNoteMetaRecords, mergeSettingsSafe, planNotesSha256Diff } from '../mergeEngine';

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
});
