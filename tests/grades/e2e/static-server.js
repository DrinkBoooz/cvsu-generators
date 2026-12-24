/**
 * Minimal zero-dependency static HTTP server for local Playwright E2E tests.
 * Serves `docs/` strictly on 127.0.0.1.
 */
'use strict';
const http = require('http');
const fs = require('fs');
const path = require('path');

const DOCS_DIR = path.resolve(__dirname, '..', '..', '..', 'docs', 'grades');
const PORT = parseInt(process.env.E2E_PORT || '4173', 10);

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon'
};

const server = http.createServer((req, res) => {
  const urlPath = (req.url || '/').split('?')[0];
  let rel = urlPath === '/' ? 'index.html' : urlPath.replace(/^\/+/, '');
  const fullPath = path.resolve(DOCS_DIR, rel);
  if ((fullPath !== DOCS_DIR && !fullPath.startsWith(DOCS_DIR + path.sep)) || !fs.existsSync(fullPath) || fs.statSync(fullPath).isDirectory()) {
    res.writeHead(404, { 'Content-Type': 'text/plain' });
    res.end('Not found');
    return;
  }
  const ext = path.extname(fullPath).toLowerCase();
  res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream' });
  fs.createReadStream(fullPath).pipe(res);
});

server.listen(PORT, '127.0.0.1', () => {
  console.log(`Static E2E server listening at http://127.0.0.1:${PORT}`);
});
