#!/usr/bin/env node
/**
 * 青竹移动端双机进度看板本地预览服务器（无缓存实时读取 track-a.json 与 track-b.json）。
 */

import http from 'node:http';
import { readFileSync, existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PROGRESS_DIR = path.resolve(__dirname, '../../docs/plans/progress');
const BASE_PORT = Number(process.env.MOBILE_DASHBOARD_PORT || 4188);

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
};

function createDashboardServer() {
  return http.createServer((req, res) => {
    const reqUrl = new URL(req.url || '/', 'http://127.0.0.1');
    const relPath = reqUrl.pathname === '/' ? 'dashboard.html' : reqUrl.pathname.replace(/^\/+/, '');
    const safePath = path.resolve(PROGRESS_DIR, relPath);

    if (!safePath.startsWith(PROGRESS_DIR) || !existsSync(safePath)) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('未找到对应文件');
      return;
    }

    const ext = path.extname(safePath).toLowerCase();
    res.writeHead(200, {
      'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
      'Cache-Control': 'no-store, no-cache, must-revalidate',
    });
    res.end(readFileSync(safePath));
  });
}

function listenWithFallback(port, attemptsLeft = 10) {
  const server = createDashboardServer();
  server.on('error', (err) => {
    if (err && err.code === 'EADDRINUSE' && attemptsLeft > 0) {
      listenWithFallback(port + 1, attemptsLeft - 1);
      return;
    }
    throw err;
  });
  server.listen(port, '127.0.0.1', () => {
    console.log(`青竹双机进度看板预览已启动：http://127.0.0.1:${port}/dashboard.html`);
  });
}

listenWithFallback(BASE_PORT);
