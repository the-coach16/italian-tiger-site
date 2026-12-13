// Admin mode inline: scaricato solo dopo il login (vedi loadAdmin in app.js)
(function () {
  var ctx = null, overlay = null, active = false, orig = '', origHTML = '';
  var MAX_IMG = 1600, MAX_PDF = 3 * 1024 * 1024;

  function $(sel, root) { return (root || overlay).querySelector(sel); }
  function uid() { return Math.random().toString(36).slice(2, 10); }

  // ── FILE ──────────────────────────────────────────────────────────────────
  function readAsDataUrl(file) {
    return new Promise(function (res, rej) {
      var fr = new FileReader();
      fr.onload = function () { res(fr.result); };
      fr.onerror = function () { rej(new Error('Lettura file fallita')); };
      fr.readAsDataURL(file);
    });
  }
  // Ridimensiona le immagini (max 1600px) per restare sotto il limite di upload
  function prepare(file) {
    if (file.type === 'application/pdf') {
      if (file.size > MAX_PDF) return Promise.reject(new Error('PDF troppo grande (max 3 MB)'));
      return readAsDataUrl(file);
    }
    if (!/^image\/(png|jpeg|webp|gif)$/.test(file.type)) return Promise.reject(new Error('Formato non supportato'));
    return readAsDataUrl(file).then(function (url) {
      if (file.type === 'image/gif') return url;
      return new Promise(function (res, rej) {
        var img = new Image();
        img.onload = function () {
          var k = Math.min(1, MAX_IMG / Math.max(img.width, img.height));
          var c = document.createElement('canvas');
          c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
          c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
          res(c.toDataURL(file.type === 'image/png' ? 'image/png' : 'image/jpeg', 0.88));
        };
        img.onerror = function () { rej(new Error('Immagine non valida')); };
        img.src = url;
      });
    });
  }
  function upload(file, folder, name) {
    return prepare(file).then(function (dataUrl) {
      return ctx.api('/api/upload', { method: 'POST', body: { dataUrl: dataUrl, folder: folder, name: name } });
    });
  }
  function removeFile(url) {
    if (!url) return Promise.resolve();
    return ctx.api('/api/delete-file', { method: 'DELETE', body: { url: url } }).catch(function () {});
  }

  // Dropzone riusabile: ritorna handle con .file (File scelto) e .clear
  function dropzone(host, opts) {
    var state = { file: null };
    host.classList.add('dropzone');
    host.innerHTML = '<button type="button" class="dz-plus" title="' + ctx.esc(opts.label) + '" aria-label="' + ctx.esc(opts.label) + '"></button><input type="file" accept="' + opts.accept + '"><div class="fname"></div>';
    var input = host.querySelector('input'), fname = host.querySelector('.fname');
    if (opts.current && opts.preview) host.insertAdjacentHTML('beforeend', '<img class="preview" src="' + ctx.esc(opts.current) + '" alt="">');
    else if (opts.current) fname.textContent = 'File attuale: ' + opts.current.split('/').pop();
    function apply(f, edited) {
      state.file = f; fname.textContent = f.name;
      if (opts.onPick) opts.onPick(f);
      var old = host.querySelector('.preview'); if (old) old.remove();
      var lk = host.querySelector('.pe-link'); if (lk) lk.remove();
      if (f.type.indexOf('image/') === 0) {
        var im = document.createElement('img'); im.className = 'preview'; im.src = URL.createObjectURL(f); host.appendChild(im);
      }
      if (edited) {
        var b = document.createElement('button');
        b.type = 'button'; b.className = 'btn ghost small pe-link'; b.textContent = '✎ Regola inquadratura';
        b.onclick = function (e) { e.stopPropagation(); edit(state.orig); };
        host.appendChild(b);
      }
    }
    function edit(f) {
      var cfg = typeof opts.edit === 'function' ? opts.edit() : opts.edit;
      photoEditor(f, cfg).then(function (r) { if (r) { state.orig = f; apply(r, true); } })
        .catch(function (e) { fail(e); apply(f, false); }); // se l'editor non parte si carica il file così com'è
    }
    function pick(f) {
      if (!f) return;
      if (opts.edit && /^image\/(png|jpeg|webp)$/.test(f.type)) edit(f); else apply(f, false);
    }
    host.addEventListener('click', function () { input.click(); });
    input.addEventListener('click', function (e) { e.stopPropagation(); });
    input.addEventListener('change', function () { var f = input.files[0]; input.value = ''; pick(f); });
    ['dragenter', 'dragover'].forEach(function (ev) { host.addEventListener(ev, function (e) { e.preventDefault(); host.classList.add('over'); }); });
    ['dragleave', 'drop'].forEach(function (ev) { host.addEventListener(ev, function (e) { e.preventDefault(); host.classList.remove('over'); }); });
    host.addEventListener('drop', function (e) { pick(e.dataTransfer.files[0]); });
    return state;
  }

  // ── EDITOR FOTO ───────────────────────────────────────────────────────────
  // Apre un editor (sposta / zoom / ruota) e ritorna il file già ritagliato, o null se annullato.
  // Le anteprime (cfg.previews) mostrano il risultato nei punti reali del sito.
  var SRC_MAX = 2400, EDIT = {
    player: { aspects: [{ label: '1:1', v: 1 }], max: 900, previews: [
      { label: 'Avatar', w: 84, h: 84, round: true },
      { label: 'Scheda aperta', w: 260, h: 190, posY: 0 }] },
    logo: { aspects: [{ label: '1:1', v: 1 }, { label: '4:3', v: 4 / 3 }, { label: '16:9', v: 16 / 9 }], allowContain: true, max: 800, previews: [
      { label: 'Barra menu', w: 150, h: 54, fit: 'contain', bg: '#0b0b0c' },
      { label: 'Home', w: 220, h: 160, fit: 'contain', bg: '#0b0b0c' }] },
    hero: function (n) {
      return { aspects: [{ label: 'Sfondo 16:9', v: 16 / 9 }, { label: 'Galleria 4:3', v: 4 / 3 }], aspect: n ? 1 : 0, max: 1600, previews: [
        { label: 'Home (sfondo)', w: 320, h: 180, overlay: 0.45, text: 'ITALIAN TIGERS' },
        { label: 'Galleria', w: 160, h: 120 }] };
    },
    bg: { aspects: [{ label: '16:9', v: 16 / 9 }, { label: '21:9', v: 21 / 9 }, { label: '4:3', v: 4 / 3 }], max: 1600, previews: [
      { label: 'Desktop', w: 320, h: 180, overlay: 0.7, text: 'TITOLO SEZIONE' },
      { label: 'Mobile', w: 101, h: 180, overlay: 0.7, text: 'TITOLO' }] }
  };
  function clamp(v, a, b) { return Math.max(a, Math.min(b, v)); }
  function loadSource(file) {
    return readAsDataUrl(file).then(function (url) {
      return new Promise(function (res, rej) {
        var img = new Image();
        img.onload = function () {
          var k = Math.min(1, SRC_MAX / Math.max(img.width, img.height));
          var c = document.createElement('canvas');
          c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
          c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
          res(c);
        };
        img.onerror = function () { rej(new Error('Immagine non valida')); };
        img.src = url;
      });
    });
  }
  function rotated(c) {
    var r = document.createElement('canvas'); r.width = c.height; r.height = c.width;
    var g = r.getContext('2d'); g.translate(r.width, 0); g.rotate(Math.PI / 2); g.drawImage(c, 0, 0);
    return r;
  }
  // come object-fit: cover|contain; posY = allineamento verticale (0 alto … 0.5 centro)
  function drawFit(g, src, w, h, fit, posY) {
    var k = fit === 'contain' ? Math.min(w / src.width, h / src.height) : Math.max(w / src.width, h / src.height);
    var dw = src.width * k, dh = src.height * k;
    g.drawImage(src, (w - dw) / 2, fit === 'contain' ? (h - dh) / 2 : (h - dh) * (posY == null ? 0.5 : posY), dw, dh);
  }
  function paintPreview(cv, p, crop) {
    var g = cv.getContext('2d');
    g.clearRect(0, 0, p.w, p.h); g.save();
    if (p.round) { g.beginPath(); g.arc(p.w / 2, p.h / 2, p.w / 2, 0, Math.PI * 2); g.clip(); }
    g.fillStyle = p.bg || '#17181a'; g.fillRect(0, 0, p.w, p.h);
    drawFit(g, crop, p.w, p.h, p.fit, p.posY);
    if (p.overlay) { g.fillStyle = 'rgba(0,0,0,' + p.overlay + ')'; g.fillRect(0, 0, p.w, p.h); }
    if (p.text) {
      g.fillStyle = '#fff'; g.textAlign = 'center'; g.textBaseline = 'middle';
      g.font = '600 ' + Math.round(p.h * 0.1) + 'px sans-serif'; g.fillText(p.text, p.w / 2, p.h / 2);
    }
    g.restore();
  }

  function photoEditor(file, cfg) {
    return loadSource(file).then(function (src) {
      return new Promise(function (resolve) {
        var ai = cfg.aspect || 0, fw = 0, fh = 0, s = 1, x = 0, y = 0, minS = 1, maxS = 4, raf = 0;
        var crop = document.createElement('canvas'), ptrs = {}, last = null;
        var el = document.createElement('div');
        el.className = 'pe-overlay';
        el.innerHTML = '<div class="pe-box"><div class="pe-main">' +
          '<div class="pe-aspects"></div><canvas class="pe-stage"></canvas>' +
          '<div class="pe-controls"><button type="button" class="btn ghost small" data-a="out">−</button>' +
          '<input type="range" min="0" max="1000" value="0"><button type="button" class="btn ghost small" data-a="in">+</button>' +
          '<button type="button" class="btn ghost small" data-a="rot">⟳ Ruota</button>' +
          '<button type="button" class="btn ghost small" data-a="reset">Riempi</button>' +
          (cfg.allowContain ? '<button type="button" class="btn ghost small" data-a="fit">Adatta</button>' : '') + '</div>' +
          '<div class="pe-hint">Trascina per spostare · rotella o pizzico per ingrandire</div></div>' +
          '<div class="pe-side"><div class="pe-title">Anteprima nel sito</div><div class="pe-previews"></div></div>' +
          '<div class="pe-actions"><button type="button" class="btn ghost" data-a="cancel">Annulla</button>' +
          '<button type="button" class="btn" data-a="ok">Applica</button></div></div>';
        document.body.appendChild(el);
        var stage = el.querySelector('.pe-stage'), g = stage.getContext('2d'), range = el.querySelector('input[type=range]');
        var pcv = (cfg.previews || []).map(function (p) {
          var f = document.createElement('figure'), c = document.createElement('canvas');
          c.width = p.w; c.height = p.h; f.appendChild(c);
          f.insertAdjacentHTML('beforeend', '<figcaption>' + ctx.esc(p.label) + '</figcaption>');
          el.querySelector('.pe-previews').appendChild(f);
          return c;
        });

        function limits() {
          var cover = Math.max(fw / src.width, fh / src.height), contain = Math.min(fw / src.width, fh / src.height);
          minS = cfg.allowContain ? contain : cover; maxS = Math.max(cover * 4, minS * 2);
          return { cover: cover, contain: contain };
        }
        function fix() {
          s = clamp(s, minS, maxS);
          var iw = src.width * s, ih = src.height * s;
          x = iw >= fw ? clamp(x, fw - iw, 0) : (fw - iw) / 2;
          y = ih >= fh ? clamp(y, fh - ih, 0) : (fh - ih) / 2;
          range.value = Math.round((s - minS) / (maxS - minS) * 1000);
        }
        function reset(mode) {
          var l = limits();
          s = mode === 'contain' ? l.contain : l.cover;
          x = (fw - src.width * s) / 2; y = (fh - src.height * s) / 2;
          fix(); paint();
        }
        function setAspect(i) {
          ai = i;
          var a = cfg.aspects[i].v;
          fw = Math.round(Math.min(560, 400 * a)); fh = Math.round(fw / a);
          stage.width = fw; stage.height = fh;
          var cw = a >= 1 ? 640 : Math.round(640 * a);
          crop.width = cw; crop.height = Math.round(cw / a);
          el.querySelectorAll('.pe-aspects button').forEach(function (b, j) { b.classList.toggle('active', j === i); });
          reset('cover');
        }
        function zoomAt(ns, cx, cy) {
          ns = clamp(ns, minS, maxS);
          x = cx - (cx - x) * (ns / s); y = cy - (cy - y) * (ns / s); s = ns;
          fix(); schedule();
        }
        function schedule() { if (!raf) raf = requestAnimationFrame(function () { raf = 0; paint(); }); }
        function paint() {
          g.clearRect(0, 0, fw, fh);
          g.drawImage(src, x, y, src.width * s, src.height * s);
          var k = crop.width / fw, cg = crop.getContext('2d');
          cg.clearRect(0, 0, crop.width, crop.height);
          cg.drawImage(src, x * k, y * k, src.width * s * k, src.height * s * k);
          (cfg.previews || []).forEach(function (p, i) { paintPreview(pcv[i], p, crop); });
        }
        function pt(e) {
          var r = stage.getBoundingClientRect();
          return { x: (e.clientX - r.left) * fw / r.width, y: (e.clientY - r.top) * fh / r.height };
        }
        function done(f) {
          cancelAnimationFrame(raf);
          document.removeEventListener('keydown', onEsc, true);
          el.remove(); resolve(f);
        }
        function onEsc(e) { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); done(null); } }
        function exportFile() {
          var a = fw / fh, max = cfg.max || 1600, ow = a >= 1 ? max : Math.round(max * a), oh = Math.round(ow / a), k = ow / fw;
          var out = document.createElement('canvas'); out.width = ow; out.height = oh;
          var og = out.getContext('2d'), png = !!cfg.allowContain;
          if (!png) { og.fillStyle = '#111'; og.fillRect(0, 0, ow, oh); }
          og.drawImage(src, x * k, y * k, src.width * s * k, src.height * s * k);
          out.toBlob(function (b) {
            if (!b) { ctx.toast('Impossibile elaborare l\'immagine'); return; }
            var base = (file.name || 'foto').replace(/\.[^.]+$/, '');
            done(new File([b], base + (png ? '.png' : '.jpg'), { type: b.type }));
          }, png ? 'image/png' : 'image/jpeg', 0.9);
        }

        if (cfg.aspects.length > 1) {
          el.querySelector('.pe-aspects').innerHTML = cfg.aspects.map(function (a, i) { return '<button type="button" data-asp="' + i + '">' + ctx.esc(a.label) + '</button>'; }).join('');
        }
        el.addEventListener('click', function (e) {
          var b = e.target.closest('button'); if (!b) return;
          if (b.dataset.asp != null) return setAspect(+b.dataset.asp);
          var a = b.dataset.a;
          if (a === 'in') zoomAt(s * 1.15, fw / 2, fh / 2);
          else if (a === 'out') zoomAt(s / 1.15, fw / 2, fh / 2);
          else if (a === 'rot') { src = rotated(src); reset('cover'); }
          else if (a === 'reset') reset('cover');
          else if (a === 'fit') reset('contain');
          else if (a === 'cancel') done(null);
          else if (a === 'ok') exportFile();
        });
        range.addEventListener('input', function () { zoomAt(minS + (range.value / 1000) * (maxS - minS), fw / 2, fh / 2); });
        stage.addEventListener('wheel', function (e) {
          e.preventDefault(); var p = pt(e); zoomAt(s * Math.exp(-e.deltaY * 0.0015), p.x, p.y);
        }, { passive: false });
        stage.addEventListener('pointerdown', function (e) {
          stage.setPointerCapture(e.pointerId); ptrs[e.pointerId] = pt(e); last = null; stage.classList.add('grab');
        });
        stage.addEventListener('pointermove', function (e) {
          if (!ptrs[e.pointerId]) return;
          var p = pt(e), ids = Object.keys(ptrs);
          if (ids.length === 1) { x += p.x - ptrs[e.pointerId].x; y += p.y - ptrs[e.pointerId].y; ptrs[e.pointerId] = p; fix(); schedule(); return; }
          ptrs[e.pointerId] = p;
          var a = ptrs[ids[0]], b = ptrs[ids[1]], d = Math.hypot(a.x - b.x, a.y - b.y), m = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
          if (last) { x += m.x - last.m.x; y += m.y - last.m.y; zoomAt(s * d / last.d, m.x, m.y); }
          last = { d: d, m: m };
        });
        function up(e) { delete ptrs[e.pointerId]; last = null; if (!Object.keys(ptrs).length) stage.classList.remove('grab'); }
        stage.addEventListener('pointerup', up);
        stage.addEventListener('pointercancel', up);
        document.addEventListener('keydown', onEsc, true);
        setAspect(ai);
      });
    });
  }

  // ── SHELL ─────────────────────────────────────────────────────────────────
  // overlay = modal che ospita i form (giocatore, torneo, home, contatti)
  function init(c) {
    ctx = c;
    overlay = document.createElement('div');
    overlay.className = 'modal-overlay';
    overlay.innerHTML = '<div class="modal wide"><button class="modal-close" id="admX">✕</button><div id="admBody"></div></div>';
    document.body.appendChild(overlay);
    $('#admX').onclick = show;
    overlay.addEventListener('mousedown', function (e) { if (e.target === overlay) show(); });
    document.addEventListener('focusin', onFocusIn);
    document.addEventListener('focusout', onFocusOut);
    document.addEventListener('keydown', onKey);
    // nelle scritte dentro un link il click deve solo posizionare il cursore
    document.addEventListener('click', function (e) {
      var ed = e.target.closest && e.target.closest('.adm-edit');
      if (active && ed && ed.closest('a')) e.preventDefault();
    }, true);
  }
  function form(fn) { overlay.firstChild.classList.remove('narrow'); fn($('#admBody')); overlay.classList.add('open'); }
  function show() { if (overlay) overlay.classList.remove('open'); }
  function open() {
    active = true;
    document.body.classList.add('admin-on');
    if (!document.getElementById('admExit')) {
      var x = document.createElement('button');
      x.id = 'admExit'; x.type = 'button'; x.className = 'btn danger small'; x.textContent = 'Esci admin';
      x.onclick = function () { ctx.logout(); };
      document.body.appendChild(x);
    }
    decorate();
  }
  function close() {
    active = false;
    document.body.classList.remove('admin-on');
    document.querySelectorAll('.adm-ui').forEach(function (el) { el.remove(); });
    document.querySelectorAll('.adm-edit').forEach(function (el) {
      el.removeAttribute('contenteditable'); el.classList.remove('adm-edit');
    });
    var x = document.getElementById('admExit'); if (x) x.remove();
    show();
  }

  // ── CONTROLLI INLINE ──────────────────────────────────────────────────────
  function btn(label, title, cls, fn) {
    var b = document.createElement('button');
    b.type = 'button'; b.className = 'adm-ui adm-btn ' + cls; b.textContent = label; b.title = title;
    b.onclick = function (e) { e.preventDefault(); e.stopPropagation(); fn(); };
    return b;
  }
  function box(host, cls, buttons) {
    if (!host) return;
    var d = document.createElement('div');
    d.className = 'adm-ui ' + cls;
    buttons.forEach(function (b) { d.appendChild(b); });
    host.appendChild(d);
  }
  // Richiamata da render() in app.js: rimette i controlli dopo ogni ridisegno
  function decorate() {
    if (!active) return;
    document.querySelectorAll('.adm-ui').forEach(function (el) { el.remove(); });
    document.querySelectorAll('[data-edit-key],[data-edit-path]').forEach(function (el) {
      el.setAttribute('contenteditable', 'plaintext-only'); el.spellcheck = false; el.classList.add('adm-edit');
    });
    box(document.querySelector('.hero-content'), 'adm-bar', [
      btn('✎ Logo e immagini home', 'Modifica logo e immagini', 'text', function () { form(siteForm); })
    ]);
    box(document.querySelector('#team .page-head'), 'adm-bar', [
      btn('+ Aggiungi giocatore', 'Nuovo giocatore', 'text', function () { form(function (b) { playerForm(b, null); }); })
    ]);
    box(document.querySelector('#tornei .page-head'), 'adm-bar', [
      btn('+ Aggiungi torneo', 'Nuovo torneo', 'text', function () { form(function (b) { tournamentForm(b, null); }); })
    ]);
    box(document.querySelector('#contatti .page-head'), 'adm-bar', [
      btn('✎ Modifica contatti', 'Email e link', 'text', function () { form(contactForm); })
    ]);
    [['home', '.hero'], ['team', '#team'], ['tornei', '#tornei'], ['contatti', '#contatti']].forEach(function (sec) {
      box(document.querySelector(sec[1]), 'adm-corner', [
        btn('✎', 'Sfondo di questa sezione', '', function () { form(function (b) { bgForm(b, sec[0]); }); })
      ]);
    });
    document.querySelectorAll('#team .member-card[data-id]').forEach(function (card) {
      var id = card.dataset.id;
      box(card, 'adm-corner', [
        btn('✎', 'Modifica', '', function () { form(function (b) { playerForm(b, id); }); }),
        btn('✕', 'Elimina', 'del', function () { delPlayer(id); })
      ]);
    });
    document.querySelectorAll('#tornei .guide-card[data-id]').forEach(function (card) {
      var id = card.dataset.id;
      box(card, 'adm-corner', [
        btn('✎', 'Modifica', '', function () { form(function (b) { tournamentForm(b, id); }); }),
        btn('✕', 'Elimina', 'del', function () { delTournament(id); })
      ]);
    });
    sortable('#team .member-card[data-id]', 'players');
    sortable('#tornei .guide-card[data-id]', 'tournaments');
  }

  // ── RIORDINO CON TRASCINAMENTO ────────────────────────────────────────────
  function sortable(sel, key) {
    // Trascinamento a puntatore (non HTML5 DnD: i testi contenteditable lo bloccavano)
    // con animazione FLIP: le altre card scivolano al nuovo posto, quella trascinata segue il cursore.
    function allCards() { return Array.prototype.slice.call(document.querySelectorAll(sel)); }
    function save() {
      var ids = allCards().map(function (c) { return c.dataset.id; });
      var c = ctx.getContent(), list = c[key], byId = {};
      list.forEach(function (x) { byId[x.id] = x; });
      var next = ids.map(function (i) { return byId[i]; }).filter(Boolean);
      list.forEach(function (x) { if (ids.indexOf(x.id) < 0) next.push(x); });
      c[key] = next;
      c.site.manualOrder = c.site.manualOrder || {};
      c.site.manualOrder[key] = true;
      ctx.saveContent(c).then(function () { ctx.toast('Ordine salvato'); }).catch(fail);
    }
    allCards().forEach(function (card) {
      if (card._admSort) return;
      card._admSort = true;
      card.removeAttribute('draggable');
      card.addEventListener('pointerdown', function (e) {
        if (!active || e.button !== 0 || e.pointerType === 'touch' || e.target.closest('.adm-ui')) return;
        var sx = e.clientX, sy = e.clientY, started = false, gx = 0, gy = 0, raf = 0, lx = sx, ly = sy;
        var base = card.getBoundingClientRect();
        gx = sx - base.left; gy = sy - base.top;

        function place() {
          raf = 0;
          card.style.transform = 'none';
          var r = card.getBoundingClientRect();
          card.style.transform = 'translate3d(' + (lx - gx - r.left) + 'px,' + (ly - gy - r.top) + 'px,0) scale(1.04)';
        }
        function flipMove(target) {
          var others = allCards().filter(function (c) { return c !== card; });
          var first = others.map(function (c) { return c.getBoundingClientRect(); });
          var siblings = allCards();
          if (siblings.indexOf(target) > siblings.indexOf(card)) target.parentNode.insertBefore(card, target.nextSibling);
          else target.parentNode.insertBefore(card, target);
          others.forEach(function (c, i) {
            var l = c.getBoundingClientRect(), dx = first[i].left - l.left, dy = first[i].top - l.top;
            if (!dx && !dy) return;
            c._admAnim = true;
            c.style.transition = 'none';
            c.style.transform = 'translate3d(' + dx + 'px,' + dy + 'px,0)';
            c.getBoundingClientRect();
            c.style.transition = 'transform .28s cubic-bezier(.2,.8,.2,1)';
            c.style.transform = '';
            setTimeout(function () { c.style.transition = ''; c._admAnim = false; }, 300);
          });
        }
        function move(ev) {
          lx = ev.clientX; ly = ev.clientY;
          if (!started) {
            if (Math.abs(lx - sx) + Math.abs(ly - sy) < 6) return;
            started = true;
            var sel0 = window.getSelection && window.getSelection(); if (sel0) sel0.removeAllRanges();
            if (document.activeElement && document.activeElement.blur) document.activeElement.blur();
            document.body.classList.add('adm-sorting');
            card.classList.add('adm-dragging');
            card.style.transition = 'box-shadow .2s';
            try { card.setPointerCapture(e.pointerId); } catch (x) {}
          }
          ev.preventDefault();
          var hit = null;
          allCards().forEach(function (c) {
            if (c === card || c._admAnim) return;
            var r = c.getBoundingClientRect();
            if (lx >= r.left && lx <= r.right && ly >= r.top && ly <= r.bottom) hit = c;
          });
          if (hit) flipMove(hit);
          if (!raf) raf = requestAnimationFrame(place);
        }
        function up() {
          document.removeEventListener('pointermove', move);
          document.removeEventListener('pointerup', up);
          document.removeEventListener('pointercancel', up);
          if (raf) cancelAnimationFrame(raf);
          if (!started) return;
          // ignora il click che segue il rilascio (altrimenti la card si espande)
          var stop = function (ev2) { ev2.stopPropagation(); ev2.preventDefault(); };
          document.addEventListener('click', stop, true);
          setTimeout(function () { document.removeEventListener('click', stop, true); }, 50);
          card.style.transition = 'transform .25s cubic-bezier(.2,.8,.2,1), box-shadow .25s';
          card.style.transform = '';
          card.classList.remove('adm-dragging');
          setTimeout(function () { card.style.transition = ''; document.body.classList.remove('adm-sorting'); }, 270);
          save();
        }
        document.addEventListener('pointermove', move, { passive: false });
        document.addEventListener('pointerup', up);
        document.addEventListener('pointercancel', up);
      });
    });
  }

  // ── SCRITTE MODIFICABILI IN LOCO ──────────────────────────────────────────
  function editable(e) { return active && e.target.closest ? e.target.closest('.adm-edit') : null; }
  function onFocusIn(e) {
    var el = editable(e); if (!el) return;
    orig = el.textContent.replace(/\s+/g, ' ').trim(); origHTML = el.innerHTML;
  }
  function onKey(e) {
    var el = editable(e); if (!el) return;
    if (e.key === 'Enter') { e.preventDefault(); el.blur(); }
    else if (e.key === 'Escape') { e.preventDefault(); el.innerHTML = origHTML; el.blur(); }
  }
  function onFocusOut(e) {
    var el = editable(e); if (!el) return;
    var val = el.textContent.replace(/\s+/g, ' ').trim();
    if (val === orig) return;
    orig = val;
    var c = ctx.getContent(), key = el.dataset.editKey;
    if (key) {
      c.site.texts = c.site.texts || {};
      if (val) c.site.texts[key] = val; else delete c.site.texts[key];
    } else {
      var parts = el.dataset.editPath.split('.'), o = c;
      while (parts.length > 1) { var k = parts.shift(); o = o[k] = o[k] || {}; }
      o[parts[0]] = val;
    }
    var html = origHTML;
    ctx.saveContent(c).then(function () { ctx.toast('Salvato'); }).catch(function (err) { el.innerHTML = html; fail(err); });
  }

  function busy(btn, on) { btn.disabled = on; btn.textContent = on ? 'Salvataggio…' : btn.dataset.label; }
  function fail(e) { ctx.toast(e.message || 'Errore'); }

  // ── GIOCATORI ─────────────────────────────────────────────────────────────
  function delPlayer(id) {
    var c = ctx.getContent(), p = c.players.filter(function (x) { return x.id === id; })[0];
    if (!p || !confirm('Eliminare ' + (p.name || 'questo giocatore') + '?')) return;
    c.players = c.players.filter(function (x) { return x.id !== id; });
    ctx.saveContent(c).then(function () { removeFile(p.photo); ctx.toast('Giocatore eliminato'); }).catch(fail);
  }

  function playerForm(body, id) {
    var c = ctx.getContent();
    var p = c.players.filter(function (x) { return x.id === id; })[0] || { id: uid(), name: '', role: '', description: '', results: '', photo: '' };
    body.innerHTML = '<div class="field"><label>Nome</label><input type="text" id="pName" maxlength="80" value="' + ctx.esc(p.name) + '"></div>' +
      '<div class="field"><label>Ruolo</label><input type="text" id="pRole" maxlength="60" placeholder="Es. Capitano" value="' + ctx.esc(p.role) + '"></div>' +
      '<div class="field"><label>Descrizione</label><textarea id="pDesc" maxlength="800">' + ctx.esc(p.description) + '</textarea></div>' +
      '<div class="field"><label>Risultati (una voce per riga; se vuoto non viene mostrato)</label><textarea id="pResults" maxlength="1500">' + ctx.esc(p.results) + '</textarea></div>' +
      '<div class="field"><label>Foto (trascina qui o clicca)</label><div id="pPhoto"></div>' +
      '<button type="button" class="btn danger small" id="pPhotoDel"' + (p.photo ? '' : ' hidden') + '>Rimuovi foto</button></div>' +
      '<div class="form-actions"><button class="btn ghost" id="pCancel">Annulla</button><button class="btn" id="pSave" data-label="Salva">Salva</button></div>';
    var dz = dropzone($('#pPhoto', body), { label: 'Trascina un\'immagine', accept: 'image/*', current: p.photo, preview: true, edit: EDIT.player,
      onPick: function () { photoDel.hidden = false; } });
    // La rimozione diventa definitiva solo con "Salva": "Annulla" la scarta
    var photoDel = $('#pPhotoDel', body), oldPhoto = p.photo, dropPhoto = false;
    photoDel.onclick = function () {
      dropPhoto = true; dz.file = null; photoDel.hidden = true;
      $('#pPhoto', body).querySelectorAll('.preview, .pe-link').forEach(function (el) { el.remove(); });
      $('#pPhoto .fname', body).textContent = '';
    };
    $('#pCancel', body).onclick = show;
    var save = $('#pSave', body);
    save.onclick = function () {
      var name = $('#pName', body).value.trim();
      if (!name) return ctx.toast('Inserisci il nome');
      busy(save, true);
      var step = dz.file ? upload(dz.file, 'players', p.id).then(function (r) { p.photo = r.url; }) : Promise.resolve();
      step.then(function () {
        if (dropPhoto && !dz.file) p.photo = '';
        p.name = name; p.role = $('#pRole', body).value.trim(); p.description = $('#pDesc', body).value; p.results = $('#pResults', body).value;
        var i = c.players.findIndex(function (x) { return x.id === p.id; });
        if (i < 0) c.players.push(p); else c.players[i] = p;
        return ctx.saveContent(c);
      }).then(function () {
        if (oldPhoto && oldPhoto !== p.photo) removeFile(oldPhoto);
        ctx.toast('Giocatore salvato'); show();
      }).catch(function (e) { busy(save, false); fail(e); });
    };
  }

  // ── TORNEI ────────────────────────────────────────────────────────────────
  function delTournament(id) {
    var c = ctx.getContent(), t = c.tournaments.filter(function (x) { return x.id === id; })[0];
    if (!t || !confirm('Eliminare il torneo "' + t.title + '"?')) return;
    c.tournaments = c.tournaments.filter(function (x) { return x.id !== id; });
    ctx.saveContent(c).then(function () {
      removeFile(t.bracket && t.bracket.url); removeFile(t.rules && t.rules.url);
      ctx.toast('Torneo eliminato');
    }).catch(fail);
  }

  function tournamentForm(body, id) {
    var c = ctx.getContent();
    var t = c.tournaments.filter(function (x) { return x.id === id; })[0] ||
      { id: uid(), title: '', date: '', bracket: { url: '', type: 'image' }, rules: { text: '', url: '' } };
    body.innerHTML = '<div class="row"><div class="field"><label>Titolo</label><input type="text" id="tTitle" maxlength="120" value="' + ctx.esc(t.title) + '"></div>' +
      '<div class="field"><label>Data</label><input type="date" id="tDate" value="' + ctx.esc(t.date) + '"></div></div>' +
      '<div class="field"><label>Bracket (immagine o PDF)</label><div id="tBracket"></div></div>' +
      '<div class="field"><label>Regolamento (testo)</label><textarea id="tRules" maxlength="8000">' + ctx.esc(t.rules.text) + '</textarea></div>' +
      '<div class="field"><label>Regolamento (PDF, opzionale)</label><div id="tRulesPdf"></div></div>' +
      '<div class="form-actions"><button class="btn ghost" id="tCancel">Annulla</button><button class="btn" id="tSave" data-label="Salva">Salva</button></div>';
    var dzB = dropzone($('#tBracket', body), { label: 'Trascina bracket (immagine o PDF)', accept: 'image/*,application/pdf', current: t.bracket.url, preview: t.bracket.type !== 'pdf' });
    var dzR = dropzone($('#tRulesPdf', body), { label: 'Trascina regolamento PDF', accept: 'application/pdf', current: t.rules.url, preview: false });
    $('#tCancel', body).onclick = show;
    var save = $('#tSave', body);
    save.onclick = function () {
      var title = $('#tTitle', body).value.trim();
      if (!title) return ctx.toast('Inserisci il titolo');
      busy(save, true);
      var old = { b: t.bracket.url, r: t.rules.url }, replaced = [];
      var p = Promise.resolve();
      if (dzB.file) p = p.then(function () { return upload(dzB.file, 'tournaments', t.id + '-bracket'); })
        .then(function (r) { t.bracket = { url: r.url, type: r.type }; if (old.b) replaced.push(old.b); });
      if (dzR.file) p = p.then(function () { return upload(dzR.file, 'tournaments', t.id + '-rules'); })
        .then(function (r) { t.rules.url = r.url; if (old.r) replaced.push(old.r); });
      p.then(function () {
        t.title = title; t.date = $('#tDate', body).value; t.rules.text = $('#tRules', body).value;
        var i = c.tournaments.findIndex(function (x) { return x.id === t.id; });
        if (i < 0) c.tournaments.push(t); else c.tournaments[i] = t;
        return ctx.saveContent(c);
      }).then(function () {
        replaced.forEach(removeFile); ctx.toast('Torneo salvato'); show();
      }).catch(function (e) { busy(save, false); fail(e); });
    };
  }

  // ── SFONDO SEZIONE ────────────────────────────────────────────────────────
  var SECTION_NAMES = { home: 'Home', team: 'Team', tornei: 'Tornei', contatti: 'Contatti' };
  function bgForm(body, key) {
    var c = ctx.getContent(), bgs = c.site.sectionBgs = c.site.sectionBgs || {};
    var cur = bgs[key] || '';
    body.innerHTML = '<div class="center-form"><h3>Sfondo: ' + SECTION_NAMES[key] + '</h3>' +
      '<div class="field"><label>Foto di sfondo (trascina qui o clicca)</label><div id="bgDz"></div></div></div>' +
      '<div class="form-actions"' + (cur ? '' : ' hidden') + '>' + (cur ? '<button class="btn danger" id="bgDel" data-label="Elimina sfondo">Elimina sfondo</button>' : '') +
      '<button class="btn ghost" id="bgCancel">Annulla</button><button class="btn" id="bgSave" data-label="Salva">Salva</button></div>';
    body.parentNode.classList.add('narrow');
    var actions = $('.form-actions', body);
    var dz = dropzone($('#bgDz', body), { label: 'Trascina un\'immagine', accept: 'image/*', current: cur, preview: true, edit: EDIT.bg,
      onPick: function () { actions.hidden = false; } });
    $('#bgCancel', body).onclick = show;
    var save = $('#bgSave', body);
    save.onclick = function () {
      if (!dz.file) return ctx.toast('Scegli prima un\'immagine');
      busy(save, true);
      upload(dz.file, 'site', 'bg-' + key).then(function (r) {
        bgs[key] = r.url;
        return ctx.saveContent(c);
      }).then(function () {
        removeFile(cur); ctx.toast('Sfondo salvato'); show();
      }).catch(function (e) { busy(save, false); fail(e); });
    };
    var del = $('#bgDel', body);
    if (del) del.onclick = function () {
      if (!confirm('Eliminare lo sfondo di questa sezione?')) return;
      busy(del, true);
      delete bgs[key];
      ctx.saveContent(c).then(function () { removeFile(cur); ctx.toast('Sfondo eliminato'); show(); })
        .catch(function (e) { busy(del, false); fail(e); });
    };
  }

  // ── LOGO E HOME ───────────────────────────────────────────────────────────
  function siteForm(body) {
    var c = ctx.getContent(), s = c.site;
    var heroes = (s.heroImages || []).slice();
    function thumbs() {
      return heroes.map(function (u, i) {
        return '<div class="ht"><img src="' + ctx.esc(u) + '" alt=""><button class="x" data-rm="' + i + '" title="Rimuovi">×</button></div>';
      }).join('');
    }
    body.innerHTML = '<div class="field"><label>Titolo home</label><input type="text" id="sTitle" maxlength="80" value="' + ctx.esc(s.heroTitle) + '"></div>' +
      '<div class="field"><label>Testo home</label><textarea id="sText" maxlength="600">' + ctx.esc(s.heroText) + '</textarea></div>' +
      '<div class="field"><label>Logo</label><div id="sLogo"></div></div>' +
      '<div class="field"><label>Immagini home (la prima è lo sfondo; le altre vanno in galleria)</label>' +
      '<div class="hero-thumbs" id="sThumbs">' + thumbs() + '</div><div id="sHero"></div></div>' +
      '<div class="form-actions"><button class="btn" id="sSave" data-label="Salva">Salva</button></div>';
    var dzL = dropzone($('#sLogo', body), { label: 'Trascina il nuovo logo (PNG consigliato)', accept: 'image/*', current: s.logo, preview: true, edit: EDIT.logo });
    var dzH = dropzone($('#sHero', body), { label: 'Trascina un\'immagine da aggiungere', accept: 'image/*', preview: true, edit: function () { return EDIT.hero(heroes.length); } });
    var removed = [];
    $('#sThumbs', body).onclick = function (e) {
      var b = e.target.closest('[data-rm]'); if (!b) return;
      removed.push(heroes.splice(+b.dataset.rm, 1)[0]);
      $('#sThumbs', body).innerHTML = thumbs();
    };
    var save = $('#sSave', body);
    save.onclick = function () {
      busy(save, true);
      var oldLogo = s.logo, p = Promise.resolve();
      if (dzL.file) p = p.then(function () { return upload(dzL.file, 'site', 'logo'); }).then(function (r) { s.logo = r.url; });
      if (dzH.file) p = p.then(function () { return upload(dzH.file, 'site', 'hero'); }).then(function (r) { heroes.push(r.url); });
      p.then(function () {
        s.heroTitle = $('#sTitle', body).value; s.heroText = $('#sText', body).value; s.heroImages = heroes;
        return ctx.saveContent(c);
      }).then(function () {
        removed.forEach(removeFile);
        if (dzL.file && oldLogo && oldLogo !== s.logo && oldLogo.indexOf('/uploads/logo.png') !== 0) removeFile(oldLogo);
        ctx.toast('Home aggiornata'); show();
      }).catch(function (e) { busy(save, false); fail(e); });
    };
  }

  // ── CONTATTI ──────────────────────────────────────────────────────────────
  // '' = campo vuoto, null = non è un indirizzo web. Il server accetta solo https://
  function normalizeLink(raw) {
    var v = String(raw || '').trim();
    if (!v) return '';
    if (/^https?:\/\//i.test(v)) v = v.replace(/^https?:\/\//i, 'https://');
    else v = 'https://' + v;
    if (!/^https:\/\/[^\s"'<>]+$/.test(v)) return null;
    try {
      var u = new URL(v);
      return !u.username && !u.password && /[^.]\.[^.]{2,}$/.test(u.hostname) ? v : null;
    } catch (e) { return null; }
  }

  function contactForm(body) {
    var c = ctx.getContent(), k = c.site.contact || {};
    body.innerHTML = '<div class="field"><label>Email</label><input type="email" id="cMail" maxlength="120" value="' + ctx.esc(k.email) + '"></div>' +
      '<div class="row"><div class="field"><label>Link contatto privato (https://…)</label><input type="url" id="cLink" value="' + ctx.esc(k.link) + '"></div>' +
      '<div class="field"><label>Testo del link</label><input type="text" id="cLabel" maxlength="60" value="' + ctx.esc(k.linkLabel) + '"></div></div>' +
      '<div class="err" id="cErr" role="alert"></div>' +
      '<div class="field"><label>Messaggio</label><textarea id="cNote" maxlength="400">' + ctx.esc(k.note) + '</textarea></div>' +
      '<div class="form-actions"><button class="btn" id="cSave" data-label="Salva">Salva</button></div>';
    var save = $('#cSave', body);
    save.onclick = function () {
      var field = $('#cLink', body), link = normalizeLink(field.value);
      $('#cErr', body).textContent = link === null ? 'Link non valido. Esempio: https://instagram.com/nomeprofilo' : '';
      field.setAttribute('aria-invalid', String(link === null));
      if (link === null) return field.focus();
      field.value = link;
      busy(save, true);
      c.site.contact = { email: $('#cMail', body).value, link: link, linkLabel: $('#cLabel', body).value, note: $('#cNote', body).value };
      ctx.saveContent(c).then(function () { ctx.toast('Contatti salvati'); show(); }).catch(function (e) { busy(save, false); fail(e); });
    };
  }

  window.TigersAdmin = { init: init, open: open, close: close, decorate: decorate };
})();
