import { createReadStream, existsSync, statSync } from 'node:fs';
import { createServer } from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '../../artifacts/eval');
const port = Number(process.env.EVAL_PREVIEW_PORT || '5296');

const MIME_MAP = {
  '.html': 'text/html; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
};

const server = createServer((req, res) => {
  const urlPath = decodeURIComponent((req.url || '/').split('?')[0]).replace(/^\/+/, '');
  const target = path.resolve(rootDir, urlPath || 'report-v6-baseline-20261216.html');
  if (!target.startsWith(rootDir) || !existsSync(target) || statSync(target).isDirectory()) {
    res.statusCode = 404;
    res.end('Not Found');
    return;
  }
  const ext = path.extname(target).toLowerCase();
  res.setHeader('Content-Type', MIME_MAP[ext] || 'application/octet-stream');
  createReadStream(target).pipe(res);
});

server.listen(port, '127.0.0.1', () => {
  console.log(`PREVIEW_READY http://127.0.0.1:${port}/report-v6-baseline-20261216.html`);
});
