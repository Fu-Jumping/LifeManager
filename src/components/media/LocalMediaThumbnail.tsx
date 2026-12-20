import React from 'react';

import { useAuthorizedLocalMediaThumbnailUrl } from '../../services/mediaAuthorization';
import { FigmaIcon } from '../design-system';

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
  const imgRef = React.useRef<HTMLImageElement | null>(null);
  const [hasError, setHasError] = React.useState(false);
  const [isLoaded, setIsLoaded] = React.useState(false);
  const handleError = React.useCallback(() => {
    setHasError(true);
    setIsLoaded(false);
  }, []);

  React.useEffect(() => {
    setHasError(false);
    if (imgRef.current?.complete && imgRef.current.naturalWidth > 0) {
      setIsLoaded(true);
    } else {
      setIsLoaded(false);
    }
  }, [thumbnailUrl]);

  return (
    <div
      data-testid={testId}
      style={{
        width,
        height,
        position: 'relative',
        overflow: 'hidden',
        background: 'var(--lm-paper-surface-subtle)',
      }}
    >
      <div
        data-testid={hasError && testId ? `${testId}-fallback` : undefined}
        style={{
          position: 'absolute',
          inset: 0,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          background: 'var(--lm-paper-surface-subtle)',
          color: 'var(--lm-paper-text-tertiary)',
          fontSize: 12,
          opacity: hasError || !isLoaded ? 1 : 0,
          transition: 'opacity 0.2s ease',
          pointerEvents: 'none',
        }}
      >
        <FigmaIcon name="image" size={16} />
      </div>

      {!hasError && thumbnailUrl && (
        <img
          ref={imgRef}
          src={thumbnailUrl}
          alt={alt}
          loading="lazy"
          decoding="async"
          draggable={false}
          onLoad={() => setIsLoaded(true)}
          onError={handleError}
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
