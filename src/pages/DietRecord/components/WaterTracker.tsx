import React, { useCallback, useEffect, useState } from 'react';
import {
  Button,
  Card,
  Col,
  InputNumber,
  Progress,
  Row,
  Slider,
  Space,
  Tooltip,
  Typography,
  message,
  theme,
} from 'antd';
import { DeleteOutlined, SettingOutlined } from '@ant-design/icons';
import dayjs from 'dayjs';
import {
  addWaterIntake,
  setWaterGoal,
  softDeleteWaterIntake,
} from '../../../commands/wellness';
import { normalizeDailyWaterRecord } from '../../../commands/waterModel';
import { updateUserSettings } from '../../../commands/settings';
import { DB_UPDATED_EVENT, getDB } from '../../../services/db';
import type { DailyWater } from '../../../types';
import { isActiveSyncEntity } from '../../../utils/syncFilters';
import { PaperModal } from '../../../components/paper';
import { useTransientScrollbar } from '../../../hooks/useTransientScrollbar';

const { Text } = Typography;

const CupIcon: React.FC = () => (
  <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M5 8h11v6a4 4 0 0 1-4 4H9a4 4 0 0 1-4-4V8Z" />
    <path d="M16 9h1.5a2.5 2.5 0 0 1 0 5H16" />
    <path d="M7 5.5 8 3M11 5.5 12 3" />
  </svg>
);

const BottleIcon: React.FC = () => (
  <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M10 3h4v3l1.4 2.2A4 4 0 0 1 16 10.5V19a2 2 0 0 1-2 2h-4a2 2 0 0 1-2-2v-8.5a4 4 0 0 1 .6-2.3L10 6V3Z" />
    <path d="M9 13h6" />
  </svg>
);

const DropletIcon: React.FC = () => (
  <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M12 3.5c3 3.6 5.5 6.6 5.5 9.5a5.5 5.5 0 0 1-11 0c0-2.9 2.5-5.9 5.5-9.5Z" />
  </svg>
);

interface WaterTrackerProps {
  date: string;
}

const waterRecordCacheByDate = new Map<string, DailyWater>();

const buildEmptyWaterRecord = (date: string, goal: number): DailyWater => normalizeDailyWaterRecord(
  {
    date,
    goal,
    intakes: [],
  },
  goal,
);

const WaterTracker: React.FC<WaterTrackerProps> = ({ date }) => {
  const [waterRecord, setWaterRecord] = useState<DailyWater>(() => (
    waterRecordCacheByDate.get(date) ?? buildEmptyWaterRecord(date, 2000)
  ));
  const [isHydrated, setIsHydrated] = useState(() => waterRecordCacheByDate.has(date));
  const [isGoalModalVisible, setIsGoalModalVisible] = useState(false);
  const [targetGoal, setTargetGoal] = useState(2000);
  const { token } = theme.useToken();
  const intakeScrollbar = useTransientScrollbar();

  const fetchWater = useCallback(async () => {
    try {
      const db = await getDB();
      const settingGoal = db.settings?.diet?.dailyWaterGoal || 2000;
      const recordInDb = db.waterRecords.find(
        (record) => record.date === date && isActiveSyncEntity(record),
      );

      const nextRecord = recordInDb
        ? normalizeDailyWaterRecord(recordInDb, settingGoal)
        : buildEmptyWaterRecord(date, settingGoal);
      waterRecordCacheByDate.set(date, nextRecord);
      setWaterRecord(nextRecord);
      setIsHydrated(true);
    } catch (error) {
      console.error('Failed to fetch water record:', error);
      setIsHydrated(true);
    }
  }, [date]);

  useEffect(() => {
    const cachedRecord = waterRecordCacheByDate.get(date);
    if (cachedRecord) {
      setWaterRecord(cachedRecord);
      setIsHydrated(true);
    } else {
      setWaterRecord(buildEmptyWaterRecord(date, 2000));
      setIsHydrated(false);
    }

    void fetchWater();

    const handleDbUpdate = (event: Event) => {
      const detail = (event as CustomEvent).detail;
      if (detail.key === 'waterRecords') {
        void fetchWater();
      }
    };

    window.addEventListener(DB_UPDATED_EVENT, handleDbUpdate);
    return () => window.removeEventListener(DB_UPDATED_EVENT, handleDbUpdate);
  }, [date, fetchWater]);

  const addWater = async (amount: number) => {
    try {
      const db = await getDB();
      const defaultGoal = waterRecord.goal || db.settings?.diet?.dailyWaterGoal || 2000;
      const { record } = await addWaterIntake(
        {
          date,
          amount,
          time: dayjs().format('HH:mm'),
        },
        {
          defaultGoal,
        },
      );

      waterRecordCacheByDate.set(date, record);
      setWaterRecord(record);
      setIsHydrated(true);
      message.success(`已记录 +${amount}ml`);

      if (waterRecord.amount < waterRecord.goal && record.amount >= record.goal) {
        message.success('恭喜，今天的饮水目标达成了。');
      }
    } catch (error) {
      console.error(error);
      message.error('记录失败');
    }
  };

  const saveGoal = async () => {
    try {
      const db = await getDB();

      await updateUserSettings({
        diet: {
          dailyWaterGoal: targetGoal,
        },
      });

      const recordInDb = db.waterRecords.find(
        (record) => record.date === date && isActiveSyncEntity(record),
      );
      if (recordInDb) {
        const { record } = await setWaterGoal(
          {
            date,
            goal: targetGoal,
          },
          {
            defaultGoal: targetGoal,
          },
        );
        waterRecordCacheByDate.set(date, record);
        setWaterRecord(record);
      } else {
        setWaterRecord((previous) => {
          const nextRecord = normalizeDailyWaterRecord(
            {
              ...previous,
              goal: targetGoal,
              goalUpdatedAt: new Date().toISOString(),
            },
            targetGoal,
          );
          waterRecordCacheByDate.set(date, nextRecord);
          return nextRecord;
        });
      }

      setIsGoalModalVisible(false);
      message.success('目标已更新');
      void fetchWater();
    } catch (error) {
      console.error(error);
      message.error('更新失败');
    }
  };

  const handleDeleteIntake = async (intakeId: string) => {
    try {
      const { changed, record } = await softDeleteWaterIntake({
        date,
        intakeId,
      });

      if (!changed) {
        message.warning('这条饮水记录已不存在');
        return;
      }

      waterRecordCacheByDate.set(date, record);
      setWaterRecord(record);
      setIsHydrated(true);
      message.success('已撤销这次饮水记录');
    } catch (error) {
      console.error(error);
      message.error('删除失败');
    }
  };

  const rawPercent = Math.round((waterRecord.amount / (waterRecord.goal || 2000)) * 100);
  const visualPercent = Math.min(100, Math.max(0, rawPercent));
  const displayPercentText = `${Math.max(0, rawPercent)}%`;
  const isOverGoal = rawPercent > 100;

  const activeIntakes = [...(waterRecord.intakes || [])]
    .filter((intake) => !intake.deletedAt)
    .sort(
      (left, right) =>
        right.createdAt.localeCompare(left.createdAt)
        || right.intakeId.localeCompare(left.intakeId),
    );
  const shouldShowEmptyWaterProp = !isHydrated || activeIntakes.length === 0;

  return (
    <>
      <Card
        variant="borderless"
        className={`water-tracker-card health-diet-water-card${isOverGoal ? ' water-tracker-card--over-goal' : ''}`}
        data-water-hydrated={isHydrated ? 'true' : 'false'}
        data-water-percent-raw={rawPercent}
        styles={{ body: { padding: '16px 18px' } }}
      >
        <div className="water-tracker-card__content">
          <div className="water-tracker-card__header">
            <div className="water-tracker-card__ring" data-over-goal={isOverGoal ? 'true' : 'false'}>
              <Progress
                type="circle"
                percent={visualPercent}
                size={64}
                strokeColor="var(--lm-paper-accent)"
                railColor="var(--lm-paper-line)"
                format={() => (
                  <span
                    style={{
                      color: token.colorText,
                      fontSize: 12,
                      fontWeight: 600,
                    }}
                  >
                    {displayPercentText}
                  </span>
                )}
              />
            </div>
            <div className="water-tracker-card__summary">
              <div className="water-tracker-card__title-row">
                <Text strong className="water-tracker-card__title">
                  饮水追踪
                </Text>
                <Tooltip title="设置每日目标">
                  <Button
                    data-testid="water-goal-settings"
                    type="text"
                    size="small"
                    icon={<SettingOutlined aria-hidden="true" />}
                    onClick={() => {
                      setTargetGoal(waterRecord.goal || 2000);
                      setIsGoalModalVisible(true);
                    }}
                    className="water-tracker-card__goal-button"
                  />
                </Tooltip>
              </div>
              <div className="water-tracker-card__amount">
                {waterRecord.amount || 0} / {waterRecord.goal || 2000} ml
              </div>
            </div>
          </div>

          <div className="water-tracker-card__quick-actions">
            <Tooltip title="喝了一杯水 (200ml)">
              <Button
                aria-label="add-water-200"
                type="primary"
                className="water-tracker-card__quick-button water-tracker-card__quick-button--cup"
                icon={<CupIcon />}
                onClick={() => void addWater(200)}
              >
                200 ml
              </Button>
            </Tooltip>
            <Tooltip title="喝了一瓶水 (500ml)">
              <Button
                aria-label="add-water-500"
                className="water-tracker-card__quick-button water-tracker-card__quick-button--bottle"
                icon={<BottleIcon />}
                onClick={() => void addWater(500)}
              >
                500 ml
              </Button>
            </Tooltip>
          </div>

          <div className="water-tracker-card__records">
            {shouldShowEmptyWaterProp ? (
              <div className="water-tracker-card__empty-prop" aria-hidden="true">
                <DropletIcon />
              </div>
            ) : null}
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                marginBottom: activeIntakes.length > 0 ? 10 : 0,
              }}
            >
              <Text
                style={{
                  fontSize: 12,
                  color: token.colorTextSecondary,
                }}
              >
                今日饮水记录
              </Text>
              {activeIntakes.length > 0 ? (
                <Text
                  style={{
                    fontSize: 12,
                    color: token.colorTextSecondary,
                  }}
                >
                  共 {activeIntakes.length} 次
                </Text>
              ) : null}
            </div>

            <div
              data-testid="water-intake-scroll"
              data-record-count={activeIntakes.length}
              className={`water-tracker-card__intake-scroll ${intakeScrollbar.scrollbarClassName}`}
              onScroll={intakeScrollbar.handleScroll}
            >
              {!isHydrated ? (
                <Text
                  className="water-tracker-card__empty-message"
                  style={{
                    display: 'block',
                    fontSize: 12,
                    color: token.colorTextSecondary,
                  }}
                >
                  正在同步饮水记录...
                </Text>
              ) : activeIntakes.length > 0 ? (
                <div className="water-tracker-card__intake-list">
                  {activeIntakes.map((intake) => (
                    <div
                      key={intake.intakeId}
                      className="water-tracker-card__intake-item"
                    >
                      <Space size={10}>
                        <Text
                          style={{
                            minWidth: 44,
                            fontSize: 12,
                            color: token.colorTextSecondary,
                          }}
                        >
                          {intake.time}
                        </Text>
                        <Text strong style={{ color: token.colorText }}>
                          {intake.amount} ml
                        </Text>
                      </Space>
                      <Button
                        data-testid={`water-intake-delete-${intake.intakeId}`}
                        type="text"
                        danger
                        size="small"
                        icon={<DeleteOutlined />}
                        onClick={() => void handleDeleteIntake(intake.intakeId)}
                      />
                    </div>
                  ))}
                </div>
              ) : (
                <Text
                  className="water-tracker-card__empty-message"
                  style={{
                    display: 'block',
                    fontSize: 12,
                    color: token.colorTextSecondary,
                  }}
                >
                  今天还没有记录饮水，先喝第一口吧。
                </Text>
              )}
            </div>
          </div>
        </div>
      </Card>

      <PaperModal
        className="water-goal-paper-modal"
        title="设置每日饮水目标"
        open={isGoalModalVisible}
        subtitle={`${date} · 当前目标 ${waterRecord.goal || 2000} ml`}
        onClose={() => setIsGoalModalVisible(false)}
        kind="form"
        size="compact"
        width={560}
        fixedFooter
        closeLabel="关闭饮水目标设置"
        dataTestId="water-goal-paper-modal"
        footer={[
          <Button key="cancel" onClick={() => setIsGoalModalVisible(false)}>
            取消
          </Button>,
          <Button key="save" type="primary" onClick={() => void saveGoal()}>
            保存
          </Button>,
        ]}
      >
        <div className="greenhouse-modal-form-stack">
          <section className="greenhouse-modal-section-card">
          <Row gutter={16} align="middle">
            <Col span={16}>
              <Slider
                min={500}
                max={5000}
                step={100}
                value={targetGoal}
                onChange={(value) => setTargetGoal(value)}
                marks={{ 1000: '1L', 2000: '2L', 3000: '3L', 4000: '4L' }}
              />
            </Col>
            <Col span={8}>
              <Space.Compact style={{ width: '100%' }}>
                <InputNumber
                  min={500}
                  max={5000}
                  step={100}
                  value={targetGoal}
                  onChange={(value) => {
                    if (typeof value === 'number') {
                      setTargetGoal(value);
                    }
                  }}
                  style={{ width: '100%' }}
                />
                <Button disabled style={{ pointerEvents: 'none' }}>
                  ml
                </Button>
              </Space.Compact>
            </Col>
          </Row>
          </section>
          <section className="greenhouse-modal-section-card">
          <div style={{ color: token.colorTextSecondary, fontSize: 13 }}>
            <p>建议成年人的每日饮水量在 2000ml 到 2500ml 之间。</p>
          </div>
          </section>
        </div>
      </PaperModal>
    </>
  );
};

export default WaterTracker;
