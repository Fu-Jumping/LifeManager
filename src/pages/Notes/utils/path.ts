const WINDOWS_DRIVE_PATTERN = /^[A-Za-z]:/;
const WINDOWS_DRIVE_ROOT_PATTERN = /^[A-Za-z]:[\\/]+$/;

const trimTrailingSeparators = (pathValue: string): string => {
  if (!pathValue) return '';
  if (/^\/+$/.test(pathValue)) {
    return '/';
  }
  if (WINDOWS_DRIVE_ROOT_PATTERN.test(pathValue)) {
    return `${pathValue.slice(0, 2)}\\`;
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

const WINDOWS_ILLEGAL_NAME_RE = /[<>:"|?*]/;
const WINDOWS_RESERVED_DEVICE_STEM_RE =
  /^(con|prn|aux|nul|conin\$|conout\$|clock\$|com[0-9\u00b9\u00b2\u00b3]|lpt[0-9\u00b9\u00b2\u00b3])$/i;

const hasControlCharacters = (value: string): boolean => {
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index);
    if (code <= 0x1f || code === 0x7f) {
      return true;
    }
  }
  return false;
};

export const normalizePathKey = (pathValue: string): string => {
  return normalizeForComparison(pathValue);
};

export const validateNoteSegmentName = (rawName: string): string | null => {
  if (typeof rawName !== 'string') {
    return '请输入名称';
  }
  if (rawName.length > 255) {
    return '名称长度不能超过 255 个字符';
  }
  const trimmed = rawName.trim();
  if (!trimmed) {
    return '请输入名称';
  }
  if (rawName.includes('/') || rawName.includes('\\')) {
    return '名称不能包含 / 或 \\';
  }
  if (trimmed === '.' || trimmed === '..' || trimmed.startsWith('.')) {
    return '名称不能为 .、.. 或以 . 开头';
  }
  if (/[. ]$/.test(rawName)) {
    return '名称不能以空格或点号结尾';
  }
  const deviceStem = trimmed.split('.')[0].trim();
  if (WINDOWS_RESERVED_DEVICE_STEM_RE.test(deviceStem)) {
    return '名称不能使用系统保留设备名';
  }
  if (WINDOWS_ILLEGAL_NAME_RE.test(rawName) || hasControlCharacters(rawName)) {
    return '名称包含非法字符';
  }
  return null;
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
  if (normalized === '/' || WINDOWS_DRIVE_ROOT_PATTERN.test(normalized)) {
    return normalized;
  }
  const index = Math.max(normalized.lastIndexOf('\\'), normalized.lastIndexOf('/'));
  if (index < 0) return '';
  if (index === 0) return normalized[0];
  const dir = normalized.slice(0, index);
  if (/^[A-Za-z]:$/.test(dir)) {
    return `${dir}${normalized[index]}`;
  }
  return dir;
};

export const joinPath = (basePath: string, childName: string): string => {
  const separator = getPathSeparator(basePath);
  const base = trimTrailingSeparators(basePath);
  if (base.endsWith(separator)) {
    return `${base}${childName}`;
  }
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

export const isExactSamePath = (left: string, right: string): boolean => {
  const separatorLeft = isWindowsLikePath(left) ? '\\' : '/';
  const separatorRight = isWindowsLikePath(right) ? '\\' : '/';
  const normLeft = trimTrailingSeparators(left).replace(/[\\/]+/g, separatorLeft);
  const normRight = trimTrailingSeparators(right).replace(/[\\/]+/g, separatorRight);
  return normLeft === normRight;
};

export const isDescendantPath = (candidatePath: string, parentPath: string): boolean => {
  const normalizedCandidate = normalizeForComparison(candidatePath);
  const normalizedParent = normalizeForComparison(parentPath);
  if (!normalizedCandidate || !normalizedParent) return false;
  if (normalizedCandidate === normalizedParent) return false;
  const separator = getPathSeparator(parentPath);
  const prefix = normalizedParent.endsWith(separator)
    ? normalizedParent
    : `${normalizedParent}${separator}`;
  return normalizedCandidate.startsWith(prefix);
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
  const sliceStart = normalizedOldPrefix.endsWith(separator)
    ? normalizedOldPrefix.length
    : normalizedOldPrefix.length + 1;
  const relativePath = normalizedPath.slice(sliceStart);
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
