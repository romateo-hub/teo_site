/* Blog pages (/blog, /blog/page/<n>, /blog/<slug>) — header behaviour only.
   Content is pre-rendered HTML (RU default for crawlers); this script mirrors
   the site header from the SPA/admin: theme toggle, RU/EN switch (html[lang]
   reveals the other language blocks rendered into the page) and the mobile
   menu. When EN is picked, <title>/meta description are swapped to the EN
   values the generator embedded in data attributes. */
(function () {
  'use strict';
  var header = document.querySelector('.rd-header');
  var menuBtn = document.getElementById('menu-btn');

  function syncMenuLabel(lang) {
    if (!menuBtn || !header) return;
    var open = header.getAttribute('data-menu-open') === 'true';
    menuBtn.setAttribute('aria-label', open
      ? (lang === 'en' ? 'Close menu' : 'Закрыть меню')
      : (lang === 'en' ? 'Open menu' : 'Открыть меню'));
  }

  var themeBtn = document.getElementById('theme-toggle');
  function syncThemeBtn() {
    if (!themeBtn) return;
    var light = document.documentElement.getAttribute('data-theme') === 'light';
    var lang = document.documentElement.lang === 'en' ? 'en' : 'ru';
    themeBtn.setAttribute('aria-pressed', String(light));
    themeBtn.setAttribute('aria-label', light
      ? (lang === 'en' ? 'Dark theme' : 'Тёмная тема')
      : (lang === 'en' ? 'Light theme' : 'Светлая тема'));
    themeBtn.setAttribute('title', themeBtn.getAttribute('aria-label'));
  }
  if (themeBtn) {
    themeBtn.addEventListener('click', function () {
      var next = document.documentElement.getAttribute('data-theme') === 'light' ? 'dark' : 'light';
      document.documentElement.setAttribute('data-theme', next);
      try { localStorage.setItem('portfolio-theme', next); } catch (e) {}
      syncThemeBtn();
    });
  }

  if (menuBtn && header) {
    menuBtn.addEventListener('click', function () {
      var open = header.getAttribute('data-menu-open') === 'true';
      header.setAttribute('data-menu-open', String(!open));
      menuBtn.setAttribute('aria-expanded', String(!open));
      syncMenuLabel(document.documentElement.lang);
    });
  }

  function setMeta(selector, attr, value) {
    var el = document.querySelector(selector);
    if (el && value != null) el.setAttribute(attr, value);
  }
  function applyLang(lang) {
    lang = lang === 'en' ? 'en' : 'ru';
    document.documentElement.lang = lang;
    /* Keep the generated `hidden` attributes in sync with the active
       language (CSS handles the no-JS/pre-paint case). */
    document.querySelectorAll('[data-blog-lang]').forEach(function (el) {
      if (el.getAttribute('data-blog-lang') === lang) el.removeAttribute('hidden');
      else el.setAttribute('hidden', '');
    });
    try { localStorage.setItem('portfolio-language', lang); } catch (e) {}
    var data = document.body.dataset || {};
    var title = lang === 'en' ? data.titleEn : data.titleRu;
    var desc = lang === 'en' ? data.descEn : data.descRu;
    if (title) document.title = title;
    setMeta('meta[name="description"]', 'content', desc);
    setMeta('meta[property="og:title"]', 'content', title);
    setMeta('meta[name="twitter:title"]', 'content', title);
    setMeta('meta[property="og:description"]', 'content', desc);
    setMeta('meta[name="twitter:description"]', 'content', desc);
    setMeta('meta[property="og:locale"]', 'content', lang === 'en' ? 'en_US' : 'ru_RU');
    var langSwitch = document.querySelector('.rd-language');
    if (langSwitch) {
      langSwitch.setAttribute('data-selected', lang);
      langSwitch.querySelectorAll('[data-set-lang]').forEach(function (a) {
        var current = a.getAttribute('data-set-lang') === lang;
        a.setAttribute('href', window.location.pathname);
        if (current) a.setAttribute('aria-current', 'true'); else a.removeAttribute('aria-current');
      });
    }
    syncThemeBtn();
    syncMenuLabel(lang);
  }
  document.querySelectorAll('[data-set-lang]').forEach(function (a) {
    a.addEventListener('click', function (event) {
      event.preventDefault();
      applyLang(a.getAttribute('data-set-lang'));
    });
  });

  /* ── CV modal (same behaviour as the SPA bundle's CV modal:
     open from .cv-modal-trigger, close on ×/backdrop/Escape, focus trap,
     focus restored to the opener, body scroll locked while open) ─────── */
  var cvModal = document.getElementById('cv-modal');
  if (cvModal) {
    var cvPanel = cvModal.querySelector('.cv-modal__panel');
    var cvCloseBtn = cvModal.querySelector('[data-cv-close]');
    var cvOpener = null;
    function cvFocus(el) { try { el.focus({ preventScroll: true }); } catch (e) { el.focus(); } }
    function cvFocusables() { return Array.from(cvPanel.querySelectorAll('a[href], button:not([disabled])')); }
    function openCvModal(trigger) {
      cvOpener = trigger || document.activeElement;
      cvModal.classList.add('is-open');
      cvModal.setAttribute('aria-hidden', 'false');
      if ('inert' in cvPanel) cvPanel.inert = false;
      document.body.classList.add('cv-modal-open');
      if (cvCloseBtn) cvFocus(cvCloseBtn);
    }
    function closeCvModal() {
      if (!cvModal.classList.contains('is-open')) return;
      cvModal.classList.remove('is-open');
      cvModal.setAttribute('aria-hidden', 'true');
      if ('inert' in cvPanel) cvPanel.inert = true;
      document.body.classList.remove('cv-modal-open');
      if (cvOpener && typeof cvOpener.focus === 'function') cvFocus(cvOpener);
    }
    document.querySelectorAll('.cv-modal-trigger').forEach(function (trigger) {
      trigger.addEventListener('click', function (event) {
        event.preventDefault();
        openCvModal(trigger);
      });
    });
    cvModal.addEventListener('click', function (event) {
      if (event.target === cvModal || (event.target.closest && event.target.closest('[data-cv-close]'))) closeCvModal();
    });
    document.addEventListener('keydown', function (event) {
      if (!cvModal.classList.contains('is-open')) return;
      if (event.key === 'Escape') { event.preventDefault(); closeCvModal(); return; }
      if (event.key === 'Tab') {
        var items = cvFocusables();
        if (!items.length) return;
        var first = items[0];
        var last = items[items.length - 1];
        if (event.shiftKey && document.activeElement === first) { event.preventDefault(); cvFocus(last); }
        else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); cvFocus(first); }
      }
    });
  }

  applyLang(document.documentElement.lang === 'en' ? 'en' : 'ru');
})();
