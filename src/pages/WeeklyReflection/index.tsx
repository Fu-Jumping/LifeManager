import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Alert, Button, Select, Space, Spin, Tag, Typography } from 'antd';
import { MailOutlined, ReloadOutlined, SettingOutlined } from '@ant-design/icons';
import dayjs from 'dayjs';
import isoWeek from 'dayjs/plugin/isoWeek';
import { v4 as uuidv4 } from 'uuid';
import { GreenhouseModal } from '../../components/greenhouse-modal';
import { getDB } from '../../services/db';
import { readSettingsSnapshot } from '../../services/settingsSnapshot';
import { aiClientService } from '../../services/aiClient';
import { buildWeeklyReflectionPack } from '../../services/weeklyReflectionPack';
import { getWeekRange } from '../Calendar/utils';
import {
  listActiveReflectionLetters,
  saveReflectionLetter,
  updateReflectionLetterAction,
} from '../../commands/reflectionLetters';
import { saveTask } from '../../commands/tasks';
import { COVERAGE_ROWS } from './coverageRows';
import type { ReflectionLetter, Task } from '../../types';
import type { WeeklyReflectionPack } from '../../types/ai';
import type { AIProviderPreset } from '../../shared/ai/providerTypes';
import ReflectionLetterView from './components/ReflectionLetterView';
import './WeeklyReflectionScene.css';

dayjs.extend(isoWeek);

interface WeeklyReflectionPageProps {
  onOpenSettings?: () => void;
}

const WeeklyReflectionPage: React.FC<WeeklyReflectionPageProps> = ({ onOpenSettings }) => {
  const [loading, setLoading] = useState(true);
  const [configured, setConfigured] = useState(false);
  const [providerConfig, setProviderConfig] = useState<{
    providerPreset: AIProviderPreset;
    baseUrl: string;
    model: string;
  } | null>(null);
  const [letters, setLetters] = useState<ReflectionLetter[]>([]);
  const [selectedWeekStart, setSelectedWeekStart] = useState<string>(
    getWeekRange(dayjs()).start.format('YYYY-MM-DD'),
  );
  const [previewOpen, setPreviewOpen] = useState(false);
  const [previewPack, setPreviewPack] = useState<WeeklyReflectionPack | null>(null);
  const [includeJournalExcerpts, setIncludeJournalExcerpts] = useState(false);
  const [generating, setGenerating] = useState(false);
  const [generateError, setGenerateError] = useState<string | null>(null);
  const [actionModalOpen, setActionModalOpen] = useState(false);
  const [actionDraftTitle, setActionDraftTitle] = useState('');
  const [actionBusy, setActionBusy] = useState(false);

  const currentLetter = useMemo(
    () => letters.find((letter) => letter.weekStart === selectedWeekStart),
    [letters, selectedWeekStart],
  );

  const refreshLetters = useCallback(async (preferredWeekStart?: string) => {
    const activeLetters = await listActiveReflectionLetters();
    setLetters(activeLetters);
    if (preferredWeekStart) {
      setSelectedWeekStart(preferredWeekStart);
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      try {
        const [settings, secretStatus, activeLetters] = await Promise.all([
          readSettingsSnapshot(),
          window.electronAPI?.aiSecretReadStatus?.() ?? null,
          listActiveReflectionLetters(),
        ]);
        if (cancelled) {
          return;
        }
        const aiSettings = settings.ai;
        const hasProvider = Boolean(
          secretStatus?.hasKey
            && aiSettings?.baseUrl?.trim()
            && aiSettings?.model?.trim(),
        );
        setConfigured(hasProvider);
        setProviderConfig(
          hasProvider
            ? {
              providerPreset: aiSettings?.providerPreset ?? 'openai',
              baseUrl: aiSettings!.baseUrl!.trim(),
              model: aiSettings!.model!.trim(),
            }
            : null,
        );
        setLetters(activeLetters);
      } finally {
        if (!cancelled) {
          setLoading(false);
        }
      }
    };
    void load();
    return () => {
      cancelled = true;
    };
  }, []);

  const openGeneratePreview = async () => {
    setGenerateError(null);
    const snapshot = await getDB();
    const { start, end } = getWeekRange(dayjs());
    const pack = buildWeeklyReflectionPack(snapshot, {
      weekStart: start.format('YYYY-MM-DD'),
      weekEnd: end.format('YYYY-MM-DD'),
    });
    setPreviewPack(pack);
    setIncludeJournalExcerpts(false);
    setPreviewOpen(true);
  };

  const handleGenerate = async () => {
    if (!providerConfig || !previewPack || generating) {
      return;
    }
    setGenerating(true);
    setGenerateError(null);
    try {
      const snapshot = await getDB();
      const pack = buildWeeklyReflectionPack(snapshot, {
        weekStart: previewPack.weekStart,
        weekEnd: previewPack.weekEnd,
        includeJournalExcerpts,
      });
      const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone || 'Asia/Shanghai';
      const result = await aiClientService.runReflection({
        providerPreset: providerConfig.providerPreset,
        baseUrl: providerConfig.baseUrl,
        model: providerConfig.model,
        currentDate: dayjs().format('YYYY-MM-DD'),
        timezone,
        weekPack: pack,
      });
      if (!result.ok) {
        setGenerateError(result.message || '反思信生成失败');
        return;
      }
      await saveReflectionLetter({
        weekStart: pack.weekStart,
        weekEnd: pack.weekEnd,
        generatedAt: result.generatedAt,
        providerModel: result.normalizedModel,
        observations: result.letter.observations,
        suggestedAction: result.letter.suggestedAction,
        ...(pack.lastWeek
          ? {
            lastWeekReview: {
              lastLetterId: pack.lastWeek.letterId,
              actionTitle: pack.lastWeek.actionTitle,
              taskStatus: pack.lastWeek.taskStatus,
              comment: result.letter.lastWeekReviewComment,
            },
          }
          : {}),
        encouragement: result.letter.encouragement,
        derivedFrom: pack.derivedFrom,
      });
      setPreviewOpen(false);
      await refreshLetters(pack.weekStart);
    } catch (error) {
      setGenerateError(
        error instanceof Error && error.message.trim()
          ? error.message
          : '反思信请求失败',
      );
    } finally {
      setGenerating(false);
    }
  };

  const openActionModal = () => {
    if (!currentLetter) {
      return;
    }
    setActionDraftTitle(
      currentLetter.suggestedAction.rewrittenTitle ?? currentLetter.suggestedAction.title,
    );
    setActionModalOpen(true);
  };

  const handleRejectAction = async () => {
    if (!currentLetter || actionBusy) {
      return;
    }
    setActionBusy(true);
    try {
      await updateReflectionLetterAction(currentLetter.id, { status: 'rejected' });
      await refreshLetters();
    } finally {
      setActionBusy(false);
    }
  };

  const handleConfirmAction = async () => {
    if (!currentLetter || actionBusy) {
      return;
    }
    const finalTitle = actionDraftTitle.trim();
    if (!finalTitle) {
      return;
    }
    setActionBusy(true);
    try {
      const nowIso = new Date().toISOString();
      const nextMonday = dayjs(currentLetter.weekEnd).add(1, 'day').format('YYYY-MM-DD');
      const originalTitle = currentLetter.suggestedAction.title;
      const newTask: Task = {
        id: uuidv4(),
        title: finalTitle,
        ...(currentLetter.suggestedAction.note
          ? { description: currentLetter.suggestedAction.note }
          : {}),
        status: 'todo',
        dateMode: 'single',
        startDate: nextMonday,
        isDailyPlan: false,
        timeSpent: 0,
        createdAt: nowIso,
        updatedAt: nowIso,
      };
      const saved = await saveTask(newTask, nowIso);
      await updateReflectionLetterAction(
        currentLetter.id,
        finalTitle === originalTitle
          ? { status: 'confirmed', confirmedTaskId: saved.task.id }
          : {
            status: 'rewritten',
            confirmedTaskId: saved.task.id,
            rewrittenTitle: finalTitle,
          },
        nowIso,
      );
      setActionModalOpen(false);
      await refreshLetters();
    } finally {
      setActionBusy(false);
    }
  };

  if (loading) {
    return (
      <div className="weekly-reflection-page-root" data-testid="weekly-reflection-loading">
        <Spin />
      </div>
    );
  }

  if (!configured) {
    return (
      <div className="weekly-reflection-page-root" data-testid="weekly-reflection-not-configured">
        <Alert
          type="warning"
          title="当前设备还没有完成 AI 接入"
          description="生成周反思信需要先配置 AI 服务商、Base URL、模型名称并保存 API Key。反思信与相关数据只会保存在本机，不会进入云同步。"
          showIcon
        />
        {onOpenSettings && (
          <Button
            type="primary"
            icon={<SettingOutlined />}
            onClick={onOpenSettings}
            style={{ marginTop: 12 }}
            data-testid="weekly-reflection-open-settings"
          >
            打开 AI 设置
          </Button>
        )}
      </div>
    );
  }

  return (
    <div className="weekly-reflection-page-root" data-testid="weekly-reflection-page">
      <div className="weekly-reflection-toolbar">
        <Space wrap>
          <Select
            value={selectedWeekStart}
            onChange={setSelectedWeekStart}
            style={{ minWidth: 220 }}
            data-testid="weekly-reflection-week-select"
            options={[
              { value: getWeekRange(dayjs()).start.format('YYYY-MM-DD'), label: '本周' },
              ...letters
                .filter((letter) => letter.weekStart !== getWeekRange(dayjs()).start.format('YYYY-MM-DD'))
                .map((letter) => ({
                  value: letter.weekStart,
                  label: `${letter.weekStart} 至 ${letter.weekEnd}`,
                })),
            ]}
          />
          <Button
            type="primary"
            icon={<MailOutlined />}
            onClick={() => void openGeneratePreview()}
            loading={generating}
            data-testid="weekly-reflection-generate-button"
          >
            {currentLetter ? '重新生成本周反思信' : '生成本周反思信'}
          </Button>
        </Space>
        {generateError && (
          <Alert
            type="error"
            title="反思信生成失败"
            description={generateError}
            showIcon
            style={{ marginTop: 12 }}
            data-testid="weekly-reflection-generate-error"
          />
        )}
      </div>

      {currentLetter ? (
        <ReflectionLetterView letter={currentLetter} onOpenActionModal={openActionModal} />
      ) : (
        <div className="weekly-reflection-empty" data-testid="weekly-reflection-empty">
          <MailOutlined style={{ fontSize: 36, opacity: 0.4 }} />
          <Typography.Text type="secondary">
            这一周还没有反思信。生成一封，AI 会基于你本周的任务、专注、睡眠、饮食与习惯记录，写几句有依据的回顾。
          </Typography.Text>
        </div>
      )}

      <GreenhouseModal
        title="生成反思信前确认"
        open={previewOpen}
        onClose={() => setPreviewOpen(false)}
        kind="form"
        size="standard"
        closeLabel="先不生成"
        data-testid="weekly-reflection-preview-modal"
      >
        <div className="weekly-reflection-preview">
          <Typography.Paragraph>
            将把以下本周数据摘要发送给你配置的 AI 服务（{providerConfig?.model}），
            生成结果只保存在本机，不会进入云同步。
          </Typography.Paragraph>
          <ul className="weekly-reflection-preview-list" data-testid="weekly-reflection-preview-coverage">
            {COVERAGE_ROWS.map((row) => (
              <li key={row.key}>
                {row.label}：记录覆盖 {Math.round((previewPack?.coverage[row.key] ?? 0) * 100)}%
              </li>
            ))}
          </ul>
          <label className="weekly-reflection-preview-check">
            <input
              type="checkbox"
              checked={includeJournalExcerpts}
              onChange={(event) => setIncludeJournalExcerpts(event.target.checked)}
              data-testid="weekly-reflection-journal-excerpt-toggle"
            />
            <span>
              附带每篇日记的前 120 字摘要（默认关闭；关闭时 AI 只知道写了几篇、各多少字）
            </span>
          </label>
          {previewPack?.lastWeek && (
            <Typography.Paragraph type="secondary">
              还会回顾上周行动：「{previewPack.lastWeek.actionTitle}」（任务状态：{previewPack.lastWeek.taskStatus === 'completed' ? '已完成' : previewPack.lastWeek.taskStatus === 'open' ? '进行中/未完成' : '未确认'}）
            </Typography.Paragraph>
          )}
          <div className="weekly-reflection-preview-actions">
            <Button onClick={() => setPreviewOpen(false)}>先不生成</Button>
            <Button
              type="primary"
              icon={<ReloadOutlined />}
              loading={generating}
              onClick={() => void handleGenerate()}
              data-testid="weekly-reflection-confirm-generate"
            >
              确认生成
            </Button>
          </div>
        </div>
      </GreenhouseModal>

      <GreenhouseModal
        title="确认本周行动"
        open={actionModalOpen}
        onClose={() => setActionModalOpen(false)}
        kind="form"
        size="compact"
        closeLabel="取消"
        data-testid="weekly-reflection-action-modal"
      >
        <div className="weekly-reflection-action-form">
          <Typography.Paragraph>
            确认后会以任务形式写入任务管理（计划日期为下周一），只保存行动本身，不携带反思内容。
            你也可以先改写成一个更适合自己的版本。
          </Typography.Paragraph>
          <textarea
            className="weekly-reflection-action-input"
            value={actionDraftTitle}
            onChange={(event) => setActionDraftTitle(event.target.value)}
            rows={2}
            data-testid="weekly-reflection-action-title-input"
          />
          <div className="weekly-reflection-preview-actions">
            <Button
              danger
              onClick={() => void handleRejectAction()}
              disabled={actionBusy}
              data-testid="weekly-reflection-reject-action"
            >
              这周先不做
            </Button>
            <Button
              type="primary"
              loading={actionBusy}
              onClick={() => void handleConfirmAction()}
              data-testid="weekly-reflection-confirm-action"
            >
              写入任务
            </Button>
          </div>
        </div>
      </GreenhouseModal>

      {currentLetter && (
        <div className="weekly-reflection-footnote">
          <Tag color="green">仅保存在本机</Tag>
          <Typography.Text type="secondary" style={{ fontSize: 12 }}>
            数据分级 S1（本地）·来源：{currentLetter.derivedFrom.join('、') || '本周记录'}
          </Typography.Text>
        </div>
      )}
    </div>
  );
};

export default WeeklyReflectionPage;
