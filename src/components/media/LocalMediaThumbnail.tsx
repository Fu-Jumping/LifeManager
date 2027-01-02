import React from 'react';

import { useAuthorizedLocalMediaThumbnailUrl } from '../../services/mediaAuthorization';
import { isSafeImageSrc } from '../../utils/urlUtils';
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
  const rawThumbnailUrl = useAuthorizedLocalMediaThumbnailUrl(source, size);
  const thumbnailUrl = rawThumbnailUrl && isSafeImageSrc(rawThumbnailUrl) ? rawThumbnailUrl : null;
  const isBlockedUnsafeUrl = Boolean(rawThumbnailUrl) && !thumbnailUrl;
  const imgRef = React.useRef<HTMLImageElement | null>(null);
  const [failedUrl, setFailedUrl] = React.useState<string | null>(null);
  const [loadedUrl, setLoadedUrl] = React.useState<string | null>(null);

  const hasError = isBlockedUnsafeUrl || (Boolean(thumbnailUrl) && failedUrl === thumbnailUrl);
  const isLoaded = Boolean(thumbnailUrl) && !hasError && loadedUrl === thumbnailUrl;

  const handleLoad = React.useCallback(() => {
    if (thumbnailUrl) {
      setLoadedUrl(thumbnailUrl);
    }
  }, [thumbnailUrl]);

  const handleError = React.useCallback(() => {
    if (thumbnailUrl) {
      setFailedUrl(thumbnailUrl);
      setLoadedUrl((prev) => (prev === thumbnailUrl ? null : prev));
    }
  }, [thumbnailUrl]);

  React.useEffect(() => {
    setFailedUrl((prev) => (prev === thumbnailUrl ? prev : null));
    if (thumbnailUrl && imgRef.current?.complete && imgRef.current.naturalWidth > 0) {
      setLoadedUrl(thumbnailUrl);
    } else {
      setLoadedUrl((prev) => (prev === thumbnailUrl ? prev : null));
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
          key={thumbnailUrl}
          ref={imgRef}
          src={thumbnailUrl}
          alt={alt}
          loading="lazy"
          decoding="async"
          draggable={false}
          onLoad={handleLoad}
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
