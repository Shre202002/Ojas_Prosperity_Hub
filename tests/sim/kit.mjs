// Shared helpers for the simulation kit (server launcher, sim-cli for agents, scripted scenarios, audit).
// Everything talks to the LOCAL app on port 9006 and the isolated database "ojas_simulation"; the live site and live data are never touched.
import 'dotenv/config';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { MongoClient } from 'mongodb';

export const ROOT = process.cwd();
export const SIM_DIR = path.join(ROOT, '.sim');
export const PORT = Number(process.env.SIM_PORT || 9006);
export const BASE = `http://localhost:${PORT}`;
export const DB_NAME = 'ojas_simulation';
export const ADMIN_EMAIL = 'sim-admin@test.local';
export const PASSWORD = 'Passw0rd!';
export const CRON_SECRET = 'sim-cron-secret';
export const RATE = 2; // Rs per BV
export const CLOCK_FILE = path.join(SIM_DIR, 'clock.txt');
export const IST = 19_800_000;

fs.mkdirSync(path.join(SIM_DIR, 'users'), { recursive: true });
fs.mkdirSync(path.join(SIM_DIR, 'results'), { recursive: true });

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export const rnd = () => crypto.randomBytes(4).toString('hex');
let seq = 0;
export const nextPhone = () => `+91${crypto.randomInt(1_000_000_000, 9_999_999_999)}`;
export const nextUtr = () => `UTR${rnd().toUpperCase()}${String(++seq).padStart(3, '0')}`;

// ------------------------------------------------------------ plans / products (seeded by server.mjs)
export const PLANS = {
  starter: { id: 'starter', bv: 1250, capInr: 1500 },
  growth: { id: 'growth', bv: 2500, capInr: 2500 },
  middle: { id: 'middle', bv: 5000, capInr: 5000 },
  business: { id: 'business', bv: 10000, capInr: 10000 },
};
export const PRODUCT_BV = { pA: 1250, pB: 100 };
export const itemsForBv = (bv) => { if (bv % 1250) throw new Error(`bv ${bv} is not a multiple of 1250`); return [{ id: 'pA', qty: bv / 1250 }]; };

// ------------------------------------------------------------ http
// node:http with a fresh connection per request (the dev server resets idle keep-alive sockets, which broke long runs with fetch).
import http from 'node:http';
export function api(method, route, { token, json, headers = {} } = {}) {
  return new Promise((resolve, reject) => {
    const h = { ...headers, Connection: 'close' }; let payload;
    if (token) h.Authorization = `Bearer ${token}`;
    if (json !== undefined) { payload = JSON.stringify(json); h['Content-Type'] = 'application/json'; h['Content-Length'] = Buffer.byteLength(payload); }
    const req = http.request({ host: 'localhost', port: PORT, path: route, method, headers: h, agent: false, timeout: 240_000 }, (res) => {
      const chunks = []; res.on('data', (c) => chunks.push(c));
      res.on('end', () => { const text = Buffer.concat(chunks).toString('utf8'); let body; try { body = JSON.parse(text); } catch { body = text; } resolve({ status: res.statusCode, body, ok: res.statusCode < 400 }); });
    });
    req.on('timeout', () => req.destroy(new Error('request timed out'))); req.on('error', reject);
    if (payload) req.write(payload); req.end();
  });
}
export const say = (r) => `${r.status} ${JSON.stringify(r.body).slice(0, 240)}`;

// ------------------------------------------------------------ database
let mongo, database;
export async function db() {
  if (database) return database;
  mongo = new MongoClient(process.env.MONGODB_URI); await mongo.connect(); database = mongo.db(DB_NAME);
  if (database.databaseName !== 'ojas_simulation') throw new Error('Refusing to run: wrong database');
  return database;
}
export async function closeDb() { await mongo?.close(); mongo = database = undefined; }

// ------------------------------------------------------------ clock (the server reads CLOCK_FILE)
export const istDate = (text) => new Date(Date.parse(`${text.replace(' ', 'T')}:00Z`) - IST); // '2031-01-01 11:59' as an IST wall time
export const istText = (d) => new Date(d.getTime() + IST).toISOString().slice(0, 16).replace('T', ' ');
export function clockNow() {
  const text = fs.existsSync(CLOCK_FILE) ? fs.readFileSync(CLOCK_FILE, 'utf8').trim() : '';
  if (text.startsWith('{')) { const c = JSON.parse(text); return new Date(Date.parse(c.anchor) + (Date.now() - c.realStart) * c.scale); }
  return text ? new Date(Date.parse(text)) : new Date();
}
export const clockSet = (when) => fs.writeFileSync(CLOCK_FILE, (when instanceof Date ? when : istDate(when)).toISOString());
export const clockAdvance = (hours) => clockSet(new Date(clockNow().getTime() + hours * 3_600_000));
export const clockStartAuto = (when, scale = 3600) => fs.writeFileSync(CLOCK_FILE, JSON.stringify({ anchor: (when instanceof Date ? when : istDate(when)).toISOString(), realStart: Date.now(), scale }));
export const clockFreeze = () => fs.writeFileSync(CLOCK_FILE, clockNow().toISOString());
export async function waitUntilSim(when) { const t = when instanceof Date ? when : istDate(when); while (clockNow() < t) await sleep(20); }

// ------------------------------------------------------------ users
const userFile = (name) => path.join(SIM_DIR, 'users', `${name}.json`);
export const saveUser = (u) => { fs.writeFileSync(userFile(u.username), JSON.stringify(u, null, 2)); return u; };
export const loadUser = (name) => { if (!fs.existsSync(userFile(name))) throw new Error(`Unknown sim user "${name}". Register it first.`); return JSON.parse(fs.readFileSync(userFile(name), 'utf8')); };
export const listUsers = () => fs.readdirSync(path.join(SIM_DIR, 'users')).map((f) => f.replace(/\.json$/, ''));

export async function register(username, name = username) {
  const res = await api('POST', '/api/auth', { json: { mode: 'register', username, password: PASSWORD, name } });
  if (res.status !== 200) throw new Error(`register ${username}: ${say(res)}`);
  return saveUser({ username, name, uid: res.body.user.uid, token: res.body.token });
}
/** Registers under a referral code (left or right link of the sponsor); returns the user with his own two links. */
export async function join(username, sponsorCode, name = username) {
  const u = await register(username, name);
  const res = await api('POST', '/api/network/provision', { token: u.token, json: { name, username, sponsorCode, registrationType: 'referral' } });
  if (res.status !== 200) throw new Error(`provision ${username}: ${say(res)}`);
  return saveUser({ ...u, left: res.body.leftReferralCode, right: res.body.rightReferralCode });
}
export async function adminToken() {
  const f = path.join(SIM_DIR, 'admin.json');
  if (fs.existsSync(f)) return JSON.parse(fs.readFileSync(f, 'utf8'));
  let res = await api('POST', '/api/auth', { json: { mode: 'register', email: ADMIN_EMAIL, password: PASSWORD, name: 'Super Admin' } });
  if (res.status !== 200) res = await api('POST', '/api/auth', { json: { mode: 'login', identifier: ADMIN_EMAIL, password: PASSWORD } });
  if (res.status !== 200) throw new Error(`admin login: ${say(res)}`);
  const token = res.body.token; let uid = res.body.user.uid;
  const prov = await api('POST', '/api/network/provision', { token, json: { registrationType: 'admin', name: 'Super Admin' } });
  const d = await (await db()).collection('distributors').findOne({ uid });
  const admin = { token, uid, left: d?.leftReferralCode || prov.body.leftReferralCode, right: d?.rightReferralCode || prov.body.rightReferralCode };
  fs.writeFileSync(f, JSON.stringify(admin)); return admin;
}

// ------------------------------------------------------------ actions
export async function seedKyc(uid) {
  const doc = { url: 'x', fileId: 'x', path: '/x', filename: 'x.png', mime: 'image/png', size: 1 };
  await (await db()).collection('kycSubmissions').updateOne({ distributorId: uid }, { $setOnInsert: { id: `KYC_${uid}`, idProof: doc, addressProof: doc, selfie: doc, status: 'submitted', submittedAt: new Date() } }, { upsert: true });
}
/** Member pays the company QR (outside the site) and submits the details. Returns the order id. */
export async function submitPlan(user, plan, opts = {}) {
  const p = PLANS[plan]; if (!p) throw new Error(`unknown plan ${plan}`);
  const res = await api('POST', '/api/payments/qr', { token: user.token, json: { packageId: p.id, items: itemsForBv(p.bv), utr: opts.utr || nextUtr(), amountPaid: opts.amountPaid ?? p.bv * RATE, paidAt: new Date().toISOString(), phone: opts.phone || nextPhone(), payerName: 'Sim Payer', payoutUpi: opts.upi || `${user.username}@upi`.slice(0, 40) } });
  return opts.raw ? res : (res.status === 200 ? res.body.data.orderId : (() => { throw new Error(`qr ${user.username}: ${say(res)}`); })());
}
export async function decide(orderId, status = 'verified', reason = 'sim') {
  const admin = await adminToken();
  return api('PATCH', '/api/admin/payments', { token: admin.token, json: { orderId, status, reason } });
}
/** Full activation: payment, documents, verification (auto-activation follows). */
export async function activate(user, plan, opts = {}) {
  const orderId = await submitPlan(user, plan, opts);
  await seedKyc(user.uid);
  const r = await decide(orderId, 'verified'); if (r.status !== 200) throw new Error(`verify ${user.username}: ${say(r)}`);
  return orderId;
}
export async function submitUpgrade(user, fromPlan, toPlan, opts = {}) {
  const diff = PLANS[toPlan].bv - PLANS[fromPlan].bv;
  const res = await api('POST', '/api/payments/upgrade', { token: user.token, json: { packageId: PLANS[toPlan].id, items: itemsForBv(diff), utr: opts.utr || nextUtr(), amountPaid: opts.amountPaid ?? diff * RATE, paidAt: new Date().toISOString(), payerName: 'Sim Payer' } });
  return opts.raw ? res : (res.status === 200 ? res.body.data.orderId : (() => { throw new Error(`upgrade ${user.username}: ${say(res)}`); })());
}
export async function submitRepurchase(user, qty = 1, opts = {}) {
  const res = await api('POST', '/api/repurchase', { token: user.token, json: { items: [{ id: 'pB', qty }], utr: opts.utr || nextUtr(), amountPaid: opts.amountPaid ?? qty * 200, paidAt: new Date().toISOString(), payerName: 'Sim Payer' } });
  return opts.raw ? res : (res.status === 200 ? res.body.data.orderId : (() => { throw new Error(`repurchase ${user.username}: ${say(res)}`); })());
}
export const cron = (secret = CRON_SECRET) => api('GET', '/api/cron/payouts', { headers: { Authorization: `Bearer ${secret}` } });
export const dist = async (user) => (await db()).collection('distributors').findOne({ uid: typeof user === 'string' ? user : user.uid });
export const sumBv = async (uid, type) => ((await (await db()).collection('commissions').find({ beneficiaryId: uid, commissionType: type }).toArray()).reduce((s, c) => s + Number(c.bvAmount ?? c.bv ?? 0), 0));

// ------------------------------------------------------------ result recording (scenarios write .sim/results/<name>.json)
export function recorder(name, title) {
  const rows = []; const notes = [];
  const near = (a, b) => (typeof a === 'number' && typeof b === 'number' ? Math.abs(a - b) < 0.005 : JSON.stringify(a) === JSON.stringify(b));
  return {
    check(id, test, expected, actual, note = '') { rows.push({ id, test, expected, actual, pass: near(expected, actual), note }); const r = rows.at(-1); console.log(`${r.pass ? 'PASS' : 'FAIL'} ${id} ${test} | expected ${JSON.stringify(expected)} | actual ${JSON.stringify(actual)}`); },
    note(text) { notes.push(text); console.log('NOTE', text); },
    save() { fs.writeFileSync(path.join(SIM_DIR, 'results', `${name}.json`), JSON.stringify({ name, title, rows, notes, at: new Date().toISOString() }, null, 2)); return rows; },
  };
}
