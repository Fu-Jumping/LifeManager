import React, { useState, useEffect } from 'react';
import { Card, Progress, Button, Typography, Space, Tooltip, message, Modal, InputNumber, Slider, Row, Col, theme } from 'antd';
import { SettingOutlined } from '@ant-design/icons';
import { getDB, updateDB, DB_UPDATED_EVENT } from '../../../services/db';
import { updateUserSettings } from '../../../commands/settings';
import type { DailyWater } from '../../../types';
import dayjs from 'dayjs';

const { Text } = Typography;

interface WaterTrackerProps {
  date: string; // YYYY-MM-DD
}

const WaterTracker: React.FC<WaterTrackerProps> = ({ date }) => {
  const [waterRecord, setWaterRecord] = useState<DailyWater | null>(null);
  const [loading, setLoading] = useState(false);
  const [isGoalModalVisible, setIsGoalModalVisible] = useState(false);
  const [targetGoal, setTargetGoal] = useState(2000);
  const { token } = theme.useToken();

  const fetchWater = async () => {
    try {
      setLoading(true);
      const db = await getDB();
      const settingGoal = db.settings?.diet?.dailyWaterGoal || 2000;
      setTargetGoal(settingGoal);

      const record = db.waterRecords.find(r => r.date === date) || {
        date,
        amount: 0,
        goal: settingGoal,
        intakes: []
      };
      setWaterRecord(record);
    } catch (error) {
      console.error('Failed to fetch water record:', error);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchWater();
    
    const handleDbUpdate = (e: Event) => {
      const detail = (e as CustomEvent).detail;
      if (detail.key === 'waterRecords') {
        fetchWater();
      }
    };
    
    window.addEventListener(DB_UPDATED_EVENT, handleDbUpdate);
    return () => window.removeEventListener(DB_UPDATED_EVENT, handleDbUpdate);
  }, [date]);

  const addWater = async (amount: number) => {
    if (!waterRecord) return;
    
    const newIntake = {
      time: dayjs().format('HH:mm'),
      amount
    };
    
    const newRecord: DailyWater = {
      ...waterRecord,
      amount: waterRecord.amount + amount,
      intakes: [...waterRecord.intakes, newIntake]
    };
    
    try {
      const db = await getDB();
      const otherRecords = db.waterRecords.filter(r => r.date !== date);
      await updateDB('waterRecords', [...otherRecords, newRecord]);
      message.success(`已记录 +${amount}ml 💧`);
      
      // Celebrate if goal reached
      if (waterRecord.amount < waterRecord.goal && newRecord.amount >= newRecord.goal) {
        message.success('恭喜！今日饮水目标达成！🎉');
      }
    } catch (error) {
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
      
      // Update current record if exists
      if (waterRecord) {
        const recordInDb = db.waterRecords.find(r => r.date === date);
        if (recordInDb) {
            const newRecord = { ...recordInDb, goal: targetGoal };
            const otherRecords = db.waterRecords.filter(r => r.date !== date);
            await updateDB('waterRecords', [...otherRecords, newRecord]);
        } else {
            // Update local state so next addWater uses new goal
            setWaterRecord(prev => prev ? ({ ...prev, goal: targetGoal }) : null);
        }
      }
      
      setIsGoalModalVisible(false);
      message.success('目标已更新');
      fetchWater(); // Refresh to ensure sync
    } catch (e) {
      console.error(e);
      message.error('更新失败');
    }
  };

  const percent = waterRecord ? Math.min(100, Math.round((waterRecord.amount / (waterRecord.goal || 2000)) * 100)) : 0;
  
  // Fixed blue theme for Water Tracker regardless of global theme
  const bgStyle = {
    background: 'linear-gradient(135deg, rgba(22, 119, 255, 0.2) 0%, rgba(22, 119, 255, 0.1) 100%)',
    borderRadius: 16,
    boxShadow: '0 4px 12px rgba(22, 119, 255, 0.15)',
    border: '1px solid rgba(22, 119, 255, 0.3)',
    backdropFilter: 'blur(10px)'
  };

  return (
    <>
      <Card 
        variant="borderless"
        className="water-tracker-card"
        style={bgStyle}
        styles={{ body: { padding: '16px 24px' } }}
      >
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 16 }}>
            <Progress 
              type="circle" 
              percent={percent} 
              size={60}
              strokeColor="#1677ff" 
              railColor="rgba(22, 119, 255, 0.1)"
              format={() => <span style={{ color: token.colorText, fontSize: 12, fontWeight: 600 }}>{percent}%</span>}
            />
            <div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <Text strong style={{ fontSize: 16, color: token.colorText }}>饮水追踪</Text>
                <Tooltip title="设置每日目标">
                    <Button 
                        data-testid="water-goal-settings"
                        type="text" 
                        size="small" 
                        icon={<SettingOutlined />} 
                        onClick={() => setIsGoalModalVisible(true)}
                        style={{ color: token.colorTextSecondary }}
                    />
                </Tooltip>
              </div>
              <div style={{ fontSize: 13, color: token.colorTextSecondary }}>
                {waterRecord?.amount || 0} / {waterRecord?.goal || 2000} ml
              </div>
            </div>
          </div>
          
          <Space>
            <Tooltip title="喝了一杯水 (200ml)">
              <Button 
                aria-label="add-water-200"
                type="primary" 
                shape="circle" 
                icon={<span style={{ fontSize: 12 }}>💧</span>} 
                onClick={() => addWater(200)}
                style={{ background: token.colorInfo, borderColor: token.colorInfo }}
              />
            </Tooltip>
            <Tooltip title="喝了一瓶水 (500ml)">
              <Button 
                aria-label="add-water-500"
                type="primary" 
                shape="circle" 
                icon={<span style={{ fontSize: 14 }}>🥤</span>} 
                onClick={() => addWater(500)}
                style={{ background: token.colorInfoActive, borderColor: token.colorInfoActive }}
              />
            </Tooltip>
          </Space>
        </div>
      </Card>

      <Modal
        title="设置每日饮水目标"
        open={isGoalModalVisible}
        onOk={saveGoal}
        onCancel={() => setIsGoalModalVisible(false)}
        okText="保存"
        cancelText="取消"
      >
        <div style={{ padding: '24px 0' }}>
            <Row gutter={16} align="middle">
                <Col span={16}>
                    <Slider
                        min={500}
                        max={5000}
                        step={100}
                        value={targetGoal}
                        onChange={(val) => setTargetGoal(val)}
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
                            onChange={(val) => val && setTargetGoal(val)}
                            style={{ width: '100%' }}
                        />
                        <Button disabled style={{ pointerEvents: 'none' }}>
                            ml
                        </Button>
                    </Space.Compact>
                </Col>
            </Row>
            <div style={{ marginTop: 24, color: token.colorTextSecondary, fontSize: 13 }}>
                <p>💡 建议成年人每日饮水量：2000ml - 2500ml</p>
            </div>
        </div>
      </Modal>
    </>
  );
};

export default WaterTracker;
