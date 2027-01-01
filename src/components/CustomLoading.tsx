import React from 'react';
import QingzhuLogoMotion from './motion/QingzhuLogoMotion';
import './CustomLoading.css';

interface CustomLoadingProps {
  size?: number;
  style?: React.CSSProperties;
  decorative?: boolean;
  showShadow?: boolean;
  label?: string;
}

const CustomLoading: React.FC<CustomLoadingProps> = ({
  size = 32,
  style,
  decorative = false,
  showShadow = false,
  label = '加载中',
}) => {
  return (
    <div
      className="lm-custom-loading"
      style={{
        display: 'flex',
        justifyContent: 'center',
        alignItems: 'center',
        ...style,
      }}
    >
      <QingzhuLogoMotion
        size={size}
        variant="loading"
        decorative={decorative}
        label={label}
        showShadow={showShadow}
        className="lm-custom-loading__logo"
      />
    </div>
  );
};

export default CustomLoading;
