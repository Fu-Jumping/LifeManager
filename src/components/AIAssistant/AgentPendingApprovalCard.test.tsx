import { useState } from 'react';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import '@testing-library/jest-dom';
import { describe, expect, it, vi } from 'vitest';
import {
  AgentPendingApprovalCard,
  type AgentPendingApprovalApproveInput,
  type AgentPendingApprovalEditedValues,
} from './AgentPendingApprovalCard';
import type { AgentPendingRunSummary } from '../../types/aiAgent';

const makePendingRun = (overrides?: Partial<AgentPendingRunSummary>): AgentPendingRunSummary => ({
  runId: 'run-pending-1',
  sessionId: 'session-1',
  assistantMessageId: 'msg-assistant-1',
  status: 'awaiting_approval',
  expiresAt: '2099-01-01T00:00:00.000Z',
  createdAt: '2026-12-11T10:00:00.000Z',
  updatedAt: '2026-12-11T10:00:00.000Z',
  pendingActions: [
    {
      toolCallId: 'tc-task-1',
      toolName: 'task.create',
      riskTier: 'tier_b',
      label: '新建复习任务',
      summary: '创建任务「整理高数错题」并排入明天计划',
      args: {
        title: '整理高数错题',
        planDate: '2026-12-12',
      },
      expectedVersions: [],
      idempotencyKey: 'idem-1',
    },
    {
      toolCallId: 'tc-note-2',
      toolName: 'notes.create_note',
      riskTier: 'tier_b',
      label: '创建复盘笔记',
      summary: '在「学习/复盘.md」写入本周总结',
      args: {
        relativePath: '学习/复盘.md',
        content: '本周完成了 3 份真题练习。',
      },
      expectedVersions: [],
      idempotencyKey: 'idem-2',
    },
  ],
  ...overrides,
});

describe('AgentPendingApprovalCard', () => {
  it('selects all actions by default and emits approvedToolCallIds on approve', () => {
    const onApprove = vi.fn();
    const onReject = vi.fn();

    render(
      <AgentPendingApprovalCard
        pendingRun={makePendingRun()}
        onApprove={onApprove}
        onReject={onReject}
      />,
    );

    expect(screen.getByText('待确认执行')).toBeInTheDocument();
    expect(screen.getByTestId('ai-agent-pending-count-run-pending-1')).toHaveTextContent('已选 2/2 项');
    const firstCheckbox = screen.getByRole('checkbox', { name: '新建复习任务' });
    const secondCheckbox = screen.getByRole('checkbox', { name: '创建复盘笔记' });
    expect(firstCheckbox).toBeChecked();
    expect(secondCheckbox).toBeChecked();
    expect(screen.getByText('创建任务「整理高数错题」并排入明天计划')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '确认执行' }));

    expect(onApprove).toHaveBeenCalledWith({
      runId: 'run-pending-1',
      approvedToolCallIds: ['tc-task-1', 'tc-note-2'],
      modifiedArgsByToolCallId: {},
    });
    expect(onReject).not.toHaveBeenCalled();
  });

  it('tracks inline edits for title, planDate, and content and excludes unchecked actions', () => {
    const onApprove = vi.fn();

    render(
      <AgentPendingApprovalCard
        pendingRun={makePendingRun()}
        onApprove={onApprove}
        onReject={vi.fn()}
      />,
    );

    const taskGroup = screen.getByRole('group', { name: '新建复习任务' });
    fireEvent.change(within(taskGroup).getByLabelText('标题'), {
      target: { value: '整理高数极限错题' },
    });
    fireEvent.change(within(taskGroup).getByLabelText('计划日期'), {
      target: { value: '2026-12-14' },
    });

    const noteGroup = screen.getByRole('group', { name: '创建复盘笔记' });
    fireEvent.change(within(noteGroup).getByLabelText('内容'), {
      target: { value: '补充后的复盘内容' },
    });

    // 取消勾选第二项后，仅第一项进入审批和修改映射，且未勾选项置灰提示
    const secondRow = screen.getByTestId('ai-agent-pending-action-tc-note-2');
    fireEvent.click(screen.getByRole('checkbox', { name: '创建复盘笔记' }));
    expect(secondRow).toHaveClass('aiwb-fieldcard--dimmed');
    expect(screen.getByTestId('ai-agent-pending-count-run-pending-1')).toHaveTextContent('已选 1/2 项');
    fireEvent.click(screen.getByRole('button', { name: '确认执行' }));

    expect(onApprove).toHaveBeenCalledWith({
      runId: 'run-pending-1',
      approvedToolCallIds: ['tc-task-1'],
      modifiedArgsByToolCallId: {
        'tc-task-1': {
          title: '整理高数极限错题',
          planDate: '2026-12-14',
        },
      },
    });
  });

  it('disables approve button when zero actions are checked or busy is true', () => {
    const { rerender } = render(
      <AgentPendingApprovalCard
        pendingRun={makePendingRun()}
        onApprove={vi.fn()}
        onReject={vi.fn()}
      />,
    );

    const approveBtn = screen.getByRole('button', { name: '确认执行' });
    expect(approveBtn).toBeEnabled();

    fireEvent.click(screen.getByRole('checkbox', { name: '新建复习任务' }));
    fireEvent.click(screen.getByRole('checkbox', { name: '创建复盘笔记' }));
    expect(approveBtn).toBeDisabled();

    rerender(
      <AgentPendingApprovalCard
        pendingRun={makePendingRun()}
        busy
        onApprove={vi.fn()}
        onReject={vi.fn()}
      />,
    );
    expect(screen.getByRole('button', { name: '确认执行' })).toBeDisabled();
    expect(screen.getByRole('button', { name: '取消操作' })).toBeDisabled();
  });

  it('invokes onReject when clicking cancel button', () => {
    const onReject = vi.fn();

    render(
      <AgentPendingApprovalCard
        pendingRun={makePendingRun()}
        onApprove={vi.fn()}
        onReject={onReject}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: '取消操作' }));
    expect(onReject).toHaveBeenCalledWith('run-pending-1');
  });

  it('renders conflict alert banner and refresh button when conflictMessage is provided', () => {
    const onRefreshOnConflict = vi.fn();

    render(
      <AgentPendingApprovalCard
        pendingRun={makePendingRun()}
        conflictMessage="目标任务已被其他操作修改，请刷新后重试。"
        onApprove={vi.fn()}
        onReject={vi.fn()}
        onRefreshOnConflict={onRefreshOnConflict}
      />,
    );

    const alert = screen.getByRole('alert');
    expect(alert).toHaveTextContent('目标任务已被其他操作修改，请刷新后重试。');

    fireEvent.click(screen.getByRole('button', { name: '刷新最新数据' }));
    expect(onRefreshOnConflict).toHaveBeenCalledWith('run-pending-1');
    // AI-UX-006：冲突态禁用「确认执行」，只引导刷新最新数据。
    expect(screen.getByRole('button', { name: '确认执行' })).toBeDisabled();
  });

  it('renders quiet receipt for superseded runs and gentle cross-midnight notice (STR-28)', () => {
    const supersededRun = makePendingRun({ runId: 'run-sup-1', status: 'superseded' });
    const { rerender } = render(
      <AgentPendingApprovalCard
        pendingRun={supersededRun}
        onApprove={vi.fn()}
        onReject={vi.fn()}
      />,
    );
    expect(screen.getByTestId('ai-agent-pending-approval-run-sup-1')).toHaveAttribute('data-card-state', 'superseded');
    expect(screen.getByText('你后续发了新消息，这条旧建议已自动作废')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '确认执行' })).toBeNull();

    rerender(
      <AgentPendingApprovalCard
        pendingRun={makePendingRun({ runId: 'run-xm-1', createdAt: '2026-12-31T15:00:00.000Z' })}
        isCrossMidnight
        onApprove={vi.fn()}
        onReject={vi.fn()}
      />,
    );
    expect(screen.getByTestId('ai-agent-cross-midnight-run-xm-1')).toHaveTextContent('跨天');
  });

  describe('inline-summary presentation', () => {
    const makeMultiTaskInlineRun = (): AgentPendingRunSummary => makePendingRun({
      runId: 'run-inline-tasks',
      pendingActions: [
        {
          toolCallId: 'tc-inline-1',
          toolName: 'task.create',
          riskTier: 'tier_b',
          label: '新建待办：整理高数错题',
          summary: '新建任务「整理高数错题」（2026-12-23）',
          args: {
            title: '整理高数错题',
            planDate: '2026-12-23',
            requireConfirmation: true,
          },
          expectedVersions: [],
          idempotencyKey: 'idem-inline-1',
        },
        {
          toolCallId: 'tc-inline-2',
          toolName: 'task.create',
          riskTier: 'tier_b',
          label: '新建待办：背 50 个英语单词',
          summary: '新建任务「背 50 个英语单词」（2026-12-23）',
          args: {
            title: '背 50 个英语单词',
            planDate: '2026-12-23',
            requireConfirmation: true,
          },
          expectedVersions: [],
          idempotencyKey: 'idem-inline-2',
        },
        {
          toolCallId: 'tc-inline-3',
          toolName: 'task.create',
          riskTier: 'tier_b',
          label: '新建待办：完成实验报告',
          summary: '新建任务「完成实验报告」（2026-12-23）',
          args: {
            title: '完成实验报告',
            planDate: '2026-12-23',
            requireConfirmation: true,
          },
          expectedVersions: [],
          idempotencyKey: 'idem-inline-3',
        },
      ],
    });

    it('renders inline checkboxes for editable task.create drafts without text inputs and approves checked subset', () => {
      const onApprove = vi.fn();
      const onReject = vi.fn();
      const onOpenInInspector = vi.fn();

      render(
        <AgentPendingApprovalCard
          pendingRun={makeMultiTaskInlineRun()}
          presentation="inline-summary"
          onOpenInInspector={onOpenInInspector}
          onApprove={onApprove}
          onReject={onReject}
        />,
      );

      // 流内摘要保持紧凑：展示逐项复选框与摘要，但不平铺表单输入框
      expect(screen.queryByRole('textbox')).toBeNull();
      expect(screen.getByTestId('ai-agent-pending-count-run-inline-tasks')).toHaveTextContent('已选 3/3 项');

      const firstCheckbox = screen.getByRole('checkbox', { name: '新建待办：整理高数错题' });
      const secondCheckbox = screen.getByRole('checkbox', { name: '新建待办：背 50 个英语单词' });
      const thirdCheckbox = screen.getByRole('checkbox', { name: '新建待办：完成实验报告' });
      expect(firstCheckbox).toBeChecked();
      expect(secondCheckbox).toBeChecked();
      expect(thirdCheckbox).toBeChecked();
      expect(screen.getByText('新建任务「整理高数错题」（2026-12-23）')).toBeInTheDocument();

      // 取消勾选第 2 项后，计数徽标与主按钮文案同步更新并置灰该行
      fireEvent.click(secondCheckbox);
      expect(screen.getByTestId('ai-agent-pending-action-tc-inline-2')).toHaveClass('aiwb-fieldcard--dimmed');
      expect(screen.getByTestId('ai-agent-pending-action-tc-inline-2')).toHaveAttribute('data-selected', 'false');
      expect(screen.getByTestId('ai-agent-pending-count-run-inline-tasks')).toHaveTextContent('已选 2/3 项');

      const approveBtn = screen.getByRole('button', { name: '确认执行（已选 2/3 项）' });
      expect(approveBtn).toBeEnabled();
      fireEvent.click(approveBtn);

      expect(onApprove).toHaveBeenCalledWith({
        runId: 'run-inline-tasks',
        approvedToolCallIds: ['tc-inline-1', 'tc-inline-3'],
        modifiedArgsByToolCallId: {},
      });
      expect(onReject).not.toHaveBeenCalled();
    });

    it('disables inline approve when zero drafts are selected and wires inspector/cancel actions', () => {
      const onApprove = vi.fn();
      const onReject = vi.fn();
      const onOpenInInspector = vi.fn();

      render(
        <AgentPendingApprovalCard
          pendingRun={makeMultiTaskInlineRun()}
          presentation="inline-summary"
          onOpenInInspector={onOpenInInspector}
          onApprove={onApprove}
          onReject={onReject}
        />,
      );

      fireEvent.click(screen.getByRole('checkbox', { name: '新建待办：整理高数错题' }));
      fireEvent.click(screen.getByRole('checkbox', { name: '新建待办：背 50 个英语单词' }));
      fireEvent.click(screen.getByRole('checkbox', { name: '新建待办：完成实验报告' }));

      expect(screen.getByTestId('ai-agent-pending-count-run-inline-tasks')).toHaveTextContent('已选 0/3 项');
      expect(screen.getByRole('button', { name: '确认执行（已选 0/3 项）' })).toBeDisabled();

      const openInspectorBtn = screen.getByRole('button', { name: '在工作台细调' });
      expect(openInspectorBtn).toHaveAttribute('data-testid', 'ai-agent-open-inspector-run-inline-tasks');
      fireEvent.click(openInspectorBtn);
      expect(onOpenInInspector).toHaveBeenCalledTimes(1);

      fireEvent.click(screen.getByRole('button', { name: '取消操作' }));
      expect(onReject).toHaveBeenCalledWith('run-inline-tasks');
      expect(onApprove).not.toHaveBeenCalled();
    });

    it('uses concise primary label for single-item inline cards and disables all controls when busy', () => {
      const singleRun = makePendingRun({
        runId: 'run-inline-single',
        pendingActions: [makeMultiTaskInlineRun().pendingActions[0]!],
      });

      const { rerender } = render(
        <AgentPendingApprovalCard
          pendingRun={singleRun}
          presentation="inline-summary"
          onOpenInInspector={vi.fn()}
          onApprove={vi.fn()}
          onReject={vi.fn()}
        />,
      );

      expect(screen.getByRole('button', { name: '确认执行' })).toBeEnabled();
      expect(screen.getByRole('button', { name: '在工作台细调' })).toBeEnabled();

      rerender(
        <AgentPendingApprovalCard
          pendingRun={singleRun}
          presentation="inline-summary"
          busy
          onOpenInInspector={vi.fn()}
          onApprove={vi.fn()}
          onReject={vi.fn()}
        />,
      );

      expect(screen.getByRole('checkbox', { name: '新建待办：整理高数错题' })).toBeDisabled();
      expect(screen.getByRole('button', { name: '确认执行' })).toBeDisabled();
      // AI-UX-006：执行中允许只读跳转工作台查看详情。
      expect(screen.getByRole('button', { name: '在工作台细调' })).toBeEnabled();
      expect(screen.getByRole('button', { name: '取消操作' })).toBeDisabled();
    });
  });

  describe('shared controlled draft synchronization (BUG-05a)', () => {
    it('preserves 100% of field edits and selection changes made in full Inspector card when approving from inline-summary card', () => {
      const pendingRun = makePendingRun();
      const onApprove = vi.fn<(input: AgentPendingApprovalApproveInput) => void>();

      const DualSurfaceHarness = () => {
        const [selectedIds, setSelectedIds] = useState<string[]>(() =>
          pendingRun.pendingActions.map((action) => action.toolCallId));
        const [editedValues, setEditedValues] = useState<AgentPendingApprovalEditedValues>({});

        return (
          <div>
            <div data-testid="inline-container">
              <AgentPendingApprovalCard
                pendingRun={pendingRun}
                presentation="inline-summary"
                selectedToolCallIds={selectedIds}
                editedValuesByToolCallId={editedValues}
                onSelectedToolCallIdsChange={(_runId, nextIds) => setSelectedIds(nextIds)}
                onEditedValuesChange={(_runId, nextEdits) => setEditedValues(nextEdits)}
                onApprove={onApprove}
                onReject={vi.fn()}
              />
            </div>
            <div data-testid="inspector-container">
              <AgentPendingApprovalCard
                pendingRun={pendingRun}
                presentation="full"
                selectedToolCallIds={selectedIds}
                editedValuesByToolCallId={editedValues}
                onSelectedToolCallIdsChange={(_runId, nextIds) => setSelectedIds(nextIds)}
                onEditedValuesChange={(_runId, nextEdits) => setEditedValues(nextEdits)}
                onApprove={onApprove}
                onReject={vi.fn()}
              />
            </div>
          </div>
        );
      };

      render(<DualSurfaceHarness />);

      const inlineContainer = screen.getByTestId('inline-container');
      const inspectorContainer = screen.getByTestId('inspector-container');

      // 在右栏完整卡片里修改标题、计划日期，并取消勾选第二项
      const taskGroup = within(inspectorContainer).getByRole('group', { name: '新建复习任务' });
      fireEvent.change(within(taskGroup).getByLabelText('标题'), {
        target: { value: '高数错题精炼版' },
      });
      fireEvent.change(within(taskGroup).getByLabelText('计划日期'), {
        target: { value: '2026-12-20' },
      });
      fireEvent.click(within(inspectorContainer).getByRole('checkbox', { name: '创建复盘笔记' }));

      // 内联摘要卡应立刻同步勾选状态与已选数量
      expect(
        within(inlineContainer).getByRole('checkbox', { name: '创建复盘笔记' }),
      ).not.toBeChecked();
      expect(
        within(inlineContainer).getByTestId('ai-agent-pending-count-run-pending-1'),
      ).toHaveTextContent('已选 1/2 项');

      // 在内联卡直接点击「确认执行」：完整保留工作台里的所有编辑与勾选结果
      fireEvent.click(
        within(inlineContainer).getByRole('button', { name: '确认执行（已选 1/2 项）' }),
      );

      expect(onApprove).toHaveBeenCalledTimes(1);
      expect(onApprove).toHaveBeenCalledWith({
        runId: 'run-pending-1',
        approvedToolCallIds: ['tc-task-1'],
        modifiedArgsByToolCallId: {
          'tc-task-1': {
            title: '高数错题精炼版',
            planDate: '2026-12-20',
          },
        },
      });
    });
  });

  describe('schema-driven extensible editable fields (Stage 3)', () => {
    it('renders and serializes extended top-level and nested changes fields with numeric coercion', () => {
      const onApprove = vi.fn();
      const extendedRun = makePendingRun({
        runId: 'run-extended-fields',
        pendingActions: [
          {
            toolCallId: 'tc-task-update',
            toolName: 'task.update',
            riskTier: 'tier_b',
            label: '调整复习任务排期',
            summary: '修改开始结束时间、截止日期与预计时长',
            args: {
              taskId: 't-1',
              changes: {
                dueDate: '2026-12-25',
                startTime: '09:00',
                endTime: '10:30',
                estimatedMinutes: 90,
                description: '旧说明',
              },
            },
            expectedVersions: [],
            idempotencyKey: 'idem-ext-1',
          },
          {
            toolCallId: 'tc-wellness-sleep',
            toolName: 'wellness.record',
            riskTier: 'tier_b',
            label: '补录昨晚睡眠与饮水',
            summary: '修改日期、作息时间、名称、数量与备注',
            args: {
              name: '温水',
              date: '2026-12-22',
              bedTime: '23:30',
              wakeTime: '07:15',
              amount: 300,
              note: '睡前放松',
            },
            expectedVersions: [],
            idempotencyKey: 'idem-ext-2',
          },
        ],
      });

      render(
        <AgentPendingApprovalCard
          pendingRun={extendedRun}
          presentation="full"
          onApprove={onApprove}
          onReject={vi.fn()}
        />,
      );

      const taskGroup = screen.getByRole('group', { name: '调整复习任务排期' });
      fireEvent.change(within(taskGroup).getByLabelText('截止日期'), { target: { value: '2026-12-26' } });
      fireEvent.change(within(taskGroup).getByLabelText('开始时间'), { target: { value: '09:30' } });
      fireEvent.change(within(taskGroup).getByLabelText('结束时间'), { target: { value: '11:00' } });
      fireEvent.change(within(taskGroup).getByLabelText('预计时长（分钟）'), { target: { value: '75' } });
      fireEvent.change(within(taskGroup).getByLabelText('说明'), { target: { value: '更新后的复习说明' } });

      const wellnessGroup = screen.getByRole('group', { name: '补录昨晚睡眠与饮水' });
      fireEvent.change(within(wellnessGroup).getByLabelText('名称'), { target: { value: '温开水' } });
      fireEvent.change(within(wellnessGroup).getByLabelText('日期'), { target: { value: '2026-12-23' } });
      fireEvent.change(within(wellnessGroup).getByLabelText('入睡时间'), { target: { value: '23:00' } });
      fireEvent.change(within(wellnessGroup).getByLabelText('起床时间'), { target: { value: '07:00' } });
      fireEvent.change(within(wellnessGroup).getByLabelText('数量 / 毫升'), { target: { value: '450' } });
      fireEvent.change(within(wellnessGroup).getByLabelText('备注'), { target: { value: '睡眠充足' } });

      fireEvent.click(screen.getByRole('button', { name: '确认执行' }));

      expect(onApprove).toHaveBeenCalledWith({
        runId: 'run-extended-fields',
        approvedToolCallIds: ['tc-task-update', 'tc-wellness-sleep'],
        modifiedArgsByToolCallId: {
          'tc-task-update': {
            changes: {
              dueDate: '2026-12-26',
              startTime: '09:30',
              endTime: '11:00',
              estimatedMinutes: 75,
              description: '更新后的复习说明',
            },
          },
          'tc-wellness-sleep': {
            name: '温开水',
            date: '2026-12-23',
            bedTime: '23:00',
            wakeTime: '07:00',
            amount: 450,
            note: '睡眠充足',
          },
        },
      });
    });
  });

  describe('strict field validation, inline error notice, and text wrapping (#68 #7/#8, #69 #16)', () => {
    it('rejects blank required strings, invalid dates/times, and out-of-range numbers', () => {
      const onApprove = vi.fn();
      const validationRun = makePendingRun({
        runId: 'run-validation-1',
        pendingActions: [
          {
            toolCallId: 'tc-val-1',
            toolName: 'task.update',
            riskTier: 'tier_b',
            label: '校验排期参数',
            summary: '修改标题、日期、时间与时长',
            args: {
              title: '原任务标题',
              planDate: '2026-05-10',
              startTime: '09:00',
              estimatedMinutes: 45,
            },
            expectedVersions: [],
            idempotencyKey: 'idem-val-1',
          },
        ],
      });

      render(
        <AgentPendingApprovalCard
          pendingRun={validationRun}
          presentation="full"
          onApprove={onApprove}
          onReject={vi.fn()}
        />,
      );

      const group = screen.getByRole('group', { name: '校验排期参数' });
      const approveBtn = screen.getByRole('button', { name: '确认执行' });

      // 1. 必填标题仅空格 -> 报错禁用
      fireEvent.change(within(group).getByLabelText('标题'), { target: { value: '   ' } });
      expect(screen.getByTestId('ai-agent-field-error-tc-val-1-title')).toHaveTextContent('标题不能为空');
      expect(approveBtn).toBeDisabled();
      fireEvent.change(within(group).getByLabelText('标题'), { target: { value: '有效标题' } });
      expect(approveBtn).toBeEnabled();

      // 2. 日期字段拒绝自然语言、斜杠格式与不存在的日历日期（2026-02-30）
      const dateInput = within(group).getByLabelText('计划日期');
      for (const badDate of ['明天', '2026/05/10', '2026-02-30', '2026-02-29']) {
        fireEvent.change(dateInput, { target: { value: badDate } });
        expect(screen.getByTestId('ai-agent-field-error-tc-val-1-planDate')).toBeInTheDocument();
        expect(approveBtn).toBeDisabled();
      }
      // 合法闰年日期通过
      fireEvent.change(dateInput, { target: { value: '2024-02-29' } });
      expect(screen.queryByTestId('ai-agent-field-error-tc-val-1-planDate')).not.toBeInTheDocument();
      expect(approveBtn).toBeEnabled();

      // 3. 时间字段拒绝非法小时/分钟与非 HH:mm 格式
      const timeInput = within(group).getByLabelText('开始时间');
      for (const badTime of ['99:99', '24:00', '9:00', '上午9点']) {
        fireEvent.change(timeInput, { target: { value: badTime } });
        expect(screen.getByTestId('ai-agent-field-error-tc-val-1-startTime')).toBeInTheDocument();
        expect(approveBtn).toBeDisabled();
      }
      fireEvent.change(timeInput, { target: { value: '23:59' } });
      expect(screen.queryByTestId('ai-agent-field-error-tc-val-1-startTime')).not.toBeInTheDocument();
      expect(approveBtn).toBeEnabled();

      // 4. 数值字段拒绝超出合理上限（> 1_000_000_000）与负数
      const numInput = within(group).getByLabelText('预计时长（分钟）');
      fireEvent.change(numInput, { target: { value: '1e308' } });
      expect(screen.getByTestId('ai-agent-field-error-tc-val-1-estimatedMinutes')).toBeInTheDocument();
      expect(approveBtn).toBeDisabled();

      fireEvent.change(numInput, { target: { value: '1000000001' } });
      expect(screen.getByTestId('ai-agent-field-error-tc-val-1-estimatedMinutes')).toBeInTheDocument();
      expect(approveBtn).toBeDisabled();

      fireEvent.change(numInput, { target: { value: '60' } });
      expect(approveBtn).toBeEnabled();
      fireEvent.click(approveBtn);
      expect(onApprove).toHaveBeenCalledTimes(1);
    });

    it('renders visible inline alert in inline-summary presentation when shared edits have validation errors', () => {
      const pendingRun = makePendingRun({
        runId: 'run-inline-err',
        pendingActions: [
          {
            toolCallId: 'tc-err-1',
            toolName: 'task.create',
            riskTier: 'tier_b',
            label: 'https://example.com/very-long-unbroken-label-without-spaces',
            summary: 'https://example.com/very-long-unbroken-summary-without-spaces',
            args: { title: '任务', estimatedMinutes: 30 },
            expectedVersions: [],
            idempotencyKey: 'idem-err-1',
          },
        ],
      });

      render(
        <AgentPendingApprovalCard
          pendingRun={pendingRun}
          presentation="inline-summary"
          selectedToolCallIds={['tc-err-1']}
          editedValuesByToolCallId={{ 'tc-err-1': { estimatedMinutes: '-5' } }}
          onOpenInInspector={vi.fn()}
          onApprove={vi.fn()}
          onReject={vi.fn()}
        />,
      );

      expect(screen.getByRole('button', { name: '确认执行' })).toBeDisabled();
      const alert = screen.getByTestId('ai-agent-inline-validation-alert-run-inline-err');
      expect(alert).toHaveAttribute('role', 'alert');
      expect(alert).toHaveTextContent('工作台中有未修正的参数错误，请点击「在工作台细调」修改');

      // 长串标题与摘要支持任意位置换行
      const labelSpan = screen.getByText('https://example.com/very-long-unbroken-label-without-spaces');
      const summaryP = screen.getByText('https://example.com/very-long-unbroken-summary-without-spaces');
      expect(labelSpan.style.overflowWrap).toBe('anywhere');
      expect(summaryP.style.overflowWrap).toBe('anywhere');
      expect(summaryP.style.minWidth).toBe('0px');
    });
  });

  describe('T14-08 cross-field validation, lower bounds, expanded date locks, and synchronous submittingRef lock', () => {
    it('validates endDate >= startDate and endTime > startTime on same day while allowing overnight multi-day and sleep wakeTime', () => {
      const onApprove = vi.fn();
      const rangeRun = makePendingRun({
        runId: 'run-cross-field',
        pendingActions: [
          {
            toolCallId: 'tc-range-1',
            toolName: 'task.update',
            riskTier: 'tier_b',
            label: '调整跨日与时段',
            summary: '校验起止日期和起止时间',
            args: {
              startDate: '2026-12-20',
              endDate: '2026-12-20',
              startTime: '14:00',
              endTime: '15:00',
            },
            expectedVersions: [],
            idempotencyKey: 'idem-cross-1',
          },
        ],
      });

      render(
        <AgentPendingApprovalCard
          pendingRun={rangeRun}
          presentation="full"
          onApprove={onApprove}
          onReject={vi.fn()}
        />,
      );

      const group = screen.getByRole('group', { name: '调整跨日与时段' });
      const approveBtn = screen.getByRole('button', { name: '确认执行' });

      // 任务域同日开始与结束时间完全相同 -> 报错（跨午夜与 24:00 允许）
      fireEvent.change(within(group).getByLabelText('结束时间'), { target: { value: '14:00' } });
      expect(screen.getByTestId('ai-agent-field-error-tc-range-1-endTime')).toHaveTextContent(
        '结束时间不能与开始时间相同',
      );
      expect(approveBtn).toBeDisabled();

      // 结束日期早于开始日期 -> 报错
      fireEvent.change(within(group).getByLabelText('结束日期'), { target: { value: '2026-12-19' } });
      expect(screen.getByTestId('ai-agent-field-error-tc-range-1-endDate')).toHaveTextContent(
        '结束日期不能早于开始日期',
      );
      expect(approveBtn).toBeDisabled();

      // 跨天（endDate > startDate）允许次日时间早于开始时间
      fireEvent.change(within(group).getByLabelText('结束日期'), { target: { value: '2026-12-21' } });
      expect(screen.queryByTestId('ai-agent-field-error-tc-range-1-endDate')).toBeNull();
      expect(screen.queryByTestId('ai-agent-field-error-tc-range-1-endTime')).toBeNull();
      expect(approveBtn).toBeEnabled();
    });

    it('enforces >= 1 lower bound on duration/amount while allowing 0 calories/cost', () => {
      const boundRun = makePendingRun({
        runId: 'run-bounds',
        pendingActions: [
          {
            toolCallId: 'tc-bounds-1',
            toolName: 'focusLog.create',
            riskTier: 'tier_b',
            label: '补记专注与饮食',
            summary: '校验下限',
            args: {
              duration: 25,
              amount: 300,
              calories: 100,
              cost: 10,
            },
            expectedVersions: [],
            idempotencyKey: 'idem-bounds-1',
          },
        ],
      });

      render(
        <AgentPendingApprovalCard
          pendingRun={boundRun}
          presentation="full"
          onApprove={vi.fn()}
          onReject={vi.fn()}
        />,
      );

      const group = screen.getByRole('group', { name: '补记专注与饮食' });
      const approveBtn = screen.getByRole('button', { name: '确认执行' });

      fireEvent.change(within(group).getByLabelText('时长（分钟）'), { target: { value: '0' } });
      expect(screen.getByTestId('ai-agent-field-error-tc-bounds-1-duration')).toHaveTextContent(
        '不能小于 1',
      );
      expect(approveBtn).toBeDisabled();

      fireEvent.change(within(group).getByLabelText('时长（分钟）'), { target: { value: '1' } });
      fireEvent.change(within(group).getByLabelText('数量 / 毫升'), { target: { value: '0' } });
      expect(screen.getByTestId('ai-agent-field-error-tc-bounds-1-amount')).toHaveTextContent(
        '不能小于 1',
      );
      expect(approveBtn).toBeDisabled();

      fireEvent.change(within(group).getByLabelText('数量 / 毫升'), { target: { value: '1' } });
      fireEvent.change(within(group).getByLabelText('热量（千卡）'), { target: { value: '0' } });
      fireEvent.change(within(group).getByLabelText('花费（元）'), { target: { value: '0' } });
      expect(approveBtn).toBeEnabled();
    });

    it('locks date-keyed tools and collection fields via shared dateKeyedLock.ts contract (AI-118)', () => {
      const lockedRun = makePendingRun({
        runId: 'run-locked-tools',
        pendingActions: [
          {
            toolCallId: 'tc-diet',
            toolName: 'diet.update',
            riskTier: 'tier_b',
            label: '修改饮食记录',
            summary: 'diet.update 按 recordId 定位，日期可改',
            args: { recordId: 'd-1', date: '2026-12-20', calories: 400 },
            expectedVersions: [],
            idempotencyKey: 'idem-diet',
          },
          {
            toolCallId: 'tc-sleep-batch',
            toolName: 'sleep.batch_upsert',
            riskTier: 'tier_b',
            label: '批量睡眠写入',
            summary: '批量睡眠日期锁定',
            args: { date: '2026-12-20', duration: 420 },
            expectedVersions: [],
            idempotencyKey: 'idem-sleep-batch',
          },
          {
            toolCallId: 'tc-course-exc',
            toolName: 'course.setException',
            riskTier: 'tier_b',
            label: '调停课安排',
            summary: '调停课原日期锁定',
            args: { date: '2026-12-21', note: '调课' },
            expectedVersions: [],
            idempotencyKey: 'idem-course',
          },
          {
            toolCallId: 'tc-reflection',
            toolName: 'reflectionLetter.generate_or_save',
            riskTier: 'tier_b',
            label: '每周回顾信',
            summary: '回顾信周区间锁定',
            args: {
              weekStart: '2026-12-14',
              weekStartDate: '2026-12-14',
              weekEnd: '2026-12-20',
              weekEndDate: '2026-12-20',
              startDate: '2026-12-14',
              endDate: '2026-12-20',
              date: '2026-12-20',
            },
            expectedVersions: [],
            idempotencyKey: 'idem-reflection',
          },
          {
            toolCallId: 'tc-journal-version',
            toolName: 'custom.journal_patch',
            riskTier: 'tier_b',
            label: '日记补丁',
            summary: '通过 expectedVersions 锁定',
            args: { date: '2026-12-22', note: '补记' },
            expectedVersions: [{ collection: 'journals', entityId: 'j-1' }],
            idempotencyKey: 'idem-journal-ver',
          },
        ],
      });

      render(
        <AgentPendingApprovalCard
          pendingRun={lockedRun}
          presentation="full"
          onApprove={vi.fn()}
          onReject={vi.fn()}
        />,
      );

      expect(within(screen.getByRole('group', { name: '修改饮食记录' })).getByLabelText('日期')).toBeEnabled();
      expect(within(screen.getByRole('group', { name: '批量睡眠写入' })).getByLabelText('日期（不可更改）')).toBeDisabled();
      expect(within(screen.getByRole('group', { name: '调停课安排' })).getByLabelText('日期（不可更改）')).toBeDisabled();
      const reflectionGroup = screen.getByRole('group', { name: '每周回顾信' });
      expect(within(reflectionGroup).getByLabelText('周起始日期（不可更改）')).toBeDisabled();
      expect(within(reflectionGroup).getByLabelText('周开始日期（不可更改）')).toBeDisabled();
      expect(within(reflectionGroup).getByLabelText('周结束日期（不可更改）')).toBeDisabled();
      expect(within(reflectionGroup).getByLabelText('周截止日期（不可更改）')).toBeDisabled();
      expect(within(reflectionGroup).getByLabelText('开始日期（不可更改）')).toBeDisabled();
      expect(within(reflectionGroup).getByLabelText('结束日期（不可更改）')).toBeDisabled();
      expect(within(reflectionGroup).getByLabelText('日期（不可更改）')).toBeDisabled();
      expect(within(screen.getByRole('group', { name: '日记补丁' })).getByLabelText('日期（不可更改）')).toBeDisabled();
    });

    it('prevents synchronous double-invocation on Approve and Reject via submittingRef', async () => {
      const syncApprove = vi.fn();
      const syncReject = vi.fn();

      const { unmount } = render(
        <AgentPendingApprovalCard
          pendingRun={makePendingRun({ runId: 'run-double-click-sync' })}
          onApprove={syncApprove}
          onReject={syncReject}
        />,
      );

      const syncApproveBtn = screen.getByRole('button', { name: '确认执行' });
      const syncRejectBtn = screen.getByRole('button', { name: '取消操作' });
      // 同一帧内快速连点：在 React 重渲染前阻止重复提交或误触取消
      syncApproveBtn.click();
      syncApproveBtn.click();
      syncRejectBtn.click();
      expect(syncApprove).toHaveBeenCalledTimes(1);
      expect(syncReject).not.toHaveBeenCalled();
      unmount();

      // 异步未完成前（即使父级尚未回传 busy=true）持续锁住审批/取消按钮
      let resolvePending!: () => void;
      const asyncApprove = vi.fn(
        () => new Promise<void>((resolve) => {
          resolvePending = resolve;
        }),
      );
      const asyncReject = vi.fn();

      render(
        <AgentPendingApprovalCard
          pendingRun={makePendingRun({ runId: 'run-double-click-async' })}
          onApprove={asyncApprove}
          onReject={asyncReject}
        />,
      );

      const asyncApproveBtn = screen.getByRole('button', { name: '确认执行' });
      const asyncRejectBtn = screen.getByRole('button', { name: '取消操作' });
      fireEvent.click(asyncApproveBtn);
      fireEvent.click(asyncApproveBtn);
      fireEvent.click(asyncRejectBtn);

      expect(asyncApprove).toHaveBeenCalledTimes(1);
      expect(asyncReject).not.toHaveBeenCalled();

      resolvePending();
      await Promise.resolve();
      await Promise.resolve();

      fireEvent.click(asyncRejectBtn);
      expect(asyncReject).toHaveBeenCalledTimes(1);
    });

    it('aligns validation contracts for countdown datetime, 0-min estimate, cross-midnight focusLog, duration<=1439, and integer calories (AI-040)', () => {
      const onApprove = vi.fn();
      const contractRun = makePendingRun({
        runId: 'run-ai-040',
        pendingActions: [
          {
            toolCallId: 'tc-countdown',
            toolName: 'countdown.upsert',
            riskTier: 'tier_b',
            label: '新增倒计时',
            summary: '支持带时刻目标时间',
            args: { title: '跨年', targetDate: '2026-12-31 23:59:59' },
            expectedVersions: [],
            idempotencyKey: 'idem-cd',
          },
          {
            toolCallId: 'tc-task-zero',
            toolName: 'task.create',
            riskTier: 'tier_b',
            label: '新建零预估任务',
            summary: '允许 0 分钟',
            args: { title: '零预估', estimatedTime: 0 },
            expectedVersions: [],
            idempotencyKey: 'idem-tz',
          },
          {
            toolCallId: 'tc-focus-overnight',
            toolName: 'focusLog.replace',
            riskTier: 'tier_b',
            label: '修改跨午夜专注',
            summary: '允许 23:30 到 01:00',
            args: { startTime: '23:30', endTime: '01:00', duration: 90 },
            expectedVersions: [],
            idempotencyKey: 'idem-fo',
          },
          {
            toolCallId: 'tc-diet-cal',
            toolName: 'diet.update',
            riskTier: 'tier_b',
            label: '调整饮食热量',
            summary: '热量需整数',
            args: { recordId: 'd-1', calories: 400 },
            expectedVersions: [],
            idempotencyKey: 'idem-dc',
          },
        ],
      });

      render(
        <AgentPendingApprovalCard
          pendingRun={contractRun}
          presentation="full"
          onApprove={onApprove}
          onReject={vi.fn()}
        />,
      );

      const approveBtn = screen.getByRole('button', { name: '确认执行' });
      expect(approveBtn).toBeEnabled();

      // focusLog.duration 超出 1439 需报错
      const focusGroup = screen.getByRole('group', { name: '修改跨午夜专注' });
      fireEvent.change(within(focusGroup).getByLabelText('时长（分钟）'), { target: { value: '1440' } });
      expect(screen.getByTestId('ai-agent-field-error-tc-focus-overnight-duration')).toHaveTextContent('1439');
      expect(approveBtn).toBeDisabled();

      // focusLog.duration 超过跨度 (90) 需报错
      fireEvent.change(within(focusGroup).getByLabelText('时长（分钟）'), { target: { value: '120' } });
      expect(screen.getByTestId('ai-agent-field-error-tc-focus-overnight-duration')).toHaveTextContent('起止时间跨度');
      fireEvent.change(within(focusGroup).getByLabelText('时长（分钟）'), { target: { value: '90' } });

      // calories 小数提示非负整数
      const dietGroup = screen.getByRole('group', { name: '调整饮食热量' });
      fireEvent.change(within(dietGroup).getByLabelText('热量（千卡）'), { target: { value: '450.5' } });
      expect(screen.getByTestId('ai-agent-field-error-tc-diet-cal-calories')).toHaveTextContent('非负整数');
      expect(approveBtn).toBeDisabled();
      fireEvent.change(within(dietGroup).getByLabelText('热量（千卡）'), { target: { value: '450' } });
      expect(approveBtn).toBeEnabled();
    });

    it('validates stringified numeric args and renders nullable clear-value state for diet.update (AI-178)', () => {
      const onApprove = vi.fn();
      const run = makePendingRun({
        runId: 'run-ai-178',
        pendingActions: [
          {
            toolCallId: 'tc-str-num',
            toolName: 'task.create',
            riskTier: 'tier_b',
            label: '字符串数值任务',
            summary: '异常字符串数字仍需校验',
            args: { title: '任务A', estimatedTime: 'abc' },
            expectedVersions: [],
            idempotencyKey: 'idem-sn',
          },
          {
            toolCallId: 'tc-diet-null',
            toolName: 'diet.update',
            riskTier: 'tier_b',
            label: '清空饮食数值',
            summary: '支持 null 清空态',
            args: { recordId: 'd-2', calories: null, cost: 18 },
            expectedVersions: [],
            idempotencyKey: 'idem-dn',
          },
        ],
      });

      render(
        <AgentPendingApprovalCard
          pendingRun={run}
          presentation="full"
          onApprove={onApprove}
          onReject={vi.fn()}
        />,
      );

      const approveBtn = screen.getByRole('button', { name: '确认执行' });
      expect(screen.getByTestId('ai-agent-field-error-tc-str-num-estimatedTime')).toBeInTheDocument();
      expect(approveBtn).toBeDisabled();

      const strGroup = screen.getByRole('group', { name: '字符串数值任务' });
      fireEvent.change(within(strGroup).getByLabelText('预计时长（分钟）'), { target: { value: '30' } });

      const dietGroup = screen.getByRole('group', { name: '清空饮食数值' });
      expect(within(dietGroup).getByLabelText('热量（千卡）（将清空）')).toHaveValue('');
      fireEvent.change(within(dietGroup).getByLabelText('花费（元）'), { target: { value: '' } });
      expect(within(dietGroup).getByLabelText('花费（元）（将清空）')).toHaveValue('');
      expect(approveBtn).toBeEnabled();

      fireEvent.click(approveBtn);
      expect(onApprove).toHaveBeenCalledWith({
        runId: 'run-ai-178',
        approvedToolCallIds: ['tc-str-num', 'tc-diet-null'],
        modifiedArgsByToolCallId: {
          'tc-str-num': { estimatedTime: 30 },
          'tc-diet-null': { cost: null },
        },
      });
    });

    it('uses chained timer without re-subscribing listeners on every millisecond render (AI-038)', () => {
      vi.useFakeTimers();
      try {
        const addSpy = vi.spyOn(window, 'addEventListener');
        const removeSpy = vi.spyOn(window, 'removeEventListener');
        const baseNow = new Date('2026-12-27T08:00:00.000Z').getTime();
        vi.setSystemTime(baseNow);

        const run = makePendingRun({
          runId: 'run-ai-038',
          expiresAt: new Date(baseNow + 120_000).toISOString(),
        });

        render(
          <AgentPendingApprovalCard
            pendingRun={run}
            onApprove={vi.fn()}
            onReject={vi.fn()}
          />,
        );

        const focusAddsInitial = addSpy.mock.calls.filter(([event]) => event === 'focus').length;
        expect(focusAddsInitial).toBe(1);

        // 推进 60s 链式定时触发，不应反复解绑/重绑 window focus 监听
        act(() => {
          vi.advanceTimersByTime(60_000);
        });
        expect(addSpy.mock.calls.filter(([event]) => event === 'focus').length).toBe(1);
        expect(removeSpy.mock.calls.filter(([event]) => event === 'focus').length).toBe(0);
        expect(screen.queryByTestId('ai-agent-expired-run-ai-038')).toBeNull();

        // 推进至过期时刻后应显示已过期提示
        act(() => {
          vi.advanceTimersByTime(61_000);
        });
        expect(screen.getByTestId('ai-agent-expired-run-ai-038')).toBeInTheDocument();
        addSpy.mockRestore();
        removeSpy.mockRestore();
      } finally {
        vi.useRealTimers();
      }
    });

    it('TM-26: allows cross-midnight and 24:00 endTime for task.*, tasks.*, and taskOccurrence.* while still rejecting equal times or non-task 24:00', () => {
      const onApprove = vi.fn();
      const taskTimeRun = makePendingRun({
        runId: 'run-tm-26',
        pendingActions: [
          {
            toolCallId: 'tc-tm26-create',
            toolName: 'task.create',
            riskTier: 'tier_b',
            label: '新建跨午夜任务',
            summary: '23:00 到 01:00',
            args: { title: '跨午夜复盘', startTime: '23:00', endTime: '01:00' },
            expectedVersions: [],
            idempotencyKey: 'idem-tm26-1',
          },
          {
            toolCallId: 'tc-tm26-batch',
            toolName: 'tasks.batch_update',
            riskTier: 'tier_b',
            label: '批量改至24点',
            summary: '22:00 到 24:00',
            args: { title: '晚间冲刺', startTime: '22:00', endTime: '24:00' },
            expectedVersions: [],
            idempotencyKey: 'idem-tm26-2',
          },
          {
            toolCallId: 'tc-tm26-occ',
            toolName: 'taskOccurrence.upsert',
            riskTier: 'tier_b',
            label: '周期任务跨午夜',
            summary: '23:30 到 00:30',
            args: { date: '2026-12-20', startTime: '23:30', endTime: '00:30' },
            expectedVersions: [],
            idempotencyKey: 'idem-tm26-3',
          },
        ],
      });

      const { rerender } = render(
        <AgentPendingApprovalCard
          pendingRun={taskTimeRun}
          presentation="full"
          onApprove={onApprove}
          onReject={vi.fn()}
        />,
      );

      const approveBtn = screen.getByRole('button', { name: '确认执行' });
      expect(approveBtn).toBeEnabled();

      // task.create startTime === '24:00' 仍然拒绝
      const createGroup = screen.getByRole('group', { name: '新建跨午夜任务' });
      fireEvent.change(within(createGroup).getByLabelText('开始时间'), { target: { value: '24:00' } });
      expect(approveBtn).toBeDisabled();
      fireEvent.change(within(createGroup).getByLabelText('开始时间'), { target: { value: '23:00' } });
      expect(approveBtn).toBeEnabled();

      // task.create startTime === endTime 仍然拒绝
      fireEvent.change(within(createGroup).getByLabelText('结束时间'), { target: { value: '23:00' } });
      expect(screen.getByTestId('ai-agent-field-error-tc-tm26-create-endTime')).toHaveTextContent(
        '结束时间不能与开始时间相同',
      );
      expect(approveBtn).toBeDisabled();

      // 非任务工具仍拒绝 24:00 与无标记倒挂
      rerender(
        <AgentPendingApprovalCard
          pendingRun={makePendingRun({
            runId: 'run-tm-26-nontask',
            pendingActions: [
              {
                toolCallId: 'tc-course-24',
                toolName: 'course.upsert',
                riskTier: 'tier_b',
                label: '非任务课程',
                summary: '禁止 24:00',
                args: { name: '晚课', startTime: '20:00', endTime: '24:00' },
                expectedVersions: [],
                idempotencyKey: 'idem-course-24',
              },
            ],
          })}
          presentation="full"
          onApprove={onApprove}
          onReject={vi.fn()}
        />,
      );
      expect(screen.getByRole('button', { name: '确认执行' })).toBeDisabled();
    });

    it('TM-28: locks date field for habitRecord.soft_delete, habit.checkIn, and habitRecords expectedVersions', () => {
      render(
        <AgentPendingApprovalCard
          pendingRun={makePendingRun({
            runId: 'run-tm-28',
            pendingActions: [
              {
                toolCallId: 'tc-habit-del',
                toolName: 'habitRecord.soft_delete',
                riskTier: 'tier_b',
                label: '撤销打卡',
                summary: '撤销 2026-12-20 打卡',
                args: { habitId: 'h-1', date: '2026-12-20' },
                expectedVersions: [],
                idempotencyKey: 'idem-h-del',
              },
              {
                toolCallId: 'tc-habit-checkin',
                toolName: 'habit.checkIn',
                riskTier: 'tier_b',
                label: '补打卡',
                summary: '补打卡 2026-12-21',
                args: { habitId: 'h-1', date: '2026-12-21' },
                expectedVersions: [],
                idempotencyKey: 'idem-h-ci',
              },
              {
                toolCallId: 'tc-habit-ver',
                toolName: 'custom.habit_patch',
                riskTier: 'tier_b',
                label: '集合锁打卡',
                summary: 'habitRecords 版本保护',
                args: { date: '2026-12-22' },
                expectedVersions: [{ collection: 'habitRecords', entityId: 'hr-1' }],
                idempotencyKey: 'idem-h-ver',
              },
            ],
          })}
          presentation="full"
          onApprove={vi.fn()}
          onReject={vi.fn()}
        />,
      );

      expect(within(screen.getByRole('group', { name: '撤销打卡' })).getByLabelText('日期（不可更改）')).toBeDisabled();
      expect(within(screen.getByRole('group', { name: '补打卡' })).getByLabelText('日期（不可更改）')).toBeDisabled();
      expect(within(screen.getByRole('group', { name: '集合锁打卡' })).getByLabelText('日期（不可更改）')).toBeDisabled();
    });
  });

  it('spins header loader icon while busy and invokes uncontrolled parent callbacks outside state updater', () => {
    const onSelectionChange = vi.fn();
    const onEditsChange = vi.fn();
    const run = makePendingRun({ runId: 'run-spin-1' });
    const { rerender } = render(
      <AgentPendingApprovalCard
        pendingRun={run}
        presentation="full"
        onSelectedToolCallIdsChange={onSelectionChange}
        onEditedValuesChange={onEditsChange}
        onApprove={vi.fn()}
        onReject={vi.fn()}
      />,
    );

    const checkbox = screen.getByRole('checkbox', { name: '新建复习任务' });
    fireEvent.click(checkbox);
    expect(onSelectionChange).toHaveBeenCalledWith('run-spin-1', ['tc-note-2']);

    const titleInput = within(screen.getByRole('group', { name: '新建复习任务' })).getByLabelText('标题');
    fireEvent.change(titleInput, { target: { value: '修订后任务' } });
    expect(onEditsChange).toHaveBeenCalledWith('run-spin-1', {
      'tc-task-1': { title: '修订后任务' },
    });

    rerender(
      <AgentPendingApprovalCard
        pendingRun={run}
        presentation="full"
        busy
        onApprove={vi.fn()}
        onReject={vi.fn()}
      />,
    );
    const card = screen.getByTestId('ai-agent-pending-approval-run-spin-1');
    expect(card).toHaveAttribute('data-card-state', 'running');
    expect(card.querySelector('.ai-card-frame__icon svg')).toHaveClass('lm-ds-icon--spin');
  });
});
