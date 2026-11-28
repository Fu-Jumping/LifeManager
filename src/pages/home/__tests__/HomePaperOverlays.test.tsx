import { fireEvent, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import { describe, expect, it, vi } from 'vitest';
import HomeHero from '../HomeHero';
import HomeJournalModal from '../HomeJournalModal';

const heroProps = {
  dateLabel: '11月25日',
  weekdayLabel: '星期三',
  currentDate: '2026-11-25',
  pastDate: '2026-11-24',
  viewMode: 'today' as const,
  greetingTitle: '你好',
  username: '',
  quote: '记录今天',
  metrics: { focusMinutes: 30, completedTasks: 1, totalTasks: 3, journalChars: 20, planCount: 2 },
  onSelectToday: vi.fn(),
  onSelectYesterday: vi.fn(),
  onSelectPast: vi.fn(),
};

describe('Home paper overlays', () => {
  it('opens the date picker through the paper floating skin', async () => {
    render(<HomeHero {...heroProps} />);

    fireEvent.click(screen.getByTestId('home-summary-date-button'));
    expect(await screen.findByTestId('home-summary-date-popover')).toBeInTheDocument();
    expect(document.querySelector('.ant-popover')).toHaveClass('paper-floating');
  });

  it('keeps the journal modal API and footer on the paper compatibility skin', () => {
    render(
      <HomeJournalModal
        open
        dateLabel="11月25日"
        value="今天的内容"
        chars={5}
        saving={false}
        onChange={vi.fn()}
        onClose={vi.fn()}
        onSave={vi.fn()}
      />,
    );

    expect(screen.getByTestId('home-journal-modal')).toBeInTheDocument();
    expect(document.querySelector('.greenhouse-modal')).toHaveClass('paper-compat');
    expect(screen.getByTestId('home-journal-cancel')).toHaveTextContent(/取\s*消/);
    expect(screen.getByTestId('home-journal-save')).toHaveTextContent(/保\s*存/);
  });
});
