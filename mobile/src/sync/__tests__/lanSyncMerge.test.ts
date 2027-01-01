import { describe, expect, it } from 'vitest';
import { MOBILE_ANCHOR_DATE } from '@/contracts/MobilePlatformAdapter';
import { createInMemoryNotesBackend, createNotesFilesystem } from '@/storage/notesFilesystem';
import { createInMemorySecretBackend, createMobileSecretStore } from '@/storage/secretStore';
import { createInMemorySqlDriver } from '@/storage/sqliteDriver';
import { createSqlitePlatformAdapter } from '@/storage/sqlitePlatformAdapter';
import { createMobileLanSyncClient } from '../lanSyncClient';
import {
  decryptApiKeyEnvelope,
  encodePairingQrPayload,
  encryptApiKeyEnvelope,
  MOBILE_LAN_SYNC_PROTOCOL_VERSION,
  parsePairingQrPayload,
  SYNCED_ARRAY_COLLECTION_KEYS,
  type LanSyncDatasetPayload,
} from '../lanSyncProtocol';
import { mergeDatasetPayloads, planNotesSha256Diff } from '../mergeEngine';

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
                sha256: 'unused-in-mock',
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
});
