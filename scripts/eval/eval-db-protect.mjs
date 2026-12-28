// LifeManager 评测数据保护脚本：备份 / 恢复 / 校验数据库、配置与可选笔记目录 + MD5 比对。
// 口径来源：docs/ai/MODULES/ai-assistant.md §4.8 与 docs/ai/GUARDRAILS.md（2026-12-11 升级版）。
// 用法：
//   node scripts/eval/eval-db-protect.mjs backup  --tag <tag> [--include-notes] [--app-dir <dir>] [--backup-root <dir>]
//   node scripts/eval/eval-db-protect.mjs restore --tag <tag> [--include-notes] [--app-dir <dir>] [--backup-root <dir>]
//   node scripts/eval/eval-db-protect.mjs verify  --tag <tag> [--backup-root <dir>]
//   node scripts/eval/eval-db-protect.mjs status  --tag <tag> [--backup-root <dir>]
import { createHash } from 'node:crypto';
import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import {
  copyFile,
  mkdir,
  readdir,
  readFile,
  rename,
  rm,
  stat,
  writeFile,
} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '../..');
const ANCHOR_DATE = '2026-12-11';

const args = process.argv.slice(2);
const command = args[0];

const getArg = (name, fallback = null) => {
  const eqPrefix = `--${name}=`;
  for (let i = 1; i < args.length; i += 1) {
    const token = args[i];
    if (token === `--${name}` && args[i + 1] && !args[i + 1].startsWith('--')) {
      return args[i + 1];
    }
    if (token.startsWith(eqPrefix)) {
      return token.slice(eqPrefix.length);
    }
  }
  return fallback;
};

const hasFlag = (name) => args.includes(`--${name}`);

const tag = getArg('tag');
const customAppDir = getArg('app-dir');
const customBackupRoot = getArg('backup-root');
const customNotesDir = getArg('notes-dir');
const includeNotes = hasFlag('include-notes');

const DEFAULT_APP_DIR = process.env.APPDATA
  ? path.join(process.env.APPDATA, 'lifemanager')
  : null;
const APP_DIR = customAppDir ? path.resolve(customAppDir) : DEFAULT_APP_DIR;
const BACKUP_ROOT = customBackupRoot
  ? path.resolve(customBackupRoot)
  : path.join(repoRoot, 'artifacts');
const BACKUP_DIR = tag ? path.join(BACKUP_ROOT, `eval-backup-${tag}`) : null;

const DB_FILE = APP_DIR ? path.join(APP_DIR, 'lifemanager.db') : null;
const CONFIG_FILE = APP_DIR ? path.join(APP_DIR, 'config.json') : null;

const usage = () => {
  console.error(
    '用法：node scripts/eval/eval-db-protect.mjs <backup|restore|verify|status> --tag <tag> [--include-notes] [--app-dir <dir>] [--backup-root <dir>]',
  );
  process.exit(2);
};

if (!['backup', 'restore', 'verify', 'status'].includes(command) || !tag) {
  usage();
}

const md5Of = async (file) => {
  const buf = await readFile(file);
  return createHash('md5').update(buf).digest('hex');
};

const runPowerShellJson = async (psCommand) => {
  const candidates = ['pwsh', 'powershell.exe'];
  for (const bin of candidates) {
    try {
      const { stdout } = await execFileAsync(
        bin,
        ['-NoProfile', '-Command', psCommand],
        { timeout: 15000 },
      );
      return stdout.trim();
    } catch (error) {
      if (error && error.code === 'ENOENT' && bin === 'pwsh') {
        continue;
      }
      return '';
    }
  }
  return '';
};

// 生命体探测：仅查 electron.exe / Qingzhu.exe / LifeManager.exe 且命令行含对应路径，避免误伤工具链 node.exe。
const detectAppProcesses = async () => {
  if (process.platform !== 'win32') return [];
  const text = await runPowerShellJson(
    "Get-CimInstance Win32_Process | Where-Object { ($_.Name -eq 'electron.exe' -or $_.Name -eq 'Qingzhu.exe' -or $_.Name -eq 'LifeManager.exe') -and ($_.CommandLine -like '*Qingzhu*' -or $_.CommandLine -like '*LifeManager*') } | Select-Object ProcessId, Name | ConvertTo-Json -Compress",
  );
  if (!text) return [];
  try {
    const parsed = JSON.parse(text);
    return Array.isArray(parsed) ? parsed : [parsed];
  } catch {
    return [];
  }
};

// 文件锁探测：Windows 下 SQLite 持有的文件 rename 会失败（EPERM/EBUSY）。
const isFileLocked = async (file) => {
  if (process.platform !== 'win32' || !existsSync(file)) return false;
  const probe = `${file}.lock-probe`;
  try {
    await rename(file, probe);
  } catch {
    return true;
  }
  try {
    await rename(probe, file);
  } catch (error) {
    throw new Error(
      `文件锁探测后无法改回原名：${file} -> ${probe}（${error.message}）。请手工把 .lock-probe 改回原文件名。`,
    );
  }
  return false;
};

const isDefaultRealAppDir = () => {
  if (!APP_DIR || !DEFAULT_APP_DIR) return false;
  return path.resolve(APP_DIR).toLowerCase() === path.resolve(DEFAULT_APP_DIR).toLowerCase();
};

const assertAppNotRunning = async () => {
  if (isDefaultRealAppDir()) {
    const processes = await detectAppProcesses();
    if (processes.length > 0) {
      console.error(
        `拒绝执行：检测到 青竹 应用进程仍在运行（${processes.map((p) => `${p.Name}:${p.ProcessId}`).join(', ')}）。`,
      );
      console.error('请先完全退出 青竹（含托盘退出与专注悬浮窗），再执行本命令。');
      process.exit(1);
    }
  }
  if (DB_FILE && (await isFileLocked(DB_FILE))) {
    console.error(`拒绝执行：${DB_FILE} 被占用（数据库文件锁定）。请先完全退出 青竹 应用。`);
    process.exit(1);
  }
};

const readRecordedMd5 = async (dir, label) => {
  const md5File = path.join(dir, `${label}.md5`);
  const text = (await readFile(md5File, 'utf8')).trim();
  const recorded = text.split(/\s+/)[0];
  if (!/^[0-9a-f]{32}$/.test(recorded)) {
    throw new Error(`${md5File} 内容不是合法 md5：${text}`);
  }
  return recorded;
};

const writeRecordedMd5 = async (dir, label, md5) => {
  await writeFile(path.join(dir, `${label}.md5`), `${md5}  ${label}\n`, 'utf8');
};

const resolveNotesDirFromConfig = async () => {
  if (customNotesDir) {
    return path.resolve(customNotesDir);
  }
  if (CONFIG_FILE && existsSync(CONFIG_FILE)) {
    try {
      const cfg = JSON.parse(await readFile(CONFIG_FILE, 'utf8'));
      if (typeof cfg?.notesRootPath === 'string' && cfg.notesRootPath.trim()) {
        return path.resolve(cfg.notesRootPath.trim());
      }
    } catch {
      // ignore invalid config json
    }
  }
  return path.join(os.homedir(), 'Documents', 'LifeManager', 'Notes');
};

const listFilesRecursively = async (rootDir, baseDir = rootDir) => {
  if (!existsSync(rootDir)) return [];
  const entries = await readdir(rootDir, { withFileTypes: true });
  const results = [];
  for (const entry of entries) {
    const full = path.join(rootDir, entry.name);
    if (entry.isDirectory()) {
      results.push(...(await listFilesRecursively(full, baseDir)));
    } else if (entry.isFile()) {
      const rel = path.relative(baseDir, full).split(path.sep).join('/');
      results.push({ full, rel });
    }
  }
  return results.sort((a, b) => a.rel.localeCompare(b.rel));
};

const buildProtectedTargets = () => [
  { label: 'lifemanager.db', file: DB_FILE, required: true },
  { label: 'config.json', file: CONFIG_FILE, required: false },
];

const backup = async () => {
  if (!APP_DIR || !BACKUP_DIR) {
    throw new Error('无法解析应用数据目录或备份目录');
  }
  await assertAppNotRunning();
  await mkdir(BACKUP_DIR, { recursive: true });

  const backedFiles = [];
  for (const { label, file, required } of buildProtectedTargets()) {
    if (!file || !existsSync(file)) {
      if (required) {
        throw new Error(`未找到待备份的核心文件：${file}`);
      }
      continue;
    }
    const target = path.join(BACKUP_DIR, label);
    await copyFile(file, target);
    const md5 = await md5Of(target);
    await writeRecordedMd5(BACKUP_DIR, label, md5);
    backedFiles.push({ label, md5, size: (await stat(target)).size });
    console.log(`[backup] ${label} md5=${md5}`);
  }

  let notesRootPath = null;
  const notesFiles = [];
  if (includeNotes) {
    notesRootPath = await resolveNotesDirFromConfig();
    const notesSnapshotRoot = path.join(BACKUP_DIR, 'notes-snapshot');
    await rm(notesSnapshotRoot, { recursive: true, force: true });
    if (existsSync(notesRootPath)) {
      const discovered = await listFilesRecursively(notesRootPath);
      for (const item of discovered) {
        const dest = path.join(notesSnapshotRoot, item.rel);
        await mkdir(path.dirname(dest), { recursive: true });
        await copyFile(item.full, dest);
        const md5 = await md5Of(dest);
        notesFiles.push({ relativePath: item.rel, md5 });
      }
    }
    console.log(`[backup] notes-snapshot (${notesFiles.length} 个文件) <= ${notesRootPath}`);
  }

  const manifest = {
    version: 2,
    tag,
    anchorDate: ANCHOR_DATE,
    createdAt: new Date().toISOString(),
    appDir: APP_DIR,
    files: backedFiles,
    notesIncluded: includeNotes,
    notesRootPath,
    notesFiles,
  };
  await writeFile(
    path.join(BACKUP_DIR, 'manifest.json'),
    `${JSON.stringify(manifest, null, 2)}\n`,
    'utf8',
  );
  console.log(`[backup] 完成（锚定日期 ${ANCHOR_DATE}）：${BACKUP_DIR}`);
};

const verifyBackup = async () => {
  if (!BACKUP_DIR || !existsSync(BACKUP_DIR)) {
    throw new Error(`备份目录不存在：${BACKUP_DIR}`);
  }

  const manifestPath = path.join(BACKUP_DIR, 'manifest.json');
  if (existsSync(manifestPath)) {
    const manifest = JSON.parse(await readFile(manifestPath, 'utf8'));
    const files = Array.isArray(manifest.files) ? manifest.files : [];
    if (files.length === 0) {
      throw new Error(`manifest.json 未记录任何核心文件：${manifestPath}`);
    }
    for (const item of files) {
      const backupFile = path.join(BACKUP_DIR, item.label);
      if (!existsSync(backupFile)) {
        throw new Error(`备份文件缺失：${backupFile}`);
      }
      const current = await md5Of(backupFile);
      const recordedMd5File = await readRecordedMd5(BACKUP_DIR, item.label);
      if (current !== item.md5 || current !== recordedMd5File) {
        throw new Error(
          `备份文件 md5 不一致：${item.label}（当前 ${current} / manifest ${item.md5} / .md5 ${recordedMd5File}）`,
        );
      }
      console.log(`[verify] ${item.label} 备份完好=true（${current}）`);
    }

    if (manifest.notesIncluded) {
      const notesSnapshotRoot = path.join(BACKUP_DIR, 'notes-snapshot');
      for (const noteEntry of manifest.notesFiles ?? []) {
        const snapFile = path.join(notesSnapshotRoot, noteEntry.relativePath);
        if (!existsSync(snapFile)) {
          throw new Error(`笔记备份文件缺失：${snapFile}`);
        }
        const current = await md5Of(snapFile);
        if (current !== noteEntry.md5) {
          throw new Error(`笔记备份 md5 不一致：${noteEntry.relativePath}`);
        }
      }
      console.log(`[verify] notes-snapshot 备份完好=true（${(manifest.notesFiles ?? []).length} 个文件）`);
    }
    return manifest;
  }

  // 兼容无 manifest.json 的历史备份目录
  for (const { label } of buildProtectedTargets()) {
    const backupFile = path.join(BACKUP_DIR, label);
    if (!existsSync(backupFile)) continue;
    const current = await md5Of(backupFile);
    const recorded = await readRecordedMd5(BACKUP_DIR, label);
    const ok = current === recorded;
    console.log(`[verify] ${label} 备份完好=${ok}（当前 ${current} / 记录 ${recorded}）`);
    if (!ok) {
      throw new Error(`备份文件与备份时 md5 不一致：${label}。备份可能被篡改或损坏，请勿用于恢复。`);
    }
  }
  return null;
};

const restore = async () => {
  if (!APP_DIR || !BACKUP_DIR) {
    throw new Error('无法解析应用数据目录或备份目录');
  }
  await assertAppNotRunning();
  const manifest = await verifyBackup();

  for (const { label, file } of buildProtectedTargets()) {
    const backupFile = path.join(BACKUP_DIR, label);
    if (!file || !existsSync(backupFile)) continue;
    await mkdir(path.dirname(file), { recursive: true });
    await copyFile(backupFile, file);
    const restored = await md5Of(file);
    const recorded = await readRecordedMd5(BACKUP_DIR, label);
    const ok = restored === recorded;
    console.log(`[restore] ${label} 恢复后 md5 一致=${ok}（${restored}）`);
    if (!ok) {
      throw new Error(`恢复后 md5 与备份不一致：${label}。请检查磁盘写入是否正常。`);
    }
  }

  if (includeNotes || manifest?.notesIncluded) {
    const targetNotesRoot = customNotesDir
      ? path.resolve(customNotesDir)
      : manifest?.notesRootPath ?? (await resolveNotesDirFromConfig());
    const notesSnapshotRoot = path.join(BACKUP_DIR, 'notes-snapshot');
    if (targetNotesRoot && existsSync(notesSnapshotRoot)) {
      await rm(targetNotesRoot, { recursive: true, force: true });
      await mkdir(targetNotesRoot, { recursive: true });
      const snapFiles = await listFilesRecursively(notesSnapshotRoot);
      for (const item of snapFiles) {
        const dest = path.join(targetNotesRoot, item.rel);
        await mkdir(path.dirname(dest), { recursive: true });
        await copyFile(item.full, dest);
      }
      console.log(`[restore] notes-snapshot 已恢复 ${snapFiles.length} 个文件 => ${targetNotesRoot}`);
    }
  }

  console.log(`[restore] 完成：已从 ${BACKUP_DIR} 恢复。`);
};

const verify = async () => {
  await verifyBackup();
  console.log('[verify] 备份目录完好，可用于恢复。');
};

const status = async () => {
  const manifest = await verifyBackup();
  console.log(
    JSON.stringify({
      ok: true,
      tag,
      anchorDate: manifest?.anchorDate ?? ANCHOR_DATE,
      backupDir: BACKUP_DIR,
      files: manifest?.files ?? [],
      notesIncluded: Boolean(manifest?.notesIncluded),
      notesCount: manifest?.notesFiles?.length ?? 0,
    }),
  );
};

try {
  if (command === 'backup') await backup();
  else if (command === 'restore') await restore();
  else if (command === 'status') await status();
  else await verify();
} catch (error) {
  console.error(`[eval-db-protect] 失败：${error.message}`);
  process.exit(1);
}
