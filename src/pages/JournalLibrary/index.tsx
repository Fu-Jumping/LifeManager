import React from 'react';
import { Empty } from 'antd';

const JournalLibraryPage: React.FC = () => {
  return (
    <div
      style={{
        height: '100%',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: 24,
      }}
    >
      <Empty description="日记库正在构建中" />
    </div>
  );
};

export default JournalLibraryPage;
