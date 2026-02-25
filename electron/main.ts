// electron/main.ts
import { app, BrowserWindow } from 'electron';
import path from 'path';
import { fileURLToPath } from 'url';
import { setupDB } from './db';
import { getZoomAction, nextZoomFactor } from './zoom';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

process.env['ELECTRON_DISABLE_SECURITY_WARNINGS'] = 'true'

function createWindow () {
  const icon = app.isPackaged
    ? path.join(process.resourcesPath, 'icon.ico')
    : path.join(__dirname, '..', 'build', 'icon.ico');

  const win = new BrowserWindow({
    width: 1200,
    height: 800,
    icon,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: false,
      webSecurity: false
    }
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

  if (process.env.VITE_DEV_SERVER_URL) {
    win.loadURL(process.env.VITE_DEV_SERVER_URL);
    // Open the DevTools.
    win.webContents.openDevTools()
  } else {
    win.loadFile('dist/index.html');
  }
}

app.whenReady().then(async () => {
  await setupDB();
  createWindow();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow();
    }
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});
