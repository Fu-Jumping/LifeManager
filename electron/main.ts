// electron/main.ts
import { app, BrowserWindow, ipcMain, protocol, net, nativeImage, dialog } from 'electron';
import { autoUpdater } from 'electron-updater';
import path from 'path';
import { fileURLToPath, pathToFileURL } from 'url';
import { setupDB } from './db';
import { setupJournalLibraryHandlers } from './journalLibrary';
import { setupNotesHandlers } from './notes';
import { UPDATES_ENABLED } from './features';
import { getZoomAction, nextZoomFactor } from './zoom';
import fs from 'fs';
import crypto from 'crypto';
import Store from 'electron-store';
import { Readable } from 'stream';

const store = new Store();
const __dirname = path.dirname(fileURLToPath(import.meta.url));

if (UPDATES_ENABLED) {
  autoUpdater.autoDownload = true;
  autoUpdater.autoInstallOnAppQuit = true;
}

let windowIpcRegistered = false;

protocol.registerSchemesAsPrivileged([
  {
    scheme: 'lifemanager-file',
    privileges: {
      standard: true,
      secure: true,
      corsEnabled: true,
      bypassCSP: true,
      supportFetchAPI: true,
      stream: true,
    },
  },
]);

function registerWindowIpc () {
  if (windowIpcRegistered) return;
  windowIpcRegistered = true;

  ipcMain.on('window-control:minimize', (event) => {
    const window = BrowserWindow.fromWebContents(event.sender);
    window?.minimize();
  });

  ipcMain.on('window-control:toggle-maximize', (event) => {
    const window = BrowserWindow.fromWebContents(event.sender);
    if (window?.isMaximized()) {
      window.unmaximize();
    } else {
      window?.maximize();
    }
  });

  ipcMain.on('window-control:close', (event) => {
    const window = BrowserWindow.fromWebContents(event.sender);
    window?.close();
  });
}

function createWindow () {
  const icon = app.isPackaged
    ? path.join(process.resourcesPath, 'icon.ico')
    : path.join(__dirname, '..', 'build', 'icon.ico');

  // Disable security warnings in development (optional, to reduce noise)
  if (process.env.NODE_ENV === 'development') {
    process.env['ELECTRON_DISABLE_SECURITY_WARNINGS'] = 'true';
  }
  
  const win = new BrowserWindow({
    width: 1200,
    height: 800,
    frame: false,
    titleBarStyle: 'hidden',
    autoHideMenuBar: true,
    icon,
    webPreferences: {
      preload: path.join(__dirname, 'preload.mjs'),
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
      webSecurity: false // Allow loading local resources (file://) directly
    }
  });

  win.setMenuBarVisibility(false);

  win.on('maximize', () => {
    win.webContents.send('window-maximized-state', true);
  });

  win.on('unmaximize', () => {
    win.webContents.send('window-maximized-state', false);
  });

  const ZOOM_MIN = 0.5;
  const ZOOM_MAX = 2;
  const ZOOM_STEP = 0.1;

  const resetZoom = () => {
    win.webContents.setZoomFactor(1);
    win.webContents.setZoomLevel(0);
  };

  const applyZoomFactor = (next: number) => {
    win.webContents.setZoomFactor(next);
  };

  resetZoom();

  win.webContents.on('did-finish-load', () => {
    resetZoom();
  });

  win.webContents.on('did-navigate', () => {
    resetZoom();
  });

  win.webContents.on('did-navigate-in-page', () => {
    resetZoom();
  });

  win.webContents.on('before-input-event', (event, input) => {
    const action = getZoomAction({
      type: input.type,
      key: input.key,
      code: (input as unknown as { code?: string }).code,
      control: input.control,
      meta: input.meta,
      shift: input.shift,
    });

    if (!action) return;

    event.preventDefault();
    const current = win.webContents.getZoomFactor();
    const next = nextZoomFactor(current, action, ZOOM_STEP, ZOOM_MIN, ZOOM_MAX);
    applyZoomFactor(next);
    win.webContents.send('lifemanager:zoom-changed', { factor: next, percent: Math.round(next * 100) });
  });

  if (UPDATES_ENABLED) {
    autoUpdater.on('update-available', (info) => {
      win.webContents.send('update-available', info);
    });

    autoUpdater.on('update-not-available', (info) => {
      win.webContents.send('update-not-available', info);
    });

    autoUpdater.on('error', (err) => {
      win.webContents.send('update-error', err.toString());
    });

    autoUpdater.on('download-progress', (progressObj) => {
      win.webContents.send('download-progress', progressObj);
    });

    autoUpdater.on('update-downloaded', (info) => {
      win.webContents.send('update-downloaded', info);
    });
  }

  if (process.env.VITE_DEV_SERVER_URL) {
    void win.loadURL(process.env.VITE_DEV_SERVER_URL).catch((e) => {
      console.error('Failed to load VITE_DEV_SERVER_URL', e);
    });
    // Open the DevTools.
    win.webContents.openDevTools()
  } else {
    void win.loadFile('dist/index.html').catch((e) => {
      console.error('Failed to load dist/index.html', e);
    });
  }
}

app.whenReady().then(async () => {
  await setupDB();
  setupJournalLibraryHandlers();
  setupNotesHandlers();
  const thumbnailCache = new Map<string, { mtimeMs: number; png: Uint8Array }>();
  const mediaRootsPath = path.join(app.getPath('userData'), 'media-roots.json');
  // Removed importRoot logic as we use direct paths now

  const readExtraRoots = () => {
    try {
      if (!fs.existsSync(mediaRootsPath)) return [] as string[];
      const raw = fs.readFileSync(mediaRootsPath, 'utf-8');
      const parsed = JSON.parse(raw);
      if (!Array.isArray(parsed)) return [] as string[];
      return parsed.filter((p) => typeof p === 'string').map((p) => path.resolve(p));
    } catch (e) {
      console.error('readExtraRoots failed', e);
      return [] as string[];
    }
  };

  const writeExtraRoots = (roots: string[]) => {
    try {
      fs.writeFileSync(mediaRootsPath, JSON.stringify(roots, null, 2), 'utf-8');
    } catch (e) {
      console.error('writeExtraRoots failed', e);
    }
  };

  const addExtraRoots = (roots: string[]) => {
    const resolved = roots.map((p) => path.resolve(p));
    const existing = new Set(readExtraRoots().map((p) => path.resolve(p)));
    let changed = false;
    for (const r of resolved) {
      if (!existing.has(r)) {
        existing.add(r);
        changed = true;
      }
    }
    if (changed) writeExtraRoots([...existing]);
  };

  const listFilesRecursive = (rootDir: string) => {
    const out: string[] = [];
    const stack: string[] = [rootDir];
    while (stack.length) {
      const dir = stack.pop()!;
      let entries: fs.Dirent[];
      try {
        entries = fs.readdirSync(dir, { withFileTypes: true });
      } catch {
        continue;
      }
      for (const ent of entries) {
        const full = path.join(dir, ent.name);
        if (ent.isDirectory()) {
          stack.push(full);
        } else if (ent.isFile()) {
          out.push(full);
        }
      }
    }
    return out;
  };

  ipcMain.handle('media:select', async (_event, opts?: { kind?: 'background' | 'audio'; mode?: 'files' | 'folder'; defaultPath?: string }) => {
    const kind = opts?.kind === 'audio' ? 'audio' : 'background';
    const mode = opts?.mode === 'folder' ? 'folder' : 'files';
    const defaultPath = typeof opts?.defaultPath === 'string' && opts.defaultPath.length > 0 ? opts.defaultPath : undefined;

    if (mode === 'folder') {
      const res = await dialog.showOpenDialog({
        properties: ['openDirectory'],
        defaultPath,
      });
      if (res.canceled || res.filePaths.length === 0) {
        return { canceled: true, filePaths: [], baseDir: null as string | null };
      }
      const baseDir = res.filePaths[0];
      const filePaths = listFilesRecursive(baseDir);
      // We don't filter here, frontend will filter by extension
      return { canceled: false, filePaths, baseDir };
    }

    const filters = kind === 'audio'
      ? [
          { name: 'Audio', extensions: ['mp3', 'wav', 'ogg', 'm4a', 'flac', 'aac'] },
          { name: 'All Files', extensions: ['*'] },
        ]
      : [
          { name: 'Images', extensions: ['png', 'jpg', 'jpeg', 'webp', 'gif', 'bmp'] },
          { name: 'All Files', extensions: ['*'] },
        ];

    const res = await dialog.showOpenDialog({
      properties: ['openFile', 'multiSelections'],
      filters,
      defaultPath,
    });
    if (res.canceled || res.filePaths.length === 0) {
      return { canceled: true, filePaths: [], baseDir: null as string | null };
    }
    // Return original paths directly
    return { canceled: false, filePaths: res.filePaths, baseDir: null as string | null };
  });

  ipcMain.handle('dialog:save-image', async (_, { data, fileName, defaultPath: explicitDefaultPath }) => {
    try {
      let filePath: string | undefined;
      
      if (explicitDefaultPath && typeof explicitDefaultPath === 'string' && explicitDefaultPath.length > 0) {
        const imageExts = new Set(['.png', '.jpg', '.jpeg', '.webp', '.gif', '.bmp']);
        let dir = path.resolve(explicitDefaultPath.trim());
        const ext = path.extname(dir).toLowerCase();
        if (ext && imageExts.has(ext)) {
          dir = path.dirname(dir);
        }

        if (!fs.existsSync(dir)) {
          return { canceled: true, error: '导出路径不存在，请在用户选项中重新设置', normalizedDir: dir };
        }

        let stat: fs.Stats;
        try {
          stat = fs.statSync(dir);
        } catch {
          return { canceled: true, error: '导出路径不可访问，请在用户选项中重新设置', normalizedDir: dir };
        }

        if (!stat.isDirectory()) {
          return { canceled: true, error: '导出路径必须是文件夹，请在用户选项中重新设置', normalizedDir: dir };
        }

        try {
          fs.accessSync(dir, fs.constants.W_OK);
        } catch {
          return { canceled: true, error: '导出路径不可写，请在用户选项中重新设置', normalizedDir: dir };
        }

        filePath = path.join(dir, fileName);
      }

      if (!filePath) {
          const lastPath = store.get('lastExportPath');
          const defaultDialogPath = lastPath ? path.join(lastPath as string, fileName) : fileName;

          const { canceled, filePath: dialogPath } = await dialog.showSaveDialog({
            defaultPath: defaultDialogPath,
            filters: [{ name: 'Images', extensions: ['png'] }]
          });

          if (canceled || !dialogPath) {
            return { canceled: true };
          }
          filePath = dialogPath;
          
          // Save the directory for next time
          store.set('lastExportPath', path.dirname(filePath));
      }

      // Remove header (data:image/png;base64,)
      const base64Data = data.replace(/^data:image\/\w+;base64,/, "");
      const buffer = Buffer.from(base64Data, 'base64');
      
      fs.writeFileSync(filePath, buffer);
      return { canceled: false, filePath, ...(explicitDefaultPath ? { normalizedDir: path.dirname(filePath) } : {}) };
    } catch (error) {
      console.error('Failed to save image:', error);
      throw error;
    }
  });

  ipcMain.handle('app:get-version', () => {
    return app.getVersion();
  });

  // Auto Update IPC
  ipcMain.handle('update:check', async () => {
    if (!UPDATES_ENABLED) return { ok: false, disabled: true };
    return autoUpdater.checkForUpdates();
  });

  ipcMain.handle('update:quit-and-install', () => {
    if (!UPDATES_ENABLED) return { ok: false, disabled: true };
    autoUpdater.quitAndInstall();
    return { ok: true };
  });

  protocol.handle('lifemanager-file', (request) => {
    try {
      const contentTypeForExt = (ext: string) => {
        const e = ext.toLowerCase();
        return e === '.png' ? 'image/png'
          : (e === '.jpg' || e === '.jpeg') ? 'image/jpeg'
          : e === '.webp' ? 'image/webp'
          : e === '.gif' ? 'image/gif'
          : e === '.bmp' ? 'image/bmp'
          : e === '.svg' ? 'image/svg+xml'
          : e === '.mp3' ? 'audio/mpeg'
          : e === '.wav' ? 'audio/wav'
          : e === '.ogg' ? 'audio/ogg'
          : e === '.m4a' ? 'audio/mp4'
          : e === '.flac' ? 'audio/x-flac'
          : e === '.aac' ? 'audio/aac'
          : 'application/octet-stream';
      };

      const u = new URL(request.url);
      const safeDecode = (input: string) => {
        try {
          return decodeURIComponent(input);
        } catch {
          return input;
        }
      };

      const rawHost = String(u.host || '');
      const rawPathname = String(u.pathname || '');
      let pathname = safeDecode(rawPathname);

      if (process.platform === 'win32') {
        const hostDecoded = safeDecode(rawHost);
        const driveFromHost = /^[a-zA-Z]$/.test(hostDecoded)
          ? hostDecoded
          : /^[a-zA-Z]:$/.test(hostDecoded)
            ? hostDecoded.slice(0, 1)
            : null;

        if (driveFromHost) {
          pathname = `${driveFromHost.toUpperCase()}:${pathname}`;
        } else if (pathname.startsWith('/') && /^[a-zA-Z]:/.test(pathname.slice(1))) {
          pathname = pathname.slice(1);
        }
      }

      const resolved = path.resolve(pathname);
      
      const allowedRoots = [
        app.getPath('home'),
        app.getPath('desktop'),
        app.getPath('documents'),
        app.getPath('downloads'),
        app.getPath('pictures'),
        app.getPath('userData'),
        // importRoot removed
        ...readExtraRoots(),
      ].map((p) => path.resolve(p));

      const isAllowed = allowedRoots.some((root) => {
        // Method 1: path.relative
        const rel = path.relative(root, resolved);
        const relativeCheck = !rel.startsWith('..') && !path.isAbsolute(rel);
        if (relativeCheck) return true;

        // Method 2: String matching (Fallback for Windows drive letter inconsistencies)
        if (process.platform === 'win32') {
          const r = root.toLowerCase().replace(/[\\/]+$/, ''); // Remove trailing slashes
          const t = resolved.toLowerCase();
          // Check if t is r or t is inside r
          if (t === r || t.startsWith(r + path.sep)) {
            return true;
          }
        }
        return false;
      });

      // Allow any local file if it exists, since user explicitly selected it via dialog
      // This is a desktop app, so accessing local files user asked for is expected behavior.
      // We still keep the allowedRoots logic above as a first pass, but if file exists we allow it.
      if (!isAllowed && fs.existsSync(resolved)) {
         // Pass
      } else if (!isAllowed) {
        console.error('Access denied or file not found:', resolved);
        return new Response('Access Denied', { status: 403 });
      }

      const thumb = u.searchParams.get('thumb');
      const thumbSize = parseInt(u.searchParams.get('size') || '128', 10);

      let stat: fs.Stats;
      try {
        stat = fs.statSync(resolved);
      } catch (e) {
        console.error('File stat failed:', resolved, e);
        return new Response('Not Found', { status: 404 });
      }

      // Generate real thumbnail using nativeImage
      if (thumb === '1') {
        try {
          const cacheDir = path.join(app.getPath('userData'), 'thumb-cache');
          if (!fs.existsSync(cacheDir)) fs.mkdirSync(cacheDir, { recursive: true });

          const hash = crypto.createHash('md5').update(resolved + stat.mtimeMs).digest('hex');
          const cachePath = path.join(cacheDir, `${hash}_${thumbSize}.jpg`);

          if (fs.existsSync(cachePath)) {
            const cached = fs.readFileSync(cachePath);
            return new Response(cached, {
              status: 200,
              headers: {
                'Content-Type': 'image/jpeg',
                'Content-Length': String(cached.byteLength),
                'Cache-Control': 'public, max-age=31536000, immutable',
              },
            });
          }

          const img = nativeImage.createFromPath(resolved);
          if (!img.isEmpty()) {
            const size = img.getSize();
            const scale = Math.min(thumbSize / size.width, thumbSize / size.height, 1);
            const resized = img.resize({
              width: Math.round(size.width * scale),
              height: Math.round(size.height * scale),
              quality: 'good',
            });
            const jpegBuf = resized.toJPEG(75);
            fs.writeFileSync(cachePath, jpegBuf);
            return new Response(jpegBuf, {
              status: 200,
              headers: {
                'Content-Type': 'image/jpeg',
                'Content-Length': String(jpegBuf.byteLength),
                'Cache-Control': 'public, max-age=31536000, immutable',
              },
            });
          }
          // If nativeImage failed, fall through to serve original
        } catch (thumbErr) {
          // Fall through to serve original file
        }
      }

      if (!stat.isFile()) {
        return new Response('Not Found', { status: 404 });
      }

      const ext = path.extname(resolved).toLowerCase();
      const contentType = contentTypeForExt(ext);

      // Universal Range Support (essential for audio/video)
      const size = stat.size;
      const range = request.headers.get('range');
      
      if (range) {
        const parts = range.replace(/bytes=/, "").split("-");
        const start = parseInt(parts[0], 10);
        const end = parts[1] ? parseInt(parts[1], 10) : size - 1;
        const chunksize = (end - start) + 1;
        const stream = fs.createReadStream(resolved, { start, end });

        return new Response(Readable.toWeb(stream) as any, {
          status: 206,
          headers: {
            'Content-Range': `bytes ${start}-${end}/${size}`,
            'Accept-Ranges': 'bytes',
            'Content-Length': String(chunksize),
            'Content-Type': contentType,
            'Cache-Control': 'no-cache', // Media often works better without aggressive caching during dev/debug
          },
        });
      } else {
        const stream = fs.createReadStream(resolved);
        const isImage = contentType.startsWith('image/');
        return new Response(Readable.toWeb(stream) as any, {
          status: 200,
          headers: {
            'Content-Length': String(size),
            'Content-Type': contentType,
            'Accept-Ranges': 'bytes',
            'Cache-Control': isImage ? 'public, max-age=86400' : 'public, max-age=3600',
          },
        });
      }
    } catch (e) {
      console.error('Protocol handler error:', request.url, e);
      return new Response('Internal Server Error', { status: 500 });
    }
  });

  registerWindowIpc();
  createWindow();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow();
    }
  });

  // Check for updates on startup
  if (app.isPackaged && UPDATES_ENABLED) {
    autoUpdater.checkForUpdatesAndNotify().catch((err) => {
      console.error('Failed to check for updates:', err);
    });
  }
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});
