import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { App, Empty, Popconfirm, Tooltip, Typography, message as staticMessage } from 'antd';
import dayjs from 'dayjs';
import relativeTime from 'dayjs/plugin/relativeTime';
import 'dayjs/locale/zh-cn';
import { getDB } from '../services/db';
import {
  clearDeletedTasks,
  permanentlyDeleteTask,
  purgeExpiredDeletedTasks,
  restoreDeletedTask,
} from '../commands/tasks';
import type { Task } from '../types';
import { isProjectTask } from '../services/projectRules';
import { normalizeDayStartHour } from '../utils/logicalDate';
import { useLogicalToday } from '../hooks/useLogicalToday';
import TaskInfoModal from './TaskInfoModal';
import ProgressTaskInfoModal from './ProgressTaskInfoModal';
import { PaperModal } from './paper/Paper';
import { DSButton, DSGhostButton, DSTag } from './design-system';
import CustomLoading from './CustomLoading';

dayjs.extend(relativeTime);
dayjs.locale('zh-cn');

const { Text } = Typography;

interface RecycleBinModalProps {
  visible: boolean;
  onCancel: () => void;
  onSuccess: () => void;
  dayStartHour?: number;
}

const sortDeletedTasks = (tasks: Task[]) =>
  tasks
    .filter((task) => task.deletedAt)
    .sort((a, b) => dayjs(b.deletedAt).diff(dayjs(a.deletedAt)));

const RECYCLE_RETENTION_DAYS = 7;
const MS_PER_DAY = 86_400_000;
const MS_PER_HOUR = 3_600_000;

const getTaskTypeLabel = (task: Task): string => {
  if (isProjectTask(task)) return '项目';
  if (task.dateMode === 'recurring') return '重复规则';
  return '普通任务';
};

const getRemainingDaysLabel = (deletedAt?: string, nowMs = Date.now()): string => {
  if (!deletedAt) return `${RECYCLE_RETENTION_DAYS} 天后过期`;
  const deletedAtMs = Date.parse(deletedAt);
  if (!Number.isFinite(deletedAtMs)) return `${RECYCLE_RETENTION_DAYS} 天后过期`;
  const expiresAtMs = deletedAtMs + RECYCLE_RETENTION_DAYS * MS_PER_DAY;
  const diffMs = expiresAtMs - nowMs;
  if (diffMs < 0) return '已过期';
  if (diffMs < MS_PER_DAY) {
    const remainingHours = Math.max(1, Math.ceil(diffMs / MS_PER_HOUR));
    return `剩余 ${remainingHours} 小时`;
  }
  return `剩余 ${Math.ceil(diffMs / MS_PER_DAY)} 天`;
};

const RecycleBinModal: React.FC<RecycleBinModalProps> = ({
  visible,
  onCancel,
  onSuccess,
  dayStartHour,
}) => {
  const { message: appMessage } = App.useApp();
  const [deletedTasks, setDeletedTasks] = useState<Task[]>([]);
  const [initialLoading, setInitialLoading] = useState(false);
  const [loading, setLoading] = useState(false);
  const actingRef = useRef(false);
  const fetchSeqRef = useRef(0);
  const mountedRef = useRef(true);
  const onSuccessRef = useRef(onSuccess);
  onSuccessRef.current = onSuccess;
  const [previewTask, setPreviewTask] = useState<Task | null>(null);
  const [openConfirmKey, setOpenConfirmKey] = useState<string | null>(null);
  const [confirmResetKey, setConfirmResetKey] = useState(0);
  const [settingsDayStartHour, setSettingsDayStartHour] = useState<number>(0);
  const resolvedDayStartHour =
    dayStartHour !== undefined ? normalizeDayStartHour(dayStartHour) : settingsDayStartHour;
  const logicalToday = useLogicalToday(resolvedDayStartHour);

  const notifyMessage = useCallback((type: 'success' | 'error', text: string) => {
    const fn = appMessage?.[type];
    if (typeof fn === 'function') {
      fn(text);
    } else {
      staticMessage[type](text);
    }
  }, [appMessage]);

  const taskCountText = useMemo(() => `共 ${deletedTasks.length} 个任务`, [deletedTasks.length]);

  const fetchDeletedTasks = useCallback(async (options?: { purgeExpired?: boolean }) => {
    const seq = ++fetchSeqRef.current;
    try {
      setInitialLoading(true);
      if (options?.purgeExpired) {
        const purgeResult = await purgeExpiredDeletedTasks(RECYCLE_RETENTION_DAYS);
        if (seq !== fetchSeqRef.current) return;
        if (purgeResult?.changed || (purgeResult?.removedCount ?? 0) > 0) {
          onSuccessRef.current?.();
        }
      }
      const dbData = await getDB();
      if (seq !== fetchSeqRef.current) return;
      setDeletedTasks(sortDeletedTasks(dbData.tasks));
      if (dbData.settings?.schedule?.dayStartHour !== undefined) {
        setSettingsDayStartHour(normalizeDayStartHour(dbData.settings.schedule.dayStartHour));
      }
    } catch {
      if (seq === fetchSeqRef.current) {
        notifyMessage('error', '加载回收站失败');
      }
    } finally {
      if (seq === fetchSeqRef.current) {
        setInitialLoading(false);
      }
    }
  }, [notifyMessage]);

  useEffect(() => {
    if (visible) {
      void fetchDeletedTasks({ purgeExpired: true });
    } else {
      fetchSeqRef.current += 1;
      setInitialLoading(false);
      setPreviewTask(null);
      setOpenConfirmKey(null);
    }
  }, [fetchDeletedTasks, visible]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      fetchSeqRef.current += 1;
    };
  }, []);

  useEffect(() => {
    if (!previewTask) return;
    const latestPreviewTask = deletedTasks.find((task) => task.id === previewTask.id);
    if (!latestPreviewTask) {
      setPreviewTask(null);
      return;
    }
    if (latestPreviewTask !== previewTask) {
      setPreviewTask(latestPreviewTask);
    }
  }, [deletedTasks, previewTask]);

  const handleClose = () => {
    setPreviewTask(null);
    setOpenConfirmKey(null);
    onCancel();
  };

  const handlePreview = (task: Task) => {
    setOpenConfirmKey(null);
    setConfirmResetKey((key) => key + 1);
    setPreviewTask(task);
  };

  const handleRestore = async (task: Task) => {
    if (actingRef.current) return;
    actingRef.current = true;
    try {
      setLoading(true);
      setOpenConfirmKey(null);
      const commandResult = await restoreDeletedTask(task.id);
      fetchSeqRef.current += 1;
      if (mountedRef.current) {
        setInitialLoading(false);
        setDeletedTasks(sortDeletedTasks(commandResult.tasks ?? []));
        setPreviewTask(null);
      }
      if (commandResult.changed) {
        notifyMessage('success', '任务已恢复');
        onSuccessRef.current?.();
      }
    } catch {
      notifyMessage('error', '操作失败');
    } finally {
      actingRef.current = false;
      if (mountedRef.current) {
        setLoading(false);
      }
    }
  };

  const handleDeletePermanently = async (taskId: string) => {
    if (actingRef.current) return;
    actingRef.current = true;
    try {
      setLoading(true);
      setOpenConfirmKey(null);
      const commandResult = await permanentlyDeleteTask(taskId);
      fetchSeqRef.current += 1;
      if (mountedRef.current) {
        setInitialLoading(false);
        setDeletedTasks(sortDeletedTasks(commandResult.tasks ?? []));
        setPreviewTask(null);
      }
      if (commandResult.changed) {
        notifyMessage('success', '任务已彻底删除');
        onSuccessRef.current?.();
      }
    } catch {
      notifyMessage('error', '操作失败');
    } finally {
      actingRef.current = false;
      if (mountedRef.current) {
        setLoading(false);
      }
    }
  };

  const handleClearAll = async () => {
    if (actingRef.current) return;
    actingRef.current = true;
    try {
      setLoading(true);
      setOpenConfirmKey(null);
      const commandResult = await clearDeletedTasks();
      fetchSeqRef.current += 1;
      if (mountedRef.current) {
        setInitialLoading(false);
        setDeletedTasks(sortDeletedTasks(commandResult.tasks ?? []));
        setPreviewTask(null);
      }
      if (commandResult.changed) {
        notifyMessage('success', '回收站已清空');
        onSuccessRef.current?.();
      }
    } catch {
      notifyMessage('error', '操作失败');
    } finally {
      actingRef.current = false;
      if (mountedRef.current) {
        setLoading(false);
      }
    }
  };

  return (
    <>
      <PaperModal
        open={visible}
        title="回收站"
        subtitle="保留最近 7 天删除的任务"
        onClose={handleClose}
        closeDisabled={loading}
        kind="recycle"
        size="standard"
        width={760}
        fixedFooter
        closeLabel="关闭回收站"
        dataTestId="recycle-bin-paper-modal"
        footer={(
          <div className="recycle-bin-paper__footer">
            {deletedTasks.length > 0 ? (
              <Popconfirm
                title="确定清空回收站吗？此操作不可恢复。"
                onConfirm={handleClearAll}
                okText="确认清空"
                cancelText="取消"
                okButtonProps={{ danger: true, loading }}
                open={openConfirmKey === 'clear-all'}
                onOpenChange={(nextOpen) => setOpenConfirmKey((prev) => (nextOpen ? 'clear-all' : (prev === 'clear-all' ? null : prev)))}
                destroyOnHidden
              >
                <DSButton
                  intent="danger"
                  mode="secondary"
                  icon="clear"
                  data-testid="recycle-bin-clear-all"
                  loading={loading}
                  className="recycle-bin-paper__clear"
                >
                  清空回收站
                </DSButton>
              </Popconfirm>
            ) : null}
            <DSButton intent="solid" mode="secondary" data-testid="recycle-bin-close" onClick={handleClose}>关闭</DSButton>
          </div>
        )}
      >
        <div className="recycle-bin-paper">
          <div className="recycle-bin-paper__summary">
            <Text type="secondary">{taskCountText}</Text>
          </div>

          {initialLoading ? (
            <div className="recycle-bin-paper__empty">
              <CustomLoading size={36} decorative showShadow />
              <Text type="secondary">加载回收站...</Text>
            </div>
          ) : deletedTasks.length === 0 ? (
            <div className="recycle-bin-paper__empty">
              <Empty
                description="回收站为空"
                image={Empty.PRESENTED_IMAGE_SIMPLE}
              />
            </div>
          ) : (
            <div className="recycle-bin-paper__cards">
              {deletedTasks.map((item) => (
                <article key={item.id} className="recycle-bin-paper__card">
                  <div className="recycle-bin-paper__card-main">
                    <div className="recycle-bin-paper__card-title" title={item.title}>
                      {item.title}
                    </div>
                    <div className="recycle-bin-paper__deleted-time">
                      删除时间：{dayjs(item.deletedAt).format('YYYY-MM-DD HH:mm:ss')}
                    </div>
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                      <DSTag size="sm" color={isProjectTask(item) ? 'blue' : item.dateMode === 'recurring' ? 'purple' : 'grey'}>
                        {getTaskTypeLabel(item)}
                      </DSTag>
                      <DSTag size="sm" color="grey" className="recycle-bin-paper__relative-time">
                        {dayjs(item.deletedAt).fromNow()}
                      </DSTag>
                      {(() => {
                        const expiryLabel = getRemainingDaysLabel(item.deletedAt ?? undefined);
                        return (
                          <DSTag size="sm" color={expiryLabel === '已过期' ? 'red' : 'yellow'}>
                            {expiryLabel}
                          </DSTag>
                        );
                      })()}
                    </div>
                  </div>

                  <div className="recycle-bin-paper__card-actions">
                    <Tooltip title="查看任务详情">
                      <DSGhostButton
                        size="sm"
                        shape="rounded"
                        iconOnly
                        icon="eye"
                        aria-label="查看任务详情"
                        data-testid={`recycle-bin-preview-${item.id}`}
                        disabled={loading}
                        onClick={() => handlePreview(item)}
                      />
                    </Tooltip>
                    <Tooltip title="恢复任务">
                      <DSGhostButton
                        size="sm"
                        shape="rounded"
                        iconOnly
                        icon="undo"
                        aria-label="恢复任务"
                        data-testid={`recycle-bin-restore-${item.id}`}
                        disabled={loading}
                        onClick={() => void handleRestore(item)}
                      />
                    </Tooltip>
                    {previewTask ? (
                      <Tooltip title="彻底删除任务">
                        <DSGhostButton
                          size="sm"
                          shape="rounded"
                          iconOnly
                          intent="danger"
                          icon="trash"
                          aria-label="彻底删除任务"
                          data-testid={`recycle-bin-delete-${item.id}`}
                          disabled={loading}
                        />
                      </Tooltip>
                    ) : (
                      <Popconfirm
                        key={`${item.id}-${confirmResetKey}`}
                        title="确定彻底删除吗？"
                        onConfirm={() => handleDeletePermanently(item.id)}
                        okText="确认彻底删除"
                        cancelText="取消"
                        okButtonProps={{ danger: true, loading }}
                        open={openConfirmKey === `delete-${item.id}`}
                        onOpenChange={(nextOpen) => setOpenConfirmKey((prev) => (nextOpen ? `delete-${item.id}` : (prev === `delete-${item.id}` ? null : prev)))}
                        destroyOnHidden
                      >
                        <Tooltip title="彻底删除任务">
                          <DSGhostButton
                            size="sm"
                            shape="rounded"
                            iconOnly
                            intent="danger"
                            icon="trash"
                            aria-label="彻底删除任务"
                            data-testid={`recycle-bin-delete-${item.id}`}
                            disabled={loading}
                          />
                        </Tooltip>
                      </Popconfirm>
                    )}
                  </div>
                </article>
              ))}
            </div>
          )}
        </div>
      </PaperModal>

      {previewTask ? (
        isProjectTask(previewTask) ? (
          <ProgressTaskInfoModal
            open
            readonly
            stackLevel={2}
            task={previewTask}
            todayDate={logicalToday}
            dayStartHour={resolvedDayStartHour}
            onClose={() => setPreviewTask(null)}
            onEdit={() => undefined}
            onChanged={() => {
              void fetchDeletedTasks();
              onSuccess();
            }}
          />
        ) : (
          <TaskInfoModal
            open
            readonly
            stackLevel={2}
            task={previewTask}
            todayDate={logicalToday}
            dayStartHour={resolvedDayStartHour}
            onClose={() => setPreviewTask(null)}
            onEdit={() => undefined}
            onChanged={() => {
              void fetchDeletedTasks();
              onSuccess();
            }}
          />
        )
      ) : null}
    </>
  );
};

export default RecycleBinModal;
