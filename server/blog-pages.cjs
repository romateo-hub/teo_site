'use strict';
/**
 * Pre-rendering for the blog (/blog, /blog/page/<n>, /blog/<slug>).
 *
 * The main site is a compiled SPA bundle without sources, so — exactly like
 * the /admin panel — the blog is rendered as standalone static pages that
 * reuse the bundle stylesheet (.blog-post cards, rd-header, rd-hero).
 * Pages are rendered from assets/telegram-feed.json:
 *   - `npm run build`  writes them into dist/ (see build.mjs)
 *   - `npm run dev`    renders them on the fly (see scripts/dev-server.cjs)
 *
 * SEO contract:
 *   - /blog/            page 1, index,follow, self-canonical
 *   - /blog/page/<n>/   noindex,follow (meta robots + X-Robots-Tag header),
 *                       self-canonical, rel=prev/next — reachable and
 *                       crawlable (so post links pass), but never indexed
 *   - /blog/<slug>/     index,follow, self-canonical, BlogPosting JSON-LD
 *   - sitemap.xml       only indexable URLs (home, sections, /blog/, posts)
 */

const PAGE_SIZE = 5;
const SITE_NAME_RU = 'Роман Чиникайло';
const SITE_NAME_EN = 'Roman Chinikailo';
const BLOG_DESC_RU = 'Роман Чиникайло делится опытом и инсайтами о дизайне, ИТ-рынке, стартапах и мега-трендах Web3, AI.';
const BLOG_DESC_EN = 'Roman Chinikailo shares experience and insights about design, the IT market, startups, and mega-trends in Web3 and AI.';
const DEFAULT_OG_IMAGE = '/img/OpenGraph.png';

/* ── slugs ──────────────────────────────────────────────────────────────── */
const TRANSLIT = {
  а: 'a', б: 'b', в: 'v', г: 'g', д: 'd', е: 'e', ё: 'yo', ж: 'zh', з: 'z', и: 'i', й: 'j',
  к: 'k', л: 'l', м: 'm', н: 'n', о: 'o', п: 'p', р: 'r', с: 's', т: 't', у: 'u', ф: 'f',
  х: 'h', ц: 'c', ч: 'ch', ш: 'sh', щ: 'shh', ъ: '', ы: 'y', ь: '', э: 'e', ю: 'yu', я: 'ya',
};

function slugifyText(text) {
  const slug = String(text || '')
    .toLowerCase()
    .split('')
    .map((ch) => (ch in TRANSLIT ? TRANSLIT[ch] : ch))
    .join('')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80)
    .replace(/-+$/g, '');
  return slug;
}

function validSlug(slug) {
  return typeof slug === 'string' && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug) ? slug : null;
}

/** Assigns a slug to every post that lacks one (stable once assigned). */
function ensureSlugs(posts) {
  const used = new Set();
  const slugOf = (p) => {
    const mine = validSlug(p.slug);
    if (mine && !used.has(mine)) { used.add(mine); return mine; }
    const num = /(\d+)$/.exec(String(p.id || ''))?.[1];
    let base = slugifyText(p.title || p.titleEn || '') || (num ? `post-${num}` : 'post');
    if (base === 'page') base = `${base}-${num || 'post'}`; // /blog/page is reserved for pagination
    let candidate = base;
    let i = 2;
    while (used.has(candidate)) candidate = `${base}-${i++}`;
    used.add(candidate);
    return candidate;
  };
  return posts.map((p) => ({ ...p, slug: slugOf(p) }));
}

/** Slug for a NEW post being saved through the admin API (keeps existing). */
function slugForNewPost(post, allPosts) {
  const existing = validSlug(post && post.slug);
  if (existing) return existing;
  const taken = new Set((allPosts || []).filter((p) => p !== post).map((p) => validSlug(p.slug)).filter(Boolean));
  const num = /(\d+)$/.exec(String((post && post.id) || ''))?.[1];
  let base = slugifyText((post && (post.title || post.titleEn)) || '') || (num ? `post-${num}` : 'post');
  if (base === 'page') base = `${base}-${num || 'post'}`;
  let candidate = base;
  let i = 2;
  while (taken.has(candidate)) candidate = `${base}-${i++}`;
  return candidate;
}

/* ── feed helpers ───────────────────────────────────────────────────────── */
function getPosts(feed) {
  const posts = ((feed && feed.posts) || []).filter(
    (p) => p && Array.isArray(p.images) && /^desiggggner\/\d+$/.test(p.id || ''),
  );
  const sorted = [...posts].sort((a, b) => (Date.parse(b.datetime) || 0) - (Date.parse(a.datetime) || 0));
  return ensureSlugs(sorted);
}

function totalPages(posts) { return Math.max(1, Math.ceil(posts.length / PAGE_SIZE)); }
function pageOfPost(posts, slug) {
  const i = posts.findIndex((p) => p.slug === slug);
  return i < 0 ? 1 : Math.floor(i / PAGE_SIZE) + 1;
}
function postUrl(post) { return `/blog/${post.slug}/`; }
function listUrl(page) { return page === 1 ? '/blog/' : `/blog/page/${page}/`; }

/* ── text helpers (same derivations as the SPA blog card) ───────────────── */
function splitTitle(text) {
  const value = String(text || '');
  const idx = value.indexOf('\n\n');
  if (idx < 0) return { title: '', body: value.trim() };
  return { title: value.slice(0, idx).trim(), body: value.slice(idx + 2).trim() };
}
function titleRu(post) { return post.title || splitTitle(post.text || '').title; }
function titleEn(post) { return post.titleEn || splitTitle(post.textEn || '').title; }
function bodyRu(post) { return post.title ? (post.text || '') : splitTitle(post.text || '').body; }
function bodyEn(post) { return post.titleEn ? (post.textEn || '') : splitTitle(post.textEn || '').body; }

/** Same truncation the SPA card applies before its "Show more" button. */
function excerpt(text) {
  const head = String(text || '').split('\n').slice(0, 6).join('\n');
  const cut = head.length > 420 ? head.slice(0, 420).replace(/\s+\S*$/, '').trimEnd() : head.trimEnd();
  return { text: cut, truncated: cut.length < String(text || '').length };
}

function seoDescriptionRu(post) {
  const own = String(post.seoDescriptionRu || '').trim();
  if (own) return own;
  const plain = bodyRu(post).replace(/https?:\/\/\S+/g, ' ').replace(/\s+/g, ' ').trim();
  return plain.length > 160 ? `${plain.slice(0, 160).replace(/\s+\S*$/, '').trimEnd()}…` : plain;
}
function seoDescriptionEn(post) {
  const own = String(post.seoDescriptionEn || '').trim();
  if (own) return own;
  if (!post.textEn && !post.titleEn) return seoDescriptionRu(post);
  const plain = bodyEn(post).replace(/https?:\/\/\S+/g, ' ').replace(/\s+/g, ' ').trim();
  return plain.length > 160 ? `${plain.slice(0, 160).replace(/\s+\S*$/, '').trimEnd()}…` : plain;
}

const MONTHS = {
  ru: ['янв', 'фев', 'мар', 'апр', 'май', 'июн', 'июл', 'авг', 'сен', 'окт', 'ноя', 'дек'],
  en: ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'],
};
function formatDate(iso, lang) {
  const d = new Date(iso || '');
  if (Number.isNaN(d.getTime())) return '';
  return `${d.getUTCDate()} ${MONTHS[lang][d.getUTCMonth()]} ${d.getUTCFullYear()}`;
}

function esc(s) {
  return String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}
/** Text with bare URLs linkified — mirrors the SPA card behaviour. */
function richText(text) {
  return String(text || '').split(/(https?:\/\/[^\s<>]+)/g).map((part) => (
    /^https?:\/\//.test(part)
      ? `<a href="${esc(part)}" target="_blank" rel="noopener noreferrer">${esc(part)}</a>`
      : esc(part)
  )).join('');
}
/** Bilingual block: RU is the crawlable default, EN is toggled by html[lang]. */
function bilingual(ruHtml, enHtml, tag = 'span') {
  if (!enHtml || enHtml === ruHtml) return `<${tag}>${ruHtml}</${tag}>`;
  return `<${tag} data-blog-lang="ru">${ruHtml}</${tag}><${tag} data-blog-lang="en" hidden>${enHtml}</${tag}>`;
}

/* ── shared fragments ───────────────────────────────────────────────────── */
const INSTAGRAM_SVG = '<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" fill-rule="evenodd" d="M7.5 3h9a4.5 4.5 0 0 1 4.5 4.5v9A4.5 4.5 0 0 1 16.5 21h-9A4.5 4.5 0 0 1 7.5 3ZM12 8.3a3.7 3.7 0 1 0 0 7.4 3.7 3.7 0 1 0 0-7.4ZM17 5.85a1.15 1.15 0 1 0 0 2.3 1.15 1.15 0 1 0 0-2.3Z"></path></svg>';
const TELEGRAM_SVG = '<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M21.5 4.4 18.2 20c-.25 1.1-.9 1.37-1.82.85l-5.04-3.72-2.43 2.34c-.27.27-.5.5-1.02.5l.36-5.13 9.34-8.44c.4-.36-.09-.56-.63-.2L5.41 13.47.46 11.92c-1.08-.34-1.1-1.08.23-1.6L20.05 2.9c.9-.33 1.68.2 1.45 1.5Z"></path></svg>';
const ARTICLE_SVG = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8Z"></path><path d="M14 2v6h6"></path><path d="M16 13H8M16 17H8M10 9H8"></path></svg>';

function renderHeader(currentPath) {
  const nav = [
    ['/', 'Главная', 'Home'], ['/#cases', 'Портфолио', 'Portfolio'],
    ['/#experience', 'Опыт', 'Experience'], ['/about', 'Обо мне', 'About'], ['/blog', 'Блог', 'Blog'],
  ].map(([href, ru, en]) => {
    const current = href === '/blog' && currentPath.startsWith('/blog') ? ' aria-current="page"' : '';
    return `<a href="${href}"${current}>${bilingual(esc(ru), esc(en))}</a>`;
  }).join('');
  return `<header class="rd-header" data-menu-open="false">
    <div class="rd-header__blur" aria-hidden="true"><span></span><span></span></div>
    <div class="rd-header__inner">
      <div class="rd-header__left">
        <a class="rd-logo" href="/" aria-label="${SITE_NAME_RU} — ${bilingualText('Главная', 'Home')}"><img alt="чиникайло" src="/assets/redesign/romateo-logo.svg"></a>
        <nav id="rd-main-navigation" class="rd-nav" aria-label="Основная навигация">${nav}</nav>
      </div>
      <div class="rd-header__actions">
        <div class="rd-language" data-selected="ru" aria-label="Язык"><a href="${esc(currentPath)}" data-set-lang="ru" aria-current="true" aria-label="Русский" lang="ru">RU</a><a href="${esc(currentPath)}" data-set-lang="en" aria-label="English" lang="en">EN</a></div>
        <button class="rd-theme-toggle" id="theme-toggle" type="button" aria-pressed="false" aria-label="Светлая тема" title="Светлая тема"><svg class="rd-theme-toggle__sun" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="12" r="4"></circle><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4-1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 4.9l1.4-1.4"></path></svg><svg class="rd-theme-toggle__moon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"></path></svg></button>
        <a class="rd-header__telegram rd-header__instagram" href="https://www.instagram.com/teo_startup/" target="_blank" rel="noopener noreferrer" aria-label="Instagram">${INSTAGRAM_SVG}</a>
        <a class="rd-header__telegram" href="https://t.me/romateo" target="_blank" rel="noopener noreferrer" aria-label="Telegram">${TELEGRAM_SVG}</a>
        <button class="rd-header__menu" id="menu-btn" type="button" aria-label="Открыть меню" aria-expanded="false" aria-controls="rd-main-navigation"><span></span><span></span></button>
      </div>
    </div>
  </header>`;
}

function renderFooter() {
  const links = [
    ['https://www.instagram.com/teo_startup/', 'Instagram'],
    ['https://www.linkedin.com/in/roma-teo/', 'LinkedIn'],
    ['https://www.behance.net/romateo', 'Behance'],
    ['https://dribbble.com/romateo', 'Dribbble'],
  ].map(([href, label]) => `<a class="cv-modal__btn" href="${href}" target="_blank" rel="noopener noreferrer">${label} ↗</a>`).join('');
  return `<footer class="blog-footer"><nav class="blog-footer__links" aria-label="Социальные сети">${links}<button class="cv-modal__btn cv-modal-trigger" type="button">CV</button></nav></footer>`;
}

function pageShell({ path, titleRuText, titleEnText, descRuText, descEnText, robots, ogType, ogImage, canonical, extraHead = '', structuredData, bodyHtml, bodyData = '' }) {
  const titleAttr = esc(titleRuText);
  const graph = structuredData;
  return `<!doctype html>
<html lang="ru">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <script>try{var _th=localStorage.getItem("portfolio-theme");if(_th==="light"||_th==="dark")document.documentElement.setAttribute("data-theme",_th);if(localStorage.getItem("portfolio-language")==="en")document.documentElement.lang="en"}catch(e){}</script>
    <link rel="icon" type="image/svg+xml" href="/img/favicon.svg" />
    <link rel="icon" type="image/x-icon" href="/img/favicon.ico" />
    <title>${esc(titleRuText)}</title>
    <meta name="description" content="${esc(descRuText)}" />
    <meta name="robots" content="${esc(robots)}" />
    <meta property="og:title" content="${esc(titleRuText)}" />
    <meta property="og:description" content="${esc(descRuText)}" />
    <meta property="og:type" content="${esc(ogType)}" />
    <meta property="og:site_name" content="${SITE_NAME_RU}" />
    <meta property="og:url" content="${esc(canonical)}" />
    <meta property="og:image" content="${esc(ogImage)}" />
    <meta property="og:locale" content="ru_RU" />
    <meta name="twitter:card" content="summary_large_image" />
    <meta name="twitter:title" content="${esc(titleRuText)}" />
    <meta name="twitter:description" content="${esc(descRuText)}" />
    <meta name="twitter:image" content="${esc(ogImage)}" />
    <link rel="canonical" href="${esc(canonical)}" />
    <link rel="alternate" hreflang="ru" href="${esc(canonical)}" />
    <link rel="alternate" hreflang="en" href="${esc(canonical)}" />
    <link rel="alternate" hreflang="x-default" href="${esc(canonical)}" />
    <meta name="theme-color" content="#020203" />
    <meta name="color-scheme" content="light" />
    ${extraHead}
    <link rel="stylesheet" crossorigin href="/assets/index-Dur__Kta.css">
    <link rel="stylesheet" href="/assets/blog.css?v=5">
    <script type="application/ld+json">${JSON.stringify(graph).replace(/</g, '\\u003c')}</script>
  </head>
  <body${bodyData ? ` ${bodyData}` : ''} data-path="${esc(path)}" data-title-ru="${esc(titleRuText)}" data-title-en="${esc(titleEnText || titleRuText)}" data-desc-ru="${esc(descRuText)}" data-desc-en="${esc(descEnText || descRuText)}">
    <div id="root">
      <main class="rd-home blog-page" id="top">
        ${renderHeader(path)}
        ${bodyHtml}
        ${renderFooter()}
      </main>
    </div>
    ${renderCvModal()}
    <script src="/assets/blog.js?v=3" defer></script>
  </body>
</html>
`;
}

/* CV download modal — same markup/groups as the SPA bundle's appended
   CV modal (assets/index-c7d26b88.js), rendered statically here because
   blog pages don't load the bundle. Behaviour lives in assets/blog.js. */
const CV_GROUPS = [
  ['Brand/Art Director', 'CV_BrandArt_CreativeProducer_RomanChinikailo_RU.pdf', 'CV_BrandArt_CreativeProducer_RomanChinikailo_EN.pdf'],
  ['Head of Design & Lead UI/UX Designer', 'CV_HeadOfDesign_LeadDesigner_RomanChinikailo_RU.pdf', 'CV_HeadOfDesign_LeadDesigner_RomanChinikailo_EN.pdf'],
  ['Head of Marketing & Creative Producer', 'CV_HeadOfMarketing_CreativeProducer_RomanChinikailo_RU.pdf', 'CV_HeadOfMarketing_CreativeProducer_RomanChinikailo_EN.pdf'],
  ['CPO & Product Owner', 'CV_CPO_PO_PM_RomanChinikailo_RU.pdf', 'CV_CPO_PO_PM_RomanChinikailo_EN.pdf'],
];
function renderCvModal() {
  const rows = CV_GROUPS.map(([subtitle, ru, en], i) => `<section class="cv-modal__row" style="--i:${i}">
        <h3 class="cv-modal__subtitle">${esc(subtitle)}</h3>
        <div class="cv-modal__actions">
          <a class="cv-modal__btn" href="/assets/cv/${esc(ru)}" download="${esc(ru)}">RU</a>
          <a class="cv-modal__btn" href="/assets/cv/${esc(en)}" download="${esc(en)}">EN</a>
        </div>
      </section>`).join('\n');
  return `<div class="cv-modal" id="cv-modal" aria-hidden="true">
      <div class="cv-modal__panel" role="dialog" aria-modal="true" aria-labelledby="cv-modal-title">
        <button class="cv-modal__close" type="button" data-cv-close aria-label="Закрыть / Close"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"></path></svg></button>
        <h2 class="cv-modal__title" id="cv-modal-title">${bilingual('Скачай резюме', 'Download CV')}</h2>
        ${rows}
      </div>
    </div>`;
}

function personAndSite() {
  const person = { '@type': 'Person', '@id': '/#person', name: SITE_NAME_RU, jobTitle: 'Brand/Art Director, Head of Design, CPO/Product Owner, Creative Producer', url: '/', sameAs: ['https://www.linkedin.com/in/roma-teo/', 'https://dribbble.com/romateo'] };
  const website = { '@type': 'WebSite', '@id': '/#website', url: '/', name: SITE_NAME_RU, inLanguage: 'ru', publisher: { '@id': '/#person' } };
  return { person, website };
}

function authorBlock(post) {
  return `<div class="blog-post__author">
      <img src="/img/romateo-avatar.png" width="44" height="44" alt="">
      <div>
        ${bilingual(`<strong itemprop="author" itemscope itemtype="https://schema.org/Person"><span itemprop="name">${SITE_NAME_RU}</span></strong>`, `<strong itemprop="author" itemscope itemtype="https://schema.org/Person"><span itemprop="name">${SITE_NAME_EN}</span></strong>`)}
        <time datetime="${esc(post.datetime || '')}" itemprop="datePublished">${bilingual(esc(formatDate(post.datetime, 'ru')), esc(formatDate(post.datetime, 'en')))}</time>
      </div>
    </div>`;
}

function headActions(post, { showPermalink = true } = {}) {
  const url = postUrl(post);
  const tRu = titleRu(post);
  const orig = post.url
    ? `<a href="${esc(post.url)}" target="_blank" rel="noopener noreferrer" aria-label="${bilingualText(`Открыть оригинал в Instagram: ${tRu}`, `Open the original on Instagram: ${titleEn(post) || tRu}`)}" title="Instagram ↗">↗</a>`
    : '';
  /* The article/permalink icon links to the post itself, so it only makes
     sense in blog-list previews — not on the single-post page. */
  const permalink = showPermalink
    ? `<a class="blog-post__permalink" href="${url}" aria-label="${esc(`Открыть статью: ${tRu}`)}" title="${bilingualText('Читать статью', 'Read the article')}">${ARTICLE_SVG}</a>`
    : '';
  return `<div class="blog-post__head-actions">
      ${permalink}
      ${orig}
    </div>`;
}
function bilingualText(ru, en) { return en && en !== ru ? `${ru} / ${en}` : ru; }

function mediaBlock(post, altRu) {
  const images = (post.images || []).filter(Boolean);
  const video = post.video || null;
  let html = '';
  if (video) html += `<video controls playsInline preload="none"${post.poster ? ` poster="${esc(post.poster)}"` : ''} src="${esc(video)}"></video>`;
  if (images.length === 1) {
    html += `<figure class="blog-post__media" style="margin:24px 0 0"><img src="${esc(images[0])}" alt="${esc(altRu)}" loading="lazy"></figure>`;
  } else if (images.length > 1) {
    html += `<div class="blog-post__media blog-post__media--grid" aria-label="Фотографии публикации">${images.map((src, i) => `<img src="${esc(src)}" alt="${esc(`${altRu} — фото ${i + 1}`)}" loading="lazy">`).join('')}</div>`;
  }
  return html;
}

/** One post card. On list pages the body is truncated like the SPA card did;
 *  `full` renders the complete text (single-post page). */
function renderPostCard(post, { full = false, headingTag = 'h2', showTitle = true, showPermalink = true } = {}) {
  const tRu = titleRu(post);
  const tEn = titleEn(post);
  const rawRu = bodyRu(post);
  const rawEn = bodyEn(post);
  const exRu = full ? { text: rawRu, truncated: false } : excerpt(rawRu);
  const exEn = full ? { text: rawEn, truncated: false } : excerpt(rawEn);
  const shownRu = full ? rawRu : (exRu.truncated ? `${exRu.text}…` : exRu.text);
  const shownEn = full ? rawEn : (exEn.truncated ? `${exEn.text}…` : exEn.text);
  const truncated = !full && (exRu.truncated || exEn.truncated);
  const url = postUrl(post);
  const showMore = truncated
    ? `<p class="blog-post__more-row"><a class="blog-post__expand" href="${url}">${bilingual('Показать полностью', 'Show more')} <span aria-hidden="true">→</span></a></p>`
    : '';
  const unavailable = (!rawRu && !post.video && !(post.images || []).length) && post.url
    ? `<p><a class="blog-post__unavailable" href="${esc(post.url)}" target="_blank" rel="noopener noreferrer">${bilingual('Посмотреть публикацию в Instagram ↗', 'View the post on Instagram ↗')}</a></p>` : '';
  return `<article class="blog-post" itemscope itemtype="https://schema.org/BlogPosting" id="${esc(post.slug)}">
    <div class="blog-post__head">
      ${authorBlock(post)}
      ${headActions(post, { showPermalink })}
    </div>
    ${showTitle && tRu ? `<${headingTag} class="blog-post__title" itemprop="headline"><a class="blog-post__title-link" href="${url}">${bilingual(richText(tRu), tEn ? richText(tEn) : '')}</a></${headingTag}>` : ''}
    ${(shownRu || shownEn) ? `<div class="blog-post__text" itemprop="articleBody">${bilingual(richText(shownRu), shownEn && shownEn !== shownRu ? richText(shownEn) : '')}</div>` : ''}
    ${mediaBlock(post, tRu)}
    ${showMore}
    ${unavailable}
  </article>`;
}

function renderPagination(page, pages) {
  if (pages < 2) return '';
  const parts = [];
  parts.push(page > 1
    ? `<a class="cv-modal__btn" href="${listUrl(page - 1)}" rel="prev" aria-label="Предыдущая страница блога"><span aria-hidden="true">←</span> ${bilingual('Назад', 'Back')}</a>`
    : `<span class="cv-modal__btn blog-pagination__disabled" aria-disabled="true"><span aria-hidden="true">←</span> ${bilingual('Назад', 'Back')}</span>`);
  for (let i = 1; i <= pages; i++) {
    parts.push(i === page
      ? `<span class="cv-modal__btn blog-pagination__current" aria-current="page">${i}</span>`
      : `<a class="cv-modal__btn" href="${listUrl(i)}" aria-label="Страница блога ${i}">${i}</a>`);
  }
  parts.push(page < pages
    ? `<a class="cv-modal__btn" href="${listUrl(page + 1)}" rel="next" aria-label="Следующая страница блога">${bilingual('Далее', 'Next')} <span aria-hidden="true">→</span></a>`
    : `<span class="cv-modal__btn blog-pagination__disabled" aria-disabled="true">${bilingual('Далее', 'Next')} <span aria-hidden="true">→</span></span>`);
  return `<nav class="blog-pagination" aria-label="${bilingualText('Страницы блога', 'Blog pages')}">${parts.join('')}</nav>`;
}

function renderBlogListPage(posts, page) {
  const pages = totalPages(posts);
  const slice = posts.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);
  const path = listUrl(page);
  const isFirst = page === 1;
  const titleRuText = isFirst ? `Блог — ${SITE_NAME_RU}` : `Блог — страница ${page} — ${SITE_NAME_RU}`;
  const titleEnText = isFirst ? `Blog — ${SITE_NAME_EN}` : `Blog — page ${page} — ${SITE_NAME_EN}`;
  const { person, website } = personAndSite();
  const webpage = {
    '@type': 'Blog', '@id': `${path}#blog`, url: path, name: titleRuText, description: BLOG_DESC_RU,
    inLanguage: 'ru', isPartOf: { '@id': '/#website' }, author: { '@id': '/#person' },
    blogPost: slice.map((p) => ({
      '@type': 'BlogPosting', headline: titleRu(p), url: postUrl(p),
      ...(p.datetime ? { datePublished: p.datetime } : {}),
      author: { '@id': '/#person' },
    })),
  };
  const extraHead = [
    page > 1 ? `<link rel="prev" href="${listUrl(page - 1)}">` : '',
    page < pages ? `<link rel="next" href="${listUrl(page + 1)}">` : '',
  ].join('\n');
  const bodyHtml = `<section class="blog-content">
          <header class="rd-hero rd-section-hero">
            <div class="rd-hero__copy">
              <h1>${bilingual('Блог', 'Blog')}</h1>
              <p>${bilingual(esc(BLOG_DESC_RU), esc(BLOG_DESC_EN))}</p>
            </div>
          </header>
          ${slice.length ? `<div class="blog-feed">${slice.map((p) => renderPostCard(p)).join('\n')}</div>` : `<p class="blog-status">Не удалось загрузить записи.</p>`}
          ${renderPagination(page, pages)}
        </section>`;
  return pageShell({
    path, titleRuText, titleEnText, descRuText: BLOG_DESC_RU, descEnText: BLOG_DESC_EN,
    robots: isFirst ? 'index, follow' : 'noindex, follow',
    ogType: 'website', ogImage: DEFAULT_OG_IMAGE, canonical: path, extraHead,
    structuredData: { '@context': 'https://schema.org', '@graph': [person, website, webpage] },
    bodyHtml,
  });
}

function renderPostPage(post, posts) {
  const path = postUrl(post);
  const titleRuText = titleRu(post) || `Пост — ${SITE_NAME_RU}`;
  const titleEnText = titleEn(post) || titleRuText;
  const descRu = seoDescriptionRu(post);
  const descEn = seoDescriptionEn(post);
  const ogImage = (post.images && post.images[0]) || post.poster || DEFAULT_OG_IMAGE;
  const idx = posts.findIndex((p) => p.slug === post.slug);
  const newer = idx > 0 ? posts[idx - 1] : null;
  const older = idx >= 0 && idx < posts.length - 1 ? posts[idx + 1] : null;
  const backTo = listUrl(pageOfPost(posts, post.slug));
  const { person, website } = personAndSite();
  const posting = {
    '@type': 'BlogPosting', '@id': `${path}#article`, headline: titleRuText, description: descRu,
    url: path, mainEntityOfPage: { '@type': 'WebPage', '@id': `${path}#webpage` },
    inLanguage: 'ru', author: { '@id': '/#person' }, publisher: { '@id': '/#person' },
    image: ogImage,
    ...(post.datetime ? { datePublished: post.datetime } : {}),
    ...(post.url ? { sameAs: post.url } : {}),
  };
  const breadcrumb = {
    '@type': 'BreadcrumbList', itemListElement: [
      { '@type': 'ListItem', position: 1, name: 'Главная', item: '/' },
      { '@type': 'ListItem', position: 2, name: 'Блог', item: '/blog/' },
      { '@type': 'ListItem', position: 3, name: titleRuText, item: path },
    ],
  };
  const webpage = { '@type': 'WebPage', '@id': `${path}#webpage`, url: path, name: titleRuText, description: descRu, inLanguage: 'ru', isPartOf: { '@type': 'Blog', '@id': '/blog/#blog' } };
  const extraHead = [
    post.datetime ? `<meta property="article:published_time" content="${esc(post.datetime)}">` : '',
    `<meta property="article:author" content="${SITE_NAME_RU}">`,
  ].join('\n');
  const pager = (newer || older) ? `<nav class="blog-post-nav" aria-label="${bilingualText('Другие статьи блога', 'More blog posts')}">
      ${older ? `<a class="cv-modal__btn" href="${postUrl(older)}" rel="prev"><span aria-hidden="true">←</span> ${bilingual('Раньше', 'Older')}</a>` : '<span></span>'}
      ${newer ? `<a class="cv-modal__btn" href="${postUrl(newer)}" rel="next">${bilingual('Новее', 'Newer')} <span aria-hidden="true">→</span></a>` : '<span></span>'}
    </nav>` : '';
  const bodyHtml = `<section class="blog-content blog-post-page">
          <p class="blog-post-back"><a class="cv-modal__btn" href="${backTo}"><span aria-hidden="true">←</span> ${bilingual('Назад в блог', 'Back to blog')}</a></p>
          <header class="rd-hero rd-section-hero blog-post-hero">
            <div class="rd-hero__copy">
              <h1 itemprop="headline">${bilingual(richText(titleRuText), titleEnText !== titleRuText ? richText(titleEnText) : '')}</h1>
            </div>
          </header>
          ${renderPostCard(post, { full: true, showTitle: false, showPermalink: false })}
          ${pager}
        </section>`;
  return pageShell({
    path, titleRuText: `${titleRuText} — ${SITE_NAME_RU}`, titleEnText: `${titleEnText} — ${SITE_NAME_EN}`,
    descRuText: descRu, descEnText: descEn, robots: 'index, follow',
    ogType: 'article', ogImage, canonical: path, extraHead,
    structuredData: { '@context': 'https://schema.org', '@graph': [person, website, webpage, posting, breadcrumb] },
    bodyHtml,
  });
}

/* ── sitemap / robots ───────────────────────────────────────────────────── */
function siteOrigin() {
  // Default: the production origin named in the published posts; override
  // with SITE_ORIGIN at build time if the domain ever changes.
  return String(process.env.SITE_ORIGIN || 'https://teo.by').replace(/\/+$/, '');
}
function absolute(path) { const o = siteOrigin(); return o ? `${o}${path}` : path; }

function renderSitemap(posts) {
  const today = new Date().toISOString().slice(0, 10);
  const entry = (path, lastmod, priority) => `  <url><loc>${esc(absolute(path))}</loc>${lastmod ? `<lastmod>${lastmod}</lastmod>` : ''}<priority>${priority}</priority></url>`;
  const urls = [
    entry('/', today, '1.0'),
    entry('/about/', null, '0.8'),
    entry('/blog/', today, '0.9'),
    ...posts.map((p) => entry(postUrl(p), p.datetime ? String(p.datetime).slice(0, 10) : today, '0.8')),
  ];
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.join('\n')}\n</urlset>\n`;
}

function renderRobots() {
  const origin = siteOrigin();
  return `User-agent: *\nAllow: /\nDisallow: /admin\nDisallow: /api/\n${origin ? `\nSitemap: ${origin}/sitemap.xml\n` : ''}`;
}

/**
 * Writes the pre-rendered blog into the SOURCE tree (blog/index.html,
 * blog/page/<n>/, blog/<slug>/) — not only into dist/ at build time.
 * Needed because the site may be deployed straight from the repo root
 * (Vercel static output = repo root), where only committed files exist;
 * admin pages are source files and update immediately, blog pages must too.
 * Called on every admin save (server/admin-core.cjs) and runnable manually:
 *   node server/blog-pages.cjs   (regenerates from assets/telegram-feed.json)
 */
function writeSourceBlogPages(rootDir, posts) {
  const fs = require('fs');
  const path = require('path');
  const blogDir = path.join(rootDir, 'blog');
  const written = [];
  const write = (rel, content) => {
    const to = path.join(blogDir, rel);
    fs.mkdirSync(path.dirname(to), { recursive: true });
    fs.writeFileSync(to, content);
    written.push(to);
  };
  const pages = totalPages(posts);
  write('index.html', renderBlogListPage(posts, 1));
  const pageDir = path.join(blogDir, 'page');
  for (let n = 2; n <= pages; n++) write(path.join('page', String(n), 'index.html'), renderBlogListPage(posts, n));
  if (fs.existsSync(pageDir)) {
    for (const name of fs.readdirSync(pageDir)) {
      const n = Number(name);
      if (Number.isInteger(n) && n > pages) fs.rmSync(path.join(pageDir, name), { recursive: true, force: true });
    }
  }
  const slugs = new Set(posts.map((p) => p.slug));
  for (const post of posts) write(path.join(post.slug, 'index.html'), renderPostPage(post, posts));
  /* Root-level SEO files too: without them a repo-root deploy falls through
     to the SPA shell for /sitemap.xml and /robots.txt. The sitemap lists
     only indexable URLs (never /blog/page/<n>/); robots.txt deliberately
     Allows crawling so the noindex on pagination pages is actually seen. */
  for (const [name, content] of [['sitemap.xml', renderSitemap(posts)], ['robots.txt', renderRobots()]]) {
    const to = path.join(rootDir, name);
    fs.writeFileSync(to, content);
    written.push(to);
  }
  if (fs.existsSync(blogDir)) {
    for (const entry of fs.readdirSync(blogDir, { withFileTypes: true })) {
      if (entry.isDirectory() && entry.name !== 'page' && !slugs.has(entry.name)) {
        fs.rmSync(path.join(blogDir, entry.name), { recursive: true, force: true });
      }
    }
  }
  return written;
}

module.exports = {
  PAGE_SIZE, slugifyText, validSlug, ensureSlugs, slugForNewPost,
  getPosts, totalPages, pageOfPost, postUrl, listUrl,
  titleRu, titleEn, bodyRu, bodyEn, seoDescriptionRu, seoDescriptionEn,
  renderBlogListPage, renderPostPage, renderSitemap, renderRobots,
  writeSourceBlogPages,
};

if (require.main === module) {
  const fs = require('fs');
  const path = require('path');
  const root = path.join(__dirname, '..');
  const feed = JSON.parse(fs.readFileSync(path.join(root, 'assets', 'telegram-feed.json'), 'utf8'));
  const posts = getPosts(feed);
  const written = writeSourceBlogPages(root, posts);
  console.log(`blog source pages regenerated: ${posts.length} posts, ${totalPages(posts)} list page(s), ${written.length} files`);
}
