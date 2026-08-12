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
  figmaGreenhouseAssetGroups,
  figmaGreenhouseAssets,
} from '../../../assets/figma-greenhouse/figmaAssetManifest';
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
import { GeneratedUiAsset } from '../../../components/generated-ui-assets/GeneratedUiAsset';
import { GreenhouseModal } from '../../../components/greenhouse-modal';
import { useTransientScrollbar } from '../../../hooks/useTransientScrollbar';

const { Text } = Typography;
const healthAssets = figmaGreenhouseAssets.health;
const dietAssets = figmaGreenhouseAssetGroups.health.diet;

const getHealthAssetUrl = (assetName: keyof typeof healthAssets): string => healthAssets[assetName];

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

  const bgStyle = {
    background:
      'var(--generated-health-paper-texture, none), linear-gradient(180deg, rgba(255,255,255,0.56), rgba(255,255,255,0.18)), rgba(253, 252, 247, 0.72)',
    backgroundRepeat: 'repeat, no-repeat, no-repeat',
    backgroundSize: 'var(--generated-health-paper-texture-size), 100% 100%, 100% 100%',
    backgroundPosition: '52% 30%, center, center',
    borderRadius: 16,
    boxShadow: '0 16px 30px rgba(65, 95, 52, 0.12), inset 0 1px 0 rgba(255,255,255,0.86)',
    border: '1px solid rgba(217, 223, 200, 0.92)',
    backdropFilter: 'blur(4px) saturate(138%)',
  } as const;

  return (
    <>
      <Card
        variant="borderless"
        className={`water-tracker-card${isOverGoal ? ' water-tracker-card--over-goal' : ''}`}
        data-water-hydrated={isHydrated ? 'true' : 'false'}
        data-water-percent-raw={rawPercent}
        style={bgStyle}
        styles={{ body: { padding: '16px 24px' } }}
      >
        <div className="water-tracker-card__content">
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: 16 }}>
            <div className="water-tracker-card__ring" data-over-goal={isOverGoal ? 'true' : 'false'}>
              <Progress
                type="circle"
                percent={visualPercent}
                size={72}
                strokeColor="#4c8fef"
                railColor="rgba(228, 231, 216, 0.9)"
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
            <div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <Text strong style={{ fontSize: 16, color: token.colorText }}>
                  饮水追踪
                </Text>
                <Tooltip title="设置每日目标">
                  <Button
                    data-testid="water-goal-settings"
                    type="text"
                    size="small"
                    icon={<SettingOutlined />}
                    onClick={() => {
                      setTargetGoal(waterRecord.goal || 2000);
                      setIsGoalModalVisible(true);
                    }}
                    style={{ color: token.colorTextSecondary }}
                  />
                </Tooltip>
              </div>
              <div style={{ fontSize: 13, color: token.colorTextSecondary }}>
                {waterRecord.amount || 0} / {waterRecord.goal || 2000} ml
              </div>
            </div>
          </div>

          <Space>
            <Tooltip title="喝了一杯水 (200ml)">
              <Button
                aria-label="add-water-200"
                type="primary"
                shape="circle"
                className="water-tracker-card__quick-button water-tracker-card__quick-button--cup"
                icon={(
                  <img
                    src={getHealthAssetUrl(dietAssets.water.cupIcon)}
                    alt=""
                    data-asset-name={dietAssets.water.cupIcon}
                    style={{ width: 18, height: 18 }}
                  />
                )}
                onClick={() => void addWater(200)}
              />
            </Tooltip>
            <Tooltip title="喝了一瓶水 (500ml)">
              <Button
                aria-label="add-water-500"
                type="primary"
                shape="circle"
                className="water-tracker-card__quick-button water-tracker-card__quick-button--bottle"
                icon={(
                  <img
                    src={getHealthAssetUrl(dietAssets.water.bottleIcon)}
                    alt=""
                    data-asset-name={dietAssets.water.bottleIcon}
                    style={{ width: 18, height: 18 }}
                  />
                )}
                onClick={() => void addWater(500)}
              />
            </Tooltip>
          </Space>
        </div>

          <div className="water-tracker-card__records">
            {shouldShowEmptyWaterProp ? (
              <GeneratedUiAsset
                name="prop-health-water-empty-bottle"
                decorative
                className="water-tracker-card__empty-prop"
              />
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
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        gap: 12,
                        padding: '8px 10px',
                        borderRadius: 12,
                        background: 'rgba(241, 249, 224, 0.58)',
                      }}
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

      <GreenhouseModal
        title="设置每日饮水目标"
        open={isGoalModalVisible}
        subtitle={`${date} · 当前目标 ${waterRecord.goal || 2000} ml`}
        onClose={() => setIsGoalModalVisible(false)}
        kind="form"
        size="compact"
        width={560}
        fixedFooter
        closeLabel="关闭饮水目标设置"
        dataTestId="water-goal-greenhouse-modal"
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
      </GreenhouseModal>
    </>
  );
};

export default WaterTracker;
