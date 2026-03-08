
import { 
  RocketOutlined, 
  CoffeeOutlined, 
  FireOutlined, 
  BookOutlined, 
  SmileOutlined, 
  FrownOutlined, 
  ThunderboltOutlined,
  MobileOutlined,
  HeartOutlined,
  ExperimentOutlined,
  SoundOutlined,
  BulbOutlined,
  DashboardOutlined,
  MedicineBoxOutlined,
  CustomerServiceOutlined,
  SkinOutlined,
  ApiOutlined,
  EyeInvisibleOutlined
} from '@ant-design/icons';
import React from 'react';

export interface SleepFactor {
  id: string;
  label: string;
  type: 'promoter' | 'disruptor';
  icon: React.ReactNode;
}

export const SLEEP_FACTORS: SleepFactor[] = [
  // Promoters (Positive)
  { id: 'exercise', label: '运动', type: 'promoter', icon: React.createElement(FireOutlined) },
  { id: 'reading', label: '阅读', type: 'promoter', icon: React.createElement(BookOutlined) },
  { id: 'meditation', label: '冥想', type: 'promoter', icon: React.createElement(SmileOutlined) },
  { id: 'hot_bath', label: '热水澡', type: 'promoter', icon: React.createElement(HeartOutlined) }, // Updated id from 'bath' to 'hot_bath' to match
  { id: 'white_noise', label: '白噪音', type: 'promoter', icon: React.createElement(CustomerServiceOutlined) },
  { id: 'supplements', label: '褪黑素/补剂', type: 'promoter', icon: React.createElement(MedicineBoxOutlined) },
  { id: 'breathing', label: '呼吸练习', type: 'promoter', icon: React.createElement(ApiOutlined) },
  { id: 'dark_room', label: '黑暗环境', type: 'promoter', icon: React.createElement(EyeInvisibleOutlined) },
  { id: 'earplugs_mask', label: '耳塞/眼罩', type: 'promoter', icon: React.createElement(SkinOutlined) },
  { id: 'aromatherapy', label: '香薰', type: 'promoter', icon: React.createElement(ExperimentOutlined) },

  // Disruptors (Negative)
  { id: 'caffeine', label: '咖啡因', type: 'disruptor', icon: React.createElement(CoffeeOutlined) },
  { id: 'alcohol', label: '饮酒', type: 'disruptor', icon: React.createElement(ExperimentOutlined) },
  { id: 'late_screen', label: '睡前屏幕', type: 'disruptor', icon: React.createElement(MobileOutlined) },
  { id: 'stress', label: '压力', type: 'disruptor', icon: React.createElement(ThunderboltOutlined) },
  { id: 'late_snack', label: '宵夜', type: 'disruptor', icon: React.createElement(FrownOutlined) }, // Updated id from 'late_meal' to 'late_snack'
  { id: 'noise', label: '噪音', type: 'disruptor', icon: React.createElement(SoundOutlined) },
  { id: 'light', label: '光线干扰', type: 'disruptor', icon: React.createElement(BulbOutlined) },
  { id: 'temperature', label: '温度不适', type: 'disruptor', icon: React.createElement(DashboardOutlined) },
  { id: 'pain', label: '身体疼痛', type: 'disruptor', icon: React.createElement(MedicineBoxOutlined) },
  { id: 'anxiety', label: '焦虑/思虑', type: 'disruptor', icon: React.createElement(ThunderboltOutlined) },
];

// Helper to get factor by ID
export const getSleepFactor = (id: string) => SLEEP_FACTORS.find(f => f.id === id);

// Sleep Quality Options (Reuse existing if possible, but redefine here for self-containment)
export const QUALITY_OPTIONS = [
  { value: 5, label: '非常好', color: '#10B981' },
  { value: 4, label: '良好', color: '#3B82F6' },
  { value: 3, label: '一般', color: '#F59E0B' },
  { value: 2, label: '较差', color: '#F97316' },
  { value: 1, label: '极差', color: '#EF4444' },
];
