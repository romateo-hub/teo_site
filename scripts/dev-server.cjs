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

/* Always load the CURRENT admin-core/blog-pages code, never the copy cached
   in memory at server start: static files are read fresh from disk on every
   request, so a long-running server would otherwise serve the new admin
   form while its API still runs the old code (e.g. silently dropping the
   SEO description fields added after the server was started), and would
   render blog pages (footer, pagination, post layout) from the old
   generator as well. */
function freshModule(rel) {
  delete require.cache[require.resolve(rel)];
  return require(rel);
}
function freshAdminCore() {
  freshModule('../server/blog-pages.cjs');
  return freshModule('../server/admin-core.cjs');
}
function freshBlogPages() {
  return freshModule('../server/blog-pages.cjs');
}

function readBlogPosts(blogPages) {
  try { return blogPages.getPosts(JSON.parse(fs.readFileSync(path.join(ROOT, 'assets', 'telegram-feed.json'), 'utf8'))); }
  catch { return []; }
}
/* Pre-rendered blog routes, generated from the feed on every request so a
   post saved in /admin shows up immediately (same output as `npm run build`). */
function serveBlogRoute(urlPath, res) {
  const blogPages = freshBlogPages();
  const posts = readBlogPosts(blogPages);
  const send = (status, html, extra = {}) => {
    res.writeHead(status, { 'content-type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', ...extra });
    res.end(html);
  };
  let m = /^\/blog\/?$/.exec(urlPath) || /^\/blog\/page\/1\/?$/.exec(urlPath);
  if (m) { send(200, blogPages.renderBlogListPage(posts, 1)); return true; }
  m = /^\/blog\/page\/(\d+)\/?$/.exec(urlPath);
  if (m) {
    const n = Number(m[1]);
    if (n < 2 || n > blogPages.totalPages(posts)) { send(404, '<!doctype html><title>404 — Блог</title><p>Страница блога не найдена. <a href="/blog/">Вернуться в блог</a></p>'); return true; }
    send(200, blogPages.renderBlogListPage(posts, n), { 'X-Robots-Tag': 'noindex, follow' });
    return true;
  }
  m = /^\/blog\/([a-z0-9][a-z0-9-]*)\/?$/.exec(urlPath);
  if (m && m[1] !== 'page') {
    const post = posts.find((p) => p.slug === m[1]);
    if (!post) { send(404, '<!doctype html><title>404 — Пост не найден</title><p>Пост не найден. <a href="/blog/">Вернуться в блог</a></p>'); return true; }
    if (!urlPath.endsWith('/')) { res.writeHead(301, { Location: `/blog/${post.slug}/` }); res.end(); return true; }
    send(200, blogPages.renderPostPage(post, posts));
    return true;
  }
  if (urlPath === '/sitemap.xml') {
    res.writeHead(200, { 'content-type': 'application/xml; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end(blogPages.renderSitemap(posts));
    return true;
  }
  if (urlPath === '/robots.txt') {
    res.writeHead(200, { 'content-type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end(blogPages.renderRobots());
    return true;
  }
  return false;
}
const API_ROUTES = {
  '/api/login': (req, res) => freshAdminCore().handleLogin(req, res),
  '/api/logout': (req, res) => freshAdminCore().handleLogout(req, res),
  '/api/me': (req, res) => freshAdminCore().handleMe(req, res),
  '/api/posts': (req, res) => freshAdminCore().handlePosts(req, res),
  '/api/instagram': (req, res) => freshAdminCore().handleInstagram(req, res),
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

  if (serveBlogRoute(urlPath, res)) return;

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
