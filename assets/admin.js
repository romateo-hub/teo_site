/* Admin panel for the blog (/admin, /admin/new).
   UI strings follow the site language (localStorage "portfolio-language",
   toggled by the RU/EN switcher in the header) — exactly like the blog itself.
   The password is never stored here; it is only sent to /api/login for
   server-side verification (scrypt hash lives outside the shipped code). */
(function () {
  'use strict';
  var $ = function (id) { return document.getElementById(id); };

  /* ── localisation (RU / EN, same source as the rest of the site) ────────── */
  var I18N = {
    ru: {
      admin: 'Админ', password: 'Пароль', login: 'Войти', logout: 'Выйти',
      posts: 'Посты', add: 'Добавить', title: 'Название', date: 'Дата',
      edit: 'Изменить', remove: 'Удалить', newPost: 'Новый пост', editPost: 'Изменить пост',
      back: 'Назад', save: 'Сохранить', areYouSure: 'Вы уверены?', yes: 'Да', no: 'Нет', ok: 'Ок', close: 'Закрыть',
      addingPost: 'Пост добавляется…', success: 'Пост успешно сохранён!',
      wrongPassword: 'Неверный пароль', loading: 'Загрузка…',
      noPosts: 'Постов пока нет. Нажмите «Добавить».', notFound: 'Пост не найден',
      fillRequired: 'Заполните название и текст (RU)',
      linkRequired: 'Укажите ссылку на пост Instagram — оттуда возьмётся картинка',
      imgError: 'Не удалось загрузить картинку из Instagram. Попробуйте другую ссылку.',
      loadError: 'Не удалось загрузить посты',
      serverUnavailable: 'Сервер админки недоступен. Запустите локальный сервер: npm run dev',
      serverNotConfigured: 'На сервере не задан пароль админа (в Vercel нужна переменная ADMIN_PASSWORD_HASH)',
      navHome: 'Главная', navPortfolio: 'Портфолио', navExperience: 'Опыт', navAbout: 'Обо мне', navBlog: 'Блог',
      themeLight: 'Светлая тема', themeDark: 'Тёмная тема', menuOpen: 'Открыть меню', menuClose: 'Закрыть меню',
      showPassword: 'Показать пароль', hidePassword: 'Скрыть пароль', invalidDate: 'Некорректная дата',
    },
    en: {
      admin: 'Admin', password: 'Password', login: 'Log in', logout: 'Log out',
      posts: 'Posts', add: 'Add', title: 'Title', date: 'Date',
      edit: 'Edit', remove: 'Delete', newPost: 'New post', editPost: 'Edit post',
      back: 'Back', save: 'Save', areYouSure: 'Are you sure?', yes: 'Yes', no: 'No', ok: 'OK', close: 'Close',
      addingPost: 'Adding post…', success: 'Post saved successfully!',
      wrongPassword: 'Incorrect password', loading: 'Loading…',
      noPosts: 'No posts yet. Click “Add”.', notFound: 'Post not found',
      fillRequired: 'Fill in the title and text (RU)',
      linkRequired: 'Add the Instagram post link — the image will be taken from it',
      imgError: 'Could not load the image from Instagram. Try another link.',
      loadError: 'Failed to load posts',
      serverUnavailable: 'Admin server unavailable. Run the local server: npm run dev',
      serverNotConfigured: 'Admin password is not configured on the server (set ADMIN_PASSWORD_HASH on Vercel)',
      navHome: 'Home', navPortfolio: 'Portfolio', navExperience: 'Experience', navAbout: 'About', navBlog: 'Blog',
      themeLight: 'Light theme', themeDark: 'Dark theme', menuOpen: 'Open menu', menuClose: 'Close menu',
      showPassword: 'Show password', hidePassword: 'Hide password', invalidDate: 'Invalid date',
    },
  };

  function detectLang() {
    try { return localStorage.getItem('portfolio-language') === 'en' ? 'en' : 'ru'; } catch (e) { return 'ru'; }
  }
  var lang = detectLang();
  function t(key) { return (I18N[lang] && I18N[lang][key]) || I18N.ru[key] || key; }

  var listView = $('admin-list-view');
  var editorView = $('admin-editor-view');
  var logoutBtn = $('logout-btn');
  var loginModal = $('login-modal');
  var confirmModal = $('confirm-modal');
  var messageModal = $('message-modal');
  var spinnerOverlay = $('spinner-overlay');
  var isEditorPage = window.location.pathname.indexOf('/admin/new') === 0;
  var editId = new URLSearchParams(window.location.search).get('id');
  var originalUrl = '';
  var pendingDeleteId = null;
  var messageOkHandler = null;
  var postsCache = null;

  /* ── header bits (same behaviour as the site header) ───────────────────── */
  var header = document.querySelector('.rd-header');
  var menuBtn = $('menu-btn');
  function syncMenuLabel() {
    if (!menuBtn || !header) return;
    var open = header.getAttribute('data-menu-open') === 'true';
    menuBtn.setAttribute('aria-label', open ? t('menuClose') : t('menuOpen'));
  }
  if (menuBtn && header) {
    menuBtn.addEventListener('click', function () {
      var open = header.getAttribute('data-menu-open') === 'true';
      header.setAttribute('data-menu-open', String(!open));
      menuBtn.setAttribute('aria-expanded', String(!open));
      syncMenuLabel();
    });
  }
  var themeBtn = $('theme-toggle');
  if (themeBtn) {
    var syncThemeBtn = function () {
      var light = document.documentElement.getAttribute('data-theme') === 'light';
      themeBtn.setAttribute('aria-pressed', String(light));
      themeBtn.setAttribute('aria-label', light ? t('themeDark') : t('themeLight'));
      themeBtn.setAttribute('title', light ? t('themeDark') : t('themeLight'));
    };
    themeBtn.addEventListener('click', function () {
      var next = document.documentElement.getAttribute('data-theme') === 'light' ? 'dark' : 'light';
      document.documentElement.setAttribute('data-theme', next);
      try { localStorage.setItem('portfolio-theme', next); } catch (e) {}
      syncThemeBtn();
    });
    themeBtn._sync = syncThemeBtn;
  }

  /* ── apply language to the whole UI ─────────────────────────────────────── */
  function applyLang(next) {
    if (next) {
      lang = next === 'en' ? 'en' : 'ru';
      try { localStorage.setItem('portfolio-language', lang); } catch (e) {}
    }
    document.documentElement.lang = lang;
    document.querySelectorAll('[data-i18n]').forEach(function (el) {
      el.textContent = t(el.getAttribute('data-i18n'));
    });
    var langSwitch = document.querySelector('.rd-language');
    if (langSwitch) {
      langSwitch.setAttribute('data-selected', lang);
      langSwitch.querySelectorAll('[data-set-lang]').forEach(function (a) {
        var isCurrent = a.getAttribute('data-set-lang') === lang;
        a.setAttribute('href', window.location.pathname);
        if (isCurrent) a.setAttribute('aria-current', 'true'); else a.removeAttribute('aria-current');
      });
    }
    if (isEditorPage) $('editor-title').textContent = editId ? t('editPost') : t('newPost');
    if (themeBtn && themeBtn._sync) themeBtn._sync();
    syncMenuLabel();
    syncPwToggleLabel();
    document.querySelectorAll('[data-modal-close]').forEach(function (btn) {
      btn.setAttribute('aria-label', t('close'));
    });
    if (!listView.hidden && postsCache) renderList(postsCache);
  }
  document.querySelectorAll('[data-set-lang]').forEach(function (a) {
    a.addEventListener('click', function (event) {
      event.preventDefault();
      applyLang(a.getAttribute('data-set-lang'));
    });
  });

  /* ── modals ─────────────────────────────────────────────────────────────── */
  function anyModalOpen() { return document.querySelector('.cv-modal.is-open'); }
  function syncBodyLock() {
    document.body.classList.toggle('cv-modal-open', Boolean(anyModalOpen()) || !spinnerOverlay.hidden);
  }
  function openModal(modal) { modal.classList.add('is-open'); syncBodyLock(); }
  function closeModal(modal) { modal.classList.remove('is-open'); syncBodyLock(); }
  function showMessage(title, onOk, kind) {
    $('message-title').textContent = title;
    messageModal.querySelector('.admin-modal__panel').setAttribute('data-kind', kind === 'ok' ? 'ok' : 'alert');
    messageOkHandler = onOk || null;
    openModal(messageModal);
    $('message-ok').focus();
  }
  $('message-ok').addEventListener('click', function () {
    closeModal(messageModal);
    if (messageOkHandler) { var fn = messageOkHandler; messageOkHandler = null; fn(); }
  });

  /* Close (×) button and backdrop click for every modal. The message modal
     closes as if "OK" (including its follow-up action, e.g. going back after
     a save); the confirm modal closes as if "No". */
  function dismissModal(modal) {
    if (!modal) return;
    if (modal === messageModal) { $('message-ok').click(); return; }
    /* Closing the login modal leaves an empty page behind (list/editor are
       hidden until auth) — send the visitor back to the home page instead. */
    if (modal === loginModal) { window.location.href = '/'; return; }
    if (modal === confirmModal) pendingDeleteId = null;
    closeModal(modal);
  }
  document.querySelectorAll('[data-modal-close]').forEach(function (btn) {
    btn.addEventListener('click', function () { dismissModal(btn.closest('.cv-modal')); });
  });
  document.querySelectorAll('.cv-modal').forEach(function (modal) {
    modal.addEventListener('click', function (event) {
      if (event.target === modal) dismissModal(modal); // click on the backdrop itself, not the panel
    });
  });

  function setSpinner(on) {
    spinnerOverlay.hidden = !on;
    syncBodyLock();
  }

  /* ── api ────────────────────────────────────────────────────────────────── */
  function api(path, options) {
    return fetch(path, Object.assign({ credentials: 'same-origin' }, options || {}))
      .then(function (res) {
        return res.json().catch(function () { return null; }).then(function (data) {
          // A non-JSON response means a plain static server answered instead
          // of the admin API (e.g. /api/login fell through to index.html).
          // That is NOT a wrong password — surface it as status 0.
          if (data === null) {
            var noApi = new Error('Admin API unavailable (non-JSON response)');
            noApi.status = 0;
            throw noApi;
          }
          if (!res.ok || data.ok === false) {
            var err = new Error(data.error || ('HTTP ' + res.status));
            err.status = res.status;
            throw err;
          }
          return data;
        });
      })
      .catch(function (err) {
        if (!err.status) err.status = 0; // network / non-API response
        throw err;
      });
  }
  function localizeServerError(err) {
    var msg = String((err && err.message) || '');
    if (/not configured/i.test(msg)) return t('serverNotConfigured');
    if (/api unavailable|non-json/i.test(msg)) return t('serverUnavailable');
    if (/instagram|invalid image|некорректное изображение/i.test(msg)) return t('imgError');
    if (/not found|не найден/i.test(msg)) return t('notFound');
    if (/fill in|заполните/i.test(msg)) return t('fillRequired');
    if (/invalid date|некорректная дата/i.test(msg)) return t('invalidDate');
    if (err && err.status === 401) return t('wrongPassword');
    if (err && err.status === 0) return t('serverUnavailable');
    return msg || t('loadError');
  }

  /* ── text helpers (title = first paragraph for legacy posts) ───────────── */
  function splitTitle(text) {
    var value = String(text || '');
    var idx = value.indexOf('\n\n');
    if (idx < 0) return { title: '', body: value.trim() };
    return { title: value.slice(0, idx).trim(), body: value.slice(idx + 2).trim() };
  }
  function titleOf(post) {
    if (lang === 'en') return post.titleEn || splitTitle(post.textEn || '').title || post.textEn || post.title || '';
    return post.title || splitTitle(post.text || '').title || '';
  }
  function formatDate(iso) {
    var d = new Date(iso || '');
    if (isNaN(d.getTime())) return '';
    var months = lang === 'en'
      ? ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
      : ['янв', 'фев', 'мар', 'апр', 'май', 'июн', 'июл', 'авг', 'сен', 'окт', 'ноя', 'дек'];
    return d.getUTCDate() + ' ' + months[d.getUTCMonth()] + ' ' + d.getUTCFullYear();
  }

  /* Posts come from the admin API; if the API is unreachable the table still
     renders the current articles straight from the blog feed file. */
  function loadPosts() {
    if (postsCache) return Promise.resolve(postsCache);
    return api('/api/posts')
      .then(function (data) { postsCache = data.posts || []; return postsCache; })
      .catch(function (err) {
        if (err.status === 401) throw err;
        return fetch('/assets/telegram-feed.json')
          .then(function (res) { if (!res.ok) throw err; return res.json(); })
          .then(function (data) { postsCache = (data && data.posts) || []; return postsCache; });
      });
  }

  /* Password visibility toggle (eye icon inside the input) */
  var pwInput = $('password-input');
  var pwToggle = $('password-toggle');
  function syncPwToggleLabel() {
    if (!pwToggle || !pwInput) return;
    var visible = pwInput.type !== 'password';
    pwToggle.setAttribute('aria-pressed', String(visible));
    pwToggle.setAttribute('aria-label', visible ? t('hidePassword') : t('showPassword'));
  }
  function resetPwVisibility() {
    if (!pwInput) return;
    pwInput.type = 'password';
    syncPwToggleLabel();
  }
  if (pwToggle && pwInput) {
    pwToggle.addEventListener('click', function () {
      pwInput.type = pwInput.type === 'password' ? 'text' : 'password';
      syncPwToggleLabel();
      pwInput.focus();
    });
  }

  /* ── auth ───────────────────────────────────────────────────────────────── */
  function enterAdmin() {
    closeModal(loginModal);
    logoutBtn.hidden = false;
    if (isEditorPage) initEditor();
    else initList();
  }
  function enterLogin() {
    logoutBtn.hidden = true;
    listView.hidden = true;
    editorView.hidden = true;
    $('password-input').value = '';
    resetPwVisibility();
    $('login-error').hidden = true;
    openModal(loginModal);
    $('password-input').focus();
  }

  $('login-form').addEventListener('submit', function (event) {
    event.preventDefault();
    var errorEl = $('login-error');
    errorEl.hidden = true;
    api('/api/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password: $('password-input').value }),
    }).then(function (data) {
      if (!data || data.ok !== true) throw Object.assign(new Error('HTTP 401'), { status: 401 });
      enterAdmin();
    }).catch(function (err) {
      errorEl.textContent = localizeServerError(err);
      errorEl.hidden = false;
      $('password-input').select();
    });
  });

  logoutBtn.addEventListener('click', function () {
    postsCache = null;
    api('/api/logout', { method: 'POST' }).catch(function () {}).then(enterLogin);
  });

  /* ── posts list ─────────────────────────────────────────────────────────── */
  function renderList(posts) {
    var body = $('posts-body');
    body.innerHTML = '';
    if (!posts.length) {
      var empty = document.createElement('p');
      empty.className = 'admin-table__empty';
      empty.textContent = t('noPosts');
      body.appendChild(empty);
      return;
    }
    posts.forEach(function (post) {
      var row = document.createElement('div');
      row.className = 'admin-table__row';
      row.setAttribute('role', 'row');

      var titleCell = document.createElement('span');
      titleCell.className = 'admin-table__cell admin-table__cell--title admin-cell--title';
      titleCell.setAttribute('role', 'cell');
      titleCell.textContent = titleOf(post);

      var dateCell = document.createElement('span');
      dateCell.className = 'admin-table__cell admin-table__cell--date admin-cell--date';
      dateCell.setAttribute('role', 'cell');
      dateCell.textContent = formatDate(post.datetime);

      var editCell = document.createElement('span');
      editCell.className = 'admin-table__cell admin-cell--edit';
      editCell.setAttribute('role', 'cell');
      var editBtn = document.createElement('button');
      editBtn.type = 'button';
      editBtn.className = 'cv-modal__btn';
      editBtn.textContent = t('edit');
      editBtn.addEventListener('click', function () {
        window.location.href = '/admin/new?id=' + encodeURIComponent(post.id);
      });
      editCell.appendChild(editBtn);

      var removeCell = document.createElement('span');
      removeCell.className = 'admin-table__cell admin-cell--remove';
      removeCell.setAttribute('role', 'cell');
      var removeBtn = document.createElement('button');
      removeBtn.type = 'button';
      removeBtn.className = 'cv-modal__btn';
      removeBtn.textContent = t('remove');
      removeBtn.addEventListener('click', function () {
        pendingDeleteId = post.id;
        openModal(confirmModal);
        $('confirm-yes').focus();
      });
      removeCell.appendChild(removeBtn);

      row.appendChild(titleCell);
      row.appendChild(dateCell);
      row.appendChild(editCell);
      row.appendChild(removeCell);
      body.appendChild(row);
    });
  }

  function initList() {
    listView.hidden = false;
    editorView.hidden = true;
    var body = $('posts-body');
    if (!postsCache) body.innerHTML = '<p class="blog-status">' + t('loading') + '</p>';
    loadPosts().then(renderList).catch(function (err) {
      if (err.status === 401) { enterLogin(); return; }
      body.innerHTML = '';
      var p = document.createElement('p');
      p.className = 'admin-table__empty';
      p.textContent = localizeServerError(err);
      body.appendChild(p);
    });
  }

  $('confirm-no').addEventListener('click', function () {
    pendingDeleteId = null;
    closeModal(confirmModal);
  });
  $('confirm-yes').addEventListener('click', function () {
    if (!pendingDeleteId) return;
    var id = pendingDeleteId;
    pendingDeleteId = null;
    closeModal(confirmModal);
    api('/api/posts?id=' + encodeURIComponent(id), { method: 'DELETE' })
      .then(function () { postsCache = null; initList(); })
      .catch(function (err) {
        if (err.status === 401) { enterLogin(); return; }
        showMessage(localizeServerError(err));
      });
  });

  /* ── editor ─────────────────────────────────────────────────────────────── */
  var urlRu = $('post-url-ru'), urlEn = $('post-url-en');
  var dateRu = $('post-date-ru'), dateEn = $('post-date-en');

  function mirrorUrl(source, target) {
    source.addEventListener('input', function () { target.value = source.value; });
  }
  mirrorUrl(urlRu, urlEn);
  mirrorUrl(urlEn, urlRu);
  if (dateRu && dateEn) {
    mirrorUrl(dateRu, dateEn);
    mirrorUrl(dateEn, dateRu);
  }

  /* ISO datetime <-> <input type="datetime-local"> value (local time) */
  function toLocalInputValue(iso) {
    var d = new Date(iso || '');
    if (isNaN(d.getTime())) return '';
    var pad = function (n) { return String(n).padStart(2, '0'); };
    return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate())
      + 'T' + pad(d.getHours()) + ':' + pad(d.getMinutes());
  }
  function setDateValue(iso) {
    var value = toLocalInputValue(iso);
    if (dateRu) dateRu.value = value;
    if (dateEn) dateEn.value = value;
  }

  /* Photo preview (before Title): current post image, or a live preview of
     the image taken from the pasted Instagram link. The optimised preview
     is cached and reused on save, so the image is fetched only once. */
  var originalImagePath = '';
  var previewUrl = '';
  var previewCache = { url: '', base64: '' };
  function setPreview(src) {
    document.querySelectorAll('[data-photo-preview]').forEach(function (fig) {
      var img = fig.querySelector('.admin-photo-preview__img');
      var empty = fig.querySelector('.admin-photo-preview__empty');
      if (src) {
        img.src = src;
        img.hidden = false;
        empty.hidden = true;
      } else {
        img.removeAttribute('src');
        img.hidden = true;
        empty.hidden = false;
      }
    });
  }
  function loadPreviewForUrl(rawUrl) {
    var url = String(rawUrl || '').trim();
    if (!url) {
      previewUrl = '';
      previewCache = { url: '', base64: '' };
      setPreview(originalImagePath || null);
      return;
    }
    if (url === previewUrl) return;
    if (editId && url === originalUrl) {
      previewUrl = url;
      setPreview(originalImagePath || null);
      return;
    }
    if (!/instagram\.com\/(p|reels?|tv)\//.test(url)) return;
    previewUrl = url;
    fetchPostImageBase64(url).then(function (base64) {
      if (previewUrl !== url) return;
      previewCache = { url: url, base64: base64 };
      setPreview('data:image/jpeg;base64,' + base64);
    }).catch(function () {
      if (previewUrl === url) setPreview(originalImagePath || null);
    });
  }
  [urlRu, urlEn].forEach(function (input) {
    input.addEventListener('change', function () { loadPreviewForUrl(input.value); });
  });

  function goBack() { window.location.href = '/admin'; }
  $('back-top').addEventListener('click', goBack);
  $('back-bottom').addEventListener('click', goBack);

  function initEditor() {
    editorView.hidden = false;
    listView.hidden = true;
    var hint = $('editor-hint');
    hint.hidden = true;
    $('editor-title').textContent = editId ? t('editPost') : t('newPost');
    if (!editId) {
      originalUrl = '';
      originalImagePath = '';
      previewUrl = '';
      previewCache = { url: '', base64: '' };
      setPreview(null);
      setDateValue(new Date().toISOString());
      return;
    }
    loadPosts().then(function (posts) {
      var post = posts.find(function (p) { return p.id === editId; });
      if (!post) { showMessage(t('notFound')); return; }
      originalUrl = post.url || '';
      urlRu.value = originalUrl;
      urlEn.value = originalUrl;
      setDateValue(post.datetime);
      originalImagePath = (post.images && post.images[0]) || '';
      previewUrl = originalUrl;
      previewCache = { url: '', base64: '' };
      setPreview(originalImagePath || null);
      var ru = post.title ? { title: post.title, body: post.text || '' } : splitTitle(post.text || '');
      var en = post.titleEn ? { title: post.titleEn, body: post.textEn || '' } : splitTitle(post.textEn || '');
      $('title-ru').value = ru.title;
      $('seo-ru').value = post.seoDescriptionRu || '';
      $('text-ru').value = ru.body;
      $('title-en').value = en.title;
      $('seo-en').value = post.seoDescriptionEn || '';
      $('text-en').value = en.body;
    }).catch(function (err) {
      if (err.status === 401) { enterLogin(); return; }
      hint.textContent = localizeServerError(err); hint.hidden = false;
    });
  }

  /* Instagram image: download via the server, then optimise in the browser
     (same 960px-side JPEG the current blog images use) before uploading. */
  function blobToBase64(blob) {
    return new Promise(function (resolve, reject) {
      var reader = new FileReader();
      reader.onload = function () { resolve(String(reader.result).split(',')[1] || ''); };
      reader.onerror = reject;
      reader.readAsDataURL(blob);
    });
  }
  function optimiseImage(blob) {
    return blobToBase64(blob).then(function (alreadyBase64) {
      return new Promise(function (resolve) {
        var img = new Image();
        var url = URL.createObjectURL(blob);
        img.onload = function () {
          var maxSide = 960;
          var scale = Math.min(1, maxSide / Math.max(img.naturalWidth, img.naturalHeight));
          var canvas = document.createElement('canvas');
          canvas.width = Math.max(1, Math.round(img.naturalWidth * scale));
          canvas.height = Math.max(1, Math.round(img.naturalHeight * scale));
          canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
          URL.revokeObjectURL(url);
          canvas.toBlob(function (jpeg) {
            if (jpeg) blobToBase64(jpeg).then(resolve);
            else resolve(alreadyBase64);
          }, 'image/jpeg', 0.82);
        };
        img.onerror = function () { URL.revokeObjectURL(url); resolve(alreadyBase64); };
        img.src = url;
      });
    });
  }
  function fetchPostImageBase64(url) {
    return fetch('/api/instagram?url=' + encodeURIComponent(url), { credentials: 'same-origin' })
      .then(function (res) {
        if (!res.ok) {
          return res.json().catch(function () { return {}; }).then(function () {
            throw new Error(t('imgError'));
          });
        }
        return res.blob();
      })
      .then(optimiseImage);
  }

  $('post-form').addEventListener('submit', function (event) {
    event.preventDefault();
    var hint = $('editor-hint');
    hint.hidden = true;
    var url = urlRu.value.trim();
    var dateValue = dateRu ? dateRu.value : '';
    var parsedDate = dateValue ? new Date(dateValue) : null;
    var payload = {
      url: url,
      datetime: parsedDate && !isNaN(parsedDate.getTime()) ? parsedDate.toISOString() : '',
      titleRu: $('title-ru').value.trim(),
      seoDescriptionRu: $('seo-ru').value.trim(),
      textRu: $('text-ru').value.trim(),
      titleEn: $('title-en').value.trim(),
      seoDescriptionEn: $('seo-en').value.trim(),
      textEn: $('text-en').value.trim(),
    };
    if (!payload.titleRu || !payload.textRu) {
      hint.textContent = t('fillRequired');
      hint.hidden = false;
      return;
    }
    var needsImage = Boolean(url) && (!editId || url !== originalUrl);
    if (!editId && !url) {
      hint.textContent = t('linkRequired');
      hint.hidden = false;
      return;
    }

    setSpinner(true);
    var work = needsImage
      ? (previewCache.url === url && previewCache.base64
          ? Promise.resolve(previewCache.base64)
          : fetchPostImageBase64(url))
        .then(function (base64) { payload.imageBase64 = base64; })
      : Promise.resolve();

    work.then(function () {
      if (editId) {
        return api('/api/posts?id=' + encodeURIComponent(editId), {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        });
      }
      return api('/api/posts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
    }).then(function () {
      setSpinner(false);
      postsCache = null;
      showMessage(t('success'), goBack, 'ok');
    }).catch(function (err) {
      setSpinner(false);
      if (err.status === 401) { enterLogin(); return; }
      hint.textContent = localizeServerError(err);
      hint.hidden = false;
    });
  });

  /* ── boot ───────────────────────────────────────────────────────────────── */
  applyLang();
  api('/api/me')
    .then(function (data) { if (data.authenticated) enterAdmin(); else enterLogin(); })
    .catch(enterLogin);
})();
