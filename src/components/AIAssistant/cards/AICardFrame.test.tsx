import '@testing-library/jest-dom';
import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { DSButton } from '../../design-system';
import {
  AI_CARD_STATES,
  getAICardStateMeta,
  isAICardReceiptState,
  isAICardTerminalState,
} from './cardStateTypes';
import {
  AICardBody,
  AICardFooter,
  AICardFrame,
  AICardHeader,
  AICardNotice,
  AICardReceipt,
} from './AICardFrame';

describe('cardStateTypes', () => {
  it('defines all 10 lifecycle states with Chinese labels and DSTag colors', () => {
    expect(AI_CARD_STATES).toHaveLength(10);
    expect(getAICardStateMeta('pending')).toMatchObject({ label: '待确认', tagColor: 'themed', terminal: false });
    expect(getAICardStateMeta('running')).toMatchObject({ label: '执行中…', tagColor: 'grey', interactive: false });
    expect(getAICardStateMeta('succeeded')).toMatchObject({ label: '已完成', tagColor: 'green', receipt: true });
    expect(getAICardStateMeta('partial')).toMatchObject({ label: '部分完成', tagColor: 'yellow', receipt: false });
    expect(getAICardStateMeta('failed')).toMatchObject({ label: '未完成', tagColor: 'red', receipt: false });
    expect(getAICardStateMeta('conflict')).toMatchObject({ label: '数据已更新', tagColor: 'yellow', terminal: false });
    expect(getAICardStateMeta('superseded')).toMatchObject({ label: '已失效', tagColor: 'grey', receipt: true });
    expect(getAICardStateMeta('expired')).toMatchObject({ label: '已过期', tagColor: 'grey', receipt: true });
    expect(getAICardStateMeta('cancelled')).toMatchObject({ label: '已取消', tagColor: 'grey', receipt: true });
    expect(getAICardStateMeta('undone')).toMatchObject({ label: '已撤销', tagColor: 'grey', receipt: true });

    expect(isAICardReceiptState('cancelled')).toBe(true);
    expect(isAICardReceiptState('conflict')).toBe(false);
    expect(isAICardTerminalState('undone')).toBe(true);
    expect(isAICardTerminalState('pending')).toBe(false);
  });
});

describe('AICardFrame', () => {
  it('renders the five-part warm paper skeleton with DS components and semantic data attributes', () => {
    render(
      <AICardFrame state="conflict" testId="sample-card">
        <AICardHeader title="修改今日任务" subtitle="共 2 项改动" state="conflict" />
        <AICardNotice tone="warn" testId="sample-notice">
          数据已被更新，请先刷新最新内容
        </AICardNotice>
        <AICardBody>
          <div>任务标题：完成周报</div>
        </AICardBody>
        <AICardFooter
          primary={<DSButton size="sm">刷新最新数据</DSButton>}
          trailing={<DSButton size="sm" mode="outlined" intent="solid">取消</DSButton>}
        />
      </AICardFrame>,
    );

    const card = screen.getByTestId('sample-card');
    expect(card).toHaveAttribute('data-card-state', 'conflict');
    expect(card).toHaveAttribute('data-card-variant', 'default');
    expect(screen.getByText('修改今日任务')).toBeInTheDocument();
    expect(screen.getByText('共 2 项改动')).toBeInTheDocument();
    expect(screen.getByText('数据已更新')).toBeInTheDocument();
    expect(screen.getByTestId('sample-notice')).toHaveAttribute('role', 'status');
    expect(screen.getByText('任务标题：完成周报')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '刷新最新数据' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '取消' })).toBeInTheDocument();
  });

  it('uses alert role for danger notices and allows custom badge override', () => {
    render(
      <AICardFrame state="failed" testId="failed-card">
        <AICardHeader title="导出总结图" state="failed" badgeLabel="导出失败" badgeColor="red" />
        <AICardNotice tone="danger" testId="danger-notice">
          目录不可写入
        </AICardNotice>
      </AICardFrame>,
    );

    expect(screen.getByTestId('failed-card')).toHaveAttribute('data-card-state', 'failed');
    expect(screen.getByText('导出失败')).toBeInTheDocument();
    expect(screen.getByTestId('danger-notice')).toHaveAttribute('role', 'alert');
  });

  it('renders quiet single-line receipt row for terminal states', () => {
    render(
      <AICardReceipt
        state="superseded"
        label="你后续发了新消息，这条旧建议已自动作废"
        meta="14:05"
        actions={<DSButton size="sm" mode="outlined" intent="solid">移除</DSButton>}
        testId="sample-receipt"
      />,
    );

    const receipt = screen.getByTestId('sample-receipt');
    expect(receipt).toHaveAttribute('data-card-state', 'superseded');
    expect(screen.getByText('你后续发了新消息，这条旧建议已自动作废')).toBeInTheDocument();
    expect(screen.getByText('已失效')).toBeInTheDocument();
    expect(screen.getByText('14:05')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '移除' })).toBeInTheDocument();
  });
});
