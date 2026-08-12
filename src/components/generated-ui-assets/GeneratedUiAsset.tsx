import React from 'react';
import {
  getGeneratedUiAssetUrl,
  type GeneratedUiAssetName,
} from '../../assets/generated-ui-assets/generatedUiAssetManifest';

export type GeneratedUiAssetProps = {
  name: GeneratedUiAssetName;
  label?: string;
  decorative?: boolean;
  className?: string;
  style?: React.CSSProperties;
};

export const GeneratedUiAsset: React.FC<GeneratedUiAssetProps> = ({
  name,
  label,
  decorative = false,
  className,
  style,
}) => (
  <img
    src={getGeneratedUiAssetUrl(name)}
    data-generated-ui-asset-name={name}
    alt={decorative ? '' : (label ?? name)}
    aria-hidden={decorative ? true : undefined}
    className={className}
    draggable={false}
    style={{
      display: 'block',
      maxWidth: '100%',
      objectFit: 'contain',
      ...style,
    }}
  />
);

export default GeneratedUiAsset;
