import { App as AntdApp } from 'antd';
import { fireEvent, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import { describe, expect, it, vi } from 'vitest';
import DietRecordPage from './index';

if (!(globalThis as { ResizeObserver?: unknown }).ResizeObserver) {
  (globalThis as {
    ResizeObserver: new () => { observe: () => void; unobserve: () => void; disconnect: () => void };
  }).ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
}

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

vi.mock('./components/WaterTracker', () => ({
  default: ({ date }: { date: string }) => <div data-testid="water-tracker">{date}</div>,
}));

vi.mock('./components/DietTimeline', () => ({
  default: ({ date }: { date: string }) => <div data-testid="diet-timeline">{date}</div>,
}));

vi.mock('./components/DietEntryModal', () => ({
  default: () => null,
}));

describe('DietRecordPage AI entry', () => {
  it('opens AI parse from the diet-record page with a parse intent', () => {
    const onOpenAIAssistant = vi.fn();

    render(
      <AntdApp>
        <DietRecordPage onOpenAIAssistant={onOpenAIAssistant} />
      </AntdApp>,
    );

    fireEvent.click(screen.getByTestId('diet-record-ai-parse-entry'));

    expect(onOpenAIAssistant).toHaveBeenCalledWith(expect.objectContaining({
      source: 'diet-record',
      currentPage: 'diet-record',
      initialIntent: 'parse',
      activeDate: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/),
      sourceState: {
        selectedDate: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/),
      },
    }));
    expect(onOpenAIAssistant.mock.calls[0]?.[0]?.contextSummary).toContain('所选日期：');
  });

  it('opens AI recall from the diet-record page with a recall intent', () => {
    const onOpenAIAssistant = vi.fn();

    render(
      <AntdApp>
        <DietRecordPage onOpenAIAssistant={onOpenAIAssistant} />
      </AntdApp>,
    );

    fireEvent.click(screen.getByTestId('diet-record-ai-recall-entry'));

    expect(onOpenAIAssistant).toHaveBeenCalledWith(expect.objectContaining({
      source: 'diet-record',
      currentPage: 'diet-record',
      initialIntent: 'recall',
      activeDate: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/),
      sourceState: {
        selectedDate: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/),
      },
    }));
    expect(onOpenAIAssistant.mock.calls[0]?.[0]?.contextSummary).toContain('所选日期：');
  });
});
