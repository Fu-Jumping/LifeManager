import { fireEvent, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';

describe('SleepCard lazy modal loading', () => {
  afterEach(() => {
    vi.resetModules();
    vi.clearAllMocks();
    document.body.innerHTML = '';
  });

  it('renders the empty state without importing SleepRecordModal immediately', async () => {
    vi.doMock('./SleepRecordModal', () => {
      throw new Error('SleepRecordModal should not be imported during initial render');
    });

    const { default: SleepCard } = await import('./SleepCard');

    render(
      <SleepCard
        currentDate="2026-03-25"
        sleepData={[]}
        onDataChange={vi.fn()}
      />,
    );

    expect(screen.getByRole('button', { name: '记录睡眠' })).toBeInTheDocument();
  });

  it('imports SleepRecordModal when opening the editor', async () => {
    vi.doMock('./SleepRecordModal', () => ({
      default: ({ visible }: { visible: boolean }) =>
        visible ? <div data-testid="sleep-record-modal">sleep record modal</div> : null,
    }));

    const { default: SleepCard } = await import('./SleepCard');

    render(
      <SleepCard
        currentDate="2026-03-25"
        sleepData={[]}
        onDataChange={vi.fn()}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: '记录睡眠' }));

    expect(await screen.findByTestId('sleep-record-modal')).toBeInTheDocument();
  });
});
