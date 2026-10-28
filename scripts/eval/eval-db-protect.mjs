// LifeManager 评测数据保护脚本：备份 / 恢复 %APPDATA%/lifemanager 数据 + md5 比对。
// 口径来源：docs/ai/MODULES/ai-assistant.md §4.8（2026-10-18 SQLite 迁移后生效）。
// 用法：
//   node scripts/eval/eval-db-protect.mjs backup  --tag <tag>   # 复制 lifemanager.db + config.json 到 artifacts/eval-backup-<tag>/ 并记录 md5
//   node scripts/eval/eval-db-protect.mjs restore --tag <tag>   # 校验备份 md5 后恢复，恢复后再比对
//   node scripts/eval/eval-db-protect.mjs verify --tag <tag>    # 只校验备份完好，不动线上文件
import { createHash } from 'node:crypto';
import { copyFile, mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '../..');

const args = process.argv.slice(2);
const command = args[0];
const tagIdx = args.indexOf('--tag');
const tag = tagIdx >= 0 ? args[tagIdx + 1] : null;

const APP_DIR = process.env.APPDATA
  ? path.join(process.env.APPDATA, 'lifemanager')
  : null;
const DB_FILE = APP_DIR ? path.join(APP_DIR, 'lifemanager.db') : null;
const CONFIG_FILE = APP_DIR ? path.join(APP_DIR, 'config.json') : null;
const BACKUP_DIR = tag ? path.join(repoRoot, 'artifacts', `eval-backup-${tag}`) : null;

const PROTECTED_FILES = [
  { label: 'lifemanager.db', file: DB_FILE },
  { label: 'config.json', file: CONFIG_FILE },
];

const usage = () => {
  console.error('用法：node scripts/eval/eval-db-protect.mjs <backup|restore|verify> --tag <tag>');
  process.exit(2);
};

if (!['backup', 'restore', 'verify'].includes(command) || !tag) {
  usage();
}

const md5Of = async (file) => {
  const buf = await readFile(file);
  return createHash('md5').update(buf).digest('hex');
};

// 生命体探测：electron.exe / LifeManager.exe 且命令行含 LifeManager 路径。
// 只查 electron 可执行名，避免误伤 vitest / 工具链 node.exe（它们的命令行也可能含 LifeManager 目录名）。
const detectAppProcesses = async () => {
  if (process.platform !== 'win32') return [];
  try {
    const { stdout } = await execFileAsync('powershell.exe', [
      '-NoProfile', '-Command',
      "Get-CimInstance Win32_Process | Where-Object { ($_.Name -eq 'electron.exe' -or $_.Name -eq 'LifeManager.exe') -and $_.CommandLine -like '*LifeManager*' } | Select-Object ProcessId, Name | ConvertTo-Json -Compress",
    ], { timeout: 15000 });
    const text = stdout.trim();
    if (!text) return [];
    const parsed = JSON.parse(text);
    return Array.isArray(parsed) ? parsed : [parsed];
  } catch {
    // 探测失败不阻断，靠下面的文件锁探测兜底
    return [];
  }
};

// 文件锁探测：Windows 下 SQLite 持有的文件 rename 会失败（EPERM/EBUSY）。
// 原子性：rename 成功立即改回；只有进程崩溃在两步之间才会留下 .lock-probe 文件（下次运行会提示手工恢复）。
const isFileLocked = async (file) => {
  if (process.platform !== 'win32') return false;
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

const assertAppNotRunning = async () => {
  const processes = await detectAppProcesses();
  if (processes.length > 0) {
    console.error(`拒绝执行：检测到 LifeManager 应用进程仍在运行（${processes.map((p) => `${p.Name}:${p.ProcessId}`).join(', ')}）。`);
    console.error('请先完全退出 LifeManager（含托盘退出与专注悬浮窗），再执行本命令。');
    process.exit(1);
  }
  if (DB_FILE && (await isFileLocked(DB_FILE))) {
    console.error(`拒绝执行：${DB_FILE} 被占用（数据库文件锁定）。请先完全退出 LifeManager 应用。`);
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

const backup = async () => {
  await assertAppNotRunning();
  await mkdir(BACKUP_DIR, { recursive: true });
  for (const { label, file } of PROTECTED_FILES) {
    await copyFile(file, path.join(BACKUP_DIR, label));
    const md5 = await md5Of(path.join(BACKUP_DIR, label));
    await writeRecordedMd5(BACKUP_DIR, label, md5);
    console.log(`[backup] ${label} md5=${md5}`);
  }
  console.log(`[backup] 完成：${BACKUP_DIR}`);
};

const verifyBackup = async () => {
  for (const { label, file } of PROTECTED_FILES) {
    const backupFile = path.join(BACKUP_DIR, label);
    const current = await md5Of(backupFile);
    const recorded = await readRecordedMd5(BACKUP_DIR, label);
    const ok = current === recorded;
    console.log(`[verify] ${label} 备份完好=${ok}（当前 ${current} / 记录 ${recorded}）`);
    if (!ok) {
      throw new Error(`备份文件与备份时 md5 不一致：${label}。备份可能被篡改或损坏，请勿用于恢复。`);
    }
    void file;
  }
};

const restore = async () => {
  await assertAppNotRunning();
  await verifyBackup();
  for (const { label, file } of PROTECTED_FILES) {
    const backupFile = path.join(BACKUP_DIR, label);
    await copyFile(backupFile, file);
    const restored = await md5Of(file);
    const recorded = await readRecordedMd5(BACKUP_DIR, label);
    const ok = restored === recorded;
    console.log(`[restore] ${label} 恢复后 md5 一致=${ok}（${restored}）`);
    if (!ok) {
      throw new Error(`恢复后 md5 与备份不一致：${label}。请检查磁盘写入是否正常。`);
    }
  }
  console.log(`[restore] 完成：已从 ${BACKUP_DIR} 恢复。`);
};

const verify = async () => {
  await verifyBackup();
  console.log('[verify] 备份目录完好，可用于恢复。');
};

try {
  if (command === 'backup') await backup();
  else if (command === 'restore') await restore();
  else await verify();
} catch (error) {
  console.error(`[eval-db-protect] 失败：${error.message}`);
  process.exit(1);
}
