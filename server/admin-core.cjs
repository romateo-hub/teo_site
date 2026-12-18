'use strict';
/**
 * Server-only core for the /admin panel.
 *
 * Security model:
 *   - The plaintext admin password is NEVER stored in shipped code. Only a
 *     scrypt hash lives outside the public bundle:
 *       local dev  -> <root>/.admin-auth.json   (git-ignored, not copied to dist)
 *       Vercel     -> env ADMIN_PASSWORD_HASH   ("scrypt$<saltB64>$<hashB64>")
 *                     env ADMIN_SESSION_SECRET  (random long string)
 *     Generate them with:  ADMIN_PASSWORD='…' npm run admin:set-password
 *   - Login issues an HMAC-signed, httpOnly session cookie.
 *   - All mutating / reading post endpoints require that cookie.
 *
 * This module is required by the local dev server (serve.js, CommonJS) and by
 * the Vercel functions in api/*.js. Paths are resolved relative to the module
 * so the same layout works both at the repo root and inside dist/.
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const ROOT = path.join(__dirname, '..');
const FEED_PATH = process.env.BLOG_FEED_PATH || path.join(ROOT, 'assets', 'telegram-feed.json');
const BLOG_DIR = path.join(ROOT, 'assets', 'blog');

/* ── GitHub storage (production) ─────────────────────────────────────────────
   On Vercel the function filesystem is read-only/ephemeral, so when
   GITHUB_TOKEN is set the feed + blog images are read/written through the
   GitHub Contents API instead of local files: each mutation lands as a
   commit on the repo branch, and the Vercel Git integration redeploys.
   Without the token (local dev via `npm run dev`) everything stays on disk. */
const GH_REPO = process.env.GITHUB_REPO || 'romateo-hub/teo_site';
const GH_BRANCH = process.env.GITHUB_BRANCH || 'main';
const GH_TOKEN = process.env.GITHUB_TOKEN || '';
const GH_FEED_PATH = 'assets/telegram-feed.json';
function ghEnabled() { return Boolean(GH_TOKEN); }

async function ghRequest(method, ghPath, body) {
  const res = await fetch(`https://api.github.com/repos/${GH_REPO}/contents/${ghPath}`, {
    method,
    headers: {
      Authorization: `Bearer ${GH_TOKEN}`,
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      'Content-Type': 'application/json',
      'User-Agent': 'teo-site-admin',
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok && res.status !== 404) {
    throw new Error(`GitHub API ${method} ${ghPath} -> ${res.status}: ${data.message || 'unknown error'}`);
  }
  return { status: res.status, data };
}

async function ghGetFile(ghPath) {
  const { status, data } = await ghRequest('GET', `${ghPath}?ref=${encodeURIComponent(GH_BRANCH)}`);
  if (status === 404 || !data || !data.sha) return null;
  return { sha: data.sha, buf: Buffer.from(String(data.content || ''), 'base64') };
}

async function ghPutFile(ghPath, buf, message) {
  const existing = await ghGetFile(ghPath);
  const { data } = await ghRequest('PUT', ghPath, {
    message,
    content: buf.toString('base64'),
    branch: GH_BRANCH,
    ...(existing ? { sha: existing.sha } : {}),
  });
  return data;
}

async function ghDeleteFile(ghPath, message) {
  const existing = await ghGetFile(ghPath);
  if (!existing) return;
  await ghRequest('DELETE', ghPath, { message, sha: existing.sha, branch: GH_BRANCH });
}
const AUTH_FILE = path.join(ROOT, '.admin-auth.json');
const COOKIE_NAME = 'admin_session';
const SESSION_TTL_MS = 12 * 60 * 60 * 1000;
const SCRYPT = { N: 32768, r: 8, p: 1, keylen: 64 };

/* ── auth config ──────────────────────────────────────────────────────────── */
function loadAuthConfig() {
  const fromEnv = process.env.ADMIN_PASSWORD_HASH;
  if (fromEnv) {
    // Format: scrypt$<saltB64>$<hashB64>  (printed by scripts/set-admin-password.mjs)
    const parts = String(fromEnv).split('$');
    if (parts.length === 3 && parts[0] === 'scrypt') {
      return {
        salt: Buffer.from(parts[1], 'base64'),
        hash: Buffer.from(parts[2], 'base64'),
        secret: process.env.ADMIN_SESSION_SECRET || '',
        params: SCRYPT,
      };
    }
    return null;
  }
  try {
    const raw = JSON.parse(fs.readFileSync(AUTH_FILE, 'utf8'));
    if (raw && raw.salt && raw.hash) {
      return {
        salt: Buffer.from(raw.salt, 'base64'),
        hash: Buffer.from(raw.hash, 'base64'),
        secret: raw.sessionSecret || '',
        params: { N: raw.N || SCRYPT.N, r: raw.r || SCRYPT.r, p: raw.p || SCRYPT.p, keylen: SCRYPT.keylen },
      };
    }
  } catch { /* not configured yet */ }
  return null;
}

function signingSecret(cfg) {
  // Hash itself is server-only, so it can seed HMAC when no explicit secret is set.
  return cfg.secret || cfg.hash.toString('base64');
}

/* The admin password is case-insensitive (and ignores surrounding
   whitespace): "RomaTeo", "Romateo" and "ROMATEO" are the same password.
   Hashes are therefore generated from the normalized form — see
   scripts/set-admin-password.mjs. The raw candidate is also tried so older
   env hashes (generated from the exact-case password) keep working. */
function normalizePassword(password) {
  return String(password).normalize('NFKC').trim().toLowerCase();
}

function verifyPassword(password, cfg) {
  if (!cfg || typeof password !== 'string' || !password) return false;
  const candidates = [normalizePassword(password), password];
  for (const candidate of candidates) {
    const derived = crypto.scryptSync(candidate, cfg.salt, cfg.params.keylen || SCRYPT.keylen, {
      N: cfg.params.N, r: cfg.params.r, p: cfg.params.p, maxmem: 256 * 1024 * 1024,
    });
    if (derived.length === cfg.hash.length && crypto.timingSafeEqual(derived, cfg.hash)) return true;
  }
  return false;
}

/* ── session tokens ───────────────────────────────────────────────────────── */
function signToken(cfg) {
  const payload = Buffer.from(JSON.stringify({ exp: Date.now() + SESSION_TTL_MS })).toString('base64url');
  const sig = crypto.createHmac('sha256', signingSecret(cfg)).update(payload).digest('base64url');
  return `${payload}.${sig}`;
}

function verifyToken(token, cfg) {
  if (!token || !cfg) return false;
  const dot = token.indexOf('.');
  if (dot < 1) return false;
  const payload = token.slice(0, dot);
  const sig = token.slice(dot + 1);
  const expected = crypto.createHmac('sha256', signingSecret(cfg)).update(payload).digest('base64url');
  const a = Buffer.from(sig), b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return false;
  try {
    const { exp } = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    return typeof exp === 'number' && exp > Date.now();
  } catch { return false; }
}

function parseCookies(req) {
  const out = {};
  const header = (req.headers && req.headers.cookie) || '';
  for (const part of header.split(';')) {
    const i = part.indexOf('=');
    if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}

function isAuthed(req, cfg) {
  return cfg ? verifyToken(parseCookies(req)[COOKIE_NAME], cfg) : false;
}

function sessionCookie(req, value, maxAgeSec) {
  const proto = (req.headers && req.headers['x-forwarded-proto']) || (req.socket && req.socket.encrypted ? 'https' : '');
  const secure = proto === 'https' ? '; Secure' : '';
  return `${COOKIE_NAME}=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAgeSec}${secure}`;
}

/* ── tiny http helpers ────────────────────────────────────────────────────── */
function sendJson(res, status, obj) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.end(JSON.stringify(obj));
}

function readJsonBody(req) {
  // Vercel pre-parses JSON bodies; the local server hands us a raw stream.
  if (req.body && typeof req.body === 'object') return Promise.resolve(req.body);
  if (typeof req.body === 'string' && req.body) {
    try { return Promise.resolve(JSON.parse(req.body)); } catch { return Promise.resolve({}); }
  }
  return new Promise((resolve) => {
    const chunks = [];
    let size = 0;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > 12 * 1024 * 1024) { req.destroy(); resolve(null); return; }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (!chunks.length) return resolve({});
      try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8'))); } catch { resolve(null); }
    });
    req.on('error', () => resolve(null));
  });
}

/* login throttle (per warm instance; good enough for a one-person admin) */
const attempts = new Map();
function rateLimited(req) {
  const ip = ((req.headers && req.headers['x-forwarded-for']) || '').split(',')[0].trim()
    || (req.socket && req.socket.remoteAddress) || 'unknown';
  const now = Date.now();
  const entry = attempts.get(ip);
  if (entry && entry.until > now && entry.count >= 5) return true;
  if (!entry || entry.until <= now) attempts.set(ip, { count: 1, until: now + 5 * 60 * 1000 });
  else entry.count += 1;
  return false;
}
function clearAttempts(req) {
  const ip = ((req.headers && req.headers['x-forwarded-for']) || '').split(',')[0].trim()
    || (req.socket && req.socket.remoteAddress) || 'unknown';
  attempts.delete(ip);
}

function requireAuth(req, res) {
  const cfg = loadAuthConfig();
  if (!cfg) { sendJson(res, 500, { error: 'Admin password is not configured on the server.' }); return null; }
  if (!isAuthed(req, cfg)) { sendJson(res, 401, { error: 'Unauthorized' }); return null; }
  return cfg;
}

/* ── feed storage (same file the blog page already renders) ──────────────── */
async function readFeed() {
  if (ghEnabled()) {
    const file = await ghGetFile(GH_FEED_PATH);
    if (!file) throw new Error('Feed not found on GitHub');
    const data = JSON.parse(file.buf.toString('utf8'));
    if (!Array.isArray(data.posts)) data.posts = [];
    return data;
  }
  const data = JSON.parse(fs.readFileSync(FEED_PATH, 'utf8'));
  if (!Array.isArray(data.posts)) data.posts = [];
  return data;
}
async function writeFeed(data) {
  data.updatedAt = new Date().toISOString();
  const json = JSON.stringify(data, null, 2);
  if (ghEnabled()) {
    await ghPutFile(GH_FEED_PATH, Buffer.from(json, 'utf8'), 'blog: update telegram feed');
    return;
  }
  const tmp = `${FEED_PATH}.tmp`;
  fs.writeFileSync(tmp, json);
  fs.renameSync(tmp, FEED_PATH);
}

function nextId(posts) {
  let max = 0;
  for (const p of posts) {
    const m = /^desiggggner\/(\d+)$/.exec(p.id || '');
    if (m) max = Math.max(max, Number(m[1]));
  }
  return `desiggggner/${max + 1}`;
}

function instagramShortcode(url) {
  if (typeof url !== 'string') return null;
  let u;
  try { u = new URL(url); } catch { return null; }
  if (!/(^|\.)instagram\.com$/.test(u.hostname)) return null;
  const m = /\/(?:p|reels?|tv)\/([A-Za-z0-9_-]+)/.exec(u.pathname);
  return m ? m[1] : null;
}

function safeBlogImagePath(webPath) {
  if (typeof webPath !== 'string' || !webPath.startsWith('/assets/blog/')) return null;
  const name = path.basename(webPath);
  if (!/^[A-Za-z0-9._-]+$/.test(name)) return null;
  return path.join(BLOG_DIR, name);
}

async function deleteIfUnreferenced(posts, webPath) {
  const file = safeBlogImagePath(webPath);
  if (!file) return;
  if (posts.some((p) => (p.images || []).includes(webPath) || p.poster === webPath)) return;
  if (ghEnabled()) {
    await ghDeleteFile(`assets/blog/${path.basename(webPath)}`, 'blog: remove unused image').catch(() => {});
    return;
  }
  try { fs.unlinkSync(file); } catch { /* already gone */ }
}

async function saveImage(imageBase64, shortcode) {
  const buf = Buffer.from(String(imageBase64 || ''), 'base64');
  if (!buf.length || buf.length > 10 * 1024 * 1024) throw new Error('Некорректное изображение / Invalid image');
  const stamp = shortcode ? `${shortcode}-instagram` : `post-${Date.now()}`;
  let name = `${stamp}.jpg`;
  let i = 2;
  if (ghEnabled()) {
    while (await ghGetFile(`assets/blog/${name}`)) name = `${stamp}-${i++}.jpg`;
    await ghPutFile(`assets/blog/${name}`, buf, `blog: add image ${name}`);
    return `/assets/blog/${name}`;
  }
  fs.mkdirSync(BLOG_DIR, { recursive: true });
  while (fs.existsSync(path.join(BLOG_DIR, name))) name = `${stamp}-${i++}.jpg`;
  fs.writeFileSync(path.join(BLOG_DIR, name), buf);
  return `/assets/blog/${name}`;
}

function buildPost(body, existing) {
  const titleRu = String(body.titleRu ?? body.title ?? '').trim();
  const titleEn = String(body.titleEn ?? '').trim();
  const textRu = String(body.textRu ?? body.text ?? '').trim();
  const textEn = String(body.textEn ?? '').trim();
  const url = String(body.url || '').trim();
  let datetime = existing ? existing.datetime : new Date().toISOString();
  if (body.datetime) {
    const parsed = new Date(body.datetime);
    if (Number.isNaN(parsed.getTime())) throw new Error('Некорректная дата / Invalid date');
    datetime = parsed.toISOString();
  }
  if (!textRu && !titleRu) throw new Error('Заполните название и текст (RU) / Fill in the title and text (RU)');
  if (url && !instagramShortcode(url)) throw new Error('Ссылка должна вести на пост Instagram / Link must be an Instagram post');
  const images = body.imagePath ? [body.imagePath] : (existing ? [...(existing.images || [])] : []);
  return {
    ...(existing || {}),
    id: existing ? existing.id : nextId(currentPostsCache),
    title: titleRu,
    titleEn,
    text: textRu,
    textEn,
    images,
    video: existing ? existing.video ?? null : null,
    poster: existing ? existing.poster ?? null : null,
    datetime,
    url: url || (existing ? existing.url : ''),
    videoUnavailable: false,
    mediaSources: { images: [], video: null, poster: null, ...(existing ? existing.mediaSources : {}) },
    mediaCache: (existing && existing.mediaCache) || {},
    imageHeight: (existing && existing.imageHeight) || 400,
  };
}
let currentPostsCache = [];

/* The blog renders the feed in file order, so keep posts sorted newest-first
   by their (possibly admin-edited) date after every mutation. */
function sortPostsByDate(posts) {
  posts.sort((a, b) => (Date.parse(b.datetime) || 0) - (Date.parse(a.datetime) || 0));
}

/* ── Instagram image (same source the stored feed posts came from) ───────── */
async function fetchInstagramImage(url) {
  const code = instagramShortcode(url);
  if (!code) throw new Error('Ссылка должна вести на пост Instagram / Link must be an Instagram post');
  const pageUrl = `https://www.instagram.com/p/${code}/`;
  const headers = {
    'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36',
    'Accept': 'text/html,application/xhtml+xml',
    'Accept-Language': 'ru-RU,ru;q=0.9,en;q=0.8',
  };
  let imageUrl = null;
  try {
    const pageRes = await fetch(pageUrl, { headers, redirect: 'follow' });
    const html = await pageRes.text();
    const og = /property=["']og:image["']\s+content=["']([^"']+)["']/i.exec(html)
      || /content=["']([^"']+)["']\s+property=["']og:image["']/i.exec(html);
    const tw = /name=["']twitter:image["']\s+content=["']([^"']+)["']/i.exec(html);
    const disp = /"display_url"\s*:\s*"([^"]+)"/.exec(html);
    imageUrl = (og && og[1]) || (tw && tw[1]) || (disp && disp[1]) || null;
    if (imageUrl) imageUrl = imageUrl.replace(/\\u0026/g, '&').replace(/&amp;/g, '&');
  } catch { /* fall through to the media endpoint */ }

  const candidates = [];
  if (imageUrl) candidates.push(imageUrl);
  candidates.push(`https://www.instagram.com/p/${code}/media/?size=l`);
  let lastError = null;
  for (const candidate of candidates) {
    try {
      const res = await fetch(candidate, { headers: { ...headers, Accept: 'image/*' }, redirect: 'follow' });
      if (!res.ok) { lastError = new Error(`HTTP ${res.status}`); continue; }
      const buf = Buffer.from(await res.arrayBuffer());
      const type = res.headers.get('content-type') || '';
      if (buf.length && (type.startsWith('image/') || buf[0] === 0xff || buf[1] === 0x50)) {
        return { buffer: buf, contentType: type.startsWith('image/') ? type : 'image/jpeg' };
      }
      lastError = new Error('Not an image');
    } catch (e) { lastError = e; }
  }
  throw new Error(`Не удалось загрузить картинку из Instagram (${lastError ? lastError.message : 'unknown'}). Попробуйте другую ссылку. / Could not load the image from Instagram. Try another link.`);
}

/* ── handlers ─────────────────────────────────────────────────────────────── */
async function handleLogin(req, res) {
  if (req.method !== 'POST') return sendJson(res, 405, { error: 'Method not allowed' });
  if (rateLimited(req)) return sendJson(res, 429, { error: 'Слишком много попыток. Подождите немного. / Too many attempts. Wait a moment.' });
  const cfg = loadAuthConfig();
  if (!cfg) return sendJson(res, 500, { error: 'Admin password is not configured on the server.' });
  const body = await readJsonBody(req);
  if (!body || !verifyPassword(body.password, cfg)) {
    return sendJson(res, 401, { error: 'Неверный пароль / Wrong password' });
  }
  clearAttempts(req);
  res.setHeader('Set-Cookie', sessionCookie(req, signToken(cfg), SESSION_TTL_MS / 1000));
  return sendJson(res, 200, { ok: true });
}

async function handleLogout(req, res) {
  res.setHeader('Set-Cookie', sessionCookie(req, '', 0));
  return sendJson(res, 200, { ok: true });
}

async function handleMe(req, res) {
  const cfg = loadAuthConfig();
  return sendJson(res, 200, { authenticated: Boolean(cfg && isAuthed(req, cfg)) });
}

async function handlePosts(req, res) {
  const cfg = requireAuth(req, res);
  if (!cfg) return;
  const url = new URL(req.url || '/', 'http://localhost');
  const id = url.searchParams.get('id');

  if (req.method === 'GET') {
    return sendJson(res, 200, { posts: (await readFeed()).posts });
  }

  if (req.method === 'POST') {
    const body = await readJsonBody(req);
    if (!body) return sendJson(res, 400, { error: 'Некорректные данные / Invalid data' });
    try {
      const feed = await readFeed();
      currentPostsCache = feed.posts;
      let imagePath = '';
      if (body.imageBase64) imagePath = await saveImage(body.imageBase64, instagramShortcode(body.url));
      const post = buildPost({ ...body, imagePath }, null);
      if (!post.images.length && !body.imageBase64 && !body.imagePath) {
        // A post without an image still renders (text-only), matching the blog logic.
      }
      feed.posts.unshift(post);
      sortPostsByDate(feed.posts);
      await writeFeed(feed);
      return sendJson(res, 201, { post });
    } catch (e) {
      return sendJson(res, 400, { error: e.message });
    }
  }

  if (req.method === 'PUT' || req.method === 'DELETE') {
    if (!id) return sendJson(res, 400, { error: 'Missing id' });
    const feed = await readFeed();
    const index = feed.posts.findIndex((p) => p.id === id);
    if (index < 0) return sendJson(res, 404, { error: 'Пост не найден / Post not found' });

    if (req.method === 'DELETE') {
      const [removed] = feed.posts.splice(index, 1);
      await writeFeed(feed);
      for (const img of removed.images || []) await deleteIfUnreferenced(feed.posts, img);
      if (removed.poster) await deleteIfUnreferenced(feed.posts, removed.poster);
      return sendJson(res, 200, { ok: true });
    }

    const body = await readJsonBody(req);
    if (!body) return sendJson(res, 400, { error: 'Некорректные данные / Invalid data' });
    try {
      currentPostsCache = feed.posts;
      const existing = feed.posts[index];
      const oldImages = [...(existing.images || [])];
      let imagePath = '';
      if (body.imageBase64) imagePath = await saveImage(body.imageBase64, instagramShortcode(body.url));
      const post = buildPost({ ...body, imagePath: imagePath || undefined }, existing);
      feed.posts[index] = post;
      sortPostsByDate(feed.posts);
      await writeFeed(feed);
      if (imagePath) for (const img of oldImages) await deleteIfUnreferenced(feed.posts, img);
      return sendJson(res, 200, { post });
    } catch (e) {
      return sendJson(res, 400, { error: e.message });
    }
  }

  return sendJson(res, 405, { error: 'Method not allowed' });
}

async function handleInstagram(req, res) {
  const cfg = requireAuth(req, res);
  if (!cfg) return;
  const url = new URL(req.url || '/', 'http://localhost');
  const target = url.searchParams.get('url') || '';
  try {
    const { buffer, contentType } = await fetchInstagramImage(target);
    res.statusCode = 200;
    res.setHeader('Content-Type', contentType);
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Content-Length', buffer.length);
    res.end(buffer);
  } catch (e) {
    sendJson(res, 502, { error: e.message });
  }
}

module.exports = {
  handleLogin, handleLogout, handleMe, handlePosts, handleInstagram,
  // exported for scripts/set-admin-password.mjs
  _internal: { loadAuthConfig, SCRYPT, AUTH_FILE, ROOT },
};
