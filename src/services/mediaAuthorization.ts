import { useEffect, useMemo, useState } from 'react';

import { extractMarkdownImageSources } from '../utils/markdownUtils';
import {
  localMediaSourceToFilePath,
  resolveLocalMediaDisplayUrl,
  toLifeManagerThumbnailUrl,
} from '../utils/urlUtils';

type MediaSource = string | null | undefined;

const authorizedLocalMediaPaths = new Set<string>();
const pendingAuthorizationByPath = new Map<string, Promise<void>>();

const toUniqueLocalMediaPaths = (sources: MediaSource[]) => {
  const seen = new Set<string>();
  const filePaths: string[] = [];

  for (const source of sources) {
    const filePath = localMediaSourceToFilePath(source);
    if (!filePath || seen.has(filePath)) continue;
    seen.add(filePath);
    filePaths.push(filePath);
  }

  return filePaths;
};

const toComparableMediaPath = (rawPath: string): string => {
  const resolved = localMediaSourceToFilePath(rawPath) ?? rawPath;
  const normalized = resolved.replace(/\\/g, '/').trim();
  if (/^[a-z]:(?:\/|$)/i.test(normalized) || /^\/\/[^/]+\/[^/]+/.test(normalized)) {
    return normalized.toLowerCase();
  }
  return normalized;
};

const shouldResolveImmediately = (filePath: string | null) => {
  return !filePath || authorizedLocalMediaPaths.has(filePath) || !window.electronAPI?.authorizeMediaPaths;
};

const useAuthorizedResolvedLocalMediaUrl = (source: MediaSource, resolvedUrl: string) => {
  const filePath = useMemo(() => localMediaSourceToFilePath(source), [source]);
  const [url, setUrl] = useState(() => (shouldResolveImmediately(filePath) ? resolvedUrl : ''));

  useEffect(() => {
    let cancelled = false;

    if (shouldResolveImmediately(filePath)) {
      setUrl(resolvedUrl);
      return;
    }

    setUrl('');

    void ensureLocalMediaAuthorized([source])
      .then(() => {
        if (!cancelled) {
          setUrl(shouldResolveImmediately(filePath) ? resolvedUrl : '');
        }
      })
      .catch((error) => {
        console.error('Failed to authorize local media source', source, error);
        if (!cancelled) {
          setUrl(shouldResolveImmediately(filePath) ? resolvedUrl : '');
        }
      });

    return () => {
      cancelled = true;
    };
  }, [filePath, resolvedUrl, source]);

  return url;
};

export const rememberAuthorizedLocalMedia = (sources: MediaSource[]) => {
  const filePaths = toUniqueLocalMediaPaths(sources);
  for (const filePath of filePaths) {
    authorizedLocalMediaPaths.add(filePath);
  }
  return filePaths;
};

export const authorizeLocalMarkdownMedia = async (markdown?: string | null) => {
  const localFilePaths = toUniqueLocalMediaPaths(extractMarkdownImageSources(markdown || ''));
  if (localFilePaths.length > 0) {
    await ensureLocalMediaAuthorized(localFilePaths);
  }
  return localFilePaths;
};

export const ensureLocalMediaAuthorized = async (sources: MediaSource[]) => {
  const filePaths = toUniqueLocalMediaPaths(sources);
  const pendingPromises: Promise<void>[] = [];
  const batchToAuthorize: string[] = [];

  for (const filePath of filePaths) {
    if (authorizedLocalMediaPaths.has(filePath)) continue;

    const pending = pendingAuthorizationByPath.get(filePath);
    if (pending) {
      pendingPromises.push(pending);
      continue;
    }

    batchToAuthorize.push(filePath);
  }

  const MEDIA_AUTH_BATCH_SIZE = 200;

  if (batchToAuthorize.length > 0 && window.electronAPI?.authorizeMediaPaths) {
    const authorizeMediaPaths = window.electronAPI.authorizeMediaPaths;
    const authorizationPromise = (async () => {
      for (let offset = 0; offset < batchToAuthorize.length; offset += MEDIA_AUTH_BATCH_SIZE) {
        const chunk = batchToAuthorize.slice(offset, offset + MEDIA_AUTH_BATCH_SIZE);
        const authorizedResult = await authorizeMediaPaths(chunk);
        if (Array.isArray(authorizedResult)) {
          if (
            chunk.length === 1
            && authorizedResult.length === 1
            && typeof authorizedResult[0] === 'string'
            && authorizedResult[0].trim().length > 0
          ) {
            authorizedLocalMediaPaths.add(chunk[0]!);
          } else {
            const authorizedKeys = new Set(authorizedResult.map(toComparableMediaPath));
            for (const filePath of chunk) {
              if (authorizedKeys.has(toComparableMediaPath(filePath))) {
                authorizedLocalMediaPaths.add(filePath);
              }
            }
          }
        } else if (authorizedResult === undefined) {
          for (const filePath of chunk) {
            authorizedLocalMediaPaths.add(filePath);
          }
        }
      }
    })().finally(() => {
      for (const filePath of batchToAuthorize) {
        pendingAuthorizationByPath.delete(filePath);
      }
    });

    for (const filePath of batchToAuthorize) {
      pendingAuthorizationByPath.set(filePath, authorizationPromise);
    }

    pendingPromises.push(authorizationPromise);
  }

  if (pendingPromises.length > 0) {
    await Promise.all(pendingPromises);
  }

  return filePaths;
};

export const useAuthorizedLocalMediaUrl = (source: MediaSource) => {
  const displayUrl = useMemo(() => resolveLocalMediaDisplayUrl(source), [source]);
  return useAuthorizedResolvedLocalMediaUrl(source, displayUrl);
};

export const useAuthorizedLocalMediaUrls = (sources: MediaSource[]) => {
  const sourceKey = useMemo(
    () => JSON.stringify(sources.map((source) => source ?? null)),
    [sources],
  );
  const sourceValues = useMemo(
    () => JSON.parse(sourceKey) as (string | null)[],
    [sourceKey],
  );
  const displayUrls = useMemo(() => sourceValues.map((source) => resolveLocalMediaDisplayUrl(source)), [sourceValues]);
  const filePaths = useMemo(() => sourceValues.map((source) => localMediaSourceToFilePath(source)), [sourceValues]);
  const [urls, setUrls] = useState(() =>
    displayUrls.map((displayUrl, index) => (shouldResolveImmediately(filePaths[index]) ? displayUrl : '')),
  );

  useEffect(() => {
    let cancelled = false;

    const buildResolvedUrls = () =>
      displayUrls.map((displayUrl, index) =>
        shouldResolveImmediately(filePaths[index]) ? displayUrl : '',
      );

    setUrls(buildResolvedUrls());

    const pendingSources = sourceValues.filter((_, index) => !shouldResolveImmediately(filePaths[index]));
    if (pendingSources.length === 0) return;

    void ensureLocalMediaAuthorized(pendingSources)
      .then(() => {
        if (!cancelled) {
          setUrls(buildResolvedUrls());
        }
      })
      .catch((error) => {
        console.error('Failed to authorize local media sources', pendingSources, error);
        if (!cancelled) {
          setUrls(buildResolvedUrls());
        }
      });

    return () => {
      cancelled = true;
    };
  }, [displayUrls, filePaths, sourceValues]);

  return urls;
};

export const useAuthorizedLocalMediaThumbnailUrl = (source: MediaSource, size = 128) => {
  const thumbnailUrl = useMemo(() => toLifeManagerThumbnailUrl(source, size), [size, source]);
  return useAuthorizedResolvedLocalMediaUrl(source, thumbnailUrl);
};
