'use strict';
/**
 * Builds a clean `dist/` folder: only files that should be publicly deployed.
 *
 * Whitelist strategy — nothing extra can leak into production by accident:
 *   index.html            main SPA shell
 *   <route>/index.html    pre-rendered route shells (about, branding, ...)
 *   img/                  OpenGraph, favicons, avatars (romateo-avatars)
 *   vercel.json           SPA rewrites for unknown paths
 *   assets/               all static assets (bundle, css, images, fonts, cv, og)
 *
 * Everything else (snapshots, manifests, reports, dev server, build files)
 * stays out of dist.
 *
 * Usage: npm run build   →   dist/
 * Deploy: cd dist && npx vercel deploy
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const blogPages = createRequire(import.meta.url)('./server/blog-pages.cjs');

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const DIST = path.join(ROOT, 'dist');

const ROUTES = ['about', 'blog', 'components', 'flexfi', 'smart', 'ultima', 'ultima-business', 'jrny', 'branding', 'admin', 'admin/new'];

/* ── clean ───────────────────────────────────────────────────────────────── */
fs.rmSync(DIST, { recursive: true, force: true });
fs.mkdirSync(DIST, { recursive: true });

const copied = [];

function copyFile(rel) {
  const from = path.join(ROOT, rel);
  if (!fs.existsSync(from)) { console.error(`  !! missing: ${rel}`); process.exitCode = 1; return; }
  const to = path.join(DIST, rel);
  fs.mkdirSync(path.dirname(to), { recursive: true });
  fs.copyFileSync(from, to);
  copied.push({ file: rel, bytes: fs.statSync(to).size });
}

function copyDir(rel) {
  fs.cpSync(path.join(ROOT, rel), path.join(DIST, rel), {
    recursive: true,
    filter: (src) => !/[\\/]\.DS_Store$/.test(src),
  });
  const walk = (dir) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) walk(p);
      else copied.push({ file: path.relative(DIST, p), bytes: fs.statSync(p).size });
    }
  };
  walk(path.join(DIST, rel));
}

/* ── copy ────────────────────────────────────────────────────────────────── */
copyFile('index.html');
copyDir('img');
copyFile('vercel.json');
for (const route of ROUTES) copyFile(path.join(route, 'index.html'));
copyDir('assets');
/* Admin API: Vercel functions (api/*.js) + their shared server-only core.
   The password hash file (.admin-auth.json) is intentionally NOT copied —
   on Vercel it comes from the ADMIN_PASSWORD_HASH env var. */
copyDir('api');
copyDir('server');

/* ── blog: pre-render list pagination + one indexable page per post ─────────
   Generated from the shipped feed; overwrites the copied blog/index.html
   shell. /blog/page/<n>/ pages carry noindex,follow (see server/blog-pages.cjs). */
{
  const feed = JSON.parse(fs.readFileSync(path.join(DIST, 'assets', 'telegram-feed.json'), 'utf8'));
  const posts = blogPages.getPosts(feed);
  const writeDist = (rel, content) => {
    const to = path.join(DIST, rel);
    fs.mkdirSync(path.dirname(to), { recursive: true });
    fs.writeFileSync(to, content);
    copied.push({ file: rel, bytes: fs.statSync(to).size });
  };
  const pages = blogPages.totalPages(posts);
  for (let n = 1; n <= pages; n++) {
    writeDist(n === 1 ? 'blog/index.html' : `blog/page/${n}/index.html`, blogPages.renderBlogListPage(posts, n));
  }
  for (const post of posts) writeDist(`blog/${post.slug}/index.html`, blogPages.renderPostPage(post, posts));
  writeDist('sitemap.xml', blogPages.renderSitemap(posts));
  writeDist('robots.txt', blogPages.renderRobots());
  console.log(`  blog: ${posts.length} posts, ${pages} list page(s)`);
}

/* ── report ──────────────────────────────────────────────────────────────── */
const total = copied.reduce((s, f) => s + f.bytes, 0);
const byFolder = {};
for (const f of copied) {
  const dir = f.file.includes('/') ? f.file.slice(0, f.file.indexOf('/')) : '(root)';
  byFolder[dir] = (byFolder[dir] || 0) + f.bytes;
}
console.log(`dist/ built: ${copied.length} files, ${(total / 1024 / 1024).toFixed(1)} MB`);
for (const [d, b] of Object.entries(byFolder)) console.log(`  ${d}: ${b} bytes`);

/* sanity checks the build fails on */
const mustHave = ['dist/index.html', 'dist/vercel.json', 'dist/img/favicon.ico', 'dist/img/OpenGraph.png', 'dist/assets/index-c7d26b88.js', 'dist/assets/index-Dur__Kta.css', 'dist/admin/index.html', 'dist/admin/new/index.html', 'dist/assets/admin.js', 'dist/assets/admin.css', 'dist/api/login.js', 'dist/api/posts.js', 'dist/server/admin-core.cjs'];
let ok = true;
for (const f of mustHave) {
  if (!fs.existsSync(path.join(ROOT, f))) { console.error(`  MISSING ${f}`); ok = false; }
}
const leaks = copied.filter(
  (f) => (f.file === 'serve.js') || (!f.file.startsWith('assets/') && /\.json$/.test(f.file) && f.file !== 'vercel.json'),
);
if (leaks.length) { console.error('  LEAKED FILES:', leaks.map((f) => f.file)); ok = false; }

/* every asset the HTML/bundle/CSS points at must ship in dist (guards against silent 404s) */
const shipped = new Set(copied.map((f) => f.file));
const shippedBase = new Set(copied.map((f) => path.basename(f.file)));
const brokenRefs = new Set();
const scanRefs = (text) => {
  for (const m of text.matchAll(/\/(?:assets|img)\/[^\s"'`<>())\\]+/g)) {
    const ref = m[0].split(/[?#]/)[0].replace(/[),;]+$/, '');
    if (ref.includes('${') || !/\.[a-z0-9]+$/i.test(ref)) continue;
    if (!shipped.has(decodeURIComponent(ref).slice(1))) brokenRefs.add(ref);
  }
  for (const m of text.matchAll(/"([^"]+\.(?:png|webp|jpe?g|svg))":\[/g)) {
    if (!shippedBase.has(m[1])) brokenRefs.add(`(case dims) ${m[1]}`);
  }
};
for (const f of copied.filter((f) => /\.(?:html|js|css)$/.test(f.file))) {
  scanRefs(fs.readFileSync(path.join(DIST, f.file), 'utf8'));
}
if (brokenRefs.size) { console.error('  BROKEN REFS:', [...brokenRefs].join(', ')); ok = false; }

/* no hotlinked images: browser-served files must reference local /assets|img
   paths only. Allowlist: the Yandex.Metrika <noscript> pixel and absolute
   URLs on our own domain (og:image). Server-only code (server/, api/) is not
   scanned — it fetches Instagram images server-side and stores them locally
   (see fetchInstagramImage in server/admin-core.cjs). */
const hotlinks = new Set();
const scanHotlinks = (text, file) => {
  const t = text.replace(/https:\/\/mc\.yandex\.ru\/watch\/\d+/g, '').replace(/https:\/\/teo\.by\//g, '/');
  const pats = [
    /<(?:img|source|video)\b[^>]*?(?:src|srcSet|poster)\s*=\s*["']https?:\/\//gi,
    /<meta\b[^>]*?(?:og:image|twitter:image)[^>]*?content\s*=\s*["']https?:\/\//gi,
    /url\(\s*["']?https?:\/\//gi,
    /["'`](https?:\/\/[^"'`\s]+\.(?:png|jpe?g|gif|webp|svg|avif)(?:\?[^"'`]*)?)["'`]/gi,
  ];
  for (const p of pats) for (const m of t.matchAll(p)) hotlinks.add(`${file}: ${m[0].slice(0, 80)}`);
};
for (const f of copied.filter((x) => /\.(?:html|js|css|json)$/.test(x.file) && !x.file.startsWith('api/'))) {
  scanHotlinks(fs.readFileSync(path.join(DIST, f.file), 'utf8'), f.file);
}
if (hotlinks.size) { console.error('  HOTLINKED IMAGES:', [...hotlinks].join('\n    ')); ok = false; }
console.log(ok ? 'sanity: OK' : 'sanity: FAILED');
process.exitCode = ok ? 0 : 1;
