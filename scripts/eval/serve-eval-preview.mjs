import { createReadStream, existsSync, realpathSync, statSync } from 'node:fs';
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

const isPathInsideRoot = (baseDir, candidate) => {
  const rel = path.relative(baseDir, candidate);
  return Boolean(rel && rel !== '.' && rel !== '..' && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel));
};

const server = createServer((req, res) => {
  let rawPath;
  try {
    rawPath = decodeURIComponent((req.url || '/').split('?')[0]);
  } catch {
    res.statusCode = 400;
    res.end('Bad Request');
    return;
  }
  if (rawPath.includes('\0')) {
    res.statusCode = 400;
    res.end('Bad Request');
    return;
  }
  const urlPath = rawPath.replace(/^\/+/, '');
  const target = path.resolve(rootDir, urlPath || 'report-v6-baseline-20261216.html');
  if (!isPathInsideRoot(rootDir, target) || !existsSync(target)) {
    res.statusCode = 404;
    res.end('Not Found');
    return;
  }
  let realTarget;
  try {
    const realRoot = realpathSync(rootDir);
    realTarget = realpathSync(target);
    if (!isPathInsideRoot(realRoot, realTarget) || statSync(realTarget).isDirectory()) {
      res.statusCode = 404;
      res.end('Not Found');
      return;
    }
  } catch {
    res.statusCode = 404;
    res.end('Not Found');
    return;
  }
  const ext = path.extname(realTarget).toLowerCase();
  res.setHeader('Content-Type', MIME_MAP[ext] || 'application/octet-stream');
  createReadStream(realTarget).pipe(res);
});

server.listen(port, '127.0.0.1', () => {
  console.log(`PREVIEW_READY http://127.0.0.1:${port}/report-v6-baseline-20261216.html`);
});
