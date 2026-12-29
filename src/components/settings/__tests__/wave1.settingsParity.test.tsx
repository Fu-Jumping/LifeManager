import { App as AntdApp } from 'antd';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import { describe, expect, it, vi } from 'vitest';

import UserOptionsAiTab from '../UserOptionsAiTab';
import UserOptionsAboutTab from '../UserOptionsAboutTab';
import { computeSettingsSearchState } from '../settingsSearch';
import { DEFAULT_SETTINGS } from '../../../shared/settings';

if (!window.matchMedia) {
  Object.defineProperty(window, 'matchMedia', {
    writable: true,
    value: vi.fn().mockImplementation((query) => ({
      matches: false,
      media: query,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    })),
  });
}

describe('Settings Wave 1 parity (A-05, A-06, A-18)', () => {
  it('A-05 & A-18: renders memory center entry, preset highlight, and syncs 5 AI permission fields', async () => {
    const onCommit = vi.fn();
    const onOpenMemoryCenter = vi.fn();
    const onAiProviderPresetChange = vi.fn();

    render(
      <AntdApp>
        <UserOptionsAiTab
          visible
          settings={{
            ...DEFAULT_SETTINGS,
            ai: {
              ...DEFAULT_SETTINGS.ai,
              providerPreset: 'openai',
              enableWebSearch: false,
              autoLowRiskWrites: true,
              allowLocalRecordsRead: true,
              notesReadOnly: false,
              outboundPolicy: 'query-only',
            },
          }}
          webSearchConfig={{ enabled: true, provider: 'tavily', endpoint: '' }}
          search={computeSettingsSearchState('')}
          aiSecretStatus={null}
          aiKeyDraft=""
          aiSecretLoading={false}
          aiValidationLoading={false}
          aiValidationResult={null}
          aiModelDiscoveryLoading={false}
          aiModelDiscoveryResult={null}
          aiWebSearchKeyStatus={{
            hasKey: false,
            storageMode: 'safe-storage',
            canPersist: true,
            secretVersion: 0,
          }}
          aiWebSearchKeyDraft=""
          aiWebSearchKeySaving={false}
          showWebSearchKey={false}
          initialAiProviderPreset="deepseek"
          onOpenMemoryCenter={onOpenMemoryCenter}
          onCommit={onCommit}
          onAiKeyDraftChange={vi.fn()}
          onAiKeySaveClick={vi.fn()}
          onAiKeyClearClick={vi.fn()}
          onAiKeyBlur={vi.fn()}
          onAiKeyPressEnter={vi.fn()}
          onValidateAiConnection={vi.fn()}
          onRefreshModels={vi.fn()}
          onAiProviderPresetChange={onAiProviderPresetChange}
          onAiBaseUrlCommit={vi.fn()}
          onAiConfigFieldMutated={vi.fn()}
          onAiWebSearchKeyDraftChange={vi.fn()}
          onToggleShowWebSearchKey={vi.fn()}
          onSaveWebSearchKey={vi.fn()}
          onClearWebSearchKey={vi.fn()}
        />
      </AntdApp>,
    );

    expect(screen.getByTestId('ai-provider-preset-hint')).toBeInTheDocument();
    expect(screen.getByTestId('ai-web-search-enabled')).toHaveAttribute('aria-checked', 'false');

    fireEvent.click(screen.getByTestId('ai-settings-open-memory-center'));
    expect(onOpenMemoryCenter).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByTestId('ai-settings-auto-low-risk'));
    expect(onCommit).toHaveBeenCalledWith({ ai: { autoLowRiskWrites: false } }, { immediate: true });

    fireEvent.click(screen.getByTestId('ai-settings-local-read'));
    expect(onCommit).toHaveBeenCalledWith({ ai: { allowLocalRecordsRead: false } }, { immediate: true });

    fireEvent.click(screen.getByTestId('ai-settings-notes-readonly'));
    expect(onCommit).toHaveBeenCalledWith({ ai: { notesReadOnly: true } }, { immediate: true });

    fireEvent.click(screen.getByTestId('ai-web-search-enabled'));
    expect(onCommit).toHaveBeenCalledWith(
      { ai: { enableWebSearch: true } },
      { immediate: true, webSearchPatch: { enabled: true, provider: 'tavily' } },
    );

    fireEvent.click(screen.getByText('仅本地'));
    await waitFor(() => {
      expect(onCommit).toHaveBeenCalledWith({ ai: { outboundPolicy: 'local-only' } }, { immediate: true });
    });
  });

  it('A-06: exposes reset defaults button inside UserOptionsAboutTab', () => {
    const onResetDefaults = vi.fn();
    render(
      <AntdApp>
        <UserOptionsAboutTab
          appIconUrl="logo.png"
          appVersion="2.3.0"
          coreSpirit="保持节奏"
          search={computeSettingsSearchState('')}
          onResetDefaults={onResetDefaults}
        />
      </AntdApp>,
    );
    fireEvent.click(screen.getByTestId('options-reset-btn'));
    expect(onResetDefaults).toHaveBeenCalledTimes(1);
  });
});
