const path = require('path');
const express = require('express');
const helmet = require('helmet');
const cors = require('cors');
const { UPLOAD_DIR } = require('./upload');
const { HttpError } = require('./util');

const app = express();
app.set('trust proxy', Number(process.env.TRUST_PROXY || 0)); // set to 1 only if a proxy such as Cloudflare is in front
app.use(helmet({
  crossOriginResourcePolicy: { policy: 'cross-origin' },
  contentSecurityPolicy: { directives: { imgSrc: ["'self'", 'data:', 'https:'], upgradeInsecureRequests: null } },
}));
app.use(cors());
app.use(express.json({ limit: '100kb' }));
app.use((req, res, next) => { req.body ||= {}; next(); });

app.get('/health', (req, res) => res.json({ ok: true }));
app.use('/uploads', express.static(UPLOAD_DIR));
app.use('/api/auth', require('./routes/auth'));
app.use('/api/seller', require('./routes/seller'));
app.use('/api/admin', require('./routes/admin'));
app.use('/api', require('./routes/shop'));
app.use('/api', (req, res) => res.status(404).json({ error: 'Not found' }));

// Seller panel: /seller   Admin panel: /admin
app.use(express.static(path.join(__dirname, '../public')));
app.get('/', (req, res) => res.redirect('/admin/'));

app.use((err, req, res, next) => {
  if (err instanceof HttpError) return res.status(err.status).json({ error: err.message });
  if (err.code === 'LIMIT_FILE_SIZE') return res.status(400).json({ error: 'Photo must be smaller than 4 MB' });
  if (err.status >= 400 && err.status < 500) return res.status(err.status).json({ error: 'Invalid request' });
  console.error(err);
  res.status(500).json({ error: 'Something went wrong. Please try again.' });
});

module.exports = app;
