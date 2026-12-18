// Feature integration tests: boots the real Next.js server against an ISOLATED MongoDB database and drives the HTTP API.
// Run:  npm run test:features
// Safe: uses database "ojas_integration_test" (dropped at the end); ImageKit / SMTP / Razorpay are disabled by env, so nothing
// outside this machine and that test database is touched. The live database is never opened by the app (MONGODB_DB is overridden).
// One describe block per feature (F1 ... F11) so each feature reports pass / fail on its own.
import 'dotenv/config';
import { before, after, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import { MongoClient } from 'mongodb';

const PORT = Number(process.env.IT_PORT || 9005);
const BASE = `http://localhost:${PORT}`;
const TEST_DB = 'ojas_integration_test';
const ADMIN_EMAIL = 'it-admin@test.local';
const PASSWORD = 'Passw0rd!';
const RATE = 2; // Rs per BV
const uri = process.env.MONGODB_URI;
if (!uri) throw new Error('MONGODB_URI is required (set it in .env).');

let server, serverLog = '', mongo, db;
const rnd = () => crypto.randomBytes(4).toString('hex');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let seq = 0;
const uname = (p = 'user') => `${p}${rnd()}`;
const nextPhone = () => `+9190${String(++seq).padStart(8, '0')}`;
const nextUtr = () => `UTR${rnd().toUpperCase()}${String(++seq).padStart(3, '0')}`;

// ---------------------------------------------------------------- helpers
async function api(method, path, { token, json, form } = {}) {
  const init = { method, headers: {}, signal: AbortSignal.timeout(240_000) };
  if (token) init.headers.Authorization = `Bearer ${token}`;
  if (json !== undefined) { init.headers['Content-Type'] = 'application/json'; init.body = JSON.stringify(json); }
  if (form) init.body = form;
  const res = await fetch(BASE + path, init);
  const text = await res.text();
  let body; try { body = JSON.parse(text); } catch { body = text; }
  return { status: res.status, body, ok: res.ok };
}
const denied = (res) => assert.ok(res.status >= 400 && res.status < 500, `expected 4xx, got ${res.status} ${JSON.stringify(res.body).slice(0, 200)}`);
const say = (res) => `${res.status} ${JSON.stringify(res.body).slice(0, 300)}`;
const dist = (uid) => db.collection('distributors').findOne({ uid });
const sumBv = async (uid, type) => (await db.collection('commissions').find({ beneficiaryId: uid, commissionType: type }).toArray()).reduce((s, c) => s + Number(c.bv ?? c.bvAmount ?? 0), 0);

async function signUp(username, name = 'Test Member', password = PASSWORD) {
  const res = await api('POST', '/api/auth', { json: { mode: 'register', username, password, name } });
  assert.equal(res.status, 200, `register ${username}: ${say(res)}`);
  return { token: res.body.token, uid: res.body.user.uid, username, name };
}
/** Free registration under a referral code (what the Register page does). */
async function joinFree(sponsorCode, prefix = 'mem') {
  const user = await signUp(uname(prefix), `Member ${prefix}`);
  const res = await api('POST', '/api/network/provision', { token: user.token, json: { name: user.name, username: user.username, sponsorCode, registrationType: 'referral' } });
  assert.equal(res.status, 200, `provision ${user.username}: ${say(res)}`);
  return { ...user, left: res.body.leftReferralCode, right: res.body.rightReferralCode };
}
async function seedKyc(uid) {
  const doc = { url: 'x', fileId: 'x', path: '/x', filename: 'x.png', mime: 'image/png', size: 1 };
  await db.collection('kycSubmissions').insertOne({ id: `KYC_${uid}`, distributorId: uid, idProof: doc, addressProof: doc, selfie: doc, status: 'submitted', submittedAt: new Date() });
}
const planBody = (utr, extra = {}) => ({ packageId: 'basic', items: [{ id: 'p1', qty: 2 }], utr, amountPaid: 5000, paidAt: new Date().toISOString(), phone: nextPhone(), payerName: 'Test Payer', ...extra });
/** Full activation path: QR payment submitted by the member, documents on file, Super Admin verifies, auto-activation runs. */
async function activate(user) {
  const sub = await api('POST', '/api/payments/qr', { token: user.token, json: planBody(nextUtr()) });
  assert.equal(sub.status, 200, `qr submit ${user.username}: ${say(sub)}`);
  await seedKyc(user.uid);
  const ver = await api('PATCH', '/api/admin/payments', { token: ctx.admin.token, json: { orderId: sub.body.data.orderId, status: 'verified' } });
  assert.equal(ver.status, 200, `verify ${user.username}: ${say(ver)}`);
  const d = await dist(user.uid);
  assert.ok(d.activatedAt, `${user.username} should be activated: ${JSON.stringify(d).slice(0, 200)}`);
  return sub.body.data.orderId;
}

// ---------------------------------------------------------------- lifecycle
before(async () => {
  mongo = new MongoClient(uri); await mongo.connect();
  db = mongo.db(TEST_DB);
  assert.equal(db.databaseName, TEST_DB);
  await db.dropDatabase();
  await db.collection('bv_rate').insertOne({ rate: RATE, currency: 'INR', isActive: true, effectiveFrom: new Date() });
  await db.collection('settings').insertOne({ _id: 'platform', bvRate: RATE, withdrawalLimit12h: 2500, minWithdrawal: 100, matchingRate: 0.15 });
  await db.collection('packages').insertOne({ id: 'basic', name: 'Basic', bv: 2500, description: 'Test plan', active: true });
  await db.collection('products').insertMany([
    { _id: 'p1', name: 'Plan Product', status: 'active', price: 2500, bvValue: 1250, stock: 50, category: 'Test', createdAt: new Date() },
    { _id: 'p2', name: 'Repurchase Product', status: 'active', price: 200, bvValue: 100, stock: 20, category: 'Test', createdAt: new Date() },
  ]);
  const env = {
    ...process.env,
    MONGODB_DB: TEST_DB, SUPER_ADMIN_EMAIL: ADMIN_EMAIL, SUPERADMIN_EMAIL: ADMIN_EMAIL,
    Imagekit_PRIVATE_KEY: '', SMTP_USER: '', SMTP_PASS: '', RAZORPAYX_ACCOUNT_NUMBER: '', RAZORPAYX_KEY_ID: '', RAZORPAYX_KEY_SECRET: '',
    APP_URL: BASE,
  };
  server = spawn(process.execPath, ['node_modules/next/dist/bin/next', 'dev', '--turbopack', '-p', String(PORT)], { env, cwd: process.cwd(), stdio: ['ignore', 'pipe', 'pipe'] });
  server.stdout.on('data', (d) => (serverLog += d)); server.stderr.on('data', (d) => (serverLog += d));
  const started = Date.now();
  while (!/Ready in/.test(serverLog)) {
    if (server.exitCode !== null) throw new Error(`Next server exited early:\n${serverLog}`);
    if (Date.now() - started > 240_000) throw new Error(`Next server did not start:\n${serverLog}`);
    await sleep(500);
  }
  // Super Admin: registered by the configured email, then provisioned as the root of the tree.
  const reg = await api('POST', '/api/auth', { json: { mode: 'register', email: ADMIN_EMAIL, password: PASSWORD, name: 'Super Admin' } });
  assert.equal(reg.status, 200, say(reg));
  global.__admin = { token: reg.body.token, uid: reg.body.user.uid };
  const prov = await api('POST', '/api/network/provision', { token: reg.body.token, json: { registrationType: 'admin', name: 'Super Admin' } });
  assert.equal(prov.status, 200, say(prov));
  ctx.admin = { ...global.__admin, left: prov.body.leftReferralCode, right: prov.body.rightReferralCode };
});

after(async () => {
  if (server?.pid) { if (process.platform === 'win32') spawnSync('taskkill', ['/pid', String(server.pid), '/T', '/F']); else server.kill('SIGTERM'); }
  try { if (db?.databaseName === TEST_DB) await db.dropDatabase(); } finally { await mongo?.close(); }
});

const ctx = {};

// ================================================================ F1
describe('F1 Username registration and sign-in', () => {
  it('F1-01 registers with name + username + password (no email)', async () => {
    ctx.u1 = await signUp('tester_one', 'Tester One');
    const u = await db.collection('users').findOne({ uid: ctx.u1.uid });
    assert.equal(u.username, 'tester_one'); assert.equal(u.email, null); assert.equal(u.role, 'user');
    assert.notEqual(u.passwordHash, PASSWORD, 'password must be hashed');
  });
  it('F1-02 rejects invalid usernames and short passwords', async () => {
    for (const username of ['ab', '1abc', 'bad name!', 'x'.repeat(21)]) {
      const r = await api('POST', '/api/auth', { json: { mode: 'register', username, password: PASSWORD, name: 'X' } });
      assert.equal(r.status, 400, `${username}: ${say(r)}`);
    }
    const short = await api('POST', '/api/auth', { json: { mode: 'register', username: uname(), password: '123', name: 'X' } });
    assert.equal(short.status, 400); assert.match(short.body.error, /6 characters/);
  });
  it('F1-03 rejects a taken username, case-insensitively', async () => {
    const r = await api('POST', '/api/auth', { json: { mode: 'register', username: 'TESTER_One', password: PASSWORD, name: 'Dup' } });
    assert.equal(r.status, 400); assert.match(r.body.error, /already taken/i);
  });
  it('F1-04 check-username reports available / taken / invalid', async () => {
    const get = async (u) => (await api('GET', `/api/auth/check-username?u=${encodeURIComponent(u)}`)).body.status;
    assert.equal(await get('tester_one'), 'taken'); assert.equal(await get(uname()), 'available'); assert.equal(await get('a!'), 'invalid');
  });
  it('F1-05 signs in with the username (any letter case) and the session works', async () => {
    const r = await api('POST', '/api/auth', { json: { mode: 'login', identifier: 'Tester_One', password: PASSWORD } });
    assert.equal(r.status, 200, say(r)); assert.equal(r.body.user.username, 'tester_one');
    const me = await api('GET', '/api/auth', { token: r.body.token });
    assert.equal(me.status, 200); assert.equal(me.body.user.uid, ctx.u1.uid);
  });
  it('F1-06 signs in with an email (admin account) in the same box', async () => {
    const r = await api('POST', '/api/auth', { json: { mode: 'login', identifier: ADMIN_EMAIL, password: PASSWORD } });
    assert.equal(r.status, 200, say(r)); assert.equal(r.body.user.role, 'admin');
  });
  it('F1-07 wrong password or unknown username gives the same generic error; no token without sign-in', async () => {
    const a = await api('POST', '/api/auth', { json: { mode: 'login', identifier: 'tester_one', password: 'wrong-pass' } });
    const b = await api('POST', '/api/auth', { json: { mode: 'login', identifier: 'nobody_here', password: PASSWORD } });
    assert.equal(a.status, 400); assert.equal(b.status, 400);
    assert.equal(a.body.error, 'Invalid username or password.'); assert.equal(a.body.error, b.body.error);
    assert.equal((await api('GET', '/api/auth')).status, 401);
  });
});

// ================================================================ F2
describe('F2 Free registration with a referral code', () => {
  it('F2-01 a free member joins under the Super Admin LEFT code: placed, not activated, own codes created', async () => {
    ctx.m1 = await joinFree(ctx.admin.left, 'mone');
    const d = await dist(ctx.m1.uid);
    assert.equal(d.sponsorId, ctx.admin.uid); assert.equal(d.position, 'left'); assert.equal(d.packageId, null); assert.equal(d.activatedAt, null);
    assert.equal(d.username, ctx.m1.username); assert.equal(d.phone, null); assert.equal(d.bvBalance, 0);
    assert.match(ctx.m1.left, /^SJAPL-L-/); assert.match(ctx.m1.right, /^SJAPL-R-/);
    const a = await dist(ctx.admin.uid); assert.equal(a.leftChildId, ctx.m1.uid); assert.equal(a.leftCount, 1);
  });
  it('F2-02 an invalid or missing referral code is rejected', async () => {
    const u = await signUp(uname('bad'));
    const r1 = await api('POST', '/api/network/provision', { token: u.token, json: { name: 'X', username: u.username, sponsorCode: 'SJAPL-L-NOPE', registrationType: 'referral' } });
    const r2 = await api('POST', '/api/network/provision', { token: u.token, json: { name: 'X', username: u.username, sponsorCode: '', registrationType: 'referral' } });
    assert.equal(r1.status, 400, say(r1)); assert.equal(r2.status, 400, say(r2));
    assert.equal(await dist(u.uid), null);
  });
  it('F2-03 a member who has NOT activated can still sponsor someone (new rule)', async () => {
    ctx.m2 = await joinFree(ctx.m1.left, 'mtwo');
    const d = await dist(ctx.m2.uid);
    assert.equal(d.sponsorId, ctx.m1.uid); assert.equal(d.parentId, ctx.m1.uid); assert.equal(d.position, 'left');
  });
  it('F2-04 provisioning twice is idempotent (no second profile)', async () => {
    const again = await api('POST', '/api/network/provision', { token: ctx.m2.token, json: { name: 'X', username: ctx.m2.username, sponsorCode: ctx.m1.left, registrationType: 'referral' } });
    assert.equal(again.status, 200); assert.equal(again.body.alreadyProvisioned, true);
    assert.equal(await db.collection('distributors').countDocuments({ uid: ctx.m2.uid }), 1);
  });
  it('F2-05 a non-Super-Admin cannot claim admin registration', async () => {
    const u = await signUp(uname('hack'));
    denied(await api('POST', '/api/network/provision', { token: u.token, json: { registrationType: 'admin', name: 'Hack' } }));
    assert.equal(await dist(u.uid), null);
  });
});

// ================================================================ F3
describe('F3 QR payment, Super Admin verification and auto-activation', () => {
  before(async () => { ctx.q = await joinFree(ctx.admin.left, 'qpay'); ctx.q2 = await joinFree(ctx.admin.left, 'qtwo'); });
  const stock = async () => (await db.collection('products').findOne({ _id: 'p1' })).stock;

  it('F3-01 validation: bad transaction id, missing phone, wrong products, no products', async () => {
    const t = ctx.q.token;
    const bad = async (patch) => { const r = await api('POST', '/api/payments/qr', { token: t, json: planBody(nextUtr(), patch) }); assert.equal(r.status, 400, say(r)); return r; };
    await bad({ utr: 'ab' }); await bad({ phone: '12345' }); await bad({ amountPaid: 0 }); await bad({ payerName: '' });
    await bad({ items: [{ id: 'p1', qty: 1 }] }); // 1250 BV does not fill a 2500 BV plan
    await bad({ items: [] }); await bad({ packageId: 'nope' });
  });
  it('F3-02 submit: payment waits for verification and the stock is reserved', async () => {
    const before = await stock();
    ctx.qUtr = nextUtr();
    const r = await api('POST', '/api/payments/qr', { token: ctx.q.token, json: planBody(ctx.qUtr) });
    assert.equal(r.status, 200, say(r)); assert.equal(r.body.data.status, 'submitted'); ctx.qOrder = r.body.data.orderId;
    assert.equal(await stock(), before - 2);
    assert.ok(await db.collection('paymentVerifications').findOne({ _id: ctx.qOrder }), 'separate paymentVerifications record');
    const d = await dist(ctx.q.uid); assert.equal(d.activatedAt, null, 'not active before verification');
  });
  it('F3-03 a second payment while one waits, or a reused transaction id, is refused', async () => {
    const again = await api('POST', '/api/payments/qr', { token: ctx.q.token, json: planBody(nextUtr()) });
    assert.equal(again.status, 400); assert.match(again.body.error, /already waiting/i);
    const dup = await api('POST', '/api/payments/qr', { token: ctx.q2.token, json: planBody(ctx.qUtr) });
    assert.equal(dup.status, 400); assert.match(dup.body.error, /already been submitted/i);
  });
  it('F3-04 only the Super Admin can list or decide payments', async () => {
    denied(await api('GET', '/api/admin/payments', { token: ctx.q.token }));
    denied(await api('PATCH', '/api/admin/payments', { token: ctx.q.token, json: { orderId: ctx.qOrder, status: 'verified' } }));
    denied(await api('GET', '/api/admin/payments'));
  });
  it('F3-05 admin search finds the payment by transaction id and by member username', async () => {
    const byUtr = await api('GET', `/api/admin/payments?utr=${ctx.qUtr}`, { token: ctx.admin.token });
    assert.equal(byUtr.status, 200, say(byUtr)); assert.ok(byUtr.body.data.some((x) => x.orderId === ctx.qOrder));
    const byName = await api('GET', `/api/admin/payments?name=${ctx.q.username}`, { token: ctx.admin.token });
    assert.ok(byName.body.data.some((x) => x.orderId === ctx.qOrder), 'search by username');
  });
  it('F3-06 reject: status rejected, stock released, the transaction id can be reused', async () => {
    const before = await stock();
    const r = await api('PATCH', '/api/admin/payments', { token: ctx.admin.token, json: { orderId: ctx.qOrder, status: 'rejected', reason: 'Not received' } });
    assert.equal(r.status, 200, say(r));
    assert.equal(await stock(), before + 2);
    const t = await db.collection('transactions').findOne({ _id: ctx.qOrder }); assert.equal(t.status, 'rejected');
    const retry = await api('POST', '/api/payments/qr', { token: ctx.q.token, json: planBody(ctx.qUtr) });
    assert.equal(retry.status, 200, `resubmit same UTR after rejection: ${say(retry)}`); ctx.qOrder = retry.body.data.orderId;
    const twice = await api('PATCH', '/api/admin/payments', { token: ctx.admin.token, json: { orderId: ctx.qOrder === retry.body.data.orderId ? 'missing' : ctx.qOrder, status: 'verified' } });
    assert.equal(twice.status, 400);
  });
  it('F3-07 verify with documents on file: the account activates by itself (plan, BV, activatedAt)', async () => {
    await seedKyc(ctx.q.uid);
    const r = await api('PATCH', '/api/admin/payments', { token: ctx.admin.token, json: { orderId: ctx.qOrder, status: 'verified' } });
    assert.equal(r.status, 200, say(r));
    const d = await dist(ctx.q.uid);
    assert.ok(d.activatedAt, 'activatedAt set'); assert.equal(d.packageId, 'basic'); assert.equal(d.bvBalance, 2500); assert.ok(d.phone);
    const dec = await api('PATCH', '/api/admin/payments', { token: ctx.admin.token, json: { orderId: ctx.qOrder, status: 'verified' } });
    assert.equal(dec.status, 400, 'already decided');
  });
  it('F3-08 verified payment without documents does NOT activate until documents arrive', async () => {
    const sub = await api('POST', '/api/payments/qr', { token: ctx.q2.token, json: planBody(nextUtr()) });
    assert.equal(sub.status, 200, say(sub));
    await api('PATCH', '/api/admin/payments', { token: ctx.admin.token, json: { orderId: sub.body.data.orderId, status: 'verified' } });
    assert.equal((await dist(ctx.q2.uid)).activatedAt, null);
  });
  it('F3-09 an already-activated member cannot submit another plan payment', async () => {
    const r = await api('POST', '/api/payments/qr', { token: ctx.q.token, json: planBody(nextUtr()) });
    assert.equal(r.status, 400); assert.match(r.body.error, /already activated/i);
  });
  it('F3-10 KYC upload requires all 3 documents', async () => {
    const r = await api('POST', '/api/kyc', { token: ctx.q2.token, form: new FormData() });
    assert.equal(r.status, 400, say(r)); assert.match(r.body.error, /required/i);
  });
});

// ================================================================ F4
describe('F4 Unactivated member builds a team; earnings are held until activation', () => {
  it('F4-01 B (free, not activated) shares codes; C and D join under B and activate on the 2,500 BV plan', async () => {
    ctx.B = await joinFree(ctx.admin.left, 'bmem');
    ctx.C = await joinFree(ctx.B.left, 'cmem'); ctx.D = await joinFree(ctx.B.right, 'dmem');
    for (const x of [ctx.C, ctx.D]) { const d = await dist(x.uid); assert.equal(d.sponsorId, ctx.B.uid); assert.equal(d.parentId, ctx.B.uid); }
    assert.equal((await dist(ctx.B.uid)).activatedAt, null);
    await activate(ctx.C); await activate(ctx.D);
    assert.equal((await dist(ctx.B.uid)).activatedAt, null, 'B still not activated');
  });
  it('F4-02 B earned 250 + 250 = 500 BV direct sponsor commission (credited, held)', async () => {
    assert.equal(await sumBv(ctx.B.uid, 'direct_sponsor'), 500);
    assert.equal(await db.collection('commissions').countDocuments({ beneficiaryId: ctx.B.uid, commissionType: 'direct_sponsor' }), 2);
  });
  it('F4-03 B also earns the matching bonus (15% of both matched sides, 5,000 BV = 750 BV); total held = 1,250 BV', async () => {
    assert.equal(await sumBv(ctx.B.uid, 'matching'), 750);
    assert.equal((await dist(ctx.B.uid)).commissionBvBalance, 1250);
  });
  it('F4-04 B cannot convert to rupees or withdraw while not activated', async () => {
    const c = await api('POST', '/api/wallet/convert', { token: ctx.B.token, json: { bvAmount: 100, requestId: rnd() } });
    assert.equal(c.status, 400, say(c)); assert.match(c.body.error, /activate/i);
    const w = await api('POST', '/api/wallet/withdraw', { token: ctx.B.token, json: { amount: 200, method: 'upi', accountDetails: { upi: 'btester@upi' } } });
    assert.equal(w.status, 400, say(w)); assert.match(w.body.error, /activate/i);
    assert.equal((await dist(ctx.B.uid)).commissionBvBalance, 1250, 'nothing was taken');
  });
  it('F4-05 wallet API tells the page B is not activated', async () => {
    const r = await api('GET', '/api/wallet', { token: ctx.B.token });
    assert.equal(r.status, 200, say(r)); assert.equal(r.body.data.activated, false, JSON.stringify(r.body.data).slice(0, 300));
  });
  it('F4-06 after B activates, the held 500 BV converts with the 15% deduction (10 + 2 + 3)', async () => {
    await activate(ctx.B);
    const c = await api('POST', '/api/wallet/convert', { token: ctx.B.token, json: { bvAmount: 500, requestId: rnd() } });
    assert.equal(c.status, 200, say(c));
    assert.equal(c.body.grossInr, 1000); assert.equal(c.body.totalFee, 150); assert.equal(c.body.rupeeAmount, 850);
    const d = await dist(ctx.B.uid); assert.equal(d.convertedIncentiveBalance, 850);
    const conv = await db.collection('conversions').findOne({ userId: ctx.B.uid });
    assert.deepEqual([conv.adminFee, conv.tdsFee, conv.ebsFee], [100, 20, 30]);
  });
});

// ================================================================ F5
describe('F5 Automatic matching bonus', () => {
  it('F5-01 one side only creates a waiting lot, no matching bonus yet', async () => {
    ctx.X = await joinFree(ctx.admin.left, 'xmem'); await activate(ctx.X);
    ctx.Y = await joinFree(ctx.X.left, 'ymem'); await activate(ctx.Y);
    assert.equal(await db.collection('commissions').countDocuments({ beneficiaryId: ctx.X.uid, commissionType: 'matching' }), 0);
    assert.equal(await db.collection('matchingLots').countDocuments({ ownerId: ctx.X.uid, status: 'available' }), 1);
  });
  it('F5-02 the equal right-side purchase auto-credits 15% of the 5,000 BV pair = 750 BV to the parent', async () => {
    const before = (await dist(ctx.X.uid)).commissionBvBalance;
    ctx.Z = await joinFree(ctx.X.right, 'zmem'); await activate(ctx.Z);
    const m = await db.collection('commissions').find({ beneficiaryId: ctx.X.uid, commissionType: 'matching' }).toArray();
    assert.equal(m.length, 1); assert.equal(m[0].bvAmount, 750);
    // X also earned 10% direct on Z (250 BV) in the same step.
    assert.equal((await dist(ctx.X.uid)).commissionBvBalance, before + 750 + 250);
    assert.equal(await db.collection('matchingLots').countDocuments({ ownerId: ctx.X.uid, status: 'available' }), 0, 'both lots consumed');
  });
  it('F5-03 the matching endpoint does not pay the same pair twice', async () => {
    await api('POST', '/api/matching', { token: ctx.X.token, json: {} });
    assert.equal(await db.collection('commissions').countDocuments({ beneficiaryId: ctx.X.uid, commissionType: 'matching' }), 1);
  });
  it('F5-04 team BV rolls up the whole upline on the right side', async () => {
    const a = await dist(ctx.admin.uid); assert.ok(a.leftBV >= 2500 * 3, `admin leftBV ${a.leftBV}`);
  });
});

// ================================================================ F6
describe('F6 Wallet conversion and withdrawals', () => {
  before(async () => {
    ctx.W = await joinFree(ctx.admin.left, 'wmem'); await activate(ctx.W);
    await db.collection('distributors').updateOne({ uid: ctx.W.uid }, { $set: { kycStatus: 'verified', commissionBvBalance: 1000 } });
  });
  it('F6-01 convert: more than the balance is refused; invalid amount is refused', async () => {
    assert.equal((await api('POST', '/api/wallet/convert', { token: ctx.W.token, json: { bvAmount: 99999, requestId: rnd() } })).status, 400);
    assert.equal((await api('POST', '/api/wallet/convert', { token: ctx.W.token, json: { bvAmount: -5 } })).status, 400);
    denied(await api('POST', '/api/wallet/convert', { json: { bvAmount: 10 } }));
  });
  it('F6-02 convert is idempotent per requestId (double click converts once)', async () => {
    const requestId = rnd();
    const a = await api('POST', '/api/wallet/convert', { token: ctx.W.token, json: { bvAmount: 1000, requestId } });
    const b = await api('POST', '/api/wallet/convert', { token: ctx.W.token, json: { bvAmount: 1000, requestId } });
    assert.equal(a.status, 200, say(a)); assert.equal(b.status, 200, say(b)); assert.equal(a.body.rupeeAmount, 1700);
    const d = await dist(ctx.W.uid); assert.equal(d.convertedIncentiveBalance, 1700); assert.equal(d.commissionBvBalance, 0);
  });
  it('F6-03 withdrawal validation: UPI format, minimum, maximum per transfer (Rs 2,500)', async () => {
    const w = (amount, upi = 'wtester@upi') => api('POST', '/api/wallet/withdraw', { token: ctx.W.token, json: { amount, method: 'upi', accountDetails: { upi } } });
    assert.equal((await w(500, 'not-a-upi')).status, 400);
    const low = await w(50); assert.equal(low.status, 400, say(low));
    const high = await w(2600); assert.equal(high.status, 400, say(high)); assert.match(high.body.error, /maximum/i);
    assert.equal((await w(500.555)).status, 400);
  });
  it('F6-04 KYC must be verified before withdrawing', async () => {
    await db.collection('distributors').updateOne({ uid: ctx.W.uid }, { $set: { kycStatus: 'pending' } });
    const r = await api('POST', '/api/wallet/withdraw', { token: ctx.W.token, json: { amount: 500, method: 'upi', accountDetails: { upi: 'wtester@upi' } } });
    assert.equal(r.status, 400, say(r)); assert.match(r.body.error, /KYC/i);
    await db.collection('distributors').updateOne({ uid: ctx.W.uid }, { $set: { kycStatus: 'verified' } });
  });
  it('F6-05 a valid request debits the rupee wallet at once; only one open request at a time', async () => {
    const r = await api('POST', '/api/wallet/withdraw', { token: ctx.W.token, json: { amount: 500, method: 'upi', accountDetails: { upi: 'wtester@upi' } } });
    assert.equal(r.status, 201, say(r)); assert.equal((await dist(ctx.W.uid)).convertedIncentiveBalance, 1200);
    const again = await api('POST', '/api/wallet/withdraw', { token: ctx.W.token, json: { amount: 500, method: 'upi', accountDetails: { upi: 'wtester@upi' } } });
    assert.equal(again.status, 400, say(again)); assert.match(again.body.error, /already have/i);
    assert.equal((await dist(ctx.W.uid)).convertedIncentiveBalance, 1200, 'failed attempt must not debit');
    ctx.wd = await db.collection('withdrawals').findOne({ userId: ctx.W.uid });
    assert.equal(ctx.wd.status, 'pending');
  });
  it('F6-06 the Super Admin marks it paid: member is notified and the 12-hour lock starts', async () => {
    const form = new FormData(); form.set('id', String(ctx.wd._id)); form.set('transactionId', `TRX${rnd()}`);
    const pay = await api('POST', '/api/admin/withdrawals/pay', { token: ctx.admin.token, form });
    assert.equal(pay.status, 200, say(pay));
    assert.equal((await db.collection('withdrawals').findOne({ _id: ctx.wd._id })).status, 'paid');
    const notes = await api('GET', '/api/notifications', { token: ctx.W.token });
    assert.ok(notes.body.data.length > 0, 'member has notifications');
    const next = await api('POST', '/api/wallet/withdraw', { token: ctx.W.token, json: { amount: 200, method: 'upi', accountDetails: { upi: 'wtester@upi' } } });
    assert.equal(next.status, 400, say(next)); assert.match(next.body.error, /locked/i);
    const info = await api('GET', '/api/wallet/withdraw', { token: ctx.W.token });
    assert.equal(info.body.limits.locked, true); assert.equal(info.body.limits.max, 2500);
  });
  it('F6-07 a rejected request refunds the rupee wallet', async () => {
    await db.collection('withdrawals').updateMany({ userId: ctx.W.uid }, { $set: { paidAt: new Date(Date.now() - 13 * 3_600_000) } }); // lock expired
    const r = await api('POST', '/api/wallet/withdraw', { token: ctx.W.token, json: { amount: 300, method: 'upi', accountDetails: { upi: 'wtester@upi' } } });
    assert.equal(r.status, 201, say(r));
    const bal = (await dist(ctx.W.uid)).convertedIncentiveBalance;
    const row = await db.collection('withdrawals').findOne({ userId: ctx.W.uid, status: 'pending' });
    const rej = await api('PATCH', '/api/admin/withdrawals', { token: ctx.admin.token, json: { id: String(row._id), status: 'rejected', reason: 'Wrong UPI' } });
    assert.equal(rej.status, 200, say(rej)); assert.equal((await dist(ctx.W.uid)).convertedIncentiveBalance, bal + 300);
  });
  it('F6-08 wallet endpoints reject anonymous callers', async () => {
    denied(await api('GET', '/api/wallet')); denied(await api('POST', '/api/wallet/withdraw', { json: { amount: 500 } }));
  });
});

// ================================================================ F7
describe('F7 Repurchase commission (10 levels up the sponsor line)', () => {
  it('F7-01 an unactivated member cannot repurchase', async () => {
    ctx.U = await joinFree(ctx.admin.left, 'umem');
    const r = await api('POST', '/api/repurchase', { token: ctx.U.token, json: { items: [{ id: 'p2', qty: 10 }], utr: nextUtr(), amountPaid: 2000, paidAt: new Date().toISOString(), payerName: 'Pay Er' } });
    assert.equal(r.status, 400, say(r)); assert.match(r.body.error, /activate/i);
  });
  it('F7-02 chain U (not activated) -> V -> R: R submits a 1,000 BV repurchase, stock is reserved', async () => {
    ctx.V = await joinFree(ctx.U.left, 'vmem'); await activate(ctx.V);
    ctx.R = await joinFree(ctx.V.left, 'rmem'); await activate(ctx.R);
    ctx.uBefore = (await dist(ctx.U.uid)).commissionBvBalance; ctx.vBefore = (await dist(ctx.V.uid)).commissionBvBalance;
    const stockBefore = (await db.collection('products').findOne({ _id: 'p2' })).stock;
    const r = await api('POST', '/api/repurchase', { token: ctx.R.token, json: { items: [{ id: 'p2', qty: 10 }], utr: nextUtr(), amountPaid: 2000, paidAt: new Date().toISOString(), payerName: 'Pay Er' } });
    assert.equal(r.status, 200, say(r)); ctx.rpOrder = r.body.data.orderId;
    assert.equal((await db.collection('products').findOne({ _id: 'p2' })).stock, stockBefore - 10);
  });
  it('F7-03 nothing is paid before the Super Admin verifies', async () => {
    assert.equal((await dist(ctx.V.uid)).commissionBvBalance, ctx.vBefore);
    assert.equal(await db.collection('commissions').countDocuments({ commissionType: 'repurchase', paymentOrderId: ctx.rpOrder }), 0);
  });
  it('F7-04 on verification: level 1 (direct sponsor) 20% and level 2 (U, unactivated) 10% of 1,000 BV', async () => {
    const r = await api('PATCH', '/api/admin/payments', { token: ctx.admin.token, json: { orderId: ctx.rpOrder, status: 'verified' } });
    assert.equal(r.status, 200, say(r));
    assert.equal((await dist(ctx.V.uid)).commissionBvBalance - ctx.vBefore, 200, 'V level 1');
    assert.equal((await dist(ctx.U.uid)).commissionBvBalance - ctx.uBefore, 100, 'U level 2 (held)');
    const rows = await db.collection('commissions').find({ commissionType: 'repurchase', paymentOrderId: ctx.rpOrder }).sort({ level: 1 }).toArray();
    assert.deepEqual(rows.map((x) => [x.level, x.bv]), [[1, 200], [2, 100], [3, 70]].slice(0, rows.length));
    assert.ok(rows.length >= 2);
  });
  it('F7-05 U cannot cash out the held repurchase commission before activating', async () => {
    const c = await api('POST', '/api/wallet/convert', { token: ctx.U.token, json: { bvAmount: 50, requestId: rnd() } });
    assert.equal(c.status, 400, say(c));
  });
  it('F7-06 verifying the same repurchase again pays nothing twice', async () => {
    const again = await api('PATCH', '/api/admin/payments', { token: ctx.admin.token, json: { orderId: ctx.rpOrder, status: 'verified' } });
    assert.equal(again.status, 400);
    assert.equal((await dist(ctx.V.uid)).commissionBvBalance - ctx.vBefore, 200);
  });
  it('F7-07 a rejected repurchase releases the stock and pays nothing', async () => {
    const stockBefore = (await db.collection('products').findOne({ _id: 'p2' })).stock;
    const r = await api('POST', '/api/repurchase', { token: ctx.R.token, json: { items: [{ id: 'p2', qty: 2 }], utr: nextUtr(), amountPaid: 400, paidAt: new Date().toISOString(), payerName: 'Pay Er' } });
    assert.equal(r.status, 200, say(r));
    const rej = await api('PATCH', '/api/admin/payments', { token: ctx.admin.token, json: { orderId: r.body.data.orderId, status: 'rejected', reason: 'No money' } });
    assert.equal(rej.status, 200, say(rej));
    assert.equal((await db.collection('products').findOne({ _id: 'p2' })).stock, stockBefore);
    assert.equal(await db.collection('commissions').countDocuments({ commissionType: 'repurchase', paymentOrderId: r.body.data.orderId }), 0);
  });
});

// ================================================================ F8
describe('F8 Add member by username, KYC rule, Super Admin password reset', () => {
  it('F8-01 Super Admin adds a member under the open RIGHT slot with a username; they can sign in', async () => {
    const body = { registrationType: 'admin_added', parentId: ctx.admin.uid, side: 'right', name: 'Added One', username: uname('added'), password: 'added-pass-1' };
    const pre = await api('POST', '/api/network/provision', { token: ctx.admin.token, json: { ...body, precheck: true } });
    assert.equal(pre.status, 200, say(pre));
    const r = await api('POST', '/api/network/provision', { token: ctx.admin.token, json: body });
    assert.equal(r.status, 200, say(r)); ctx.added = { ...body, uid: r.body.uid };
    const d = await dist(r.body.uid); assert.equal(d.sponsorId, ctx.admin.uid); assert.equal(d.position, 'right'); assert.equal(d.username, body.username); assert.equal(d.activatedAt, null);
    const login = await api('POST', '/api/auth', { json: { mode: 'login', identifier: body.username, password: body.password } });
    assert.equal(login.status, 200, say(login));
  });
  it('F8-02 duplicate username and an already-filled slot are refused', async () => {
    const dup = await api('POST', '/api/network/provision', { token: ctx.admin.token, json: { registrationType: 'admin_added', parentId: ctx.added.uid, side: 'left', name: 'D', username: ctx.added.username, password: 'abcdef', precheck: true } });
    assert.equal(dup.status, 400, say(dup)); assert.match(dup.body.error, /taken/i);
    const full = await api('POST', '/api/network/provision', { token: ctx.admin.token, json: { registrationType: 'admin_added', parentId: ctx.admin.uid, side: 'right', name: 'D', username: uname('late'), password: 'abcdef', precheck: true } });
    assert.equal(full.status, 400, say(full)); assert.match(full.body.error, /not open|no longer/i);
    const bad = await api('POST', '/api/network/provision', { token: ctx.admin.token, json: { registrationType: 'admin_added', parentId: ctx.added.uid, side: 'left', name: 'D', username: 'x', password: 'abcdef', precheck: true } });
    assert.equal(bad.status, 400);
  });
  it('F8-03 a member without verified KYC cannot add members; a KYC-verified one can, inside their own tree only', async () => {
    const attempt = (token, parentId, side) => api('POST', '/api/network/provision', { token, json: { registrationType: 'admin_added', parentId, side, name: 'Sub', username: uname('sub'), password: 'abcdef' } });
    const no = await attempt(ctx.m1.token, ctx.m1.uid, 'right');
    assert.equal(no.status, 403, say(no));
    await db.collection('distributors').updateOne({ uid: ctx.m1.uid }, { $set: { kycStatus: 'verified' } });
    const outside = await attempt(ctx.m1.token, ctx.added.uid, 'left');
    assert.equal(outside.status, 400, say(outside)); assert.match(outside.body.error, /not in your tree/i);
    const yes = await attempt(ctx.m1.token, ctx.m1.uid, 'right');
    assert.equal(yes.status, 200, `unactivated but KYC-verified member adds a member: ${say(yes)}`);
    assert.equal((await dist(yes.body.uid)).sponsorId, ctx.m1.uid);
  });
  it('F8-04 Super Admin resets a password: temporary password works, old password and old sessions stop', async () => {
    const oldToken = ctx.u1.token;
    const r = await api('PATCH', '/api/admin/users', { token: ctx.admin.token, json: { uid: ctx.u1.uid } });
    assert.equal(r.status, 200, say(r)); assert.match(r.body.temporaryPassword, /^[a-z2-9]{8}$/);
    assert.equal((await api('POST', '/api/auth', { json: { mode: 'login', identifier: 'tester_one', password: PASSWORD } })).status, 400);
    assert.equal((await api('POST', '/api/auth', { json: { mode: 'login', identifier: 'tester_one', password: r.body.temporaryPassword } })).status, 200);
    assert.equal((await api('GET', '/api/auth', { token: oldToken })).status, 401);
  });
  it('F8-05 password reset is Super Admin only and never applies to admin accounts', async () => {
    denied(await api('PATCH', '/api/admin/users', { token: ctx.m1.token, json: { uid: ctx.u1.uid } }));
    denied(await api('PATCH', '/api/admin/users', { json: { uid: ctx.u1.uid } }));
    const onAdmin = await api('PATCH', '/api/admin/users', { token: ctx.admin.token, json: { uid: ctx.admin.uid } });
    assert.equal(onAdmin.status, 400, say(onAdmin));
    assert.equal((await api('PATCH', '/api/admin/users', { token: ctx.admin.token, json: { uid: 'nope' } })).status, 404);
  });
  it('F8-06 Users list shows usernames and hides password hashes', async () => {
    const r = await api('GET', '/api/admin/users', { token: ctx.admin.token });
    assert.equal(r.status, 200, say(r));
    assert.ok(r.body.data.some((x) => x.user.username === 'tester_one'));
    assert.ok(!JSON.stringify(r.body).includes('passwordHash'));
  });
});

// ================================================================ F9
describe('F9 Notifications', () => {
  it('F9-01 admin got "payment to verify" notifications; read-all clears the unread count', async () => {
    const r = await api('GET', '/api/notifications', { token: ctx.admin.token });
    assert.equal(r.status, 200, say(r)); assert.ok(r.body.unread > 0, 'unread admin notifications'); assert.ok(r.body.data.some((n) => n.type === 'payment_submitted'));
    assert.equal((await api('POST', '/api/notifications', { token: ctx.admin.token })).status, 200);
    assert.equal((await api('GET', '/api/notifications', { token: ctx.admin.token })).body.unread, 0);
  });
  it('F9-02 a member is notified when the account is activated', async () => {
    const r = await api('GET', '/api/notifications', { token: ctx.q.token });
    assert.ok(r.body.data.some((n) => n.type === 'account_activated'), JSON.stringify(r.body.data.map((n) => n.type)));
  });
  it('F9-03 a member is notified when a repurchase commission arrives', async () => {
    const r = await api('GET', '/api/notifications', { token: ctx.V.token });
    assert.ok(r.body.data.some((n) => n.type === 'repurchase_commission'), JSON.stringify(r.body.data.map((n) => n.type)));
  });
  it('F9-04 notifications need a signed-in user and are private to the owner', async () => {
    assert.equal((await api('GET', '/api/notifications')).status, 401);
    const other = await api('GET', '/api/notifications', { token: ctx.W.token });
    assert.ok(!other.body.data.some((n) => n.type === 'repurchase_commission'));
  });
});

// ================================================================ F10
describe('F10 Rank ladder (pure logic)', () => {
  const run = (code) => {
    const r = spawnSync(process.execPath, ['--import', 'tsx', '-e', code], { cwd: process.cwd(), encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
    return JSON.parse(r.stdout.trim().split('\n').pop());
  };
  it('F10-01 17 ranks with strictly increasing pair targets; pairs = weaker leg / 2,500', () => {
    const out = run(`import('./src/lib/ranks.ts').then(x => { const m = x.default ?? x; console.log(JSON.stringify({ n: m.RANK_LADDER.length, inc: m.RANK_LADDER.every((r, i, a) => !i || r.pairs > a[i-1].pairs), p1: m.pairsOf(2500, 5000), p0: m.pairsOf(2499, 9999), p5: m.pairsOf(12500, 13000) })); })`);
    assert.equal(out.n, 17); assert.equal(out.inc, true); assert.equal(out.p1, 1); assert.equal(out.p0, 0); assert.equal(out.p5, 5);
  });
  it('F10-02 rank reached and next target at sample pair counts', () => {
    const out = run(`import('./src/lib/ranks.ts').then(x => { const m = x.default ?? x; console.log(JSON.stringify({ r4: m.rankOf(4), r5: m.rankOf(5)?.name, r20: m.rankOf(20)?.name, n5: m.nextRank(5)?.name, p0: m.rankProgress(0), top: m.nextRank(99999999) })); })`);
    assert.equal(out.r4, null); assert.equal(out.r5, 'Star Gold'); assert.equal(out.r20, 'Bronze Star'); assert.equal(out.n5, 'Bronze Star'); assert.equal(out.p0, 0); assert.equal(out.top, null);
  });
});

// ================================================================ F11
describe('F11 Access control on the new endpoints', () => {
  it('F11-01 anonymous callers are rejected', async () => {
    for (const [method, path] of [
      ['GET', '/api/payments/qr'], ['POST', '/api/payments/qr'], ['GET', '/api/repurchase'], ['POST', '/api/repurchase'],
      ['GET', '/api/admin/payments'], ['PATCH', '/api/admin/payments'], ['GET', '/api/admin/users'], ['PATCH', '/api/admin/users'],
      ['GET', '/api/wallet'], ['POST', '/api/wallet/convert'], ['POST', '/api/wallet/withdraw'], ['GET', '/api/admin/withdrawals'],
      ['GET', '/api/notifications'], ['POST', '/api/network/provision'], ['GET', '/api/payment-details'], ['GET', '/api/payment-qr'],
    ]) {
      const r = await api(method, path, method === 'GET' ? {} : { json: {} });
      assert.ok(r.status >= 400 && r.status < 500, `${method} ${path} -> ${say(r)}`);
    }
  });
  it('F11-02 a normal member cannot use admin endpoints', async () => {
    for (const [method, path] of [['GET', '/api/admin/payments'], ['GET', '/api/admin/users'], ['GET', '/api/admin/withdrawals'], ['GET', '/api/admin/kyc']]) {
      const r = await api(method, path, { token: ctx.m2.token });
      assert.ok(r.status === 401 || r.status === 403, `${method} ${path} -> ${say(r)}`);
    }
  });
  it('F11-03 payment details and the encrypted QR need a signed-in member', async () => {
    const ok = await api('GET', '/api/payment-details', { token: ctx.m2.token });
    assert.ok(ok.status < 500, say(ok));
    assert.ok(!JSON.stringify(ok.body).includes('PAYMENT_QR_KEY'));
  });
});
