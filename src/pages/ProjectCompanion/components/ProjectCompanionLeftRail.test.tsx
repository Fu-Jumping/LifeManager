import '@testing-library/jest-dom';
import { fireEvent, render, screen } from '@testing-library/react';
import { App as AntdApp } from 'antd';
import { useRef, useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import type { ProgressRecord, Task } from '../../../types';
import { PcAllGlyph, PcFeedRow, PcRailEmptyLine, PcRailGroup, PcRailItem, PcTagGlyph } from './ProjectCompanionLeftRail';
import ProjectCompanionProgressView from './ProjectCompanionProgressView';

vi.mock('../../../services/db', () => ({
  DB_UPDATED_EVENT: 'lifemanager:db-updated',
  getDB: vi.fn(async () => ({ tasks: [], progressRecords: [], habits: [], habitRecords: [], countdowns: [] })),
  updateDB: vi.fn(),
  replaceAllData: vi.fn(),
  applySyncRecords: vi.fn(),
}));

vi.mock('../../../components/ProgressTaskItem', () => ({ default: () => null }));

const task = (id: string, title: string, currentCount: number): Task => ({
  id,
  title,
  status: 'todo',
  dateMode: 'progress',
  startDate: '2026-08-01',
  endDate: '2026-08-31',
  projectMeta: { kind: 'stage', status: 'in_progress' },
  progressConfig: { type: 'count', total: 10, currentCount, unit: '次' },
  isDailyPlan: false,
  timeSpent: 0,
  createdAt: '2026-08-01T00:00:00.000Z',
  updatedAt: '2026-08-01T00:00:00.000Z',
});

const record = (id: string, taskId: string, date: string, delta: number): ProgressRecord => ({
  id,
  taskId,
  date,
  unitType: 'count',
  delta,
  source: 'manager',
  createdAt: `${date}T08:00:00.000Z`,
});

/** 提供 rail 宿主节点的挂载器（模拟页面骨架的 .pc-rail）。 */
const RailHost: React.FC<{ children: (railNode: HTMLElement | null) => React.ReactNode }> = ({ children }) => {
  const [node, setNode] = useState<HTMLElement | null>(null);
  const ref = useRef<HTMLElement | null>(null);
  return (
    <>
      <aside data-testid="rail-host" ref={(el) => { ref.current = el; setNode(el); }} />
      {children(node)}
    </>
  );
};

describe('ProjectCompanionLeftRail atoms', () => {
  it('renders filter items with aria-pressed selection and feed rows with selected state', () => {
    const onSelect = vi.fn();
    render(
      <div className="pc-shell">
        <PcRailGroup label="项目状态" count="3 项" ariaLabel="项目状态筛选">
          <PcRailItem icon="pc-all" label="全部项目" count={3} pressed onSelect={onSelect} />
          <PcRailItem icon="bolt" label="进行中" count={2} pressed={false} onSelect={onSelect} testId="rail-item-progress" />
        </PcRailGroup>
        <PcRailGroup label="近期推进流水" count="1 条">
          <div className="pc-rail__feed">
            <PcFeedRow date="08.18" title="英语口语提升路线" value="+2 次" selected onSelect={onSelect} />
          </div>
          <PcRailEmptyLine text="暂无推进记录" />
        </PcRailGroup>
        <PcTagGlyph />
      </div>,
    );

    expect(screen.getByRole('group', { name: '项目状态筛选' })).toBeInTheDocument();
    expect(screen.getByText('全部项目').closest('button')).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByTestId('rail-item-progress')).toHaveAttribute('aria-pressed', 'false');
    // 决策 P-7：原型 PC_SVG.all 内联 SVG 原样保留。
    expect(document.querySelector('.pc-rail__item svg.i circle')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /英语口语提升路线/ })).toHaveClass('is-selected');
    expect(screen.getByText('暂无推进记录')).toBeInTheDocument();
    expect(document.querySelector('.pc-shell > svg.i')).toBeInTheDocument();

    fireEvent.click(screen.getByTestId('rail-item-progress'));
    expect(onSelect).toHaveBeenCalledOnce();
  });

  it('portals the progress rail content into the page rail node and wires selection', async () => {
    const speaking = task('speaking', '英语口语提升路线', 4);
    const health = task('health', '健康生活计划', 7);
    render(
      <AntdApp>
        <RailHost>
          {(railNode) => (
            <ProjectCompanionProgressView
              tasks={[speaking, health]}
              progressRecords={[
                record('record-1', speaking.id, '2026-08-18', 2),
                record('record-2', health.id, '2026-08-19', 1),
              ]}
              onTaskRefresh={vi.fn()}
              onView={vi.fn()}
              onCreateProject={vi.fn()}
              railNode={railNode}
              railVisible
            />
          )}
        </RailHost>
      </AntdApp>,
    );

    const host = screen.getByTestId('rail-host');
    expect(host.querySelector('[aria-label="项目状态筛选"]')).toBeInTheDocument();
    expect(host.querySelector('.pc-rail__feed')).not.toBeNull();
    expect(host.textContent).toContain('近期推进流水');
    expect(host.textContent).toContain('英语口语提升路线');
    expect(host.textContent).toContain('+2 次');

    // 流水点选 → 主舞台详情面板切换到对应项目（原型行 33421-33427）。
    // 流水按时间倒序：第一行是 08.19 的「健康生活计划」。
    fireEvent.click(host.querySelector('.pc-feed-row') as HTMLElement);
    const detail = await screen.findByTestId('project-companion-progress-detail');
    expect(detail).toHaveTextContent('健康生活计划');

    // 筛选切换 → 列表只显示对应状态项目。
    fireEvent.click(screen.getByRole('button', { name: /全部项目/ }));
    expect(screen.getAllByTestId('project-companion-progress-row')).toHaveLength(2);
  });
});
