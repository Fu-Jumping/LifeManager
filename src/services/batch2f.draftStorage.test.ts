import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  safeLocalStorageGetItem,
  safeLocalStorageRemoveItem,
  safeLocalStorageSetItem,
} from '../utils/storage';
import {
  AI_ASSISTANT_DRAFT_STORAGE_KEY,
  MAX_DRAFT_SCOPES,
  MAX_DRAFT_TEXT_CHARS,
  clearLocalAIAssistantDraft,
  readLocalAIAssistantDraft,
  writeLocalAIAssistantDraft,
  type AIAssistantLocalDraftSnapshot,
} from './aiAssistantDraftStorage';

const makeDraft = (
  savedAt: string,
  overrides: Partial<AIAssistantLocalDraftSnapshot> = {},
): AIAssistantLocalDraftSnapshot => ({
  savedAt,
  input: '',
  followUpInput: '',
  clarificationThread: { baseInput: '', followUps: [] },
  clarificationSelections: {},
  parseResult: null,
  chatComposerText: '草稿内容',
  ...overrides,
});

describe('Batch 2F AUD-117: storage SecurityError guard & draft storage bounds/eviction', () => {
  const originalLocalStorageDescriptor = Object.getOwnPropertyDescriptor(window, 'localStorage');

  beforeEach(() => {
    window.localStorage.clear();
    vi.restoreAllMocks();
  });

  afterEach(() => {
    if (originalLocalStorageDescriptor) {
      Object.defineProperty(window, 'localStorage', originalLocalStorageDescriptor);
    }
    vi.restoreAllMocks();
    window.localStorage.clear();
  });

  it('catches SecurityError when accessing window.localStorage in storage helpers and draft APIs', () => {
    Object.defineProperty(window, 'localStorage', {
      configurable: true,
      get() {
        throw new DOMException('Access is denied for this document.', 'SecurityError');
      },
    });

    expect(() => safeLocalStorageGetItem('k')).not.toThrow();
    expect(safeLocalStorageGetItem('k')).toBeNull();
    expect(() => safeLocalStorageSetItem('k', 'v')).not.toThrow();
    expect(safeLocalStorageSetItem('k', 'v')).toBe(false);
    expect(() => safeLocalStorageRemoveItem('k')).not.toThrow();
    expect(safeLocalStorageRemoveItem('k')).toBe(false);

    expect(() => readLocalAIAssistantDraft('scope-1')).not.toThrow();
    expect(readLocalAIAssistantDraft('scope-1')).toBeNull();
    expect(() => writeLocalAIAssistantDraft(makeDraft('2026-05-10T10:00:00.000Z'), 'scope-1')).not.toThrow();
    expect(writeLocalAIAssistantDraft(makeDraft('2026-05-10T10:00:00.000Z'), 'scope-1')).toBe(false);
    expect(() => clearLocalAIAssistantDraft('scope-1')).not.toThrow();
  });

  it('caps stored scopes at MAX_DRAFT_SCOPES (30) by evicting oldest savedAt entries and truncates oversized text fields', () => {
    expect(MAX_DRAFT_SCOPES).toBe(30);
    expect(MAX_DRAFT_TEXT_CHARS).toBe(50_000);

    for (let i = 0; i < 35; i += 1) {
      const minute = String(i).padStart(2, '0');
      const ok = writeLocalAIAssistantDraft(
        makeDraft(`2026-05-10T10:${minute}:00.000Z`, {
          chatComposerText: `draft-${i}`,
        }),
        `scope-${i}`,
      );
      expect(ok).toBe(true);
    }

    const raw = window.localStorage.getItem(AI_ASSISTANT_DRAFT_STORAGE_KEY);
    expect(raw).toBeTruthy();
    const parsed = JSON.parse(raw!) as { version: number; scopes: Record<string, AIAssistantLocalDraftSnapshot> };
    const keys = Object.keys(parsed.scopes);
    expect(keys).toHaveLength(30);

    for (let i = 0; i < 5; i += 1) {
      expect(parsed.scopes[`scope-${i}`]).toBeUndefined();
    }
    for (let i = 5; i < 35; i += 1) {
      expect(parsed.scopes[`scope-${i}`]?.chatComposerText).toBe(`draft-${i}`);
    }

    const oversized = 'x'.repeat(MAX_DRAFT_TEXT_CHARS + 500);
    expect(
      writeLocalAIAssistantDraft(
        makeDraft('2026-05-10T11:00:00.000Z', {
          input: oversized,
          chatComposerText: oversized,
          followUpInput: oversized,
          coachInput: oversized,
          recallQuery: oversized,
        }),
        'scope-oversized',
      ),
    ).toBe(true);

    const readBack = readLocalAIAssistantDraft('scope-oversized');
    expect(readBack).not.toBeNull();
    expect(readBack?.input.length).toBeLessThanOrEqual(MAX_DRAFT_TEXT_CHARS);
    expect(readBack?.chatComposerText?.length).toBeLessThanOrEqual(MAX_DRAFT_TEXT_CHARS);
    expect(readBack?.followUpInput.length).toBeLessThanOrEqual(MAX_DRAFT_TEXT_CHARS);
    expect(readBack?.coachInput?.length).toBeLessThanOrEqual(MAX_DRAFT_TEXT_CHARS);
    expect(readBack?.recallQuery?.length).toBeLessThanOrEqual(MAX_DRAFT_TEXT_CHARS);
  });

  it('does not write back to localStorage during clean v2 reads', () => {
    writeLocalAIAssistantDraft(
      makeDraft('2026-05-10T10:00:00.000Z', { chatComposerText: 'clean v2 draft' }),
      'scope-clean',
    );

    const setItemSpy = vi.spyOn(window.localStorage, 'setItem');
    const draft = readLocalAIAssistantDraft('scope-clean');
    expect(draft?.chatComposerText).toBe('clean v2 draft');
    expect(setItemSpy).not.toHaveBeenCalled();
  });

  it('evicts oldest half of scopes and retries once on QuotaExceededError, returning false if retry still fails', () => {
    for (let i = 0; i < 6; i += 1) {
      writeLocalAIAssistantDraft(
        makeDraft(`2026-05-10T09:0${i}:00.000Z`, { chatComposerText: `old-${i}` }),
        `old-scope-${i}`,
      );
    }

    const originalSetItem = window.localStorage.setItem.bind(window.localStorage);
    let failFirstWrite = true;
    vi.spyOn(window.localStorage, 'setItem').mockImplementation((key: string, value: string) => {
      if (failFirstWrite) {
        failFirstWrite = false;
        throw new DOMException('QuotaExceededError', 'QuotaExceededError');
      }
      originalSetItem(key, value);
    });

    const recovered = writeLocalAIAssistantDraft(
      makeDraft('2026-05-10T12:00:00.000Z', { chatComposerText: 'newest-draft' }),
      'new-scope',
    );
    expect(recovered).toBe(true);
    expect(readLocalAIAssistantDraft('new-scope')?.chatComposerText).toBe('newest-draft');
    const envelopeAfterRetry = JSON.parse(
      window.localStorage.getItem(AI_ASSISTANT_DRAFT_STORAGE_KEY)!,
    ) as { scopes: Record<string, AIAssistantLocalDraftSnapshot> };
    expect(Object.keys(envelopeAfterRetry.scopes).length).toBeLessThan(7);

    vi.spyOn(window.localStorage, 'setItem').mockImplementation(() => {
      throw new DOMException('QuotaExceededError', 'QuotaExceededError');
    });
    const failedAll = writeLocalAIAssistantDraft(
      makeDraft('2026-05-10T12:05:00.000Z', { chatComposerText: 'fails-persist' }),
      'failing-scope',
    );
    expect(failedAll).toBe(false);
  });
});
