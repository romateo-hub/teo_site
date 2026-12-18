'use strict';
/**
 * Local dev server for the site + admin API.
 * Usage: npm run dev   (or: node scripts/dev-server.cjs [port], default 4173)
 *
 * This is the tracked replacement for the git-ignored serve.js: it serves the
 * static site exactly like serve.js did (file → dir/index.html → SPA shell)
 * AND handles /api/* (admin login/posts) via server/admin-core.cjs, so the
 * /admin panel works end-to-end locally. Opening dist/ with a plain static
 * file server will NOT log you in — /api/login needs this server (or the
 * Vercel functions in api/ with ADMIN_PASSWORD_HASH env set).
 */
const http = require('http');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const PORT = Number(process.argv[2]) || 4173;

const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.cjs': 'text/javascript', '.mjs': 'text/javascript',
  '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.webp': 'image/webp',
  '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.avif': 'image/avif',
  '.ico': 'image/x-icon', '.json': 'application/json', '.wav': 'audio/wav', '.mp3': 'audio/mpeg',
  '.ttf': 'font/ttf', '.woff': 'font/woff', '.woff2': 'font/woff2', '.pdf': 'application/pdf',
  '.mp4': 'video/mp4', '.webmanifest': 'application/manifest+json', '.txt': 'text/plain',
};

const adminCore = require('../server/admin-core.cjs');
const API_ROUTES = {
  '/api/login': adminCore.handleLogin,
  '/api/logout': adminCore.handleLogout,
  '/api/me': adminCore.handleMe,
  '/api/posts': adminCore.handlePosts,
  '/api/instagram': adminCore.handleInstagram,
};

const server = http.createServer((req, res) => {
  const urlPath = decodeURIComponent((req.url || '/').split('?')[0]);
  const apiHandler = API_ROUTES[urlPath];
  if (apiHandler) {
    Promise.resolve(apiHandler(req, res)).catch((err) => {
      if (!res.headersSent) { res.writeHead(500, { 'content-type': 'application/json' }); }
      try { res.end(JSON.stringify({ error: String(err && err.message || err) })); } catch {}
    });
    return;
  }

  let candidates = [];
  if (urlPath === '/admin' || urlPath === '/admin/') candidates = [path.join(ROOT, 'admin', 'index.html')];
  else if (urlPath === '/admin/new' || urlPath === '/admin/new/') candidates = [path.join(ROOT, 'admin', 'new', 'index.html')];
  else if (urlPath.endsWith('/')) candidates = [path.join(ROOT, urlPath, 'index.html')];
  else {
    const direct = path.join(ROOT, urlPath);
    candidates = [
      direct,
      path.join(ROOT, urlPath, 'index.html'),
      direct + '.html',
      path.join(ROOT, 'index.html'), // SPA fallback
    ];
  }

  let file = null;
  for (const c of candidates) {
    if (fs.existsSync(c) && fs.statSync(c).isFile()) { file = c; break; }
  }

  if (!file) { res.writeHead(404); res.end('404 not found'); return; }

  const cache = file.includes(`${path.sep}assets${path.sep}admin.`) || file.includes(`${path.sep}admin${path.sep}`)
    ? 'no-store' : undefined;
  res.writeHead(200, {
    'content-type': MIME[path.extname(file)] || 'application/octet-stream',
    ...(cache ? { 'Cache-Control': cache } : {}),
  });
  fs.createReadStream(file)
    .on('error', () => { try { res.destroy(); } catch {} })
    .pipe(res);
});

if (require.main === module) {
  server.listen(PORT, () => {
    console.log(`Local mirror: http://127.0.0.1:${PORT}  (admin: http://127.0.0.1:${PORT}/admin)`);
  });
}

module.exports = server;
