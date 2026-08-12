import React from 'react';
import type { GeneratedUiAssetName } from '../../assets/generated-ui-assets/generatedUiAssetManifest';
import { GeneratedUiAsset } from './GeneratedUiAsset';

export type GeneratedEmptyStateDensity = 'full' | 'compact' | 'inline';

export type GeneratedEmptyStateProps = {
  assetName: GeneratedUiAssetName;
  description: React.ReactNode;
  density?: GeneratedEmptyStateDensity;
  className?: string;
};

export const GeneratedEmptyState: React.FC<GeneratedEmptyStateProps> = ({
  assetName,
  description,
  density = 'full',
  className,
}) => (
  <div
    className={[
      'generated-empty-state',
      `generated-empty-state--${density}`,
      className,
    ].filter(Boolean).join(' ')}
  >
    <GeneratedUiAsset
      name={assetName}
      label={typeof description === 'string' ? description : undefined}
      decorative
      className="generated-empty-state__image"
    />
    <div className="generated-empty-state__description">{description}</div>
  </div>
);

export default GeneratedEmptyState;
