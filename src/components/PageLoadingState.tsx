import React from 'react';
import CustomLoading from './CustomLoading';

interface PageLoadingStateProps {
  size?: number;
  style?: React.CSSProperties;
}

const PageLoadingState: React.FC<PageLoadingStateProps> = ({ size = 48, style }) => {
  return (
    <div
      role="status"
      aria-label="页面加载中"
      data-testid="page-loading-state"
      className="page-loading-state"
      style={{
        display: 'grid',
        placeItems: 'center',
        width: '100%',
        height: '100%',
        minHeight: '100%',
        ...style,
      }}
    >
      <CustomLoading size={size} decorative showShadow />
    </div>
  );
};

export default PageLoadingState;
