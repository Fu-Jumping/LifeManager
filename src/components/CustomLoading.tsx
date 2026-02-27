import React from 'react';
import loadingIcon from '../assets/loading.ico';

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
        alt="Loading..." 
        width={size} 
        height={size}
        style={{
          animation: 'spin 1s linear infinite',
        }} 
      />
      <style>
        {`
          @keyframes spin {
            from { transform: rotate(0deg); }
            to { transform: rotate(360deg); }
          }
        `}
      </style>
    </div>
  );
};

export default CustomLoading;
