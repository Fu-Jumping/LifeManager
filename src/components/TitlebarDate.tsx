import React from 'react';
import { Space } from 'antd';
import type { AppSettings } from '../types';
import { formatDate } from '../utils/dateFormatting';

type TitlebarDateProps = {
  userSettings?: AppSettings;
};

const TitlebarDate: React.FC<TitlebarDateProps> = ({ userSettings }) => {
  const date = new Date();
  const dateStr = formatDate(date, userSettings);
  const weekdayMap = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];
  const weekdayStr = weekdayMap[date.getDay()] || '';

  return (
    <div style={{ color: 'var(--lm-paper-accent)', fontSize: 13, fontWeight: 500 }}>
      <Space size={8}>
        <span>{dateStr}</span>
        <span>{weekdayStr}</span>
      </Space>
    </div>
  );
};

export default TitlebarDate;
