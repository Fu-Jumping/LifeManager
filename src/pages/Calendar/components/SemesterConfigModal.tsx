// src/pages/Calendar/components/SemesterConfigModal.tsx
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { App, DatePicker, Form, Popconfirm } from 'antd';
import dayjs from 'dayjs';
import {
  saveSemesterConfig,
  setCurrentSemester,
  softDeleteSemester,
} from '../../../commands/calendar';
import {
  doSemesterDateRangesOverlap,
  findOverlappingSemesterPairs,
  getSemesterDateRange,
} from '../../../shared/courseVisibility';
import { toAppUserFriendlyError } from '../../../shared/userFacingErrors';
import { isValidCalendarDate, resolveLogicalDate } from '../../../utils/logicalDate';
import {
  DEFAULT_SEMESTER_TOTAL_WEEKS,
  getWeekRange,
  normalizeSemesterTotalWeeks,
  sortSemestersNewestFirst,
} from '../utils';
import type { Semester } from '../../../types';
import { PaperModal } from '../../../components/paper';
import CalCompactStepper from './CalCompactStepper';
import {
  DSButton,
  DSCheckbox,
  DSGhostButton,
  DSInput,
  DSTag,
  FigmaIcon,
} from '../../../components/design-system';

const CALENDAR_PAPER_FLOATING_PANEL_CLASS = 'paper-floating calendar-paper-floating-panel';

interface SemesterConfigModalProps {
  visible: boolean;
  onCancel: () => void;
  onSuccess: () => void;
  onSemestersChanged?: () => void;
  currentSemester?: Semester;
  viewedSemester?: Semester;
  semesters?: Semester[];
  startOfWeek?: 0 | 1;
  dayStartHour?: number;
}

const getDefaultSemesterName = (dayStartHour?: number): string => {
  const today = resolveLogicalDate(undefined, dayStartHour);
  const year = today.year();
  const month = today.month();
  if (month >= 7) {
    return `${year}-${year + 1} 第一学期`;
  }
  if (month === 0) {
    return `${year - 1}-${year} 第一学期`;
  }
  return `${year - 1}-${year} 第二学期`;
};

const resolveActiveSemesters = (
  semesters?: Semester[],
  fallbackCurrent?: Semester,
): Semester[] => {
  const source = semesters !== undefined
    ? semesters
    : (fallbackCurrent ? [fallbackCurrent] : []);
  return sortSemestersNewestFirst(source.filter((semester) => !semester.deletedAt));
};

const SemesterConfigModal: React.FC<SemesterConfigModalProps> = ({
  visible,
  onCancel,
  onSuccess,
  onSemestersChanged,
  currentSemester,
  viewedSemester,
  semesters,
  startOfWeek = 1,
  dayStartHour,
}) => {
  const { message } = App.useApp();
  const [form] = Form.useForm();
  const [loading, setLoading] = useState(false);
  const [mutatingId, setMutatingId] = useState<string | null>(null);
  const [localSemesters, setLocalSemesters] = useState<Semester[]>(() =>
    resolveActiveSemesters(semesters, currentSemester),
  );
  const [editingSemesterId, setEditingSemesterId] = useState<string | null>(null);
  const editingSemesterIdRef = useRef<string | null>(null);
  const submittingRef = useRef(false);
  const mutatingRef = useRef(false);
  const prevVisibleRef = useRef(false);

  const activeSemesters = useMemo(
    () => sortSemestersNewestFirst(localSemesters.filter((semester) => !semester.deletedAt)),
    [localSemesters],
  );

  const fillFormForSemester = (target?: Semester) => {
    if (target) {
      editingSemesterIdRef.current = target.id;
      setEditingSemesterId(target.id);
      form.setFieldsValue({
        name: target.name,
        startDate: isValidCalendarDate(target.startDate) ? dayjs(target.startDate) : undefined,
        totalWeeks: normalizeSemesterTotalWeeks(target.totalWeeks),
        isCurrent: Boolean(target.isCurrent),
      });
      return;
    }

    editingSemesterIdRef.current = null;
    setEditingSemesterId(null);
    form.resetFields();
    form.setFieldsValue({
      name: getDefaultSemesterName(dayStartHour),
      startDate: getWeekRange(resolveLogicalDate(undefined, dayStartHour), startOfWeek).start,
      totalWeeks: DEFAULT_SEMESTER_TOTAL_WEEKS,
      isCurrent: true,
    });
  };

  const fillFormForSemesterRef = useRef(fillFormForSemester);
  fillFormForSemesterRef.current = fillFormForSemester;

  useEffect(() => {
    const nextActive = resolveActiveSemesters(semesters, currentSemester);
    setLocalSemesters(nextActive);

    const becameVisible = visible && !prevVisibleRef.current;
    prevVisibleRef.current = visible;
    if (!visible) {
      return;
    }

    if (becameVisible) {
      submittingRef.current = false;
      mutatingRef.current = false;
      setLoading(false);
      setMutatingId(null);

      const initialTarget = (viewedSemester && nextActive.find((item) => item.id === viewedSemester.id))
        ?? (currentSemester && nextActive.find((item) => item.id === currentSemester.id))
        ?? nextActive.find((item) => item.isCurrent)
        ?? nextActive[0];
      fillFormForSemesterRef.current(initialTarget);
    } else if (
      editingSemesterIdRef.current
      && !nextActive.some((item) => item.id === editingSemesterIdRef.current)
    ) {
      const nextSelected = nextActive.find((item) => item.isCurrent) ?? nextActive[0];
      fillFormForSemesterRef.current(nextSelected);
    }
  }, [visible, semesters, currentSemester, viewedSemester, startOfWeek, dayStartHour]);

  const handleStartCreateNew = () => {
    if (loading || mutatingId) return;
    let suggestedStart = getWeekRange(resolveLogicalDate(undefined, dayStartHour), startOfWeek).start;
    if (activeSemesters.length > 0) {
      const latest = activeSemesters[0];
      const latestRange = getSemesterDateRange(
        latest.startDate,
        normalizeSemesterTotalWeeks(latest.totalWeeks),
        startOfWeek,
      );
      if (latestRange && isValidCalendarDate(latestRange.endDate)) {
        suggestedStart = getWeekRange(dayjs(latestRange.endDate).add(1, 'day'), startOfWeek).start;
      }
    }

    editingSemesterIdRef.current = null;
    setEditingSemesterId(null);
    form.resetFields();
    form.setFieldsValue({
      name: '',
      startDate: suggestedStart,
      totalWeeks: DEFAULT_SEMESTER_TOTAL_WEEKS,
      isCurrent: activeSemesters.length === 0,
    });
  };

  const handleSelectSemester = (semester: Semester) => {
    if (loading || mutatingId) return;
    fillFormForSemester(semester);
  };

  const handleSetCurrent = async (semester: Semester) => {
    if (submittingRef.current || mutatingRef.current || loading || mutatingId || semester.isCurrent) return;
    mutatingRef.current = true;
    setMutatingId(semester.id);
    try {
      const result = typeof setCurrentSemester === 'function'
        ? await setCurrentSemester(semester.id)
        : await saveSemesterConfig({
            id: semester.id,
            name: semester.name,
            startDate: semester.startDate,
            totalWeeks: normalizeSemesterTotalWeeks(semester.totalWeeks),
            isCurrent: true,
            startOfWeek,
          });
      const updatedList = Array.isArray(result?.semesters) && result.semesters.length > 0
        ? sortSemestersNewestFirst(result.semesters.filter((item) => !item.deletedAt))
        : activeSemesters.map((item) => ({ ...item, isCurrent: item.id === semester.id }));
      setLocalSemesters(updatedList);
      if (editingSemesterId === semester.id) {
        form.setFieldValue('isCurrent', true);
      } else if (editingSemesterId) {
        form.setFieldValue('isCurrent', false);
      }
      message.success(`已将「${semester.name}」设为当前学期`);
      onSemestersChanged?.();
    } catch (error) {
      console.error(error);
      message.error(toAppUserFriendlyError(error, '切换当前学期失败'));
    } finally {
      mutatingRef.current = false;
      setMutatingId(null);
    }
  };

  const handleDeleteSemester = async (semester: Semester) => {
    if (submittingRef.current || mutatingRef.current || loading || mutatingId) return;
    mutatingRef.current = true;
    setMutatingId(semester.id);
    try {
      const result = await softDeleteSemester(semester.id);
      const nextList = Array.isArray(result?.semesters)
        ? sortSemestersNewestFirst(result.semesters.filter((item) => !item.deletedAt))
        : activeSemesters.filter((item) => item.id !== semester.id);
      setLocalSemesters(nextList);

      if (editingSemesterId === semester.id) {
        const nextSelected = nextList.find((item) => item.isCurrent) ?? nextList[0];
        fillFormForSemester(nextSelected);
      } else if (editingSemesterId) {
        const updatedEditing = nextList.find((item) => item.id === editingSemesterId);
        if (updatedEditing) {
          form.setFieldValue('isCurrent', Boolean(updatedEditing.isCurrent));
        }
      }
      message.success(`已删除学期「${semester.name}」`);
      onSemestersChanged?.();
    } catch (error) {
      console.error(error);
      message.error(toAppUserFriendlyError(error, '删除学期失败'));
    } finally {
      mutatingRef.current = false;
      setMutatingId(null);
    }
  };

  const handleOk = async () => {
    if (!visible || submittingRef.current || mutatingRef.current || mutatingId) return;
    submittingRef.current = true;
    setLoading(true);
    let succeeded = false;
    try {
      const values = await form.validateFields();
      const parsedStartDate = dayjs(values.startDate);
      if (!parsedStartDate.isValid()) {
        message.error('请选择有效的开始日期');
        return;
      }
      if (!Number.isInteger(values.totalWeeks) || values.totalWeeks < 1 || values.totalWeeks > 52) {
        message.error('总周数必须为 1–52 的整数');
        return;
      }

      const startDateStr = parsedStartDate.format('YYYY-MM-DD');
      const conflict = activeSemesters.find(
        (semester) =>
          semester.id !== editingSemesterId
          && doSemesterDateRangesOverlap(
            { startDate: startDateStr, totalWeeks: values.totalWeeks },
            semester,
            startOfWeek,
          ),
      );
      if (conflict) {
        const range = getSemesterDateRange(conflict.startDate, conflict.totalWeeks, startOfWeek);
        message.error(
          `学期时间范围与「${conflict.name}」${range ? `（${range.startDate} 至 ${range.endDate}）` : ''}重叠，请调整开始日期或总周数`,
        );
        return;
      }

      await saveSemesterConfig({
        id: editingSemesterId ?? undefined,
        name: values.name.trim(),
        startDate: startDateStr,
        totalWeeks: values.totalWeeks,
        isCurrent: values.isCurrent ?? true,
        startOfWeek,
      });

      succeeded = true;
      message.success('学期配置已保存');
      onSuccess();
    } catch (error) {
      if ((error as { errorFields?: unknown[] } | null)?.errorFields) {
        return;
      }
      console.error(error);
      message.error(toAppUserFriendlyError(error, '保存失败'));
    } finally {
      if (!succeeded) {
        submittingRef.current = false;
        setLoading(false);
      }
    }
  };

  const datePickerClassNames = { popup: { root: CALENDAR_PAPER_FLOATING_PANEL_CLASS } };
  const isBusy = loading || Boolean(mutatingId);
  const defaultSemesterName = getDefaultSemesterName(dayStartHour);
  const editingSemester = editingSemesterId
    ? activeSemesters.find((item) => item.id === editingSemesterId)
    : undefined;

  return (
    <>
      {!visible ? <Form form={form} component={false} /> : null}
      <PaperModal
        className="calendar-paper-modal"
        title="学期配置"
        open={visible}
        subtitle={activeSemesters.length > 0 ? `已配置 ${activeSemesters.length} 个学期，按周次自动匹配对应学期` : '设置周历学期范围'}
        onClose={onCancel}
        closeDisabled={isBusy}
        kind="form"
        size="compact"
        width={600}
        fixedFooter
        closeLabel="关闭学期配置"
        dataTestId="semester-config-paper-modal"
        footer={[
          <DSButton key="cancel" mode="outlined" onClick={onCancel} disabled={isBusy}>
            取消
          </DSButton>,
          <DSButton key="save" loading={loading} disabled={isBusy} onClick={handleOk}>
            {editingSemesterId ? '保存' : '保存新学期'}
          </DSButton>,
        ]}
      >
        <div className="paper-form-stack">
          {activeSemesters.length > 0 ? (
            <section className="paper-section-card" aria-label="学期列表">
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 8,
                  marginBottom: 10,
                }}
              >
                <span style={{ fontSize: 13, fontWeight: 600, color: 'var(--lm-paper-text)' }}>
                  已配置学期
                </span>
                <DSGhostButton
                  size="sm"
                  icon={<FigmaIcon name="plus" size={13} />}
                  data-testid="semester-create-new-btn"
                  disabled={isBusy}
                  onClick={handleStartCreateNew}
                >
                  新建学期
                </DSGhostButton>
              </div>
              {(() => {
                const overlapPairs = findOverlappingSemesterPairs(activeSemesters, startOfWeek);
                if (overlapPairs.length === 0) return null;
                return (
                  <div
                    role="alert"
                    data-testid="semester-overlap-warning"
                    style={{
                      marginBottom: 8,
                      padding: '6px 10px',
                      borderRadius: 6,
                      fontSize: 12,
                      color: 'var(--lm-ds-warning-base, #d48806)',
                      background: 'var(--lm-ds-warning-bg, rgba(250, 173, 20, 0.12))',
                      border: '1px solid var(--lm-ds-warning-border, rgba(250, 173, 20, 0.35))',
                    }}
                  >
                    当前每周起始日下有学期区间重叠（{overlapPairs.map(([a, b]) => `「${a.name}」与「${b.name}」`).join('、')}），请核对并调整起止日期。
                  </div>
                );
              })()}
              <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                {activeSemesters.map((semester) => {
                  const normalizedTotalWeeks = normalizeSemesterTotalWeeks(semester.totalWeeks);
                  const range = getSemesterDateRange(semester.startDate, normalizedTotalWeeks, startOfWeek);
                  const isSelected = editingSemesterId === semester.id;
                  const isRowMutating = mutatingId === semester.id;
                  const hasOverlap = activeSemesters.some(
                    (other) => other.id !== semester.id && doSemesterDateRangesOverlap(semester, other, startOfWeek),
                  );
                  return (
                    <div
                      key={semester.id}
                      data-testid={`semester-row-${semester.id}`}
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        gap: 8,
                        padding: '8px 10px',
                        borderRadius: 8,
                        border: isSelected
                          ? '1px solid var(--lm-paper-accent)'
                          : '1px solid var(--lm-paper-line)',
                        background: isSelected
                          ? 'var(--lm-paper-accent-soft)'
                          : 'var(--lm-paper-surface)',
                      }}
                    >
                      <button
                        type="button"
                        data-testid={`semester-select-${semester.id}`}
                        disabled={isBusy}
                        onClick={() => handleSelectSemester(semester)}
                        style={{
                          flex: '1 1 auto',
                          minWidth: 0,
                          display: 'flex',
                          flexDirection: 'column',
                          alignItems: 'flex-start',
                          gap: 2,
                          padding: '2px 4px',
                          border: '1px solid transparent',
                          borderRadius: 6,
                          background: 'transparent',
                          textAlign: 'left',
                          cursor: 'pointer',
                        }}
                      >
                        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, maxWidth: '100%' }}>
                          <span
                            style={{
                              fontSize: 13,
                              fontWeight: 600,
                              color: 'var(--lm-paper-text)',
                              overflow: 'hidden',
                              textOverflow: 'ellipsis',
                              whiteSpace: 'nowrap',
                            }}
                          >
                            {semester.name}
                          </span>
                          {semester.isCurrent ? <DSTag color="themed" size="sm">当前</DSTag> : null}
                          {hasOverlap ? <DSTag color="yellow" size="sm">区间重叠</DSTag> : null}
                        </span>
                        <span style={{ fontSize: 11.5, color: 'var(--lm-paper-text-secondary)' }}>
                          {range ? `${range.startDate} ~ ${range.endDate}` : semester.startDate} · {normalizedTotalWeeks} 周
                        </span>
                      </button>

                      <div style={{ display: 'inline-flex', alignItems: 'center', gap: 4, flexShrink: 0 }}>
                        {!semester.isCurrent ? (
                          <DSGhostButton
                            size="sm"
                            icon={<FigmaIcon name="check" size={12} />}
                            data-testid={`semester-set-current-${semester.id}`}
                            loading={isRowMutating}
                            disabled={isBusy}
                            onClick={() => void handleSetCurrent(semester)}
                          >
                            设为当前
                          </DSGhostButton>
                        ) : null}
                        <Popconfirm
                          title={`确定删除「${semester.name}」吗？`}
                          description="删除后该学期关联课程也将随之隐藏，可在删除前调整。"
                          okText="删除"
                          cancelText="取消"
                          okButtonProps={{ danger: true, loading: isRowMutating }}
                          classNames={{ root: CALENDAR_PAPER_FLOATING_PANEL_CLASS }}
                          onConfirm={() => void handleDeleteSemester(semester)}
                        >
                          <DSGhostButton
                            size="sm"
                            iconOnly
                            intent="danger"
                            icon={<FigmaIcon name="trash" size={13} />}
                            aria-label={`删除学期 ${semester.name}`}
                            data-testid={`semester-delete-${semester.id}`}
                            disabled={isBusy}
                          />
                        </Popconfirm>
                      </div>
                    </div>
                  );
                })}
              </div>
            </section>
          ) : null}

          <Form form={form} layout="vertical" disabled={isBusy} className="paper-form-stack semester-config-paper-form">
            <section className="paper-section-card">
              {activeSemesters.length > 0 ? (
                <div style={{ fontSize: 13, fontWeight: 600, color: 'var(--lm-paper-text)', marginBottom: 10 }}>
                  {editingSemester ? `编辑学期：${editingSemester.name}` : '新建学期'}
                </div>
              ) : null}
              <Form.Item
                name="name"
                label="学期名称"
                rules={[{ required: true, whitespace: true, message: '请输入学期名称' }]}
              >
                <DSInput placeholder={`例如：${defaultSemesterName}`} />
              </Form.Item>
              <Form.Item
                name="startDate"
                label="开始日期（该周按第 1 周计算）"
                rules={[
                  { required: true, message: '请选择开始日期' },
                  {
                    validator(_, value) {
                      if (value && !dayjs(value).isValid()) {
                        return Promise.reject(new Error('请选择有效日期'));
                      }
                      return Promise.resolve();
                    },
                  },
                ]}
              >
                <DatePicker
                  style={{ width: '100%' }}
                  placeholder="请选择开始日期"
                  classNames={datePickerClassNames}
                />
              </Form.Item>
              <Form.Item
                name="totalWeeks"
                label="总周数"
                rules={[
                  { required: true, message: '请输入总周数' },
                  {
                    validator(_, value) {
                      if (value !== undefined && value !== null && (!Number.isInteger(value) || value < 1 || value > 52)) {
                        return Promise.reject(new Error('总周数必须为 1–52 的整数'));
                      }
                      return Promise.resolve();
                    },
                  },
                ]}
              >
                <CalCompactStepper
                  min={1}
                  max={52}
                  clampOnBlur={false}
                  placeholder="1–52"
                  ariaLabel="总周数"
                  decrementAriaLabel="减少总周数"
                  incrementAriaLabel="增加总周数"
                  className="semester-total-weeks-stepper"
                  dataTestId="semester-total-weeks-stepper"
                />
              </Form.Item>
              {activeSemesters.length > 0 ? (
                <Form.Item name="isCurrent" valuePropName="checked" style={{ marginBottom: 0 }}>
                  <DSCheckbox>设为默认当前学期</DSCheckbox>
                </Form.Item>
              ) : null}
            </section>
          </Form>
        </div>
      </PaperModal>
    </>
  );
};

export default SemesterConfigModal;
