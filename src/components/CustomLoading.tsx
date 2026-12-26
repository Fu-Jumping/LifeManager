import React from 'react';
import loadingIcon from '../assets/logo-128.webp';

interface CustomLoadingProps {
  size?: number;
  style?: React.CSSProperties;
}

const CustomLoading: React.FC<CustomLoadingProps> = ({ size = 32, style }) => {
  return (
    <div 
      style={{ 
        display: 'flex', 
        justifyContent: 'center', 
        alignItems: 'center',
        ...style 
      }}
    >
      <img 
        src={loadingIcon} 
        alt="加载中" 
        width={size} 
        height={size}
        style={{
          animation: 'spin 1s linear infinite',
        }} 
      />
    </div>
  );
};

export default CustomLoading;
