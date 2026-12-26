import React from 'react';
import loadingIcon from '../assets/logo-128.webp';
import './CustomLoading.css';

interface CustomLoadingProps {
  size?: number;
  style?: React.CSSProperties;
  decorative?: boolean;
}

const CustomLoading: React.FC<CustomLoadingProps> = ({ size = 32, style, decorative = false }) => {
  return (
    <div
      style={{
        display: 'flex',
        justifyContent: 'center',
        alignItems: 'center',
        ...style,
      }}
    >
      <img
        src={loadingIcon}
        alt={decorative ? '' : '加载中'}
        aria-hidden={decorative ? true : undefined}
        width={size}
        height={size}
        className="lm-custom-loading__img"
      />
    </div>
  );
};

export default CustomLoading;
