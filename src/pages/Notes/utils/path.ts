const WINDOWS_DRIVE_PATTERN = /^[A-Za-z]:/;

const trimTrailingSeparators = (pathValue: string): string => {
  if (!pathValue) return '';
  if (pathValue === '/' || WINDOWS_DRIVE_PATTERN.test(pathValue) && pathValue.length === 3 && pathValue.endsWith('\\')) {
    return pathValue;
  }
  return pathValue.replace(/[\\/]+$/, '');
};

const isWindowsLikePath = (pathValue: string): boolean => {
  return WINDOWS_DRIVE_PATTERN.test(pathValue) || pathValue.includes('\\');
};

const normalizeForComparison = (pathValue: string): string => {
  const separator = isWindowsLikePath(pathValue) ? '\\' : '/';
  const replaced = trimTrailingSeparators(pathValue).replace(/[\\/]+/g, separator);
  return isWindowsLikePath(pathValue) ? replaced.toLowerCase() : replaced;
};

export const getPathSeparator = (pathValue: string): '\\' | '/' => {
  if (pathValue.includes('\\') || WINDOWS_DRIVE_PATTERN.test(pathValue)) return '\\';
  return '/';
};

export const getBasename = (pathValue: string): string => {
  const normalized = trimTrailingSeparators(pathValue);
  const parts = normalized.split(/[\\/]/);
  return parts[parts.length - 1] || '';
};

export const getDirname = (pathValue: string): string => {
  const normalized = trimTrailingSeparators(pathValue);
  const index = Math.max(normalized.lastIndexOf('\\'), normalized.lastIndexOf('/'));
  if (index < 0) return '';
  if (index === 0) return normalized[0];
  return normalized.slice(0, index);
};

export const joinPath = (basePath: string, childName: string): string => {
  const separator = getPathSeparator(basePath);
  const base = trimTrailingSeparators(basePath);
  return `${base}${separator}${childName}`;
};

export const hasMarkdownExtension = (name: string): boolean => {
  return name.trim().toLowerCase().endsWith('.md');
};

export const ensureMarkdownExtension = (name: string): string => {
  return hasMarkdownExtension(name) ? name : `${name}.md`;
};

export const normalizeNoteFileName = (name: string): string => {
  const trimmed = name.trim();
  return ensureMarkdownExtension(trimmed);
};

export const isSamePath = (left: string, right: string): boolean => {
  return normalizeForComparison(left) === normalizeForComparison(right);
};

export const isDescendantPath = (candidatePath: string, parentPath: string): boolean => {
  const normalizedCandidate = normalizeForComparison(candidatePath);
  const normalizedParent = normalizeForComparison(parentPath);
  if (!normalizedCandidate || !normalizedParent) return false;
  if (normalizedCandidate === normalizedParent) return false;
  const separator = getPathSeparator(parentPath);
  return normalizedCandidate.startsWith(`${normalizedParent}${separator}`);
};

export const rewritePathPrefix = (pathValue: string, oldPrefix: string, newPrefix: string): string => {
  if (isSamePath(pathValue, oldPrefix)) {
    return trimTrailingSeparators(newPrefix);
  }

  if (!isDescendantPath(pathValue, oldPrefix)) {
    return pathValue;
  }

  const separator = getPathSeparator(pathValue);
  const normalizedPath = trimTrailingSeparators(pathValue).replace(/[\\/]+/g, separator);
  const normalizedOldPrefix = trimTrailingSeparators(oldPrefix).replace(/[\\/]+/g, separator);
  const relativePath = normalizedPath.slice(normalizedOldPrefix.length + 1);
  return joinPath(trimTrailingSeparators(newPrefix), relativePath);
};

export const getParentPathForDrop = (
  targetPath: string,
  isTargetDirectory: boolean,
  dropToGap: boolean,
): string | null => {
  if (!dropToGap && !isTargetDirectory) {
    return null;
  }
  if (!dropToGap && isTargetDirectory) {
    return trimTrailingSeparators(targetPath);
  }
  return getDirname(targetPath) || null;
};

export const canMovePath = (sourcePath: string, targetParentPath: string): boolean => {
  if (!sourcePath || !targetParentPath) return false;
  const currentParentPath = getDirname(sourcePath);
  if (isSamePath(currentParentPath, targetParentPath)) {
    return false;
  }
  if (isSamePath(sourcePath, targetParentPath)) {
    return false;
  }
  if (isDescendantPath(targetParentPath, sourcePath)) {
    return false;
  }
  return true;
};
