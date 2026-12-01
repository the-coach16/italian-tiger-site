// Server locale di sviluppo: serve il sito statico + le API (in produzione ci pensa Vercel)
try { process.loadEnvFile('.env'); } catch (e) { /* .env opzionale */ }
const express = require('express');
const path = require('path');
const api = require('./api/index.js');

const app = express();
app.use(api);
app.use('/uploads', express.static(path.join(__dirname, 'uploads')));
for (const f of ['index.html', 'style.css', 'app.js']) {
  app.get(f === 'index.html' ? '/' : '/' + f, (req, res) => res.sendFile(path.join(__dirname, f)));
}

const PORT = process.env.PORT || 8080;
app.listen(PORT, () => console.log(`Italian Tigers → http://localhost:${PORT}`));
