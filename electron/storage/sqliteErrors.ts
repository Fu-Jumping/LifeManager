const SQLITE_BUSY_OR_LOCKED_MESSAGE_RE =
  /\bSQLITE_BUSY(?:_[A-Z0-9_]+)?\b|\bSQLITE_LOCKED(?:_[A-Z0-9_]+)?\b|database is locked|database table is locked|database schema is locked/i;

const SQLITE_CORRUPT_MESSAGE_RE =
  /\bSQLITE_CORRUPT(?:_[A-Z0-9_]+)?\b|\bSQLITE_NOTADB\b|\bSQLITE_FORMAT\b|file is not a database|database disk image is malformed|malformed database schema|SQLite schema marker missing/i;

const collectErrorNodes = (error: unknown): Array<{ code?: string; message?: string }> => {
  const nodes: Array<{ code?: string; message?: string }> = [];
  const visited = new Set<unknown>();
  let current: unknown = error;

  while (current !== null && current !== undefined && !visited.has(current) && nodes.length < 8) {
    visited.add(current);
    if (typeof current === 'string') {
      nodes.push({ message: current });
      break;
    }
    if (typeof current === 'object') {
      const candidate = current as { code?: unknown; message?: unknown; cause?: unknown };
      nodes.push({
        code: typeof candidate.code === 'string' ? candidate.code : undefined,
        message: typeof candidate.message === 'string' ? candidate.message : undefined,
      });
      current = candidate.cause;
      continue;
    }
    break;
  }

  return nodes;
};

export const isSqliteBusyOrLockedError = (error: unknown): boolean => {
  for (const node of collectErrorNodes(error)) {
    const code = node.code?.toUpperCase() ?? '';
    if (code.startsWith('SQLITE_BUSY') || code.startsWith('SQLITE_LOCKED')) {
      return true;
    }
    if (node.message && SQLITE_BUSY_OR_LOCKED_MESSAGE_RE.test(node.message)) {
      return true;
    }
  }
  return false;
};

export const isSqliteCorruptError = (error: unknown): boolean => {
  if (isSqliteBusyOrLockedError(error)) {
    return false;
  }

  for (const node of collectErrorNodes(error)) {
    const code = node.code?.toUpperCase() ?? '';
    if (
      code.startsWith('SQLITE_CORRUPT')
      || code === 'SQLITE_NOTADB'
      || code === 'SQLITE_FORMAT'
    ) {
      return true;
    }
    if (node.message && SQLITE_CORRUPT_MESSAGE_RE.test(node.message)) {
      return true;
    }
  }
  return false;
};
