import React from 'react';
import { Typography } from 'antd';
import { motion } from 'framer-motion';
import { DSButton } from './design-system';

const { Title, Text } = Typography;

interface TaskEmptyStateProps {
  onAction?: () => void;
}

const TaskEmptyState: React.FC<TaskEmptyStateProps> = ({ onAction }) => {
  return (
    <motion.div
      initial={{ opacity: 0, y: 20 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.5 }}
      style={{
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'center',
        padding: '40px 20px',
        textAlign: 'center',
        height: '100%',
        minHeight: 300
      }}
    >
      {/* Tree Illustration (SVG) */}
      <div 
        style={{ 
            position: 'relative', 
            width: 150, 
            height: 150, 
            marginBottom: 24,
            cursor: 'pointer' 
        }}
        onClick={onAction}
      >
        <svg width="150" height="150" viewBox="0 0 200 200" fill="none" xmlns="http://www.w3.org/2000/svg">
            <motion.g
                initial={{ opacity: 0, scale: 0.9 }}
                animate={{ opacity: 1, scale: 1 }}
                transition={{ duration: 0.8, ease: "easeOut" }}
            >
                {/* Trunk */}
                <path d="M100 180 V100" stroke="#92400e" strokeWidth="8" strokeLinecap="round" />
                <path d="M100 140 L80 120" stroke="#92400e" strokeWidth="6" strokeLinecap="round" />
                <path d="M100 120 L120 100" stroke="#92400e" strokeWidth="6" strokeLinecap="round" />
                
                {/* Leaves - Floating Animation */}
                <motion.g animate={{ y: [0, -5, 0] }} transition={{ duration: 4, repeat: Infinity, ease: "easeInOut" }}>
                    <circle cx="100" cy="80" r="40" fill="#059669" />
                    <circle cx="70" cy="90" r="30" fill="#10B981" />
                    <circle cx="130" cy="90" r="30" fill="#10B981" />
                    <circle cx="100" cy="50" r="35" fill="#34d399" />
                </motion.g>
            </motion.g>
        </svg>
      </div>

      <Title level={4} style={{ color: 'var(--lm-ds-label-primary, #374151)', marginBottom: 8, fontFamily: '"Noto Serif SC", serif' }}>
        最好的时间是现在
      </Title>
      <Text type="secondary" style={{ marginBottom: 24 }}>
        去添加一个新的开始吧
      </Text>

      <DSButton
        intent="themed"
        mode="primary"
        shape="rounded"
        size="lg"
        icon="plus-circle"
        onClick={onAction}
        style={{ paddingLeft: 32, paddingRight: 32 }}
      >
        新建任务
      </DSButton>
    </motion.div>
  );
};

export default TaskEmptyState;
