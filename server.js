'use strict';
/* ==========================================================================
   BEAMS HAIRLINE - SERVER
   Node.js server for local development and Vercel Functions.
   Local data lives in data/db.json; Vercel data lives in PostgreSQL.
   ========================================================================== */

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

/* ---------- Config (.env file or real environment variables) ---------- */
loadEnvFile(path.join(__dirname, '.env'));

const PORT = Number(process.env.PORT) || 3000;
const PUBLIC_DIR = path.join(__dirname, 'public');
const DATA_DIR = path.join(__dirname, 'data');
const DB_FILE = path.join(DATA_DIR, 'db.json');
const UPLOAD_DIR = path.join(PUBLIC_DIR, 'uploads');
const TRUST_PROXY = process.env.TRUST_PROXY === '1';
const SESSION_MS = 14 * 24 * 60 * 60 * 1000;
const ORDER_STATUSES = ['pending', 'confirmed', 'paid', 'shipped', 'delivered', 'cancelled'];

function loadEnvFile(file) {
  if (!fs.existsSync(file)) return;
  for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/i);
    if (!m || line.trim().startsWith('#')) continue;
    if (process.env[m[1]] === undefined) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
  }
}

/* ---------- Storage: local JSON or persistent PostgreSQL ---------- */
const DATABASE_URL = process.env.POSTGRES_URL || process.env.DATABASE_URL || process.env.POSTGRES_PRISMA_URL;
const USE_POSTGRES = Boolean(DATABASE_URL);
if (process.env.VERCEL && !USE_POSTGRES) {
  throw new Error('PostgreSQL is not configured. Add POSTGRES_URL or DATABASE_URL to the Vercel project environment variables.');
}
const EMPTY_DB = () => ({ users: [], sessions: [], products: [], orders: [], orderCounter: 1000 });
let db;
let pgPool;
let remoteDirty = false;
let requestQueue = Promise.resolve();

if (USE_POSTGRES) {
  const { Pool } = require('pg');
  // node-postgres lets sslmode in the URL replace the explicit `ssl` config.
  // Remove URL SSL flags so the certificate policy below is applied consistently.
  const databaseUrl = new URL(DATABASE_URL);
  for (const key of ['sslmode', 'sslcert', 'sslkey', 'sslrootcert']) databaseUrl.searchParams.delete(key);
  const ssl = process.env.POSTGRES_SSL === 'disable'
    ? false
    : process.env.POSTGRES_CA_CERT
      ? { ca: process.env.POSTGRES_CA_CERT }
      : { rejectUnauthorized: false };
  pgPool = new Pool({ connectionString: databaseUrl.toString(), ssl, max: 3 });
  db = EMPTY_DB();
} else {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.mkdirSync(UPLOAD_DIR, { recursive: true });
  db = fs.existsSync(DB_FILE) ? JSON.parse(fs.readFileSync(DB_FILE, 'utf8')) : EMPTY_DB();
}

function save() {
  if (USE_POSTGRES) { remoteDirty = true; return; }
  const tmp = DB_FILE + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(db, null, 2));
  fs.renameSync(tmp, DB_FILE); // atomic swap so a crash can't corrupt the file
}

/* ---------- Helpers ---------- */
const sha256 = (s) => crypto.createHash('sha256').update(s).digest('hex');
const now = () => new Date().toISOString();

function hashPassword(password) {
  return new Promise((resolve, reject) => {
    const salt = crypto.randomBytes(16);
    crypto.scrypt(password, salt, 64, (err, key) =>
      err ? reject(err) : resolve(salt.toString('hex') + ':' + key.toString('hex')));
  });
}

function verifyPassword(password, stored) {
  return new Promise((resolve, reject) => {
    const [saltHex, keyHex] = String(stored).split(':');
    if (!saltHex || !keyHex) return resolve(false);
    crypto.scrypt(password, Buffer.from(saltHex, 'hex'), 64, (err, key) => {
      if (err) return reject(err);
      const expected = Buffer.from(keyHex, 'hex');
      resolve(expected.length === key.length && crypto.timingSafeEqual(expected, key));
    });
  });
}

class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

function send(res, status, body, headers = {}) {
  const payload = typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    ...headers,
  });
  res.end(payload);
}

const jsonBodyCache = new WeakMap();

function readJson(req, limit = 64 * 1024) {
  const cached = jsonBodyCache.get(req);
  if (cached) {
    if (cached.size > limit) throw new HttpError(413, 'Request is too large.');
    return Promise.resolve(cached.value);
  }
  // Vercel exposes JSON request bodies as `req.body`; local Node requests use the stream below.
  // Reading the Vercel getter also handles bodies that were buffered before the route runs.
  let parsedBody;
  try { parsedBody = req.body; }
  catch { throw new HttpError(400, 'Invalid JSON.'); }
  if (parsedBody !== undefined && parsedBody !== null) {
    const raw = Buffer.isBuffer(parsedBody)
      ? parsedBody
      : Buffer.from(typeof parsedBody === 'string' ? parsedBody : JSON.stringify(parsedBody));
    if (raw.length > limit) throw new HttpError(413, 'Request is too large.');
    if (typeof parsedBody === 'object' && !Buffer.isBuffer(parsedBody)) {
      jsonBodyCache.set(req, { value: parsedBody, size: raw.length });
      return Promise.resolve(parsedBody);
    }
    try {
      const value = JSON.parse(raw.toString('utf8'));
      jsonBodyCache.set(req, { value, size: raw.length });
      return Promise.resolve(value);
    }
    catch { throw new HttpError(400, 'Invalid JSON.'); }
  }

  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > limit) { reject(new HttpError(413, 'Request is too large.')); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => {
      if (!chunks.length) {
        jsonBodyCache.set(req, { value: {}, size: 0 });
        return resolve({});
      }
      try {
        const raw = Buffer.concat(chunks);
        const value = JSON.parse(raw.toString('utf8'));
        jsonBodyCache.set(req, { value, size });
        resolve(value);
      }
      catch { reject(new HttpError(400, 'Invalid JSON.')); }
    });
    req.on('error', reject);
  });
}

function clientIp(req) {
  if (TRUST_PROXY && req.headers['x-forwarded-for']) return String(req.headers['x-forwarded-for']).split(',')[0].trim();
  return req.socket.remoteAddress || 'unknown';
}

/* Simple in-memory rate limiter: max `limit` hits per `windowMs` per key. */
const hits = new Map();
function rateLimit(key, limit, windowMs) {
  const t = Date.now();
  const list = (hits.get(key) || []).filter((x) => t - x < windowMs);
  if (list.length >= limit) throw new HttpError(429, 'Too many attempts. Please wait a few minutes and try again.');
  list.push(t);
  hits.set(key, list);
}
if (!USE_POSTGRES) setInterval(() => { const t = Date.now(); for (const [k, v] of hits) if (!v.some((x) => t - x < 3600e3)) hits.delete(k); }, 600e3).unref();

function parseCookies(req) {
  const out = {};
  for (const part of String(req.headers.cookie || '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}

function isSecure(req) {
  return Boolean(req.socket?.encrypted) || req.headers['x-forwarded-proto'] === 'https' || process.env.VERCEL === '1';
}

function setSessionCookie(req, res, token, maxAgeSec) {
  const parts = [`sid=${token}`, 'HttpOnly', 'SameSite=Lax', 'Path=/', `Max-Age=${maxAgeSec}`];
  if (isSecure(req)) parts.push('Secure');
  res.setHeader('Set-Cookie', parts.join('; '));
}

function createSession(req, res, userId) {
  const token = crypto.randomBytes(32).toString('base64url');
  db.sessions.push({ hash: sha256(token), userId, expires: Date.now() + SESSION_MS });
  save();
  setSessionCookie(req, res, token, SESSION_MS / 1000);
}

function currentUser(req) {
  const token = parseCookies(req).sid;
  if (!token) return null;
  const hash = sha256(token);
  const s = db.sessions.find((x) => x.hash === hash);
  if (!s || s.expires < Date.now()) return null;
  return db.users.find((u) => u.id === s.userId) || null;
}

const publicUser = (u) => ({ id: u.id, name: u.name, email: u.email, phone: u.phone, role: u.role });

function requireUser(req) {
  const u = currentUser(req);
  if (!u) throw new HttpError(401, 'Please log in to continue.');
  return u;
}
function requireAdmin(req) {
  const u = requireUser(req);
  if (u.role !== 'admin') throw new HttpError(403, 'Admin access only.');
  return u;
}

/* ---------- Validation ---------- */
const clean = (v, max) => String(v ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, max);
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const PHONE_RE = /^\+?[0-9]{7,15}$/;
const IMAGE_RE = /^(images|uploads)\/[\w\-. ()]+\.(png|jpe?g|webp|gif|avif)$/i;
const isPublicBlobUrl = (value) => {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && /^[a-z0-9-]+\.public\.blob\.vercel-storage\.com$/i.test(url.hostname) && !url.username && !url.password && !url.pathname.includes('..');
  } catch { return false; }
};

function cleanPhone(v) {
  const p = String(v ?? '').replace(/[\s()-]/g, '');
  if (!PHONE_RE.test(p)) throw new HttpError(400, 'Enter a valid phone number, for example 08012345678.');
  return p;
}

function cleanProduct(body, existing) {
  const name = clean(body.name, 80);
  if (name.length < 2) throw new HttpError(400, 'Product name is required.');
  const price = Math.round(Number(body.price));
  if (!Number.isFinite(price) || price < 1 || price > 100000000) throw new HttpError(400, 'Enter a valid price in naira.');
  const image = clean(body.image, 200);
  if ((!IMAGE_RE.test(image) || image.includes('..')) && !isPublicBlobUrl(image)) throw new HttpError(400, 'Choose an image (upload one or use a path like images/1.jpeg).');
  return {
    id: existing?.id || crypto.randomUUID(),
    name,
    description: clean(body.description, 400),
    price,
    image,
    section: body.section === 'arrivals' ? 'arrivals' : 'shop',
    tag: clean(body.tag, 24),
    tagStyle: body.tagStyle === 'gold' ? 'gold' : 'red',
    featured: Boolean(body.featured),
    visible: body.visible !== false,
    inStock: body.inStock !== false,
    createdAt: existing?.createdAt || now(),
  };
}

/* ---------- Seed data ---------- */
function seedProducts() {
  if (db.products.length) return;
  const p = (name, description, price, image, section, extra = {}) => ({
    id: crypto.randomUUID(), name, description, price, image, section,
    tag: '', tagStyle: 'red', featured: false, visible: true, inStock: true, createdAt: now(), ...extra,
  });
  db.products.push(
    p('Bone Straight', 'Silky smooth, tangle-free raw bone straight bundles with natural lustre and zero shedding.', 175000, 'images/10 bone.jpg', 'arrivals', { tag: 'Hot Seller' }),
    p('Bouncy Curls', 'Voluminous, rich bouncy curl wigs with high elasticity that holds curls all day.', 350000, 'images/bounce 2.png', 'arrivals', { tag: 'Limited Edition', tagStyle: 'gold', featured: true }),
    p('Pixie Curls', 'Chic short pixie curls with soft, natural texture for a modern, confident statement look.', 250000, 'images/pixie curl.jpg', 'arrivals', { tag: 'Trending' }),
    p('Bone Straight', 'A dynamic #4/27 honey blonde and brown highlight blend 30-inch high-grade human hair.', 460000, 'images/1.jpeg', 'shop'),
    p('Bone Straight', 'A sleek, dynamic 10-inch high-grade human hair piece with natural lustre.', 140000, 'images/2.jpeg', 'shop'),
    p('Bone Straight', 'A dynamic #4/27 honey blonde and brown highlight blend 30-inch high-grade human hair.', 180000, 'images/4.jpeg', 'shop'),
    p('Body Wave', '30 inches Black Body Wave Lace Front Wig, Premium Quality.', 500000, 'images/5.jpeg', 'shop'),
    p('Bounce', '24 inches (HD) lace frontals bounce, Luxury Ginger Wine Color.', 400000, 'images/3.jpeg', 'shop'),
    p('Wave', '22 inches Two-Tone Dark Burgundy (HD) lace frontal Raw Wavy / Body Wave Lace Front Wig.', 370000, 'images/6.jpeg', 'shop'),
    p('Bounce', '5by5 SDD', 130000, 'images/8.jpeg', 'shop'),
    p('Fringe', 'SDD Pixie Curl 200g.', 145000, 'images/9.jpeg', 'shop'),
    p('Frontal', 'Full Frontal Chioma Wig.', 55000, 'images/11.jpeg', 'shop'),
  );
  save();
}

async function seedAdmin() {
  if (db.users.some((u) => u.role === 'admin')) return;
  const email = (process.env.ADMIN_EMAIL || 'admin@beamshairline.com').toLowerCase();
  // A missing, too-short or still-the-example password is replaced by a random one, so the admin is never left guessable.
  const given = process.env.ADMIN_PASSWORD || '';
  const generated = given.length < 8 || given === 'choose-a-long-password-here';
  const password = generated ? crypto.randomBytes(9).toString('base64url') : given;
  db.users.push({
    id: crypto.randomUUID(), name: 'Beams Admin', email, phone: '', role: 'admin',
    passwordHash: await hashPassword(password), createdAt: now(),
  });
  save();
  console.log('\n  Admin account created');
  console.log('  Email:    ' + email);
  console.log('  Password: ' + (generated ? password + '   (write this down, it will not be shown again)' : '(from ADMIN_PASSWORD)'));
  console.log('  Log in at /admin.html\n');
}

/* ---------- API routes ---------- */
const routes = [];
const route = (method, pattern, handler) => routes.push({ method, re: new RegExp('^' + pattern + '$'), handler });

// ----- Auth -----
route('POST', '/api/auth/register', async (req, res) => {
  rateLimit('reg:' + clientIp(req), 10, 15 * 60e3);
  const b = await readJson(req);
  const name = clean(b.name, 80);
  const email = clean(b.email, 120).toLowerCase();
  const password = String(b.password ?? '');
  if (name.length < 2) throw new HttpError(400, 'Enter your full name.');
  if (!EMAIL_RE.test(email)) throw new HttpError(400, 'Enter a valid email address.');
  if (password.length < 8 || password.length > 100) throw new HttpError(400, 'Password must be at least 8 characters.');
  const phone = cleanPhone(b.phone);
  if (db.users.some((u) => u.email === email)) throw new HttpError(409, 'An account with this email already exists. Try logging in.');
  const user = { id: crypto.randomUUID(), name, email, phone, role: 'customer', passwordHash: await hashPassword(password), createdAt: now() };
  db.users.push(user);
  createSession(req, res, user.id);
  send(res, 201, { user: publicUser(user) });
});

const DUMMY_HASH = '00000000000000000000000000000000:' + '00'.repeat(64);
route('POST', '/api/auth/login', async (req, res) => {
  const ip = clientIp(req);
  rateLimit('login:' + ip, 20, 15 * 60e3);
  const b = await readJson(req);
  const email = clean(b.email, 120).toLowerCase();
  rateLimit('loginEmail:' + email, 8, 15 * 60e3);
  const user = db.users.find((u) => u.email === email);
  const ok = await verifyPassword(String(b.password ?? ''), user ? user.passwordHash : DUMMY_HASH);
  if (!user || !ok) throw new HttpError(401, 'Incorrect email or password.');
  createSession(req, res, user.id);
  send(res, 200, { user: publicUser(user) });
});

route('POST', '/api/auth/logout', async (req, res) => {
  const token = parseCookies(req).sid;
  if (token) { const h = sha256(token); db.sessions = db.sessions.filter((s) => s.hash !== h); save(); }
  setSessionCookie(req, res, '', 0);
  send(res, 200, { ok: true });
});

route('GET', '/api/auth/me', async (req, res) => {
  const u = currentUser(req);
  send(res, 200, { user: u ? publicUser(u) : null });
});

// ----- Products (public) -----
const shopProduct = (p) => ({
  id: p.id, name: p.name, description: p.description, price: p.price, image: p.image,
  section: p.section, tag: p.tag, tagStyle: p.tagStyle, featured: p.featured, inStock: p.inStock,
});
route('GET', '/api/products', async (req, res) => {
  send(res, 200, { products: db.products.filter((p) => p.visible).map(shopProduct) });
});

// ----- Orders (customer) -----
route('POST', '/api/orders', async (req, res) => {
  const user = requireUser(req);
  rateLimit('order:' + user.id, 10, 60 * 60e3);
  const b = await readJson(req);
  if (!Array.isArray(b.items) || !b.items.length || b.items.length > 30) throw new HttpError(400, 'Your cart is empty.');
  const merged = new Map();
  for (const it of b.items) {
    const qty = Math.floor(Number(it.qty));
    if (!(qty >= 1 && qty <= 20)) throw new HttpError(400, 'Quantity must be between 1 and 20.');
    merged.set(String(it.productId), Math.min(20, (merged.get(String(it.productId)) || 0) + qty));
  }
  const items = [];
  for (const [id, qty] of merged) {
    const p = db.products.find((x) => x.id === id && x.visible);
    if (!p) throw new HttpError(400, 'One of the items in your cart is no longer available.');
    if (!p.inStock) throw new HttpError(400, `${p.name} is sold out. Remove it from your cart to continue.`);
    items.push({ productId: p.id, name: p.name, description: p.description, image: p.image, price: p.price, qty });
  }
  const name = clean(b.name, 80);
  const address = clean(b.address, 240);
  const city = clean(b.city, 80);
  if (name.length < 2) throw new HttpError(400, 'Enter the recipient name.');
  if (address.length < 6) throw new HttpError(400, 'Enter a delivery address.');
  if (city.length < 2) throw new HttpError(400, 'Enter your city and state.');
  const order = {
    id: crypto.randomUUID(),
    ref: 'BH-' + (++db.orderCounter),
    userId: user.id,
    customer: { name, phone: cleanPhone(b.phone), email: user.email, address, city },
    items,
    total: items.reduce((s, i) => s + i.price * i.qty, 0),
    note: clean(b.note, 500),
    status: 'pending',
    createdAt: now(),
    updatedAt: now(),
    history: [{ status: 'pending', at: now() }],
  };
  db.orders.push(order);
  save();
  send(res, 201, { order });
});

route('GET', '/api/orders/mine', async (req, res) => {
  const user = requireUser(req);
  send(res, 200, { orders: db.orders.filter((o) => o.userId === user.id).sort((a, b) => b.createdAt.localeCompare(a.createdAt)) });
});

route('POST', '/api/orders/([\\w-]+)/cancel', async (req, res, [id]) => {
  const user = requireUser(req);
  const order = db.orders.find((o) => o.id === id && o.userId === user.id);
  if (!order) throw new HttpError(404, 'Order not found.');
  if (order.status !== 'pending') throw new HttpError(400, 'Only orders that are still pending can be cancelled here. Please contact us on WhatsApp.');
  setOrderStatus(order, 'cancelled');
  save();
  send(res, 200, { order });
});

function setOrderStatus(order, status) {
  order.status = status;
  order.updatedAt = now();
  order.history.push({ status, at: now() });
}

// ----- Admin -----
route('GET', '/api/admin/stats', async (req, res) => {
  requireAdmin(req);
  const week = Date.now() - 7 * 24 * 3600e3;
  const count = (s) => db.orders.filter((o) => o.status === s).length;
  send(res, 200, {
    orders: db.orders.length,
    pending: count('pending'),
    confirmed: count('confirmed'),
    shipped: count('shipped'),
    delivered: count('delivered'),
    ordersLast7Days: db.orders.filter((o) => Date.parse(o.createdAt) >= week).length,
    revenue: db.orders.filter((o) => ['paid', 'shipped', 'delivered'].includes(o.status)).reduce((s, o) => s + o.total, 0),
    awaitingPayment: db.orders.filter((o) => ['pending', 'confirmed'].includes(o.status)).reduce((s, o) => s + o.total, 0),
    customers: db.users.filter((u) => u.role === 'customer').length,
    products: db.products.length,
  });
});

route('GET', '/api/admin/orders', async (req, res) => {
  requireAdmin(req);
  send(res, 200, { orders: [...db.orders].sort((a, b) => b.createdAt.localeCompare(a.createdAt)) });
});

route('PATCH', '/api/admin/orders/([\\w-]+)', async (req, res, [id]) => {
  requireAdmin(req);
  const b = await readJson(req);
  const order = db.orders.find((o) => o.id === id);
  if (!order) throw new HttpError(404, 'Order not found.');
  if (!ORDER_STATUSES.includes(b.status)) throw new HttpError(400, 'Invalid status.');
  if (order.status !== b.status) { setOrderStatus(order, b.status); save(); }
  send(res, 200, { order });
});

route('GET', '/api/admin/products', async (req, res) => {
  requireAdmin(req);
  send(res, 200, { products: db.products });
});

route('POST', '/api/admin/products', async (req, res) => {
  requireAdmin(req);
  const p = cleanProduct(await readJson(req));
  db.products.push(p);
  save();
  send(res, 201, { product: p });
});

route('PUT', '/api/admin/products/([\\w-]+)', async (req, res, [id]) => {
  requireAdmin(req);
  const i = db.products.findIndex((p) => p.id === id);
  if (i < 0) throw new HttpError(404, 'Product not found.');
  db.products[i] = cleanProduct(await readJson(req), db.products[i]);
  save();
  send(res, 200, { product: db.products[i] });
});

route('DELETE', '/api/admin/products/([\\w-]+)', async (req, res, [id]) => {
  requireAdmin(req);
  const before = db.products.length;
  db.products = db.products.filter((p) => p.id !== id);
  if (db.products.length === before) throw new HttpError(404, 'Product not found.');
  save();
  send(res, 200, { ok: true });
});

route('POST', '/api/admin/upload', async (req, res) => {
  requireAdmin(req);
  const b = await readJson(req, 4 * 1024 * 1024);
  const m = String(b.data || '').match(/^data:image\/[a-z0-9.+-]+;base64,([A-Za-z0-9+/=]+)$/i);
  if (!m) throw new HttpError(400, 'Upload a PNG, JPG, WEBP or GIF image.');
  const buf = Buffer.from(m[1], 'base64');
  if (buf.length > 5 * 1024 * 1024) throw new HttpError(413, 'Image must be 5 MB or smaller.');
  let ext = null; // detect the real type from the file's first bytes, never trust the name
  if (buf.slice(0, 4).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47]))) ext = 'png';
  else if (buf.slice(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff]))) ext = 'jpg';
  else if (buf.slice(0, 4).toString() === 'RIFF' && buf.slice(8, 12).toString() === 'WEBP') ext = 'webp';
  else if (buf.slice(0, 4).toString() === 'GIF8') ext = 'gif';
  if (!ext) throw new HttpError(400, 'That file is not a supported image. Use PNG, JPG, WEBP or GIF.');
  const file = crypto.randomBytes(12).toString('hex') + '.' + ext;
  if (USE_POSTGRES) {
    if (!process.env.BLOB_READ_WRITE_TOKEN) throw new HttpError(503, 'Vercel Blob is not connected to this deployment yet.');
    const { put } = require('@vercel/blob');
    const contentType = { png: 'image/png', jpg: 'image/jpeg', webp: 'image/webp', gif: 'image/gif' }[ext];
    const blob = await put('products/' + file, buf, { access: 'public', addRandomSuffix: false, contentType });
    return send(res, 201, { path: blob.url });
  }
  fs.writeFileSync(path.join(UPLOAD_DIR, file), buf);
  send(res, 201, { path: 'uploads/' + file });
});

route('GET', '/api/admin/customers', async (req, res) => {
  requireAdmin(req);
  const customers = db.users.filter((u) => u.role === 'customer').map((u) => {
    const mine = db.orders.filter((o) => o.userId === u.id);
    return {
      id: u.id, name: u.name, email: u.email, phone: u.phone, joined: u.createdAt,
      orders: mine.length,
      spent: mine.filter((o) => ['paid', 'shipped', 'delivered'].includes(o.status)).reduce((s, o) => s + o.total, 0),
    };
  }).sort((a, b) => b.joined.localeCompare(a.joined));
  send(res, 200, { customers });
});

/* ---------- Static files ---------- */
const MIME = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp',
  '.gif': 'image/gif', '.avif': 'image/avif', '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.txt': 'text/plain; charset=utf-8',
};

function serveStatic(req, res, pathname) {
  let rel;
  try { rel = decodeURIComponent(pathname); } catch { return send(res, 400, 'Bad request', { 'Content-Type': 'text/plain' }); }
  if (rel === '/') rel = '/index.html';
  if (rel === '/admin') rel = '/admin.html';
  if (rel.includes('\0')) return send(res, 400, 'Bad request', { 'Content-Type': 'text/plain' });
  const file = path.resolve(PUBLIC_DIR, '.' + rel);
  const inPublic = file.startsWith(PUBLIC_DIR + path.sep);
  const hidden = path.relative(PUBLIC_DIR, file).split(path.sep).some((seg) => seg.startsWith('.'));
  fs.stat(file, (err, st) => {
    if (!inPublic || hidden || err || !st.isFile()) {
      return send(res, 404, '<!doctype html><meta charset="utf-8"><title>Not found</title><body style="font-family:sans-serif;text-align:center;padding:4rem"><h1>Page not found</h1><p><a href="/">Back to Beams Hairline</a></p>', { 'Content-Type': 'text/html; charset=utf-8' });
    }
    const ext = path.extname(file).toLowerCase();
    const isHtml = ext === '.html';
    res.writeHead(200, {
      'Content-Type': MIME[ext] || 'application/octet-stream',
      'Content-Length': st.size,
      'Cache-Control': isHtml || ext === '.js' || ext === '.css' ? 'no-cache' : 'public, max-age=3600',
    });
    if (req.method === 'HEAD') return res.end();
    fs.createReadStream(file).pipe(res);
  });
}

/* ---------- Server ---------- */
const CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' https://fonts.googleapis.com https://cdnjs.cloudflare.com",
  "font-src https://fonts.gstatic.com https://cdnjs.cloudflare.com",
  "img-src 'self' data: https://*.public.blob.vercel-storage.com",
  "connect-src 'self'",
  "frame-ancestors 'none'",
  "base-uri 'self'",
  "form-action 'self'",
].join('; ');

const server = http.createServer(async (req, res) => {
  res.setHeader('Content-Security-Policy', CSP);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('X-Frame-Options', 'DENY');
  try {
    const url = new URL(req.url, 'http://localhost');
    if (url.pathname.startsWith('/api/')) {
      // Block cross-site writes: browsers always send Origin on cross-site POST/PUT/PATCH/DELETE
      if (req.method !== 'GET' && req.headers.origin) {
        let originHost = '';
        try { originHost = new URL(req.headers.origin).host; } catch { /* ignore */ }
        if (originHost !== req.headers.host) throw new HttpError(403, 'Cross-site request blocked.');
      }
      // Buffer signup data before waiting on PostgreSQL. Vercel can expose a parsed req.body,
      // while the local server supplies a stream; readJson handles both and caches the result.
      if (USE_POSTGRES && req.method === 'POST' && url.pathname === '/api/auth/register'
          && String(req.headers['content-type'] || '').includes('application/json')) {
        await readJson(req);
      }
      const runRoutes = async () => {
        for (const r of routes) {
          if (r.method !== req.method) continue;
          const m = url.pathname.match(r.re);
          if (m) return await r.handler(req, res, m.slice(1));
        }
        throw new HttpError(404, 'Not found.');
      };
      if (USE_POSTGRES) return await withPostgresState(req, res, runRoutes);
      return await runRoutes();
    }
    if (req.method !== 'GET' && req.method !== 'HEAD') throw new HttpError(405, 'Method not allowed.');
    serveStatic(req, res, url.pathname);
  } catch (err) {
    if (res.headersSent) return res.end();
    if (err instanceof HttpError) return send(res, err.status, { error: err.message });
    console.error(err);
    send(res, 500, { error: 'Something went wrong on our side. Please try again.' });
  }
});

async function withPostgresState(req, res, action) {
  let release;
  const previous = requestQueue;
  requestQueue = new Promise((resolve) => { release = resolve; });
  await previous;
  let client;
  const originalEnd = res.end.bind(res);
  const originalWriteHead = res.writeHead.bind(res);
  let endArgs;
  let writeHeadArgs;
  res.end = (...args) => { endArgs = args; return res; };
  res.writeHead = (...args) => { writeHeadArgs = args; return res; };
  try {
    client = await pgPool.connect();
    await client.query('BEGIN');
    await client.query('CREATE TABLE IF NOT EXISTS beams_app_state (id integer PRIMARY KEY CHECK (id = 1), state jsonb NOT NULL)');
    await client.query('INSERT INTO beams_app_state (id, state) VALUES (1, $1::jsonb) ON CONFLICT (id) DO NOTHING', [JSON.stringify(EMPTY_DB())]);
    const result = await client.query('SELECT state FROM beams_app_state WHERE id = 1 FOR UPDATE');
    db = typeof result.rows[0].state === 'string' ? JSON.parse(result.rows[0].state) : result.rows[0].state;
    remoteDirty = false;
    const beforeSeed = JSON.stringify(db);
    db.sessions = db.sessions.filter((session) => session.expires > Date.now());
    seedProducts();
    await seedAdmin();
    if (beforeSeed !== JSON.stringify(db)) remoteDirty = true;
    await action();
    if (remoteDirty) await client.query('UPDATE beams_app_state SET state = $1::jsonb WHERE id = 1', [JSON.stringify(db)]);
    await client.query('COMMIT');
    client.release();
    if (writeHeadArgs) originalWriteHead(...writeHeadArgs);
    if (endArgs) originalEnd(...endArgs);
  } catch (err) {
    if (client) {
      try { await client.query('ROLLBACK'); } catch { /* connection may already be closed */ }
      client.release();
    }
    endArgs = null;
    writeHeadArgs = null;
    throw err;
  } finally {
    res.end = originalEnd;
    res.writeHead = originalWriteHead;
    release();
  }
}

if (require.main === module) {
  seedProducts();
  seedAdmin().then(() => server.listen(PORT, () => console.log(`Beams Hairline is running at http://localhost:${PORT}`)));
}

module.exports = (req, res) => server.emit('request', req, res);
