import React from 'react';

import { useAuthorizedLocalMediaThumbnailUrl } from '../../services/mediaAuthorization';

interface LocalMediaThumbnailProps {
  source?: string | null;
  alt: string;
  width: number | string;
  height: number | string;
  size?: number;
  testId?: string;
}

const LocalMediaThumbnail: React.FC<LocalMediaThumbnailProps> = ({
  source,
  alt,
  width,
  height,
  size = 128,
  testId,
}) => {
  const thumbnailUrl = useAuthorizedLocalMediaThumbnailUrl(source, size);
  const [hasError, setHasError] = React.useState(false);
  const [isLoaded, setIsLoaded] = React.useState(false);
  const handleError = React.useCallback(() => {
    setHasError(true);
    setIsLoaded(false);
  }, []);

  React.useEffect(() => {
    setHasError(false);
    setIsLoaded(false);
  }, [thumbnailUrl]);

  return (
    <div
      data-testid={testId}
      style={{
        width,
        height,
        position: 'relative',
        overflow: 'hidden',
        background: 'linear-gradient(135deg, rgba(15, 23, 42, 0.18), rgba(148, 163, 184, 0.2))',
      }}
    >
      <div
        data-testid={hasError ? `${testId}-fallback` : undefined}
        style={{
          position: 'absolute',
          inset: 0,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          background: 'rgba(15, 23, 42, 0.08)',
          color: 'rgba(15, 23, 42, 0.5)',
          fontSize: 12,
          opacity: hasError || !isLoaded ? 1 : 0,
          transition: 'opacity 0.2s ease',
          pointerEvents: 'none',
        }}
      >
        <span aria-hidden="true" style={{ fontSize: 16, lineHeight: 1 }}>
          +
        </span>
      </div>

      {!hasError && thumbnailUrl && (
        <img
          src={thumbnailUrl}
          alt={alt}
          loading="lazy"
          decoding="async"
          draggable={false}
          onLoad={() => setIsLoaded(true)}
          onError={handleError}
          onErrorCapture={handleError}
          style={{
            width: '100%',
            height: '100%',
            objectFit: 'cover',
            display: 'block',
            opacity: isLoaded ? 1 : 0,
            transition: 'opacity 0.2s ease',
          }}
        />
      )}
    </div>
  );
};

export default LocalMediaThumbnail;
