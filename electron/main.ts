// electron/main.ts
import { app, BrowserWindow, ipcMain, protocol, net, nativeImage, dialog } from 'electron';
import { autoUpdater } from 'electron-updater';
import path from 'path';
import { fileURLToPath } from 'url';
import { setupDB } from './db';
import { getZoomAction, nextZoomFactor } from './zoom';
import fs from 'fs';
import Store from 'electron-store';

const store = new Store();
const __dirname = path.dirname(fileURLToPath(import.meta.url));

// Configure autoUpdater
autoUpdater.autoDownload = true;
autoUpdater.autoInstallOnAppQuit = true;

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
      webSecurity: true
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

  // Update events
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
  const thumbnailCache = new Map<string, { mtimeMs: number; png: Uint8Array }>();
  const mediaRootsPath = path.join(app.getPath('userData'), 'media-roots.json');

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
      addExtraRoots([baseDir]);
      const filePaths = listFilesRecursive(baseDir);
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
    addExtraRoots(res.filePaths.map((p) => path.dirname(p)));
    return { canceled: false, filePaths: res.filePaths, baseDir: null as string | null };
  });

  ipcMain.handle('dialog:save-image', async (_, { data, fileName }) => {
    try {
      const lastPath = store.get('lastExportPath');
      const defaultPath = lastPath ? path.join(lastPath as string, fileName) : fileName;

      const { canceled, filePath } = await dialog.showSaveDialog({
        defaultPath,
        filters: [{ name: 'Images', extensions: ['png'] }]
      });

      if (canceled || !filePath) {
        return { canceled: true };
      }

      // Save the directory for next time
      store.set('lastExportPath', path.dirname(filePath));

      // Remove header (data:image/png;base64,)
      const base64Data = data.replace(/^data:image\/\w+;base64,/, "");
      const buffer = Buffer.from(base64Data, 'base64');
      
      fs.writeFileSync(filePath, buffer);
      return { canceled: false, filePath };
    } catch (error) {
      console.error('Failed to save image:', error);
      throw error;
    }
  });

  // Auto Update IPC
  ipcMain.handle('update:check', async () => {
    return autoUpdater.checkForUpdates();
  });

  ipcMain.handle('update:quit-and-install', () => {
    autoUpdater.quitAndInstall();
  });

  protocol.handle('lifemanager-file', (request) => {
    try {
      const u = new URL(request.url);
      let pathname = decodeURIComponent(u.pathname || '');
      // Windows drive letter fix for URL pathname (e.g. /C:/...)
      if (process.platform === 'win32') {
         if (pathname.startsWith('/') && /^[a-zA-Z]:/.test(pathname.slice(1))) {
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
        ...readExtraRoots(),
      ].map((p) => path.resolve(p));

      const isAllowed = allowedRoots.some((root) => {
        const rootWithSep = root.endsWith(path.sep) ? root : root + path.sep;
        return resolved === root || resolved.startsWith(rootWithSep);
      });

      if (!isAllowed) {
        console.error('Access denied to path:', resolved);
        return new Response('Access Denied', { status: 403 });
      }

      const thumb = u.searchParams.get('thumb');
      if (thumb === '1') {
        const widthParam = Number(u.searchParams.get('w') || u.searchParams.get('width') || 96);
        const heightParam = Number(u.searchParams.get('h') || u.searchParams.get('height') || 96);
        const width = Number.isFinite(widthParam) ? Math.max(16, Math.min(512, Math.floor(widthParam))) : 96;
        const height = Number.isFinite(heightParam) ? Math.max(16, Math.min(512, Math.floor(heightParam))) : 96;

        const stat = fs.statSync(resolved);
        const cacheKey = `${resolved}|${width}x${height}`;
        const cached = thumbnailCache.get(cacheKey);
        if (cached && cached.mtimeMs === stat.mtimeMs) {
          const body = new Blob([Uint8Array.from(cached.png)], { type: 'image/png' });
          return new Response(body, {
            status: 200,
            headers: {
              'Content-Type': 'image/png',
              'Cache-Control': 'public, max-age=86400',
            },
          });
        }

        const img = nativeImage.createFromPath(resolved);
        if (img.isEmpty()) {
          return new Response('Not Found', { status: 404 });
        }
        const resized = img.resize({ width, height, quality: 'best' });
        const png = resized.toPNG();
        thumbnailCache.set(cacheKey, { mtimeMs: stat.mtimeMs, png });
        const body = new Blob([Uint8Array.from(png)], { type: 'image/png' });
        return new Response(body, {
          status: 200,
          headers: {
            'Content-Type': 'image/png',
            'Cache-Control': 'public, max-age=86400',
          },
        });
      }

      // Convert back to file:// URL for net.fetch
      const fileUrl = 'file:///' + resolved.replace(/\\/g, '/');
      const headers = new Headers(request.headers);
      return net.fetch(new Request(fileUrl, { method: request.method, headers }));
    } catch (e) {
      console.error('Protocol handler error:', e);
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
  if (app.isPackaged) {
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
