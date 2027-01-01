import {
  MOBILE_ANCHOR_DATE,
  type MobileNoteDocument,
  type MobileNoteMeta,
  type MobileNoteNode,
  type MobileNoteSearchHit,
  type MobilePlatformAdapter,
} from '@/contracts/MobilePlatformAdapter';
import { sha256Hex } from './cryptoHash';

export const NOTES_SANDBOX_DIR_NAME = 'qingzhu-notes';
export const NOTE_META_RELATIVE_PATH = '.lifemanager/note-meta.json';

export interface NotesBackendEntry {
  content: string;
  updatedAt?: string;
}

export interface NotesBackendFileRecord {
  path: string;
  updatedAt?: string;
}

export interface NotesFileBackend {
  readText: (relativePosixPath: string) => Promise<NotesBackendEntry | null>;
  writeText: (relativePosixPath: string, content: string, updatedAt: string) => Promise<void>;
  deleteFile: (relativePosixPath: string) => Promise<boolean>;
  listFiles: () => Promise<NotesBackendFileRecord[]>;
  clear: () => Promise<void>;
}

export interface MobileNoteFileDigest {
  path: string;
  sha256: string;
  bytes: number;
  updatedAt: string;
}

export interface MobileNoteRawFile {
  path: string;
  content: string;
  sha256: string;
  updatedAt: string;
}

type MobileNotesAdapter = MobilePlatformAdapter['notes'];

export interface MobileNotesFilesystem extends MobileNotesAdapter {
  listFileDigests: () => Promise<MobileNoteFileDigest[]>;
  readAllRawFiles: () => Promise<MobileNoteRawFile[]>;
  seedNotes: (
    files: Record<string, string>,
    meta?: Record<string, MobileNoteMeta>,
  ) => Promise<void>;
  clearAllNotes: () => Promise<void>;
}

export interface CreateNotesFilesystemOptions {
  backend?: NotesFileBackend;
  anchorDate?: string;
  now?: () => string;
}

const CONTROL_CHAR_PATTERN = /\p{Cc}/u;
const DRIVE_PREFIX_PATTERN = /^[a-zA-Z]:/;
const SCHEME_PREFIX_PATTERN = /^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//;
const WINDOWS_ILLEGAL_CHAR_PATTERN = /[<>"|?*]/;
const TRAILING_DOT_OR_SPACE_PATTERN = /[. ]$/;
const WINDOWS_RESERVED_NAME_PATTERN = /^(CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(\..*)?$/i;
const MAX_NOTE_PATH_LENGTH = 255;
const DANGEROUS_OBJECT_KEYS: ReadonlySet<string> = new Set([
  '__proto__',
  'constructor',
  'prototype',
]);

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function utf8ByteLength(text: string): number {
  if (typeof TextEncoder !== 'undefined') {
    return new TextEncoder().encode(text).length;
  }
  let length = 0;
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i);
    if (code >= 0xd800 && code <= 0xdbff && i + 1 < text.length) {
      const next = text.charCodeAt(i + 1);
      if (next >= 0xdc00 && next <= 0xdfff) {
        length += 4;
        i += 1;
        continue;
      }
    }
    if (code < 0x80) length += 1;
    else if (code < 0x800) length += 2;
    else length += 3;
  }
  return length;
}

function isInternalMetaPath(posixPath: string): boolean {
  return posixPath.split('/').some((seg) => seg.toLowerCase() === '.lifemanager');
}

function hasDotPrefixedSegment(posixPath: string): boolean {
  return posixPath.split('/').some((seg) => seg.startsWith('.'));
}

function extractNoteTitle(posixPath: string): string {
  const fileName = posixPath.split('/').pop() ?? posixPath;
  return fileName.replace(/\.md$/i, '');
}

function cloneMeta(meta: MobileNoteMeta): MobileNoteMeta {
  return {
    tags: [...meta.tags],
    ...(meta.starred !== undefined ? { starred: meta.starred } : {}),
  };
}

/**
 * 规范化笔记相对 POSIX 路径，并拒绝路径穿越、绝对路径、盘符前缀与控制字符。
 */
export function normalizeNotePosixPath(rawPath: string): string {
  if (typeof rawPath !== 'string') {
    throw new Error('笔记路径必须是字符串');
  }
  const nfcPath = rawPath.normalize('NFC');
  if (CONTROL_CHAR_PATTERN.test(nfcPath)) {
    throw new Error('笔记路径包含非法控制字符');
  }
  const trimmed = nfcPath.trim();
  if (!trimmed) {
    throw new Error('笔记路径不能为空');
  }

  const slashNormalized = trimmed.replace(/\\/g, '/');
  if (slashNormalized.startsWith('/')) {
    throw new Error('笔记路径不能是绝对路径');
  }
  if (DRIVE_PREFIX_PATTERN.test(slashNormalized)) {
    throw new Error('笔记路径不能包含盘符前缀');
  }
  if (SCHEME_PREFIX_PATTERN.test(slashNormalized)) {
    throw new Error('笔记路径不能包含协议前缀');
  }
  if (slashNormalized.endsWith('/')) {
    throw new Error('笔记文件路径不能以斜杠结尾');
  }

  let withoutLeadingDot = slashNormalized;
  while (withoutLeadingDot.startsWith('./')) {
    withoutLeadingDot = withoutLeadingDot.slice(2);
  }

  const rawSegments = withoutLeadingDot.split('/');
  const segments: string[] = [];
  for (const segment of rawSegments) {
    if (!segment || segment === '.') {
      continue;
    }
    if (segment === '..') {
      throw new Error('笔记路径禁止包含上级目录跳转（..）');
    }
    if (DANGEROUS_OBJECT_KEYS.has(segment)) {
      throw new Error('笔记路径包含非法保留键名');
    }
    if (WINDOWS_ILLEGAL_CHAR_PATTERN.test(segment) || segment.includes(':')) {
      throw new Error('笔记路径包含 Windows 非法字符');
    }
    if (TRAILING_DOT_OR_SPACE_PATTERN.test(segment)) {
      throw new Error('笔记路径段不能以点号或空格结尾');
    }
    if (WINDOWS_RESERVED_NAME_PATTERN.test(segment)) {
      throw new Error('笔记路径不能使用系统保留名称');
    }
    segments.push(segment);
  }

  if (segments.length === 0) {
    throw new Error('笔记路径不能为空');
  }

  const normalized = segments.join('/');
  if (normalized.length > MAX_NOTE_PATH_LENGTH) {
    throw new Error('笔记路径总长度不能超过 255 个字符');
  }

  return normalized;
}

/** 纯内存笔记文件后端（供 Web、jsdom 测试及原生文件系统不可用时兜底）。 */
export function createInMemoryNotesBackend(): NotesFileBackend {
  const store = new Map<string, { content: string; updatedAt: string }>();

  return {
    async readText(relativePosixPath) {
      const normalized = normalizeNotePosixPath(relativePosixPath);
      const entry = store.get(normalized);
      return entry ? { content: entry.content, updatedAt: entry.updatedAt } : null;
    },

    async writeText(relativePosixPath, content, updatedAt) {
      const normalized = normalizeNotePosixPath(relativePosixPath);
      store.set(normalized, { content, updatedAt });
    },

    async deleteFile(relativePosixPath) {
      const normalized = normalizeNotePosixPath(relativePosixPath);
      return store.delete(normalized);
    },

    async listFiles() {
      return Array.from(store.entries())
        .map(([path, entry]) => ({ path, updatedAt: entry.updatedAt }))
        .sort((a, b) => a.path.localeCompare(b.path, 'zh-CN'));
    },

    async clear() {
      store.clear();
    },
  };
}

function stripTrailingSlash(uri: string): string {
  return uri.endsWith('/') ? uri.slice(0, -1) : uri;
}

function safeDecodeSegment(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

async function createExpoNotesBackend(): Promise<NotesFileBackend | null> {
  let fs: typeof import('expo-file-system');
  try {
    fs = await import('expo-file-system');
  } catch {
    return null;
  }
  const docDir = fs.Paths?.document;
  if (
    !docDir ||
    typeof docDir.uri !== 'string' ||
    docDir.uri.trim().length === 0 ||
    typeof docDir.create !== 'function' ||
    typeof docDir.list !== 'function' ||
    typeof fs.Directory !== 'function' ||
    typeof fs.File !== 'function'
  ) {
    return null;
  }

  const rootDir = new fs.Directory(docDir, NOTES_SANDBOX_DIR_NAME);
  if (typeof rootDir.create !== 'function' || typeof rootDir.list !== 'function') {
    return null;
  }
  rootDir.create({ intermediates: true, idempotent: true });
  if (!rootDir.exists) {
    throw new Error(`初始化原生笔记目录失败：${rootDir.uri}`);
  }

  const ensureParentDirectory = (segments: string[]): void => {
    if (segments.length <= 1) {
      rootDir.create({ intermediates: true, idempotent: true });
      return;
    }
    const parentDir = new fs.Directory(rootDir, ...segments.slice(0, -1));
    parentDir.create({ intermediates: true, idempotent: true });
  };

  const resolveFile = (relativePosixPath: string): InstanceType<typeof fs.File> => {
    const normalized = normalizeNotePosixPath(relativePosixPath);
    const segments = normalized.split('/');
    return new fs.File(rootDir, ...segments);
  };

  // 通过递归目录段拼装相对路径，规避 iOS /private/var 与 /var 前缀不一致导致漏列笔记。
  const collectFiles = (
    dir: InstanceType<typeof fs.Directory>,
    parentSegments: readonly string[] = [],
  ): NotesBackendFileRecord[] => {
    if (!dir.exists) {
      return [];
    }
    const results: NotesBackendFileRecord[] = [];
    for (const entry of dir.list()) {
      // Expo SDK 58 的 entry.name 已解码，仅在缺失/空白时从 URI 回退段单次解码，防止误伤字面 `%20` 等文件名。
      const decodedName =
        typeof entry.name === 'string' && entry.name.trim().length > 0
          ? entry.name
          : safeDecodeSegment(stripTrailingSlash(entry.uri).split('/').pop() ?? '');
      if (!decodedName) {
        continue;
      }
      const nextSegments = [...parentSegments, decodedName];
      if (entry instanceof fs.Directory) {
        results.push(...collectFiles(entry, nextSegments));
      } else if (entry instanceof fs.File) {
        let relative: string;
        try {
          relative = normalizeNotePosixPath(nextSegments.join('/'));
        } catch {
          continue;
        }
        const mtime = entry.lastModified ?? entry.modificationTime;
        results.push({
          path: relative,
          updatedAt: typeof mtime === 'number' ? new Date(mtime).toISOString() : undefined,
        });
      }
    }
    return results;
  };

  return {
    async readText(relativePosixPath) {
      const file = resolveFile(relativePosixPath);
      if (!file.exists) {
        return null;
      }
      const content = await file.text();
      const mtime = file.lastModified ?? file.modificationTime;
      return {
        content,
        updatedAt: typeof mtime === 'number' ? new Date(mtime).toISOString() : undefined,
      };
    },

    async writeText(relativePosixPath, content, _updatedAt) {
      const normalized = normalizeNotePosixPath(relativePosixPath);
      const segments = normalized.split('/');
      ensureParentDirectory(segments);
      const file = new fs.File(rootDir, ...segments);
      if (!file.exists) {
        file.create({ intermediates: true, overwrite: true });
      }
      await file.write(content);
    },

    async deleteFile(relativePosixPath) {
      const file = resolveFile(relativePosixPath);
      if (!file.exists) {
        return false;
      }
      file.delete();
      return true;
    },

    async listFiles() {
      return collectFiles(rootDir, []).sort((a, b) => a.path.localeCompare(b.path, 'zh-CN'));
    },

    async clear() {
      if (rootDir.exists) {
        for (const entry of rootDir.list()) {
          entry.delete();
        }
      }
      rootDir.create({ intermediates: true, idempotent: true });
    },
  };
}

function buildNestedNoteTree(
  files: Array<{ path: string; updatedAt: string }>,
): MobileNoteNode[] {
  const roots: MobileNoteNode[] = [];
  const dirMap = new Map<string, MobileNoteNode>();

  for (const file of files) {
    const parts = file.path.split('/');
    let currentChildren = roots;
    let currentPath = '';

    for (let i = 0; i < parts.length; i += 1) {
      const part = parts[i];
      const isFile = i === parts.length - 1;
      currentPath = currentPath ? `${currentPath}/${part}` : part;

      if (isFile) {
        currentChildren.push({
          path: file.path,
          name: extractNoteTitle(file.path),
          type: 'file',
          updatedAt: file.updatedAt,
        });
      } else {
        let dirNode = dirMap.get(currentPath);
        if (!dirNode) {
          dirNode = {
            path: currentPath,
            name: part,
            type: 'directory',
            children: [],
          };
          dirMap.set(currentPath, dirNode);
          currentChildren.push(dirNode);
        }
        currentChildren = dirNode.children ?? [];
        dirNode.children = currentChildren;
      }
    }
  }

  const sortNodes = (nodes: MobileNoteNode[]): MobileNoteNode[] => {
    nodes.sort((a, b) => a.path.localeCompare(b.path, 'zh-CN'));
    for (const node of nodes) {
      if (node.children) {
        sortNodes(node.children);
      }
    }
    return nodes;
  };

  return sortNodes(roots);
}

function assertWritableNotePath(rawPath: string): string {
  const normalized = normalizeNotePosixPath(rawPath);
  if (isInternalMetaPath(normalized)) {
    throw new Error('不能直接把内部元数据目录作为普通笔记写入');
  }
  if (hasDotPrefixedSegment(normalized)) {
    throw new Error('不能直接写入以点号开头的隐藏文件或目录');
  }
  return normalized;
}

/**
 * 创建移动端笔记文件系统适配层。
 * 优先懒加载 `expo-file-system` 读写 `<documentDirectory>/qingzhu-notes/`；
 * 当原生模块不可用（如 Web 或 Vitest/jsdom）时自动回退到纯内存后端。
 */
export function createNotesFilesystem(
  options: CreateNotesFilesystemOptions = {},
): MobileNotesFilesystem {
  void MOBILE_ANCHOR_DATE;
  const getNowIso = options.now ?? (() => new Date().toISOString());

  let backendPromise: Promise<NotesFileBackend> | null = options.backend
    ? Promise.resolve(options.backend)
    : null;
  let fsWriteQueue: Promise<unknown> = Promise.resolve();

  const withFsWriteLock = async <T>(fn: () => Promise<T>): Promise<T> => {
    const prev = fsWriteQueue;
    let release!: () => void;
    fsWriteQueue = new Promise<void>((resolve) => {
      release = resolve;
    });
    await prev;
    try {
      return await fn();
    } finally {
      release();
    }
  };

  const getBackend = async (): Promise<NotesFileBackend> => {
    if (!backendPromise) {
      backendPromise = createExpoNotesBackend()
        .then((nativeBackend) => nativeBackend ?? createInMemoryNotesBackend())
        .catch((error) => {
          backendPromise = null;
          throw error;
        });
    }
    return backendPromise;
  };

  const readMetaInternal = async (
    backend: NotesFileBackend,
  ): Promise<Record<string, MobileNoteMeta>> => {
    const entry = await backend.readText(NOTE_META_RELATIVE_PATH);
    if (!entry) {
      return {};
    }
    try {
      const parsed: unknown = JSON.parse(entry.content);
      if (!isPlainObject(parsed)) {
        return {};
      }
      const isEnvelope = isPlainObject(parsed.docs);
      const source: Record<string, unknown> = isPlainObject(parsed.docs)
        ? parsed.docs
        : parsed;
      const out: Record<string, MobileNoteMeta> = {};
      for (const [key, value] of Object.entries(source)) {
        if (DANGEROUS_OBJECT_KEYS.has(key)) {
          continue;
        }
        if (!isEnvelope && key === 'version') {
          continue;
        }
        if (!isPlainObject(value)) {
          continue;
        }
        const record = value as { tags?: unknown; starred?: unknown };
        const hasTags = Array.isArray(record.tags);
        const hasStarred = typeof record.starred === 'boolean';
        if (!isEnvelope && !hasTags && !hasStarred) {
          continue;
        }
        const tags = hasTags
          ? (record.tags as unknown[]).filter((tag): tag is string => typeof tag === 'string')
          : [];
        const starred = hasStarred ? (record.starred as boolean) : undefined;
        try {
          const normalizedKey = normalizeNotePosixPath(key);
          if (
            DANGEROUS_OBJECT_KEYS.has(normalizedKey) ||
            isInternalMetaPath(normalizedKey) ||
            hasDotPrefixedSegment(normalizedKey)
          ) {
            continue;
          }
          out[normalizedKey] = starred !== undefined ? { tags, starred } : { tags };
        } catch {
          // 跳过非法历史键名
        }
      }
      return out;
    } catch {
      return {};
    }
  };

  const writeMetaInternal = async (
    backend: NotesFileBackend,
    metaMap: Record<string, MobileNoteMeta>,
  ): Promise<void> => {
    const sorted: Record<string, MobileNoteMeta> = {};
    for (const key of Object.keys(metaMap).sort((a, b) => a.localeCompare(b, 'zh-CN'))) {
      if (DANGEROUS_OBJECT_KEYS.has(key)) {
        continue;
      }
      sorted[key] = cloneMeta(metaMap[key]);
    }
    await backend.writeText(
      NOTE_META_RELATIVE_PATH,
      JSON.stringify({ version: 1, docs: sorted }, null, 2),
      getNowIso(),
    );
  };

  const listNoteRecords = async (
    backend: NotesFileBackend,
  ): Promise<Array<{ path: string; updatedAt: string }>> => {
    const files = await backend.listFiles();
    const fallbackNow = getNowIso();
    return files
      .filter((entry) => !isInternalMetaPath(entry.path) && !hasDotPrefixedSegment(entry.path))
      .map((entry) => ({
        path: entry.path,
        updatedAt: entry.updatedAt ?? fallbackNow,
      }));
  };

  return {
    async listTree() {
      const backend = await getBackend();
      const files = await listNoteRecords(backend);
      return buildNestedNoteTree(files);
    },

    async readNote(relativePath) {
      const normalized = normalizeNotePosixPath(relativePath);
      if (isInternalMetaPath(normalized) || hasDotPrefixedSegment(normalized)) {
        return null;
      }
      const backend = await getBackend();
      const entry = await backend.readText(normalized);
      if (!entry) {
        return null;
      }
      const doc: MobileNoteDocument = {
        path: normalized,
        title: extractNoteTitle(normalized),
        content: entry.content,
        sha256: sha256Hex(entry.content),
        updatedAt: entry.updatedAt ?? getNowIso(),
      };
      return doc;
    },

    async writeNote(relativePath, content) {
      return withFsWriteLock(async () => {
        const normalized = assertWritableNotePath(relativePath);
        const backend = await getBackend();
        const timestamp = getNowIso();
        await backend.writeText(normalized, content, timestamp);
        return {
          path: normalized,
          title: extractNoteTitle(normalized),
          content,
          sha256: sha256Hex(content),
          updatedAt: timestamp,
        };
      });
    },

    async deleteNote(relativePath) {
      return withFsWriteLock(async () => {
        const normalized = assertWritableNotePath(relativePath);
        const backend = await getBackend();
        const deleted = await backend.deleteFile(normalized);
        if (!deleted) {
          return false;
        }
        const metaMap = await readMetaInternal(backend);
        if (Object.prototype.hasOwnProperty.call(metaMap, normalized)) {
          delete metaMap[normalized];
          await writeMetaInternal(backend, metaMap);
        }
        return true;
      });
    },

    async searchNotes(query) {
      const trimmed = query.trim().toLowerCase();
      if (!trimmed) {
        return [];
      }
      const backend = await getBackend();
      const files = await listNoteRecords(backend);
      const hits: MobileNoteSearchHit[] = [];

      for (const file of files) {
        const entry = await backend.readText(file.path);
        if (!entry) {
          continue;
        }
        const title = extractNoteTitle(file.path);
        if (title.toLowerCase().includes(trimmed)) {
          hits.push({
            path: file.path,
            title,
            excerpt: entry.content.slice(0, 80),
            matchType: 'title',
          });
          continue;
        }
        const lowerContent = entry.content.toLowerCase();
        const matchIndex = lowerContent.indexOf(trimmed);
        if (matchIndex >= 0) {
          const start = Math.max(0, matchIndex - 20);
          hits.push({
            path: file.path,
            title,
            excerpt: entry.content.slice(start, start + 80),
            matchType: 'content',
          });
        }
      }

      return hits;
    },

    async readMeta() {
      const backend = await getBackend();
      const metaMap = await readMetaInternal(backend);
      const out: Record<string, MobileNoteMeta> = {};
      for (const [key, value] of Object.entries(metaMap)) {
        out[key] = cloneMeta(value);
      }
      return out;
    },

    async writeMeta(relativePath, meta) {
      return withFsWriteLock(async () => {
        const normalized = assertWritableNotePath(relativePath);
        const backend = await getBackend();
        const metaMap = await readMetaInternal(backend);
        if (meta === null) {
          delete metaMap[normalized];
        } else {
          metaMap[normalized] = cloneMeta(meta);
        }
        await writeMetaInternal(backend, metaMap);
      });
    },

    async listFileDigests() {
      const backend = await getBackend();
      const files = await listNoteRecords(backend);
      const fallbackNow = getNowIso();
      const digests: MobileNoteFileDigest[] = [];
      for (const file of files) {
        const entry = await backend.readText(file.path);
        if (!entry) {
          continue;
        }
        digests.push({
          path: file.path,
          sha256: sha256Hex(entry.content),
          bytes: utf8ByteLength(entry.content),
          updatedAt: entry.updatedAt ?? fallbackNow,
        });
      }
      return digests;
    },

    async readAllRawFiles() {
      const backend = await getBackend();
      const files = await listNoteRecords(backend);
      const fallbackNow = getNowIso();
      const rawFiles: MobileNoteRawFile[] = [];
      for (const file of files) {
        const entry = await backend.readText(file.path);
        if (!entry) {
          continue;
        }
        rawFiles.push({
          path: file.path,
          content: entry.content,
          sha256: sha256Hex(entry.content),
          updatedAt: entry.updatedAt ?? fallbackNow,
        });
      }
      return rawFiles;
    },

    async seedNotes(files, meta) {
      return withFsWriteLock(async () => {
        const normalizedFiles: Array<[string, string]> = [];
        for (const [rawPath, content] of Object.entries(files)) {
          normalizedFiles.push([assertWritableNotePath(rawPath), content]);
        }
        const normalizedMeta: Array<[string, MobileNoteMeta]> = [];
        if (meta) {
          for (const [rawPath, entry] of Object.entries(meta)) {
            normalizedMeta.push([assertWritableNotePath(rawPath), cloneMeta(entry)]);
          }
        }
        const backend = await getBackend();
        const timestamp = getNowIso();
        for (const [normalized, content] of normalizedFiles) {
          await backend.writeText(normalized, content, timestamp);
        }
        if (meta) {
          const metaMap = await readMetaInternal(backend);
          for (const [normalized, entry] of normalizedMeta) {
            metaMap[normalized] = entry;
          }
          await writeMetaInternal(backend, metaMap);
        }
      });
    },

    async clearAllNotes() {
      return withFsWriteLock(async () => {
        const backend = await getBackend();
        await backend.clear();
      });
    },
  };
}
