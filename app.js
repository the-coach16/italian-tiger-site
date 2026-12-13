(function () {
  'use strict';

  var ROLES = ['Fondatore', 'Co-fondatore', 'Capitano', 'Co-capitano', 'Pro player'];
  var CACHE_KEY = 'it_content_v1';
  var LANG = 'it';
  try { if (localStorage.getItem('it_lang') === 'en') LANG = 'en'; } catch (e) {}
  var EN = {
    'Il nostro team': 'Our team', 'Tornei': 'Tournaments', 'Contatti': 'Contacts', 'Dal campo': 'From the pitch',
    'Le schede dei giocatori arriveranno presto.': 'Player profiles are coming soon.',
    'Risultati': 'Results', 'Chi è': 'About', 'Scopri di più': 'Learn more', 'Chiudi': 'Close',
    'Nessun torneo in programma al momento.': 'No tournaments scheduled at the moment.',
    'ISCRIZIONI APERTE': 'REGISTRATION OPEN',
    'Apri sul sito originale': 'Open on original site',
    '← TORNEI': '← TOURNAMENTS', 'Torneo non trovato.': 'Tournament not found.',
    'Scarica PDF': 'Download PDF', 'Apri immagine': 'Open image', 'REGOLAMENTO': 'RULES',
    'Scarica regolamento (PDF)': 'Download rules (PDF)', 'Dettagli in arrivo.': 'Details coming soon.',
    'CONTATTO PRIVATO': 'PRIVATE CONTACT', 'Contatti in arrivo.': 'Contacts coming soon.',
    'Sezione successiva': 'Next section', 'Torna in alto': 'Back to top',
    'Caricamento…': 'Loading…', 'Non riesco a caricare i contenuti.': 'Content could not be loaded.', 'Riprova': 'Try again'
  };
  function tr(x) { return LANG === 'en' && EN[x] ? EN[x] : x; }
  var content = { site: { heroImages: [], contact: {} }, players: [], tournaments: [] };
  var token = null;
  var contentLoaded = false; // true solo dopo una lettura riuscita dal server
  var loadFailed = false;
  var view = document.getElementById('view');

  try { sessionStorage.removeItem('it_token'); } catch (e) {} // la sessione admin vive solo in memoria: ogni apertura = modalità utente
  try { var c = JSON.parse(localStorage.getItem(CACHE_KEY) || 'null'); if (c && c.site) content = c; } catch (e) {}

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (ch) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch];
    });
  }
  function fmtDate(d) {
    if (!d) return '';
    var dt = new Date(d + 'T00:00:00');
    return isNaN(dt) ? d : dt.toLocaleDateString(LANG === 'en' ? 'en-GB' : 'it-IT', { day: '2-digit', month: 'long', year: 'numeric' });
  }
  function toast(msg) {
    var t = document.getElementById('toast');
    t.textContent = msg; t.classList.add('show');
    clearTimeout(toast._t); toast._t = setTimeout(function () { t.classList.remove('show'); }, 2800);
  }

  // ── API ────────────────────────────────────────────────────────────────────
  function api(path, opts) {
    opts = opts || {};
    var headers = { 'Content-Type': 'application/json' };
    if (token) headers.Authorization = 'Bearer ' + token;
    return fetch(path, { method: opts.method || 'GET', headers: headers, body: opts.body ? JSON.stringify(opts.body) : undefined })
      .then(function (r) {
        return r.json().catch(function () { return {}; }).then(function (d) {
          if (!r.ok) {
            if (r.status === 401 || r.status === 403) { if (token) logout(true); }
            throw new Error(d.error || 'Errore ' + r.status);
          }
          return d;
        });
      });
  }

  function setContent(c) {
    content = c;
    try { localStorage.setItem(CACHE_KEY, JSON.stringify(c)); } catch (e) {}
    applySite(); render();
  }
  function saveContent(c) {
    if (!contentLoaded) return Promise.reject(new Error('Contenuti online non caricati: ricarica la pagina'));
    return api('/api/save-content', { method: 'POST', body: c }).then(function (d) { setContent(d.content); return d.content; });
  }

  // Scritte modificabili in admin: content.site.texts[key] oppure il default
  var TEXT_DEFAULTS = {
    gallery_tag: '', gallery_title: 'Dal campo',
    hero_btn_team: 'Il nostro team', hero_btn_tornei: 'Tornei',
    team_tag: '', team_title: 'Il nostro team', team_sub: '',
    tornei_tag: '', tornei_title: 'Tornei', tornei_sub: '',
    contatti_tag: '', contatti_title: 'Contatti'
  };
  function t(key) {
    var v = content.site && content.site.texts && content.site.texts[key];
    return '<span data-edit-key="' + key + '">' + esc(v || tr(TEXT_DEFAULTS[key])) + '</span>';
  }

  // ── SITO (logo, footer) ────────────────────────────────────────────────────
  function applySite() {
    var logo = (content.site && content.site.logo) || '/uploads/logo.png';
    document.getElementById('navLogo').src = logo;
  }

  // ── RENDER ─────────────────────────────────────────────────────────────────
  var SECTION_IDS = ['home', 'team', 'tornei', 'contatti'];
  var detail = document.getElementById('tDetail');

  function sectionBg(id) {
    var u = content.site && content.site.sectionBgs && content.site.sectionBgs[id];
    return u ? "background-image:linear-gradient(rgba(0,0,0,.7),rgba(0,0,0,.7)),url('" + esc(u) + "');background-size:auto,100% auto;background-position:top center;background-repeat:no-repeat" : '';
  }
  function band(id, inner) {
    var bg = sectionBg(id);
    return '<section class="band' + (bg ? ' has-bg' : '') + '" id="' + id + '"' + (bg ? ' style="' + bg + '"' : '') + '><div class="page-inner">' + inner + '</div></section>';
  }

  function render() {
    view.innerHTML = homePage() +
      band('team', teamPage()) + band('tornei', tournamentsPage()) + band('contatti', contactsPage());
    renderDetail();
    updateActive();
    if (window.TigersAdmin) window.TigersAdmin.decorate();
  }

  function detailId() {
    var m = /^#tornei\/([\w-]+)$/.exec(location.hash);
    return m ? m[1] : null;
  }
  function renderDetail() {
    var id = detailId();
    if (id) {
      detail.innerHTML = '<div class="t-overlay-inner">' + tournamentPage(id) + '</div>';
      detail.classList.add('open');
      document.body.style.overflow = 'hidden';
    } else {
      detail.classList.remove('open');
      document.body.style.overflow = '';
    }
  }

  // freccia fissa: scende alla sezione successiva, nell'ultima torna alla prima
  var scrollArrow = document.createElement('button');
  scrollArrow.className = 'scroll-arrow';
  scrollArrow.type = 'button';
  scrollArrow.addEventListener('click', function () {
    var el = document.getElementById(scrollArrow.dataset.target);
    if (el) el.scrollIntoView({ behavior: 'smooth' });
  });
  document.body.appendChild(scrollArrow);

  // voce di menu attiva in base alla posizione di scorrimento
  function updateActive() {
    var y = window.scrollY + 140, cur = 'home';
    SECTION_IDS.forEach(function (id) {
      var el = document.getElementById(id);
      if (el && el.offsetTop <= y) cur = id;
    });
    var nextId = SECTION_IDS[SECTION_IDS.indexOf(cur) + 1];
    scrollArrow.classList.toggle('up', !nextId);
    scrollArrow.setAttribute('aria-label', nextId ? tr('Sezione successiva') : tr('Torna in alto'));
    scrollArrow.dataset.target = nextId || 'home';
    document.querySelectorAll('.nav-links a').forEach(function (a) {
      a.classList.toggle('active', a.dataset.route === cur);
    });
  }

  function homePage() {
    var s = content.site || {};
    var imgs = s.heroImages || [];
    var heroBg = (s.sectionBgs && s.sectionBgs.home) || imgs[0];
    var bg = heroBg ? '<div class="hero-bg" style="background-image:url(\'' + esc(heroBg) + '\')"></div>' : '';
    var title = esc(s.heroTitle || 'Italian Tigers');
    var parts = title.split(' ');
    var last = parts.length > 1 ? parts.pop() : null;
    var h1 = last ? parts.join(' ') + ' <span>' + last + '</span>' : '<span>' + title + '</span>';
    var gallery = imgs.length > 1
      ? '<section class="section"><div class="section-head"><span class="tag">' + t('gallery_tag') + '</span><h2>' + t('gallery_title') + '</h2></div><div class="gallery">' +
        imgs.slice(1).map(function (u) { return '<img src="' + esc(u) + '" alt="Italian Tigers" loading="lazy" data-zoom>'; }).join('') + '</div></section>'
      : '';
    return '<section class="hero" id="home">' + bg +
      '<div class="hero-content">' +
      '<img class="hero-logo" src="' + esc(s.logo || '/uploads/logo.png') + '" alt="Logo Italian Tigers">' +
      '<h1 data-edit-path="site.heroTitle">' + h1 + '</h1>' +
      '<p data-edit-path="site.heroText">' + esc(s.heroText || '') + '</p>' +
      '<div class="hero-cta"><a class="btn" href="#team">' + t('hero_btn_team') + '</a><a class="btn ghost" href="#tornei">' + t('hero_btn_tornei') + '</a></div>' +
      '</div></section>' + gallery;

  }

  function initials(name) {
    return String(name || '?').trim().split(/\s+/).slice(0, 2).map(function (w) { return w[0] || ''; }).join('').toUpperCase() || '?';
  }

  function roleRank(r) {
    var i = ROLES.map(function (x) { return x.toLowerCase(); }).indexOf(String(r || '').trim().toLowerCase());
    return i < 0 ? ROLES.length : i;
  }

  // "vuoto" si può dire solo dopo una lettura riuscita: prima è caricamento o errore
  function emptyState(msg) {
    if (contentLoaded) return '<div class="empty">' + tr(msg) + '</div>';
    if (!loadFailed) return '<div class="empty" role="status">' + tr('Caricamento…') + '</div>';
    return '<div class="empty" role="alert">' + tr('Non riesco a caricare i contenuti.') +
      '<div><button type="button" class="btn ghost small" data-retry>' + tr('Riprova') + '</button></div></div>';
  }

  function teamPage() {
    var players = (content.players || []).slice();
    if (!(content.site && content.site.manualOrder && content.site.manualOrder.players)) players.sort(function (x, y) { return roleRank(x.role) - roleRank(y.role); });
    var body;
    if (!players.length) {
      body = emptyState('Le schede dei giocatori arriveranno presto.');
    } else {
      body = '<div class="members-grid">' + players.map(function (p) {
        var ini = esc(initials(p.name));
        var avatar = p.photo ? '<img src="' + esc(p.photo) + '" alt="' + esc(p.name) + '" loading="lazy">' : ini;
        var hero = p.photo
          ? '<img class="member-hero-img" src="' + esc(p.photo) + '" alt="' + esc(p.name) + '" loading="lazy">'
          : '<div class="member-hero-fallback">' + ini + '</div>';
        var lead = /fondatore/i.test(p.role || '') ? ' founder' : '';
        var role = p.role ? '<div class="member-role">' + esc(p.role) + '</div>' : '';
        var heroRole = p.role ? '<div class="member-hero-role">' + esc(p.role) + '</div>' : '';
        var results = String(p.results || '').split('\n').map(function (l) { return l.trim(); }).filter(Boolean);
        var resultsBlock = results.length
          ? '<div class="member-tops-title">' + tr('Risultati') + '</div><ul class="member-results">' +
            results.map(function (l) { return '<li>' + esc(l) + '</li>'; }).join('') + '</ul>'
          : '';
        return '<div class="member-card' + lead + '" data-id="' + esc(p.id) + '">' +
          '<div class="member-header-collapsed"><div class="member-avatar">' + avatar + '</div>' +
          role + '<div class="member-name">' + esc(p.name) + '</div>' +
          (p.description ? '<div class="member-top-preview">' + esc(p.description) + '</div>' : '') + '</div>' +
          '<div class="member-header-expanded">' + hero + '<div class="member-hero-overlay"></div>' +
          '<div class="member-hero-info"><div class="member-hero-name">' + esc(p.name) + '</div>' + heroRole + '</div></div>' +
          '<div class="member-panel"><div class="member-panel-inner"><div class="member-tops-title">' + tr('Chi è') + '</div>' +
          '<p class="member-bio">' + esc(p.description || '—') + '</p>' + resultsBlock + '</div></div>' +
          '<button type="button" class="member-expand-hint" aria-expanded="false" data-name="' + esc(p.name) + '" aria-label="' + esc(tr('Scopri di più') + ': ' + p.name) + '">' + tr('Scopri di più') + '</button></div>';
      }).join('') + '</div>';
    }
    return '<div class="page-inner"><div class="page-head"><span class="tag">' + t('team_tag') + '</span><h1>' + t('team_title') + '</h1>' +
      '<p>' + t('team_sub') + '</p></div>' + body + '</div>';
  }

  function sortedTournaments() {
    var l = (content.tournaments || []).slice();
    if (content.site && content.site.manualOrder && content.site.manualOrder.tournaments) return l;
    return l.sort(function (a, b) { return (b.date || '').localeCompare(a.date || ''); });
  }

  var extTournaments = [];
  function safeUrl(u) { return /^https?:\/\//.test(u || '') ? u : ''; }

  function tournamentsPage() {
    var list = sortedTournaments();
    var cards = list.map(function (t) {
          var img = t.bracket && t.bracket.type !== 'pdf' && t.bracket.url;
          var style = img ? ' style="background-image:url(\'' + esc(t.bracket.url) + '\')"' : '';
          return '<a class="guide-card' + (img ? '' : ' no-img') + '" href="#tornei/' + esc(t.id) + '" data-id="' + esc(t.id) + '"' + style + '>' +
            '<div class="guide-card-content"><div class="guide-date">' + esc(fmtDate(t.date)) + '</div>' +
            '<div class="guide-card-title">' + esc(t.title) + '</div></div></a>';
        }).join('') + extTournaments.map(function (t) {
          var img = safeUrl(t.img);
          var style = img ? ' style="background-image:url(\'' + esc(img) + '\')"' : '';
          return '<a class="guide-card' + (img ? '' : ' no-img') + '" href="#tornei/' + esc(t.id) + '" data-ext="' + esc(t.id) + '"' + style + '>' +
            (t.status === 'open' ? '<span class="ext-badge">' + tr('ISCRIZIONI APERTE') + '</span>' : '') +
            '<div class="guide-card-content"><div class="guide-date">' + esc(fmtDate(t.date)) + '</div>' +
            '<div class="guide-card-title">' + esc(t.title) + '</div></div></a>';
        }).join('');
    var body = cards
      ? '<div class="guide-grid">' + cards + '</div>'
      : emptyState('Nessun torneo in programma al momento.');
    return '<div class="page-inner"><div class="page-head"><span class="tag">' + t('tornei_tag') + '</span><h1>' + t('tornei_title') + '</h1>' +
      '<p>' + t('tornei_sub') + '</p></div>' + body + '</div>';
  }

  function externalTournamentPage(x) {
    var url = safeUrl(x.url);
    return '<div class="page-inner"><a class="back" href="#tornei">' + tr('← TORNEI') + '</a><div class="page-head"><span class="tag">' + esc(fmtDate(x.date)) +
      '</span><h1>' + esc(x.title) + '</h1></div>' +
      '<iframe class="ext-frame" src="' + esc(url) + '" title="' + esc(x.title) + '" loading="lazy"></iframe>' +
      '<div class="actions"><a class="btn ghost small" href="' + esc(url) + '" target="_blank" rel="noopener">' + tr('Apri sul sito originale') + '</a></div></div>';
  }

  function tournamentPage(id) {
    var ext = extTournaments.filter(function (x) { return x.id === id; })[0];
    if (ext) return externalTournamentPage(ext);
    var t =(content.tournaments || []).filter(function (x) { return x.id === id; })[0];
    if (!t) return '<div class="page-inner"><a class="back" href="#tornei">' + tr('← TORNEI') + '</a>' + emptyState('Torneo non trovato.') + '</div>';
    var b = t.bracket || {}, r = t.rules || {};
    var bracket = '';
    if (b.url) {
      bracket = '<div class="t-block"><h2>BRACKET</h2>' +
        (b.type === 'pdf'
          ? '<iframe class="pdf-frame" src="' + esc(b.url) + '" title="Bracket"></iframe>'
          : '<img class="bracket-img" src="' + esc(b.url) + '" alt="Bracket ' + esc(t.title) + '" data-zoom>') +
        '<div class="actions"><a class="btn ghost small" href="' + esc(b.url) + '" target="_blank" rel="noopener">' +
        (b.type === 'pdf' ? tr('Scarica PDF') : tr('Apri immagine')) + '</a></div></div>';
    }
    var rules = '';
    if (r.text || r.url) {
      rules = '<div class="t-block"><h2>' + tr('REGOLAMENTO') + '</h2>' +
        (r.text ? '<div class="rules-text">' + esc(r.text) + '</div>' : '') +
        (r.url ? '<div class="actions"><a class="btn ghost small" href="' + esc(r.url) + '" target="_blank" rel="noopener">' + tr('Scarica regolamento (PDF)') + '</a></div>' : '') +
        '</div>';
    }
    return '<div class="page-inner"><a class="back" href="#tornei">' + tr('← TORNEI') + '</a><div class="page-head"><span class="tag">' + esc(fmtDate(t.date)) +
      '</span><h1>' + esc(t.title) + '</h1></div>' + bracket + rules +
      (!bracket && !rules ? '<div class="empty">' + tr('Dettagli in arrivo.') + '</div>' : '') + '</div>';
  }

  function contactsPage() {
    var c = (content.site && content.site.contact) || {};
    var items = '';
    if (c.email) items += '<a class="contact-item" href="mailto:' + esc(c.email) + '"><div><span class="lbl">EMAIL</span><span class="val">' + esc(c.email) + '</span></div></a>';
    if (c.link) items += '<a class="contact-item" href="' + esc(c.link) + '" target="_blank" rel="noopener"><div><span class="lbl">' + tr('CONTATTO PRIVATO') + '</span><span class="val">' + esc(c.linkLabel || c.link) + '</span></div></a>';
    if (!items) items = emptyState('Contatti in arrivo.');
    return '<div class="page-inner"><div class="page-head"><span class="tag">' + t('contatti_tag') + '</span><h1>' + t('contatti_title') + '</h1><p data-edit-path="site.contact.note">' + esc(c.note || '') + '</p></div>' +
      '<div class="contact-box">' + items + '</div></div>';
  }

  // ── INTERAZIONI ────────────────────────────────────────────────────────────
  var lightbox = document.getElementById('lightbox');
  // il pulsante nella card è il punto di accesso da tastiera: il click risale alla card
  function setCardOpen(card, open) {
    var btn = card.querySelector('.member-expand-hint');
    var label = tr(open ? 'Chiudi' : 'Scopri di più');
    card.classList.toggle('expanded', open);
    btn.textContent = label;
    btn.setAttribute('aria-expanded', String(open));
    btn.setAttribute('aria-label', label + ': ' + btn.dataset.name);
  }
  document.addEventListener('click', function (e) {
    var z = e.target.closest('[data-zoom]');
    if (z) { lightbox.querySelector('img').src = z.src; lightbox.classList.add('open'); return; }
    if (e.target.closest('#lightbox')) { lightbox.classList.remove('open'); return; }
    var mc = e.target.closest('.member-card');
    if (mc) {
      var wasOpen = mc.classList.contains('expanded');
      document.querySelectorAll('.member-card.expanded').forEach(function (c) { setCardOpen(c, false); });
      if (!wasOpen) setCardOpen(mc, true);
      var team = document.getElementById('team');
      if (team) team.classList.toggle('has-expanded', !wasOpen);
      return;
    }
    var tm = document.getElementById('team');
    if (tm && tm.classList.contains('has-expanded')) {
      tm.classList.remove('has-expanded');
      document.querySelectorAll('.member-card.expanded').forEach(function (c) { setCardOpen(c, false); });
    }
    var cl = e.target.closest('[data-close]');
    if (cl) document.getElementById(cl.dataset.close).classList.remove('open');
    if (e.target.classList && e.target.classList.contains('modal-overlay') && e.target.id === 'loginModal') e.target.classList.remove('open');
    if (e.target.closest('.nav-links a')) closeMenu();
  });
  document.addEventListener('keydown', function (e) { if (e.key === 'Escape') lightbox.classList.remove('open'); });

  var ham = document.getElementById('hamburger'), links = document.getElementById('navLinks');
  function closeMenu() { ham.classList.remove('open'); links.classList.remove('open'); }
  ham.addEventListener('click', function () { ham.classList.toggle('open'); links.classList.toggle('open'); });

  window.addEventListener('hashchange', renderDetail);
  window.addEventListener('scroll', updateActive, { passive: true });
  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape' && detailId()) location.hash = 'tornei';
  });

  // ── ADMIN ──────────────────────────────────────────────────────────────────
  var loginModal = document.getElementById('loginModal');
  function openLogin() {
    if (token) { loadAdmin(); return; }
    document.getElementById('loginErr').textContent = '';
    loginModal.classList.add('open');
    document.getElementById('lPass').focus();
  }
  // Scorciatoia segreta: Ctrl + Shift + A
  document.addEventListener('keydown', function (e) {
    if (e.ctrlKey && e.shiftKey && e.code === 'KeyA') { e.preventDefault(); openLogin(); }
  });
  document.getElementById('loginForm').addEventListener('submit', function (e) {
    e.preventDefault();
    var err = document.getElementById('loginErr');
    err.textContent = '';
    api('/api/login', { method: 'POST', body: { password: document.getElementById('lPass').value } })
      .then(function (d) {
        token = d.token;
        document.getElementById('lPass').value = '';
        loginModal.classList.remove('open');
        loadAdmin();
      })
      .catch(function (x) { err.textContent = x.message; });
  });

  function loadAdmin() {
    if (window.TigersAdmin) { window.TigersAdmin.open(); return; }
    fetch('/api/admin-logic', { headers: { Authorization: 'Bearer ' + token } })
      .then(function (r) { if (!r.ok) { token = null; try { sessionStorage.removeItem('it_token'); } catch (e) {} throw new Error('Sessione scaduta, rifai il login'); } return r.text(); })
      .then(function (code) {
        var s = document.createElement('script');
        s.textContent = code;
        document.body.appendChild(s);
        window.TigersAdmin.init({
          getContent: function () { return JSON.parse(JSON.stringify(content)); },
          saveContent: saveContent, api: api, esc: esc, toast: toast, roles: ROLES, logout: function () { logout(false); }
        });
        window.TigersAdmin.open();
      })
      .catch(function (x) { toast(x.message); });
  }

  function logout(expired) {
    token = null;
    try { sessionStorage.removeItem('it_token'); } catch (e) {}
    if (window.TigersAdmin) window.TigersAdmin.close();
    toast(expired ? 'Sessione scaduta: accedi di nuovo' : 'Disconnesso');
  }

  // ── LINGUA ─────────────────────────────────────────────────────────────────
  function applyLang() {
    document.documentElement.lang = LANG;
    var names = { team: 'Il nostro team', tornei: 'Tornei', contatti: 'Contatti' };
    document.querySelectorAll('.nav-links a').forEach(function (a) {
      var sp = a.querySelector('span'); if (sp) sp.textContent = tr(names[a.dataset.route]);
    });
    var flip = document.getElementById('langFlip');
    if (flip) {
      flip.dataset.lang = LANG;
      var lbl = LANG === 'en' ? 'Passa all’italiano' : 'Switch to English';
      flip.setAttribute('aria-label', lbl); flip.title = lbl;
    }
  }
  var langFlip = document.getElementById('langFlip');
  if (langFlip) langFlip.addEventListener('click', function () {
    LANG = LANG === 'en' ? 'it' : 'en';
    try { localStorage.setItem('it_lang', LANG); } catch (e) {}
    applyLang(); render();
  });

  // ── AVVIO ──────────────────────────────────────────────────────────────────
  applyLang(); applySite(); render();
  function loadContent() {
    loadFailed = false;
    fetch('/api/get-content').then(function (r) {
      if (!r.ok) throw new Error('HTTP ' + r.status);
      return r.json();
    }).then(function (d) {
      if (!d || !d.site) throw new Error('Risposta senza contenuti');
      contentLoaded = true; content = d; try { localStorage.setItem(CACHE_KEY, JSON.stringify(d)); } catch (e) {} applySite(); render();
    }).catch(function (x) {
      console.error('Lettura contenuti fallita', x);
      loadFailed = true; render();
    });
  }
  document.addEventListener('click', function (e) {
    if (e.target.closest('[data-retry]')) { loadContent(); render(); }
  });
  loadContent();
  fetch('/api/external-tournaments').then(function (r) { return r.json(); }).then(function (l) {
    if (Array.isArray(l) && l.length) { extTournaments = l; render(); }
  }).catch(function () {});
})();
