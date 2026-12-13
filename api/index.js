const express = require('express');
const crypto = require('crypto');
const jwt = require('jsonwebtoken');
const fs = require('fs');
const path = require('path');

const app = express();
app.use(express.json({ limit: '5mb' }));

const ROOT = path.join(__dirname, '..');
// Token fisso oppure collegamento OIDC (BLOB_STORE_ID): le credenziali le risolve l'SDK
const USE_BLOB = !!(process.env.BLOB_READ_WRITE_TOKEN || process.env.BLOB_STORE_ID);
const blob = USE_BLOB ? require('@vercel/blob') : null;

function env(name) {
  const v = process.env[name];
  if (!v) throw new Error(`Variabile d'ambiente ${name} non configurata`);
  return v;
}

function safeEqual(a, b) {
  const ha = crypto.createHash('sha256').update(String(a)).digest();
  const hb = crypto.createHash('sha256').update(String(b)).digest();
  return crypto.timingSafeEqual(ha, hb);
}

// ── AUTH ─────────────────────────────────────────────────────────────────────
const authenticate = (req, res, next) => {
  const token = (req.headers.authorization || '').split(' ')[1];
  if (!token) return res.status(401).json({ error: 'Token mancante' });
  try {
    jwt.verify(token, env('JWT_SECRET'));
    next();
  } catch (err) {
    res.status(403).json({ error: 'Token non valido' });
  }
};

app.post('/api/login', async (req, res) => {
  try {
    const { password } = req.body || {};
    const ok = safeEqual(password || '', env('ADMIN_PASSWORD'));
    if (!ok) {
      await new Promise(r => setTimeout(r, 600)); // rallenta il brute force
      return res.status(401).json({ error: 'Password errata' });
    }
    const token = jwt.sign({ role: 'admin' }, env('JWT_SECRET'), { expiresIn: '8h' });
    res.json({ success: true, token });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ── STORAGE (Vercel Blob in produzione, file locali in sviluppo) ──────────────
const CONTENT_CACHE_TTL_MS = 20000;
let _cache = null, _cacheTime = 0, _contentBlobUrl = null;

const EMPTY_CONTENT = { site: { logo: '', heroImages: [], heroTitle: '', heroText: '', texts: {}, sectionBgs: {}, manualOrder: {}, contact: {} }, players: [], tournaments: [] };

// null = content.json non ancora creato su Blob. Ogni altro problema lancia un errore:
// ripiegare sul file del repo farebbe sovrascrivere i dati veri al salvataggio successivo.
async function readBlobContent() {
  let url = _contentBlobUrl || process.env.BLOB_CONTENT_URL || null;
  if (!url && process.env.BLOB_STORE_BASE_URL) url = `${process.env.BLOB_STORE_BASE_URL}/content.json`;
  let r = url ? await fetch(url, { cache: 'no-store' }) : null;
  if (!r || r.status === 404) {
    const { blobs } = await blob.list({ prefix: 'content.json' });
    const found = blobs.find(b => b.pathname === 'content.json');
    if (!found) return null;
    url = found.url;
    r = await fetch(url, { cache: 'no-store' });
  }
  if (!r.ok) throw new Error(`Lettura content.json da Blob fallita: HTTP ${r.status}`);
  const data = await r.json();
  _contentBlobUrl = url;
  return data;
}

async function getContentData() {
  if (_cache && Date.now() - _cacheTime < CONTENT_CACHE_TTL_MS) return _cache;
  let data = USE_BLOB ? await readBlobContent() : null;
  if (!data) {
    const p = path.join(ROOT, 'content.json');
    if (fs.existsSync(p)) data = JSON.parse(fs.readFileSync(p, 'utf8'));
  }
  _cache = data || EMPTY_CONTENT;
  _cacheTime = Date.now();
  return _cache;
}

async function saveContentData(data) {
  if (USE_BLOB) {
    await blob.put('content.json', Buffer.from(JSON.stringify(data)), {
      access: 'public', contentType: 'application/json', addRandomSuffix: false, allowOverwrite: true, cacheControlMaxAge: 60
    });
  } else {
    fs.writeFileSync(path.join(ROOT, 'content.json'), JSON.stringify(data, null, 2));
  }
  _cache = data; _cacheTime = Date.now(); _contentBlobUrl = null;
}

async function storeFile(pathname, buffer, contentType) {
  if (USE_BLOB) {
    const b = await blob.put(pathname, buffer, { access: 'public', contentType, addRandomSuffix: false });
    return b.url;
  }
  const dest = path.join(ROOT, 'uploads', pathname);
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.writeFileSync(dest, buffer);
  return '/uploads/' + pathname;
}

async function removeFile(url) {
  if (USE_BLOB && /^https:\/\/[a-z0-9-]+\.public\.blob\.vercel-storage\.com\//i.test(url)) {
    await blob.del(url);
  } else if (url.startsWith('/uploads/players/') || url.startsWith('/uploads/tournaments/') || url.startsWith('/uploads/site/')) {
    const p = path.normalize(path.join(ROOT, url));
    if (p.startsWith(path.join(ROOT, 'uploads') + path.sep) && fs.existsSync(p)) fs.unlinkSync(p);
  }
}

// ── VALIDAZIONE CONTENUTI ─────────────────────────────────────────────────────
const str = (v, max) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const id = v => str(v, 60).replace(/[^\w-]/g, '');
// Solo percorsi locali /uploads/... o URL https (blob): niente javascript:/data:
const url = v => {
  const s = str(v, 600);
  return /^(\/uploads\/[\w\-./%]+|https:\/\/[^\s"'<>]+)$/i.test(s) ? s : '';
};

function cleanTexts(t) {
  const out = {};
  if (!t || typeof t !== 'object') return out;
  Object.keys(t).slice(0, 40).forEach(k => { if (/^[\w-]{1,40}$/.test(k)) out[k] = str(t[k], 200); });
  return out;
}
function cleanBgs(b) {
  const out = {};
  ['home', 'team', 'tornei', 'contatti'].forEach(k => { const u = url(b && b[k]); if (u) out[k] = u; });
  return out;
}
function sanitize(c) {
  c = c || {};
  const site = c.site || {};
  const contact = site.contact || {};
  return {
    site: {
      logo: url(site.logo),
      heroImages: (Array.isArray(site.heroImages) ? site.heroImages : []).map(url).filter(Boolean).slice(0, 8),
      heroTitle: str(site.heroTitle, 80),
      heroText: str(site.heroText, 600),
      texts: cleanTexts(site.texts),
      sectionBgs: cleanBgs(site.sectionBgs),
      manualOrder: { players: !!(site.manualOrder && site.manualOrder.players === true), tournaments: !!(site.manualOrder && site.manualOrder.tournaments === true) },
      contact: { email: str(contact.email, 120), link: url(contact.link), linkLabel: str(contact.linkLabel, 60), note: str(contact.note, 400) }
    },
    players: (Array.isArray(c.players) ? c.players : []).slice(0, 60).map(p => ({
      id: id(p.id) || crypto.randomUUID().slice(0, 8),
      name: str(p.name, 80),
      role: str(p.role, 60),
      description: str(p.description, 800),
      results: str(p.results, 1500),
      photo: url(p.photo)
    })),
    tournaments: (Array.isArray(c.tournaments) ? c.tournaments : []).slice(0, 100).map(t => {
      const b = t.bracket || {}, r = t.rules || {};
      return {
        id: id(t.id) || crypto.randomUUID().slice(0, 8),
        title: str(t.title, 120),
        date: str(t.date, 10),
        bracket: { url: url(b.url), type: b.type === 'pdf' ? 'pdf' : 'image' },
        rules: { text: str(r.text, 8000), url: url(r.url) }
      };
    })
  };
}

app.get('/api/get-content', async (req, res) => {
  try {
    res.setHeader('Cache-Control', 'no-cache');
    res.json(await getContentData());
  } catch (err) {
    console.error(err);
    res.status(503).json({ error: 'Contenuti non disponibili' });
  }
});

// Tornei dal sito esterno (tabellone-tornei): proxy con cache 5 min, mai errore verso il client
const EXT_HOST = 'https://tabellone-tornei.emergent.host';
let extCache = { at: 0, list: [] };
app.get('/api/external-tournaments', async (req, res) => {
  res.setHeader('Cache-Control', 'public, max-age=60');
  if (Date.now() - extCache.at < 5 * 60 * 1000) return res.json(extCache.list);
  try {
    const r = await fetch(EXT_HOST + '/api/tournaments', { signal: AbortSignal.timeout(8000) });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    const data = await r.json();
    const today = new Date().toISOString().slice(0, 10);
    const list = (Array.isArray(data) ? data : []).filter(t => t && typeof t.id === 'string' && /^[\w-]+$/.test(t.id)).map(t => {
      const inv = t.invite || {};
      const open = inv.registration_deadline && inv.registration_deadline >= today;
      return {
        id: 'ext-' + t.id,
        title: String(t.name || '').slice(0, 120),
        date: String(inv.date_from || t.start_date || '').slice(0, 10),
        img: t.cover_url ? (/^https?:/.test(t.cover_url) ? t.cover_url : EXT_HOST + t.cover_url) : '',
        status: open ? 'open' : '',
        url: EXT_HOST + '/torneo/' + t.id
      };
    });
    extCache = { at: Date.now(), list };
    res.json(list);
  } catch (err) {
    res.json(extCache.list);
  }
});

app.post('/api/save-content', authenticate, async (req, res) => {
  try {
    const clean = sanitize(req.body);
    // un link scartato non deve risultare "salvato"
    const rawLink = str(req.body?.site?.contact?.link, 600);
    if (rawLink && !clean.site.contact.link) return res.status(400).json({ error: 'Link contatto non valido: deve iniziare con https://' });
    await saveContentData(clean);
    res.json({ success: true, content: clean });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ── UPLOAD (immagini e PDF, max ~3 MB per il limite di 4,5 MB del body su Vercel) ─
const MIME = {
  'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/gif': 'gif', 'application/pdf': 'pdf'
};
const FOLDERS = ['players', 'tournaments', 'site'];
const MAX_BYTES = 3 * 1024 * 1024;

app.post('/api/upload', authenticate, async (req, res) => {
  const { dataUrl, folder, name } = req.body || {};
  const m = /^data:([\w/+.-]+);base64,([A-Za-z0-9+/=]+)$/.exec(dataUrl || '');
  if (!m || !MIME[m[1]] || !FOLDERS.includes(folder)) return res.status(400).json({ error: 'File o cartella non validi' });
  const buffer = Buffer.from(m[2], 'base64');
  if (buffer.length > MAX_BYTES) return res.status(413).json({ error: 'File troppo grande (max 3 MB)' });
  if (m[1] === 'application/pdf' && buffer.slice(0, 5).toString() !== '%PDF-') return res.status(400).json({ error: 'PDF non valido' });
  try {
    const base = id(name) || 'file';
    const fileUrl = await storeFile(`${folder}/${base}-${Date.now()}.${MIME[m[1]]}`, buffer, m[1]);
    res.json({ success: true, url: fileUrl, type: m[1] === 'application/pdf' ? 'pdf' : 'image' });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.delete('/api/delete-file', authenticate, async (req, res) => {
  const fileUrl = (req.body || {}).url;
  if (!fileUrl) return res.status(400).json({ error: 'URL mancante' });
  try {
    await removeFile(fileUrl);
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Logica admin scaricata solo dopo il login
app.get('/api/admin-logic', authenticate, (req, res) => {
  try {
    res.setHeader('Content-Type', 'text/javascript');
    res.send(fs.readFileSync(path.join(__dirname, 'admin-logic.js'), 'utf8'));
  } catch (e) {
    res.status(500).send("console.error('Impossibile leggere admin-logic.js');");
  }
});

module.exports = app;
