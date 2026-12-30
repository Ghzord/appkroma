'use strict';

const { createServer } = require('node:http');
const { createHash, randomBytes, randomUUID, scrypt, timingSafeEqual } = require('node:crypto');
const { promisify } = require('node:util');
const { existsSync, mkdirSync, readFileSync } = require('node:fs');
const { join, resolve, dirname } = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const supabaseConfig = require('./supabase-config');

const envPath = join(__dirname, '.env');
if (existsSync(envPath)) process.loadEnvFile(envPath);

const cloud = supabaseConfig();
const derive = promisify(scrypt);
const databasePath = resolve(process.env.KROMA_DB || join(__dirname, 'data', 'kroma.sqlite'));
if (!cloud) mkdirSync(dirname(databasePath), { recursive: true });
const db = cloud ? null : new DatabaseSync(databasePath);
db?.exec(`
  PRAGMA journal_mode = WAL;
  PRAGMA foreign_keys = ON;
  PRAGMA busy_timeout = 5000;
  CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY, name TEXT NOT NULL, email TEXT NOT NULL UNIQUE,
    salt TEXT NOT NULL, password_hash TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS sessions (
    token_hash TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    expires INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS calculations (
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    id TEXT NOT NULL, date TEXT NOT NULL, data TEXT NOT NULL,
    PRIMARY KEY (user_id, id)
  );
  CREATE INDEX IF NOT EXISTS calculations_by_date ON calculations (user_id, date DESC);
  CREATE TABLE IF NOT EXISTS filaments (
    id TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    name TEXT NOT NULL CHECK (length(trim(name)) BETWEEN 1 AND 100),
    material TEXT NOT NULL CHECK (material IN ('PLA', 'PETG')),
    color TEXT NOT NULL,
    grams REAL NOT NULL CHECK (grams BETWEEN 0 AND 1000000)
  );
  CREATE INDEX IF NOT EXISTS filaments_by_owner ON filaments (user_id, name, id);
  CREATE TABLE IF NOT EXISTS admin_records (
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    id TEXT NOT NULL, kind TEXT NOT NULL, entry_date TEXT NOT NULL, name TEXT NOT NULL,
    amount_cents INTEGER NOT NULL, unit_cost_cents INTEGER NOT NULL, quantity INTEGER NOT NULL,
    PRIMARY KEY (user_id, id)
  );
  CREATE INDEX IF NOT EXISTS admin_records_by_owner ON admin_records (user_id, entry_date, id);
  CREATE TABLE IF NOT EXISTS quote_folders (
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    name TEXT NOT NULL, PRIMARY KEY(user_id, name)
  );
  CREATE TABLE IF NOT EXISTS cost_profiles (
    user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE, data TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS inventory (
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    id TEXT NOT NULL, name TEXT NOT NULL, description TEXT NOT NULL, photo TEXT NOT NULL,
    quantity INTEGER NOT NULL CHECK(quantity >= 0), revision INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (user_id, id)
  );
  CREATE TABLE IF NOT EXISTS cost_catalog (
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    id TEXT NOT NULL,
    name TEXT NOT NULL CHECK (length(trim(name)) BETWEEN 1 AND 120),
    quantity INTEGER NOT NULL CHECK (quantity BETWEEN 1 AND 1000000),
    total_cents INTEGER NOT NULL CHECK (total_cents BETWEEN 1 AND 100000000),
    PRIMARY KEY (user_id, id)
  );
  CREATE TABLE IF NOT EXISTS products (
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    id TEXT NOT NULL, data TEXT NOT NULL, PRIMARY KEY (user_id, id)
  );
  CREATE TABLE IF NOT EXISTS orders (
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    id TEXT NOT NULL, created_at TEXT NOT NULL, revision INTEGER NOT NULL DEFAULT 0,
    data TEXT NOT NULL, history TEXT NOT NULL,
    PRIMARY KEY (user_id, id)
  );
`);

if (db) {
  db.exec('BEGIN IMMEDIATE');
  if (!db.prepare('PRAGMA table_info(inventory)').all().some(column => column.name === 'archived')) {
    db.exec('ALTER TABLE inventory ADD COLUMN archived INTEGER NOT NULL DEFAULT 0');
  }
  if (!db.prepare('PRAGMA table_info(admin_records)').all().some(column => column.name === 'materials')) {
    db.exec("ALTER TABLE admin_records ADD COLUMN materials TEXT NOT NULL DEFAULT '{}'");
  }
  if (!db.prepare('PRAGMA table_info(filaments)').all().some(column => column.name === 'status')) {
    db.exec("ALTER TABLE filaments ADD COLUMN status TEXT NOT NULL DEFAULT 'in_use' CHECK (status IN ('in_use', 'stored'))");
  }
  db.exec('COMMIT');
}

const duration = 7 * 24 * 60 * 60;
const secureCookie = process.env.KROMA_SECURE_COOKIE === '1' ? '; Secure' : '';
const attempts = new Map();
const staticFiles = new Map(Object.entries({
  '/': ['index.html', 'text/html; charset=utf-8'],
  '/index.html': ['index.html', 'text/html; charset=utf-8'],
  '/energy-data.js': ['energy-data.js', 'text/javascript; charset=utf-8'],
  '/cost-profile.js': ['cost-profile.js', 'text/javascript; charset=utf-8'],
  '/quotes.js': ['quotes.js', 'text/javascript; charset=utf-8'],
  '/app.js': ['app.js', 'text/javascript; charset=utf-8'],
  '/admin.js': ['admin.js', 'text/javascript; charset=utf-8'],
  '/inventory.js': ['inventory.js', 'text/javascript; charset=utf-8'],
  '/products.js': ['products.js', 'text/javascript; charset=utf-8'],
  '/menus.js': ['menus.js', 'text/javascript; charset=utf-8'],
  '/orders.js': ['orders.js', 'text/javascript; charset=utf-8'],
  '/supabase-client.js': ['supabase-client.js', 'text/javascript; charset=utf-8'],
  '/style.css': ['style.css', 'text/css; charset=utf-8'],
  '/kroma-icon.svg': ['kroma-icon.svg', 'image/svg+xml'],
  '/studio.svg': ['studio.svg', 'image/svg+xml'],
  '/shopee.png': ['shopee.png', 'image/png'],
  '/mercado-livre.png': ['mercado-livre.png', 'image/png'],
  '/tiktok-shop.png': ['tiktok-shop.png', 'image/png'],
  '/uicons-regular-rounded.css': ['uicons-regular-rounded.css', 'text/css; charset=utf-8'],
  '/uicons-regular-rounded.woff2': ['uicons-regular-rounded.woff2', 'font/woff2']
}));

class RequestError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function reply(res, status, data) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(data));
}

async function readBody(req) {
  if (req.headers['content-type']?.split(';')[0] !== 'application/json') {
    throw new RequestError(415, 'Envie os dados em JSON.');
  }
  const limit = 2_000_000;
  if (Number(req.headers['content-length']) > limit) throw new RequestError(413, 'Arquivo ou formulário muito grande.');
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size <= limit) chunks.push(chunk);
  }
  if (size > limit) throw new RequestError(413, 'Arquivo ou formulário muito grande.');
  try {
    const body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    if (body === null || typeof body !== 'object' || Array.isArray(body)) throw new Error();
    return body;
  } catch {
    throw new RequestError(400, 'Dados inválidos.');
  }
}

const hash = token => createHash('sha256').update(token).digest('hex');
const publicUser = user => ({ name: user.name, email: user.email });
const cookie = (token, maxAge) => `kroma_session=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${secureCookie}`;

function sessionToken(req) {
  return /(?:^|;\s*)kroma_session=([a-f0-9]{64})(?:;|$)/.exec(req.headers.cookie || '')?.[1];
}

function revokeSession(req) {
  const token = sessionToken(req);
  if (token) db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(hash(token));
}

function currentUser(req) {
  const token = sessionToken(req);
  if (!token) return null;
  return db.prepare(`
    SELECT users.id, users.name, users.email FROM sessions
    JOIN users ON users.id = sessions.user_id
    WHERE token_hash = ? AND expires > ?
  `).get(hash(token), Date.now()) || null;
}

function limitAuthentication(req) {
  const now = Date.now();
  for (const [address, entry] of attempts) {
    if (entry.until <= now) attempts.delete(address);
  }
  const address = req.socket.remoteAddress;
  const entry = attempts.get(address) || { count: 0, until: now + 60_000 };
  if (entry.count >= 10) throw new RequestError(429, 'Muitas tentativas. Aguarde um minuto e tente novamente.');
  entry.count += 1;
  attempts.set(address, entry);
}

async function authenticate(req, res, register) {
  limitAuthentication(req);
  const { name, email: rawEmail, password } = await readBody(req);
  const email = typeof rawEmail === 'string' ? rawEmail.trim().toLowerCase() : '';
  if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ||
      typeof password !== 'string' || password.length > 128 ||
      password.length < (register ? 8 : 1)) {
    throw new RequestError(400, register ? 'Informe um e-mail válido e uma senha de 8 a 128 caracteres.' : 'Informe seu e-mail e senha.');
  }
  let user = db.prepare('SELECT * FROM users WHERE email = ?').get(email);
  if (register) {
    const displayName = typeof name === 'string' ? name.trim() : '';
    if (!displayName || displayName.length > 100) throw new RequestError(400, 'Informe um nome de até 100 caracteres.');
    const salt = randomBytes(16).toString('hex');
    const key = await derive(password, salt, 64);
    const inserted = db.prepare('INSERT INTO users (name, email, salt, password_hash) VALUES (?, ?, ?, ?) ON CONFLICT(email) DO NOTHING')
      .run(displayName, email, salt, key.toString('hex'));
    if (!inserted.changes) throw new RequestError(409, 'Este e-mail já está cadastrado.');
    user = { id: inserted.lastInsertRowid, name: displayName, email };
  } else {
    const key = await derive(password, user?.salt || '00000000000000000000000000000000', 64);
    if (!user || !timingSafeEqual(key, Buffer.from(user.password_hash, 'hex'))) {
      throw new RequestError(401, 'E-mail ou senha incorretos.');
    }
  }
  revokeSession(req);
  db.prepare('DELETE FROM sessions WHERE expires <= ?').run(Date.now());
  const token = randomBytes(32).toString('hex');
  db.prepare('INSERT INTO sessions VALUES (?, ?, ?)').run(hash(token), user.id, Date.now() + duration * 1000);
  res.setHeader('Set-Cookie', cookie(token, duration));
  reply(res, register ? 201 : 200, { user: publicUser(user) });
}

const fields = ['name', 'weight', 'filament', 'days', 'hours', 'minutes', 'machine', 'labor', 'failure', 'fees', 'fixedFee', 'margin', 'priceOverride', 'quantity', 'setupCost', 'laborScope', 'other', 'printer-watts', 'energy-rate', 'city', 'provider', 'printer', 'material', 'customer', 'documentId', 'whatsapp', 'email', 'notes', 'folder', 'directMargin', 'directFailure', 'directPrice',
      'directUnitPrice', 'shopeeUnitPrice', 'shopeeSettings', 'mlUnitPrice', 'mlSettings', 'tiktokUnitPrice', 'tiktokSettings', 'b2bUnitPrice', 'b2bSettings'];
const markets = ['Venda direta', 'Shopee', 'Mercado Livre', 'TikTok Shop', 'B2B'];

function calculation(body, id, date) {
  const { values, market = 'Venda direta', extras, price, cost } = body || {};
  const validValue = value => (typeof value === 'string' && value.length <= 500) || Number.isFinite(value);
  if (!values || typeof values !== 'object' || Array.isArray(values) ||
      (values.name !== undefined && typeof values.name !== 'string') ||
      (values.laborScope !== undefined && !['unit', 'order'].includes(values.laborScope)) ||
      !markets.includes(market) || !Number.isFinite(price) || price < 0 ||
      !Number.isFinite(cost) || cost < 0 ||
      (extras !== undefined && (!Array.isArray(extras) || extras.length > 200 ||
        extras.some(item => typeof item?.name !== 'string' || item.name.length > 500 ||
          !validValue(item.amount) || (item.scope !== undefined && !['unit', 'order'].includes(item.scope)))))) {
    throw new RequestError(400, 'Há dados inválidos no cálculo.');
  }
  const cleaned = {};
  for (const field of fields) {
    if (values[field] === undefined) continue;
    if (!validValue(values[field])) throw new RequestError(400, 'Há dados inválidos no cálculo.');
    cleaned[field] = values[field];
  }
  return { id, date, values: cleaned, market, extras, price, cost };
}

function importCalculations(user, items) {
  if (!Array.isArray(items) || items.length > 2000) throw new RequestError(400, 'Selecione um arquivo de histórico válido com até 2.000 cálculos.');
  const rows = items.map(item => {
    const parsedDate = Date.parse(item?.date);
    if (typeof item?.id !== 'string' || !item.id || item.id.length > 128 || !Number.isFinite(parsedDate)) {
      throw new RequestError(400, 'O arquivo contém um cálculo inválido.');
    }
    return calculation(item, 'import-' + hash(item.id), new Date(parsedDate).toISOString());
  });
  db.exec('BEGIN');
  try {
    const insert = db.prepare('INSERT INTO calculations VALUES (?, ?, ?, ?) ON CONFLICT(user_id, id) DO NOTHING');
    const count = rows.reduce((total, row) => total + insert.run(user.id, row.id, row.date, JSON.stringify(row)).changes, 0);
    db.exec('COMMIT');
    return count;
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

function filamentGrams(value) {
  if (!Number.isFinite(value) || value < 0 || value > 1_000_000) {
    throw new RequestError(400, 'Informe um peso entre 0 e 1.000.000 g.');
  }
  return Math.round(value * 100) / 100;
}

function filamentStatus(value) {
  if (value !== 'in_use' && value !== 'stored') {
    throw new RequestError(400, 'Informe uma situação válida para o rolo.');
  }
  return value;
}

async function filamentApi(req, res, path, user) {
  const columns = 'id, name, material, color, grams, status';
  if (path === '/api/filaments' && req.method === 'GET') {
    const filaments = db.prepare(`SELECT ${columns} FROM filaments WHERE user_id = ? ORDER BY name, id`).all(user.id);
    return reply(res, 200, { filaments });
  }
  if (path === '/api/filaments' && req.method === 'POST') {
    const input = await readBody(req);
    const name = typeof input.name === 'string' ? input.name.trim() : '';
    if (!name || name.length > 100 || !['PLA', 'PETG'].includes(input.material) ||
      typeof input.color !== 'string' || !/^#[0-9a-f]{6}$/i.test(input.color)) {
      throw new RequestError(400, 'Informe um nome, um tipo e uma cor válidos.');
    }
    const filament = {
      id: randomUUID(), name, material: input.material, color: input.color.toLowerCase(),
      grams: filamentGrams(input.grams), status: filamentStatus(input.status === undefined ? 'in_use' : input.status)
    };
    db.prepare('INSERT INTO filaments (id, user_id, name, material, color, grams, status) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run(filament.id, user.id, filament.name, filament.material, filament.color, filament.grams, filament.status);
    return reply(res, 201, { filament });
  }
  const id = /^\/api\/filaments\/([a-f0-9-]{36})$/.exec(path)?.[1];
  if (id && req.method === 'PATCH') {
    const { grams, status } = await readBody(req);
    const filament = db.prepare(`UPDATE filaments SET grams = ?, status = COALESCE(?, status)
      WHERE id = ? AND user_id = ? RETURNING ${columns}`)
      .get(filamentGrams(grams), status === undefined ? null : filamentStatus(status), id, user.id);
    if (filament) return reply(res, 200, { filament });
  }
  if (id && req.method === 'DELETE') {
    const deleted = db.prepare('DELETE FROM filaments WHERE id = ? AND user_id = ?').run(id, user.id);
    if (deleted.changes) return reply(res, 200, {});
  }
  throw new RequestError(404, 'Filamento não encontrado.');
}

const adminColumns = 'id, kind, entry_date, name, amount_cents, unit_cost_cents, quantity';
const validAdminMonth = value => /^\d{4}-(?:0[1-9]|1[0-2])$/.test(value) && value >= '1900-01' && value <= '9998-12';
const cents = (value, minimum) => Number.isInteger(value) && value >= minimum && value <= 100_000_000;

function adminEntry(body, id) {
  const { kind, entry_date, amount_cents } = body;
  const name = typeof body.name === 'string' ? body.name.trim() : '';
  const date = typeof entry_date === 'string' && new Date(entry_date + 'T00:00:00Z');
  const quantity = kind === 'sale' ? body.quantity : 1;
  const unit_cost_cents = kind === 'sale' ? body.unit_cost_cents : 0;
  if (!['sale', 'expense'].includes(kind) || !name || name.length > 120 ||
      !date || !validAdminMonth(entry_date.slice(0, 7)) || !Number.isFinite(date.getTime()) ||
      date.toISOString().slice(0, 10) !== entry_date || !cents(amount_cents, 1) ||
      !cents(unit_cost_cents, 0) || !Number.isInteger(quantity) || quantity < 1 || quantity > 10_000) {
    throw new RequestError(400, 'Confira a data, a descrição, a quantidade e os valores do lançamento.');
  }
  return { id, kind, entry_date, name, amount_cents, unit_cost_cents, quantity };
}

async function inventoryApi(req, res, path, user) {
  const root = path === '/api/inventory';
  if (req.method === 'GET' && (root || path === '/api/inventory/options')) {
    const columns = root ? 'id,name,description,photo,quantity,revision,archived' : 'id,name,quantity,archived';
    return reply(res, 200, db.prepare('SELECT ' + columns + ' FROM inventory WHERE user_id = ?').all(user.id));
  }
  const checkId = /^\/api\/inventory\/([a-f0-9-]{36})\/linked$/.exec(path)?.[1];
  if (checkId && req.method === 'GET') {
    const linked = db.prepare(`SELECT 1 FROM admin_records a, json_each(a.materials) m
      WHERE a.user_id=? AND a.kind='sale' AND m.key=? LIMIT 1`).get(user.id, checkId);
    return reply(res, 200, { linked: Boolean(linked) });
  }
  const id = /^\/api\/inventory\/([a-f0-9-]{36})$/.exec(path)?.[1];
  if (id && req.method === 'PATCH') {
    const { archived, revision } = await readBody(req);
    if (typeof archived !== 'boolean' || !Number.isSafeInteger(revision)) throw new RequestError(400, 'Dados inválidos.');
    const result = db.prepare('UPDATE inventory SET archived=?,revision=revision+1 WHERE user_id=? AND id=? AND revision=?')
      .run(Number(archived), user.id, id, revision);
    if (!result.changes) throw new RequestError(409, 'Item alterado. Atualize a lista e tente novamente.');
    return reply(res, 200, {});
  }
  if (id && req.method === 'DELETE') {
    const { revision } = await readBody(req);
    if (!Number.isSafeInteger(revision)) throw new RequestError(400, 'Versão do item inválida.');
    const result = db.prepare(`DELETE FROM inventory WHERE user_id=? AND id=? AND revision=?
      AND NOT EXISTS (SELECT 1 FROM admin_records a, json_each(a.materials) m
        WHERE a.user_id=inventory.user_id AND a.kind='sale' AND m.key=inventory.id)`).run(user.id, id, revision);
    if (!result.changes) throw new RequestError(409, 'Item alterado ou vinculado a uma venda. Atualize a lista e tente novamente.');
    return reply(res, 200, {});
  }
  if (!(root && req.method === 'POST') && !(id && req.method === 'PUT')) throw new RequestError(404, 'Item não encontrado.');
  const { name, description, photo, quantity, revision } = await readBody(req);
  if (typeof name !== 'string' || !name.trim() || name.length > 120 ||
      typeof description !== 'string' || description.length > 1000 || typeof photo !== 'string' ||
      photo.length > 1500000 || !Number.isInteger(quantity) || quantity < 0 || quantity > 100000000 ||
      !Number.isSafeInteger(revision)) throw new RequestError(400, 'Confira os dados do item.');
  if (root) {
    db.prepare('INSERT INTO inventory (name,description,photo,quantity,user_id,id) VALUES (?,?,?,?,?,?)')
      .run(name.trim(), description, photo, quantity, user.id, randomUUID());
  } else {
    const saved = db.prepare('UPDATE inventory SET name=?,description=?,photo=?,quantity=?,revision=revision+1 WHERE user_id=? AND id=? AND revision=?')
      .run(name.trim(), description, photo, quantity, user.id, id, revision);
    if (!saved.changes) throw new RequestError(409, 'Saldo alterado. Atualize a lista e reabra o item.');
  }
  return reply(res, 200, {});
}

function adjustInventory(owner, before, after) {
  const adjust = db.prepare('UPDATE inventory SET quantity=quantity+?, revision=revision+1 WHERE user_id=? AND id=? AND quantity+? >= 0 AND (archived=0 OR ?>0)');
  for (const id of new Set([...Object.keys(before), ...Object.keys(after)])) {
    const delta = (before[id] ?? 0) - (after[id] ?? 0);
    if (delta && !adjust.run(delta, owner, id, delta, delta).changes) {
      throw new RequestError(409, 'Saldo insuficiente ou item indisponível. Reabra a venda e confira o estoque.');
    }
  }
}

async function administrationApi(req, res, path, user) {
  const month = path.slice('/api/admin/'.length);
  if (req.method === 'GET' && path.startsWith('/api/admin/') && validAdminMonth(month)) {
    const records = db.prepare(`
      SELECT ${adminColumns}, materials FROM admin_records
      WHERE user_id = ? AND entry_date BETWEEN ? AND ? ORDER BY entry_date DESC, id DESC
    `).all(user.id, month + '-01', month + '-31');
    for (const row of records) row.materials = JSON.parse(row.materials);
    return reply(res, 200, { records });
  }
  if (path.startsWith('/api/admin/goal/') && req.method === 'PUT') {
    const period = path.slice('/api/admin/goal/'.length);
    const { amount_cents } = await readBody(req);
    if (!validAdminMonth(period) || !cents(amount_cents, 1)) {
      throw new RequestError(400, 'Informe um mês e um valor válidos para a meta.');
    }
    db.prepare(`
      INSERT INTO admin_records (user_id, ${adminColumns}) VALUES (?, ?, 'goal', ?, 'Meta de faturamento', ?, 0, 1)
      ON CONFLICT(user_id, id) DO UPDATE SET amount_cents = excluded.amount_cents
    `).run(user.id, 'goal-' + period, period + '-01', amount_cents);
    return reply(res, 200, {});
  }
  const creating = path === '/api/admin' && req.method === 'POST';
  const id = creating ? randomUUID() : /^\/api\/admin\/([a-f0-9-]{36})$/.exec(path)?.[1];
  if (!id || (!creating && !['PUT','DELETE'].includes(req.method))) throw new RequestError(404, 'Lançamento não encontrado.');
  const body = req.method === 'DELETE' ? null : await readBody(req);
  const entry = req.method === 'DELETE' ? null : adminEntry(body, id);
  db.exec('BEGIN IMMEDIATE');
  try {
    const old = db.prepare('SELECT kind, materials FROM admin_records WHERE user_id=? AND id=?').get(user.id, id);
    if (!creating && (!old || old.kind === 'goal' || (entry && old.kind !== entry.kind))) {
      throw new RequestError(404, 'Lançamento não encontrado.');
    }
    const before = old ? JSON.parse(old.materials) : {};
    const materials = entry?.kind === 'sale' ? body.materials ?? before : {};
    if (typeof materials !== 'object' || Array.isArray(materials) || Object.entries(materials).some(([key, n]) =>
      !/^[a-f0-9-]{36}$/.test(key) || !Number.isInteger(n) || n < 1 || n > 999999999)) {
      throw new RequestError(400, 'Confira os materiais da venda.');
    }
    adjustInventory(user.id, before, materials);
    if (creating) {
      db.prepare(`INSERT INTO admin_records (user_id, ${adminColumns}, materials) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`)
        .run(user.id, ...Object.values(entry), JSON.stringify(materials));
    } else if (entry) {
      db.prepare('UPDATE admin_records SET entry_date=?, name=?, amount_cents=?, unit_cost_cents=?, quantity=?, materials=? WHERE user_id=? AND id=?')
        .run(entry.entry_date, entry.name, entry.amount_cents, entry.unit_cost_cents, entry.quantity, JSON.stringify(materials), user.id, id);
    } else db.prepare('DELETE FROM admin_records WHERE user_id=? AND id=?').run(user.id, id);
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
  return reply(res, creating ? 201 : 200, {});
}

async function costCatalogApi(req, res, path, user) {
  const columns = 'id, name, quantity, total_cents';
  const id = /^\/api\/cost-catalog\/([a-f0-9-]{36})$/.exec(path)?.[1];
  const root = path === '/api/cost-catalog';
  if (root && req.method === 'GET') {
    const items = db.prepare(`SELECT ${columns} FROM cost_catalog WHERE user_id = ? ORDER BY name, id`).all(user.id);
    return reply(res, 200, { items });
  }
  if ((root && req.method === 'POST') || (id && req.method === 'PUT')) {
    const body = await readBody(req);
    const name = typeof body.name === 'string' ? body.name.trim() : '';
    const { quantity, total_cents } = body;
    if (!name || name.length > 120 || !Number.isInteger(quantity) || quantity < 1 || quantity > 1_000_000 || !cents(total_cents, 1)) {
      throw new RequestError(400, 'Informe nome, quantidade e total pago válidos.');
    }
    if (root) {
      db.prepare(`INSERT INTO cost_catalog (user_id, ${columns}) VALUES (?, ?, ?, ?, ?)`)
        .run(user.id, randomUUID(), name, quantity, total_cents);
      return reply(res, 201, {});
    }
    const updated = db.prepare('UPDATE cost_catalog SET name = ?, quantity = ?, total_cents = ? WHERE user_id = ? AND id = ?')
      .run(name, quantity, total_cents, user.id, id);
    if (updated.changes) return reply(res, 200, {});
  }
  if (id && req.method === 'DELETE') {
    const deleted = db.prepare('DELETE FROM cost_catalog WHERE user_id = ? AND id = ?').run(user.id, id);
    if (deleted.changes) return reply(res, 200, {});
  }
  throw new RequestError(404, 'Custo cadastrado não encontrado.');
}

async function ordersApi(req, res, path, user) {
  const rowToOrder = row => ({
    ...JSON.parse(row.data), id: row.id, created_at: row.created_at,
    revision: row.revision, history: JSON.parse(row.history)
  });
  const root = path === '/api/orders';
  if (root && req.method === 'GET') {
    const rows = db.prepare('SELECT * FROM orders WHERE user_id = ? ORDER BY created_at DESC, id').all(user.id);
    return reply(res, 200, { orders: rows.map(rowToOrder) });
  }

  const id = /^\/api\/orders\/([a-f0-9-]{36})$/.exec(path)?.[1];
  const creating = root && req.method === 'POST';
  if (id && req.method === 'DELETE') {
    const { revision } = await readBody(req);
    if (!Number.isSafeInteger(revision) || revision < 0) throw new RequestError(400, 'Revisão inválida.');
    const result = db.prepare('DELETE FROM orders WHERE user_id = ? AND id = ? AND revision = ?')
      .run(user.id, id, revision);
    if (!result.changes) throw new RequestError(409, 'Pedido alterado ou excluído. Atualize a lista.');
    return reply(res, 200, { ok: true });
  }
  if (!creating && !(id && req.method === 'PUT')) throw new RequestError(404, 'Pedido não encontrado.');

  const body = await readBody(req);
  const product = typeof body.product === 'string' ? body.product.trim() : '';
  const { customer, reference, quantity, total_cents, stage, paid, revision } = body;
  if (!product || product.length > 120 || typeof customer !== 'string' || customer.length > 120 ||
    typeof reference !== 'string' || reference.length > 80 || !Number.isInteger(quantity) ||
    quantity < 1 || quantity > 10000 || (total_cents !== null && !cents(total_cents, 0)) ||
    !['pending', 'producing', 'ready', 'shipped', 'delivered', 'cancelled'].includes(stage) ||
    typeof paid !== 'boolean') {
    throw new RequestError(400, 'Confira os dados do pedido.');
  }

  const data = { product, customer, reference, quantity, total_cents, stage, paid };
  const at = new Date().toISOString();
  const event = { at, stage, paid };
  if (creating) {
    const order = { ...data, id: randomUUID(), created_at: at, revision: 0, history: [event] };
    db.prepare('INSERT INTO orders (user_id, id, created_at, data, history) VALUES (?, ?, ?, ?, ?)')
      .run(user.id, order.id, at, JSON.stringify(data), JSON.stringify(order.history));
    return reply(res, 201, { order });
  }

  const row = db.prepare('SELECT * FROM orders WHERE user_id = ? AND id = ?').get(user.id, id);
  if (!row) throw new RequestError(404, 'Pedido não encontrado.');
  const current = rowToOrder(row);
  if (current.revision !== revision) throw new RequestError(409, 'Este pedido mudou em outra aba. Atualize a lista antes de editar novamente.');
  const history = current.stage !== stage || current.paid !== paid ? [...current.history, event] : current.history;
  const updated = db.prepare('UPDATE orders SET data = ?, history = ?, revision = revision + 1 WHERE user_id = ? AND id = ? AND revision = ?')
    .run(JSON.stringify(data), JSON.stringify(history), user.id, id, revision);
  if (!updated.changes) throw new RequestError(409, 'Este pedido mudou em outra aba. Atualize a lista antes de editar novamente.');
  return reply(res, 200, { order: { ...current, ...data, history, revision: revision + 1 } });
}

async function api(req, res, path) {
  const method = req.method;
  if (method === 'GET' && path === '/api/config') {
    return reply(res, 200, { supabase: cloud });
  }
  if (cloud) throw new RequestError(404, 'Use a integração com o Supabase para acessar a sua conta.');
  if (method !== 'GET' && ['cross-site', 'same-site'].includes(req.headers['sec-fetch-site'])) {
    throw new RequestError(403, 'Origem da solicitação inválida.');
  }
  if (method === 'POST' && (path === '/api/register' || path === '/api/login')) {
    return authenticate(req, res, path === '/api/register');
  }
  if (method === 'POST' && path === '/api/logout') {
    await readBody(req);
    revokeSession(req);
    res.setHeader('Set-Cookie', cookie('', 0));
    return reply(res, 200, {});
  }
  const user = currentUser(req);
  if (method === 'GET' && path === '/api/session') return reply(res, 200, { user: user && publicUser(user) });
  if (!user) throw new RequestError(401, 'Entre na sua conta para acessar os dados salvos.');
  const expectedAccount = req.headers['x-kroma-account'];
  if (expectedAccount && expectedAccount !== encodeURIComponent(user.email)) {
    throw new RequestError(409, 'A conta mudou em outra aba. Recarregue esta página.');
  }
  if (path === '/api/filaments' || path.startsWith('/api/filaments/')) return filamentApi(req, res, path, user);
  if (path === '/api/quote-folders' && method === 'GET') {
    const rows = db.prepare('SELECT name FROM quote_folders WHERE user_id=?').all(user.id);
    return reply(res, 200, { folders: rows.map(row => row.name) });
  }
  if (path === '/api/quote-folders' && method === 'POST') {
    const { name } = await readBody(req);
    if (typeof name !== 'string' || !name.trim() || name.length > 70) throw new RequestError(400, 'Nome da pasta inválido.');
    db.prepare('INSERT OR IGNORE INTO quote_folders (user_id,name) VALUES (?,?)').run(user.id, name.trim());
    return reply(res, 200, {});
  }
  if (path === '/api/quote-folders' && (method === 'PUT' || method === 'DELETE')) {
    const body = await readBody(req);
    const from = body.from;
    const to = method === 'DELETE' ? '' : body.to;
    if (typeof from !== 'string' || !from.trim() || typeof to !== 'string' ||
        (method === 'PUT' && (!to.trim() || to !== to.trim() || to.length > 70))) {
      throw new RequestError(400, 'Nome da pasta inválido.');
    }
    db.exec('BEGIN IMMEDIATE');
    try {
      const exists = db.prepare(`SELECT 1 FROM quote_folders WHERE user_id=? AND name=?
        UNION ALL SELECT 1 FROM calculations WHERE user_id=? AND json_extract(data,'$.values.folder')=? LIMIT 1`);
      if (!exists.get(user.id, from, user.id, from)) throw new RequestError(404, 'Pasta não encontrada.');
      if (to && exists.get(user.id, to, user.id, to)) throw new RequestError(409, 'Essa pasta já existe.');
      db.prepare('DELETE FROM quote_folders WHERE user_id=? AND name=?').run(user.id, from);
      if (to) db.prepare('INSERT INTO quote_folders (user_id,name) VALUES (?,?)').run(user.id, to);
      db.prepare(`UPDATE calculations SET data=json_set(data,'$.values.folder',?)
        WHERE user_id=? AND json_extract(data,'$.values.folder')=?`).run(to, user.id, from);
      db.exec('COMMIT');
    } catch (err) {
      db.exec('ROLLBACK');
      throw err;
    }
    return reply(res, 200, {});
  }
  if (path === '/api/cost-profile' && method === 'GET') {
    const row = db.prepare('SELECT data FROM cost_profiles WHERE user_id=?').get(user.id);
    return reply(res, 200, { profile: row ? JSON.parse(row.data) : null });
  }
  if (path === '/api/cost-profile' && method === 'PUT') {
    const profile = await readBody(req);
    if (!Array.isArray(profile.materials)) throw new RequestError(400, 'Confira os materiais.');
    db.prepare('INSERT INTO cost_profiles(user_id,data) VALUES(?,?) ON CONFLICT(user_id) DO UPDATE SET data=excluded.data')
      .run(user.id, JSON.stringify(profile));
    return reply(res, 200, {});
  }
  if (path === '/api/inventory' || path.startsWith('/api/inventory/')) return inventoryApi(req, res, path, user);
  if (path === '/api/admin' || path.startsWith('/api/admin/')) return administrationApi(req, res, path, user);
  if (path === '/api/products' && req.method === 'GET') {
    const rows = db.prepare('SELECT id, data FROM products WHERE user_id = ? ORDER BY rowid DESC').all(user.id);
    return reply(res, 200, rows.map(row => ({ id: row.id, data: JSON.parse(row.data) })));
  }
  const productId = /^\/api\/products\/([a-f0-9-]{36})$/.exec(path)?.[1];
  if (productId && req.method === 'DELETE') {
    db.prepare('DELETE FROM products WHERE user_id = ? AND id = ?').run(user.id, productId);
    return reply(res, 200, {});
  }
  if ((path === '/api/products' && req.method === 'POST') || (productId && req.method === 'PUT')) {
    const data = await readBody(req);
    if (!productId && data?.kind === 'category') {
      if (typeof data.name !== 'string' || !data.name.trim() || data.name.length > 60) {
        throw new RequestError(400, 'Confira o nome da categoria.');
      }
      db.prepare('INSERT INTO products VALUES (?, ?, ?)').run(user.id, randomUUID(),
        JSON.stringify({ kind: 'category', name: data.name.trim() }));
      return reply(res, 201, {});
    }
    if (!data || data.kind || typeof data.product !== 'string' || !data.product.trim() || typeof data.code !== 'string' ||
        !data.code.trim() || typeof data.notes !== 'string' || typeof data.photo !== 'string' ||
        !['shopeePrice','mlPrice','tiktokPrice','b2bPrice'].every(key =>
          data[key] === undefined || (Number.isFinite(data[key]) && data[key] >= 0)) ||
        !['height','width','depth','weight','hours','price'].every(key =>
          Number.isFinite(data[key]) && (key === 'price' ? data[key] >= 0 : data[key] > 0))) {
      throw new RequestError(400, 'Confira os dados do produto.');
    }
    if (productId) {
      const result = db.prepare('UPDATE products SET data = ? WHERE user_id = ? AND id = ?').run(JSON.stringify(data), user.id, productId);
      if (!result.changes) throw new RequestError(404, 'Produto não encontrado.');
    } else {
      db.prepare('INSERT INTO products VALUES (?, ?, ?)').run(user.id, randomUUID(), JSON.stringify(data));
    }
    return reply(res, 200, {});
  }
  if (path === '/api/orders' || path.startsWith('/api/orders/')) return ordersApi(req, res, path, user);
  if (path === '/api/cost-catalog' || path.startsWith('/api/cost-catalog/')) return costCatalogApi(req, res, path, user);

  if (path === '/api/calculations') {
    if (method === 'GET') {
      const rows = db.prepare('SELECT data FROM calculations WHERE user_id = ? ORDER BY date DESC, id DESC').all(user.id);
      return reply(res, 200, { records: rows.map(row => JSON.parse(row.data)) });
    }
    if (method === 'POST') {
      const row = calculation(await readBody(req), randomUUID(), new Date().toISOString());
      db.prepare('INSERT INTO calculations VALUES (?, ?, ?, ?)').run(user.id, row.id, row.date, JSON.stringify(row));
      return reply(res, 201, { record: row });
    }
  }
  if (method === 'POST' && path === '/api/calculations/import') {
    const { records } = await readBody(req);
    return reply(res, 200, { count: importCalculations(user, records) });
  }
  const id = /^\/api\/calculations\/([a-z0-9-]{1,80})$/.exec(path)?.[1];
  if (id && method === 'PUT') {
    const row = calculation(await readBody(req), id, new Date().toISOString());
    const outcome = db.prepare('UPDATE calculations SET date = ?, data = ? WHERE user_id = ? AND id = ?')
      .run(row.date, JSON.stringify(row), user.id, id);
    if (outcome.changes) return reply(res, 200, { record: row });
  }
  if (id && method === 'DELETE') {
    const outcome = db.prepare('DELETE FROM calculations WHERE user_id = ? AND id = ?').run(user.id, id);
    if (outcome.changes) return reply(res, 200, {});
  }
  throw new RequestError(404, 'Recurso não encontrado.');
}

const port = Number(process.env.PORT || 3000);
const host = process.env.HOST || '127.0.0.1';
const cloudPolicy = cloud ? `; script-src 'self' https://cdn.jsdelivr.net; connect-src 'self' ${cloud.url}` : '';
createServer(async (req, res) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'same-origin');
  res.setHeader('Content-Security-Policy', "default-src 'self'; img-src 'self' data:; frame-ancestors 'none'; base-uri 'none'; form-action 'self'" + cloudPolicy);
  try {
    const path = new URL(req.url, 'http://localhost').pathname;
    if (path.startsWith('/api/')) return await api(req, res, path);
    const asset = staticFiles.get(path);
    if (!asset || !['GET', 'HEAD'].includes(req.method)) throw new RequestError(404, 'Página não encontrada.');
    const data = readFileSync(join(__dirname, 'dist', asset[0]));
    res.writeHead(200, { 'Content-Type': asset[1], 'Content-Length': data.length, 'Cache-Control': 'no-cache' });
    res.end(req.method === 'HEAD' ? undefined : data);
  } catch (error) {
    const status = error instanceof RequestError ? error.status : 500;
    if (status === 500) console.error(error);
    reply(res, status, { error: status === 500 ? 'Não foi possível concluir a operação.' : error.message });
  }
}).listen(port, host, () => console.log(`Kroma disponível em http://${host}:${port}`));

