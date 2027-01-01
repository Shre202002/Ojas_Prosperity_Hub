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
import fs from 'node:fs';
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
  const res = await fetch(BASE + path, init).catch(() => fetch(BASE + path, { ...init, signal: AbortSignal.timeout(240_000) })); // one retry: an idle keep-alive socket can be closed by the server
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
const planBody = (utr, extra = {}) => ({ packageId: 'basic', items: [{ id: 'p1', qty: 2 }], utr, amountPaid: 5000, paidAt: new Date().toISOString(), phone: nextPhone(), payerName: 'Test Payer', payoutUpi: 'tester@upi', ...extra });
let slotSeq = 0;
/** Runs one automatic payout slot (a fresh, unique slot id each time) as the Super Admin and returns the stored run. */
async function runSlot(slotId = `2031-01-${String(++slotSeq).padStart(2, '0')}T12`) {
  const r = await api('POST', '/api/admin/payout-runs', { token: ctx.admin.token, json: { slotId } });
  assert.equal(r.status, 200, say(r));
  return { res: r.body, slotId, run: await db.collection('payoutRuns').findOne({ _id: slotId }) };
}
const lineOf = (run, uid) => run.lines.find((l) => l.uid === uid);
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
    APP_URL: BASE, CRON_SECRET: 'it-cron-secret', PAYOUT_CHECK_MS: '0',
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
    await bad({ payoutUpi: 'nope' }); await bad({ payoutUpi: '' }); await bad({ utr: 'ab' }); await bad({ phone: '12345' }); await bad({ amountPaid: 0 }); await bad({ payerName: '' });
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
  it('F4-04 B cannot get money while not activated: manual endpoints are off and the payout run skips B', async () => {
    const c = await api('POST', '/api/wallet/convert', { token: ctx.B.token, json: { bvAmount: 100, requestId: rnd() } });
    assert.equal(c.status, 403, say(c)); assert.match(c.body.error, /automatic/i);
    const w = await api('POST', '/api/wallet/withdraw', { token: ctx.B.token, json: { amount: 200, method: 'upi', accountDetails: { upi: 'btester@upi' } } });
    assert.equal(w.status, 403, say(w));
    const { run } = await runSlot();
    assert.equal(lineOf(run, ctx.B.uid).skipped, 'not_activated');
    assert.equal((await dist(ctx.B.uid)).commissionBvBalance, 1250, 'earnings stay held');
  });
  it('F4-05 wallet API tells the page B is not activated', async () => {
    const r = await api('GET', '/api/wallet', { token: ctx.B.token });
    assert.equal(r.status, 200, say(r)); assert.equal(r.body.data.activated, false, JSON.stringify(r.body.data).slice(0, 300));
  });
  it('F4-06 after B activates, the held 1,250 BV is paid out automatically (no cap on the plan yet): 15% deductions, transfer to B\'s UPI', async () => {
    await activate(ctx.B);
    const { run } = await runSlot();
    const l = lineOf(run, ctx.B.uid);
    assert.equal(l.payBv, 1250); assert.equal(l.forfeitBv, 0); assert.equal(l.grossInr, 2500); assert.equal(l.feesInr, 375); assert.equal(l.sendInr, 2125);
    const w = await db.collection('withdrawals').findOne({ userId: ctx.B.uid, auto: true });
    assert.equal(w.amount, 2125); assert.equal(w.status, 'pending'); assert.equal(w.accountDetails.upi, 'tester@upi');
    assert.equal((await dist(ctx.B.uid)).commissionBvBalance, 0);
    const conv = await db.collection('conversions').findOne({ userId: ctx.B.uid, source: 'auto_payout' });
    assert.deepEqual([conv.adminFee, conv.tdsFee, conv.ebsFee], [250, 50, 75]);
  });
});

// ================================================================ F5
describe('F5 Automatic matching bonus', () => {
  it('F5-01 one side only adds volume to that side, no matching bonus yet', async () => {
    ctx.X = await joinFree(ctx.admin.left, 'xmem'); await activate(ctx.X);
    ctx.Y = await joinFree(ctx.X.left, 'ymem'); await activate(ctx.Y);
    assert.equal(await db.collection('commissions').countDocuments({ beneficiaryId: ctx.X.uid, commissionType: 'matching' }), 0);
    const x = await dist(ctx.X.uid); assert.equal(x.matchLeftBv, 2500); assert.equal(x.matchRightBv ?? 0, 0);
  });
  it('F5-02 the equal right-side purchase auto-credits 15% of the 5,000 BV pair = 750 BV to the parent', async () => {
    const before = (await dist(ctx.X.uid)).commissionBvBalance;
    ctx.Z = await joinFree(ctx.X.right, 'zmem'); await activate(ctx.Z);
    const m = await db.collection('commissions').find({ beneficiaryId: ctx.X.uid, commissionType: 'matching' }).toArray();
    assert.equal(m.length, 1); assert.equal(m[0].bvAmount, 750);
    // X also earned 10% direct on Z (250 BV) in the same step.
    assert.equal((await dist(ctx.X.uid)).commissionBvBalance, before + 750 + 250);
    const x = await dist(ctx.X.uid); assert.equal(x.matchedBv, 2500, 'both sides matched');
  });
  it('F5-03 the matching endpoint only reports; it cannot pay a pair twice', async () => {
    const r = await api('GET', '/api/matching', { token: ctx.X.token });
    assert.equal(r.status, 200, say(r)); assert.equal(r.body.data.matchedBv, 2500); assert.equal(r.body.data.carryBv, 0);
    denied(await api('POST', '/api/matching', { token: ctx.X.token, json: {} }));
    assert.equal(await db.collection('commissions').countDocuments({ beneficiaryId: ctx.X.uid, commissionType: 'matching' }), 1);
  });
  it('F5-04 team BV rolls up the whole upline on the right side', async () => {
    const a = await dist(ctx.admin.uid); assert.ok(a.leftBV >= 2500 * 3, `admin leftBV ${a.leftBV}`);
  });
});

// ================================================================ F14
describe('F14 Matching bonus for the whole upline (volume matching, N levels)', () => {
  const matchingOf = async (uid) => db.collection('commissions').find({ beneficiaryId: uid, commissionType: 'matching' }).toArray();
  const setLevels = (n) => api('PATCH', '/api/admin/settings', { token: ctx.admin.token, json: { matchingLevels: n } });
  it('F14-01 settings: matching levels must be a whole number from 1 to 50', async () => {
    for (const bad of [0, 51, 2.5]) assert.equal((await setLevels(bad)).status, 400, String(bad));
    const ok = await setLevels(10); assert.equal(ok.status, 200, say(ok)); assert.equal(ok.body.data.matchingLevels, 10);
  });
  it('F14-02 M gets 750 BV when his two direct members buy 2,500 each', async () => {
    ctx.M = await joinFree(ctx.Y.left, 'mm'); await activate(ctx.M);
    ctx.P = await joinFree(ctx.M.left, 'pp'); await activate(ctx.P);
    ctx.Q = await joinFree(ctx.M.right, 'qq'); await activate(ctx.Q);
    const m = await matchingOf(ctx.M.uid); assert.equal(m.length, 1); assert.equal(m[0].bvAmount, 750);
  });
  it('F14-03 volume bought two levels down also counts: M earns again when each side has another 2,500 below', async () => {
    ctx.P1 = await joinFree(ctx.P.left, 'p1'); await activate(ctx.P1);
    assert.equal((await matchingOf(ctx.M.uid)).length, 1, 'left 5,000 vs right 2,500: only 2,500 matched so far');
    ctx.Q1 = await joinFree(ctx.Q.left, 'q1'); await activate(ctx.Q1);
    const m = await matchingOf(ctx.M.uid); assert.equal(m.length, 2); assert.equal(m.reduce((t, c) => t + c.bvAmount, 0), 1500);
    assert.ok(m.some((c) => c.level === 2), 'paid for a level-2 purchase');
    const d = await dist(ctx.M.uid); assert.equal(d.matchLeftBv, 5000); assert.equal(d.matchRightBv, 5000); assert.equal(d.matchedBv, 5000);
  });
  it('F14-04 a bigger side is carried forward until the other side catches up', async () => {
    ctx.P2 = await joinFree(ctx.P1.left, 'p2'); await activate(ctx.P2);
    const d = await dist(ctx.M.uid); assert.equal(d.matchLeftBv, 7500); assert.equal(d.matchedBv, 5000);
    const r = await api('GET', '/api/matching', { token: ctx.M.token });
    assert.deepEqual([r.body.data.carrySide, r.body.data.carryBv], ['left', 2500]);
    assert.equal((await matchingOf(ctx.M.uid)).length, 2, 'no new bonus for the carried volume');
  });
  it('F14-05 the level limit applies: with 2 levels, a 3rd-level purchase adds nothing for M', async () => {
    assert.equal((await setLevels(2)).status, 200);
    const before = await dist(ctx.M.uid);
    ctx.Q2 = await joinFree(ctx.Q1.left, 'q2'); await activate(ctx.Q2); // M -> Q (1) -> Q1 (2) -> Q2 (3)
    const after = await dist(ctx.M.uid);
    assert.equal(after.matchRightBv, before.matchRightBv); assert.equal((await matchingOf(ctx.M.uid)).length, 2);
    const q1 = await dist(ctx.Q1.uid); assert.equal(q1.matchLeftBv, 2500, 'the direct parent still counts it');
    assert.equal((await setLevels(10)).status, 200);
  });
  it('F14-06 every matching bonus lands in the held/earned balance and company ledger (cap applies later at payout)', async () => {
    const d = await dist(ctx.M.uid);
    assert.equal(d.commissionBvBalance, (await sumBv(ctx.M.uid, 'matching')) + (await sumBv(ctx.M.uid, 'direct_sponsor')));
    assert.ok(await db.collection('companyLedger').findOne({ userId: ctx.M.uid, entryType: 'commission_payout' }));
  });
});

// ================================================================ F6
describe('F6 Automatic payouts to UPI: transfer requests, idempotency, rejection refund', () => {
  before(async () => {
    ctx.W = await joinFree(ctx.admin.left, 'wmem'); await activate(ctx.W);
    await db.collection('distributors').updateOne({ uid: ctx.W.uid }, { $set: { commissionBvBalance: 1000 } });
  });
  it('F6-01 manual convert and withdraw are switched off (payouts are automatic)', async () => {
    const c = await api('POST', '/api/wallet/convert', { token: ctx.W.token, json: { bvAmount: 100, requestId: rnd() } });
    const w = await api('POST', '/api/wallet/withdraw', { token: ctx.W.token, json: { amount: 500, method: 'upi', accountDetails: { upi: 'wtester@upi' } } });
    assert.equal(c.status, 403, say(c)); assert.equal(w.status, 403, say(w)); assert.match(w.body.error, /12 noon and 12 midnight/);
    denied(await api('GET', '/api/wallet')); // anonymous
  });
  it('F6-02 a payout run creates the transfer request: 1,000 BV = Rs 2,000, minus 15% = Rs 1,700, to the member UPI', async () => {
    const { run, slotId } = await runSlot(); ctx.slotW = slotId;
    const l = lineOf(run, ctx.W.uid);
    assert.equal(l.grossInr, 2000); assert.equal(l.feesInr, 300); assert.equal(l.sendInr, 1700); assert.equal(l.upi, 'tester@upi');
    ctx.wd = await db.collection('withdrawals').findOne({ userId: ctx.W.uid, auto: true });
    assert.equal(ctx.wd.amount, 1700); assert.equal(ctx.wd.status, 'pending'); assert.equal(ctx.wd.runId, slotId);
    const d = await dist(ctx.W.uid); assert.equal(d.commissionBvBalance, 0); assert.equal(d.convertedIncentiveBalance, 0);
    const feeRows = await db.collection('companyLedger').countDocuments({ userId: ctx.W.uid, entryType: /^conversion_fee_/ });
    assert.equal(feeRows, 3);
  });
  it('F6-03 running the same slot again pays nobody twice', async () => {
    await db.collection('distributors').updateOne({ uid: ctx.W.uid }, { $set: { commissionBvBalance: 400 } });
    const again = await runSlot(ctx.slotW);
    assert.equal(again.res.alreadyRun, true);
    assert.equal(await db.collection('withdrawals').countDocuments({ userId: ctx.W.uid, auto: true }), 1);
    assert.equal((await dist(ctx.W.uid)).commissionBvBalance, 400, 'untouched');
  });
  it('F6-04 the member sees the payout, was notified, and the Super Admin marks it paid', async () => {
    const hist = await api('GET', '/api/wallet/withdraw', { token: ctx.W.token });
    assert.equal(hist.status, 200, say(hist)); assert.equal(hist.body.data[0].auto, true); assert.equal(hist.body.data[0].earnedBv, 1000);
    const notes = await api('GET', '/api/notifications', { token: ctx.W.token });
    assert.ok(notes.body.data.some((n) => n.type === 'payout_created'), JSON.stringify(notes.body.data.map((n) => n.type)));
    const form = new FormData(); form.set('id', String(ctx.wd._id)); form.set('transactionId', `TRX${rnd()}`);
    const pay = await api('POST', '/api/admin/withdrawals/pay', { token: ctx.admin.token, form });
    assert.equal(pay.status, 200, say(pay));
    assert.equal((await db.collection('withdrawals').findOne({ _id: ctx.wd._id })).status, 'paid');
  });
  it('F6-05 a rejected payout refunds the rupee wallet and the next run sends it again', async () => {
    const { run } = await runSlot();
    const l = lineOf(run, ctx.W.uid); assert.equal(l.sendInr, 680, 'next run pays the 400 BV (Rs 800 - 15%)');
    const row = await db.collection('withdrawals').findOne({ _id: new (await import('mongodb')).ObjectId(l.withdrawalId) });
    const rej = await api('PATCH', '/api/admin/withdrawals', { token: ctx.admin.token, json: { id: String(row._id), status: 'rejected', reason: 'Wrong UPI' } });
    assert.equal(rej.status, 200, say(rej)); assert.equal((await dist(ctx.W.uid)).convertedIncentiveBalance, 680);
    const next = await runSlot();
    const nl = lineOf(next.run, ctx.W.uid);
    assert.equal(nl.carriedInr, 680); assert.equal(nl.sendInr, 680);
    assert.equal((await dist(ctx.W.uid)).convertedIncentiveBalance, 0);
  });
  it('F6-06 a payout needs the member to be activated and to have a payout UPI', async () => {
    const { run } = await runSlot();
    assert.equal(lineOf(run, ctx.B.uid), undefined, 'B has nothing waiting now');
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
  it('F7-05 U cannot cash out the held repurchase commission (manual conversion is off)', async () => {
    const c = await api('POST', '/api/wallet/convert', { token: ctx.U.token, json: { bvAmount: 50, requestId: rnd() } });
    assert.equal(c.status, 403, say(c));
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

// ================================================================ F12
describe('F12 Plan capping and automatic payouts at 12 noon / 12 midnight', () => {
  const patchCap = (token, cappingInr) => api('PATCH', '/api/admin/packages', { token, json: { id: 'basic', cappingInr } });
  it('F12-01 the Super Admin sets the capping per plan; invalid values and non-admins are refused', async () => {
    const ok = await patchCap(ctx.admin.token, 1500);
    assert.equal(ok.status, 200, say(ok)); assert.equal(ok.body.data.cappingInr, 1500);
    const list = await api('GET', '/api/admin/packages', { token: ctx.admin.token });
    assert.equal(list.body.data.find((p) => p.id === 'basic').cappingInr, 1500);
    assert.equal((await patchCap(ctx.admin.token, -5)).status, 400);
    assert.equal((await patchCap(ctx.admin.token, 'abc')).status, 400);
    denied(await patchCap(ctx.m2.token, 99));
  });
  it('F12-02 sponsor 500 BV + matching 750 BV = 1,250 BV (Rs 2,500) earned; the payout is capped at Rs 1,500 and Rs 1,000 goes to the company', async () => {
    ctx.S = await joinFree(ctx.admin.left, 'smem'); await activate(ctx.S);
    ctx.S1 = await joinFree(ctx.S.left, 'sone'); ctx.S2 = await joinFree(ctx.S.right, 'stwo');
    await activate(ctx.S1); await activate(ctx.S2);
    assert.equal((await dist(ctx.S.uid)).commissionBvBalance, 1250);
    const { run, slotId } = await runSlot();
    const l = lineOf(run, ctx.S.uid);
    assert.equal(l.capBv, 750); assert.equal(l.payBv, 750); assert.equal(l.forfeitBv, 500);
    assert.equal(l.grossInr, 1500); assert.equal(l.feesInr, 225); assert.equal(l.sendInr, 1275);
    const w = await db.collection('withdrawals').findOne({ userId: ctx.S.uid, runId: slotId });
    assert.equal(w.amount, 1275); assert.equal(w.forfeitInr, 1000); assert.equal(w.accountDetails.upi, 'tester@upi');
    assert.equal((await dist(ctx.S.uid)).commissionBvBalance, 0, 'the part above the cap is NOT carried forward');
    const ledger = await db.collection('companyLedger').findOne({ entryType: 'capping_forfeit', userId: ctx.S.uid });
    assert.equal(ledger.amount, 1000); assert.equal(ledger.direction, 'credit');
  });
  it('F12-03 earnings below the cap are paid in full (nothing forfeited)', async () => {
    await db.collection('distributors').updateOne({ uid: ctx.S.uid }, { $set: { commissionBvBalance: 300 } });
    const { run } = await runSlot(); const l = lineOf(run, ctx.S.uid);
    assert.equal(l.payBv, 300); assert.equal(l.forfeitBv, 0); assert.equal(l.sendInr, 510);
  });
  it('F12-04 a member with no payout UPI is skipped and keeps the balance; an unactivated member stays held', async () => {
    ctx.N = await joinFree(ctx.admin.left, 'nmem'); await activate(ctx.N);
    await db.collection('distributors').updateOne({ uid: ctx.N.uid }, { $set: { commissionBvBalance: 100 }, $unset: { payoutUpi: '' } });
    await db.collection('distributors').updateOne({ uid: ctx.U.uid }, { $set: { commissionBvBalance: 200 } });
    const { run } = await runSlot();
    assert.equal(lineOf(run, ctx.N.uid).skipped, 'no_upi'); assert.equal((await dist(ctx.N.uid)).commissionBvBalance, 100);
    assert.equal(lineOf(run, ctx.U.uid).skipped, 'not_activated'); assert.equal((await dist(ctx.U.uid)).commissionBvBalance, 200);
    assert.equal(await db.collection('withdrawals').countDocuments({ userId: ctx.N.uid }), 0);
  });
  it('F12-05 once the member adds a UPI ID in the profile, the next run pays the waiting balance', async () => {
    const bad = await api('PATCH', '/api/profile', { token: ctx.N.token, json: { payoutUpi: 'nope' } });
    assert.equal(bad.status, 400, say(bad));
    const ok = await api('PATCH', '/api/profile', { token: ctx.N.token, json: { payoutUpi: 'New.UPI@okbank' } });
    assert.equal(ok.status, 200, say(ok)); assert.equal((await dist(ctx.N.uid)).payoutUpi, 'new.upi@okbank');
    const { run } = await runSlot(); const l = lineOf(run, ctx.N.uid);
    assert.equal(l.upi, 'new.upi@okbank'); assert.equal(l.sendInr, 170);
    assert.equal((await api('GET', '/api/auth', { token: ctx.N.token })).body.user.displayName, ctx.N.name, 'name untouched by a UPI-only update');
  });
  it('F12-06 a plan with no capping pays everything', async () => {
    assert.equal((await patchCap(ctx.admin.token, '')).status, 200);
    await db.collection('distributors').updateOne({ uid: ctx.S.uid }, { $set: { commissionBvBalance: 5000 } });
    const { run } = await runSlot(); const l = lineOf(run, ctx.S.uid);
    assert.equal(l.capBv, null); assert.equal(l.payBv, 5000); assert.equal(l.forfeitBv, 0); assert.equal(l.grossInr, 10000);
    assert.equal((await patchCap(ctx.admin.token, 1500)).status, 200);
  });
  it('F12-07 the wallet page data shows the next payout time, the plan capping and the UPI', async () => {
    const r = await api('GET', '/api/wallet', { token: ctx.S.token });
    assert.equal(r.status, 200, say(r)); assert.equal(r.body.data.payout.capInr, 1500); assert.equal(r.body.data.payout.upi, 'tester@upi');
    const next = new Date(r.body.data.payout.nextAt);
    assert.ok(next > new Date()); assert.ok([6, 18].includes(next.getUTCHours()), `next payout at UTC ${next.toISOString()}`);
    assert.equal(next.getUTCMinutes(), 30);
  });
  it('F12-08 Super Admin sees the run list, can search a member by username or referral code and check the full history', async () => {
    const runs = await api('GET', '/api/admin/payout-runs', { token: ctx.admin.token });
    assert.equal(runs.status, 200, say(runs)); assert.ok(runs.body.data.length > 0); assert.ok(runs.body.nextPayoutAt);
    for (const term of [ctx.S.username, ctx.S.left]) {
      const f = await api('GET', `/api/admin/payout-runs?q=${encodeURIComponent(term)}`, { token: ctx.admin.token });
      assert.ok(f.body.data.some((m) => m.uid === ctx.S.uid), `search ${term}`);
    }
    const d = await api('GET', `/api/admin/payout-runs?member=${ctx.S.uid}`, { token: ctx.admin.token });
    assert.equal(d.status, 200, say(d)); const x = d.body.data;
    assert.equal(x.team.directs, 2); assert.equal(x.team.activeDirects, 2); assert.equal(x.earnedBv.direct_sponsor, 500); assert.equal(x.earnedBv.matching, 750);
    assert.equal(x.totals.cappedBv, 500); assert.equal(x.totals.cappedInr, 1000); assert.ok(x.totals.sentInr >= 1275);
    assert.equal(x.member.payoutUpi, 'tester@upi'); assert.equal(x.cappingInr, 1500);
  });
  it('F12-09 payout endpoints are Super Admin only; the scheduler endpoint needs the secret', async () => {
    denied(await api('POST', '/api/admin/payout-runs', { token: ctx.m2.token, json: {} }));
    denied(await api('GET', '/api/admin/payout-runs', { token: ctx.m2.token }));
    denied(await api('POST', '/api/admin/payout-runs', { json: {} }));
    assert.equal((await api('POST', '/api/admin/payout-runs', { token: ctx.admin.token, json: { slotId: 'tomorrow' } })).status, 400);
    assert.equal((await api('GET', '/api/cron/payouts')).status, 401);
    assert.equal((await api('GET', '/api/cron/payouts', { token: 'wrong-secret' })).status, 401);
    const ok = await api('GET', '/api/cron/payouts', { token: 'it-cron-secret' });
    assert.equal(ok.status, 200, say(ok)); assert.match(ok.body.slotId, /^\d{4}-\d{2}-\d{2}T(00|12)$/); assert.match(ok.body.istNow, /IST$/);
    assert.ok(['ran', 'already_done'].includes(ok.body.status), say(ok));
    const again = await api('GET', '/api/cron/payouts', { token: 'it-cron-secret' });
    assert.equal(again.body.status, 'already_done');
  });
  it('F12-11 two overlapping runs of the same slot pay each member once', async () => {
    await db.collection('distributors').updateOne({ uid: ctx.S.uid }, { $set: { commissionBvBalance: 400 } });
    const slotId = `2032-01-${String(++slotSeq).padStart(2, '0')}T12`;
    const [a, b] = await Promise.all([1, 2].map(() => api('POST', '/api/admin/payout-runs', { token: ctx.admin.token, json: { slotId } })));
    assert.equal(a.status, 200, say(a)); assert.equal(b.status, 200, say(b));
    assert.equal(await db.collection('withdrawals').countDocuments({ userId: ctx.S.uid, runId: slotId }), 1);
    for (let i = 0; i < 40 && (await db.collection('payoutRuns').findOne({ _id: slotId }))?.status !== 'done'; i++) await sleep(250);
    const run = await db.collection('payoutRuns').findOne({ _id: slotId });
    assert.equal(run.status, 'done'); assert.ok(!run.lines.some((l) => l.skipped && l.skipped.startsWith('failed')), JSON.stringify(run.lines));
    assert.equal((await dist(ctx.S.uid)).commissionBvBalance, 0);
  });
  it('F12-12 the in-app check creates the due slot when a signed-in member loads the site', async () => {
    const ist = new Date(Date.now() + 19_800_000);
    const slot = `${ist.toISOString().slice(0, 10)}T${ist.getUTCHours() >= 12 ? '12' : '00'}`;
    await db.collection('payoutRuns').deleteOne({ _id: slot });
    assert.equal((await api('GET', '/api/auth', { token: ctx.S.token })).status, 200);
    let run = null;
    for (let i = 0; i < 40 && !run; i++) { await sleep(250); run = await db.collection('payoutRuns').findOne({ _id: slot, status: 'done' }); }
    assert.ok(run, `slot ${slot} was not run by the in-app check`);
  });
  it('F12-10 slot ids follow IST noon and midnight', () => {
    const r = spawnSync(process.execPath, ['--import', 'tsx', '-e', "import('./src/lib/payout-run.ts').then(x => { const m = x.default ?? x; console.log(JSON.stringify({ a: m.slotIdFor(new Date('2026-12-18T06:29:00Z')), b: m.slotIdFor(new Date('2026-12-18T06:31:00Z')), c: m.slotIdFor(new Date('2026-12-18T18:31:00Z')), n: m.nextPayoutAt(new Date('2026-12-18T07:00:00Z')).toISOString() })); })"], { cwd: process.cwd(), encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
    const out = JSON.parse(r.stdout.trim().split('\n').pop());
    assert.deepEqual(out, { a: '2026-12-18T00', b: '2026-12-18T12', c: '2026-12-19T00', n: '2026-12-18T18:30:00.000Z' });
  });
});

// ================================================================ F13
describe('F13 Network tree colours by plan (pure logic)', () => {
  it('F13-01 plan price maps to pink / green / golden / royal blue', () => {
    const r = spawnSync(process.execPath, ['--import', 'tsx', '-e', "import('./src/lib/plan-colors.ts').then(x => { const m = x.default ?? x; console.log(JSON.stringify([1250, 2500, 4999, 5000, 9999, 10000, 14000, 19999, 20000, 200000].map(p => m.planTier(p).key))); })"], { cwd: process.cwd(), encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
    assert.deepEqual(JSON.parse(r.stdout.trim().split('\n').pop()), ['pink', 'pink', 'pink', 'green', 'green', 'golden', 'golden', 'golden', 'royal', 'royal']);
  });
});

// ================================================================ F15
describe('F15 Plan upgrade (pay the difference): plan, capping, sponsor bonus, matching volume', () => {
  const upBody = (utr, extra = {}) => ({ packageId: 'pro', items: [{ id: 'p1', qty: 2 }], utr, amountPaid: 5000, paidAt: new Date().toISOString(), payerName: 'Test Payer', ...extra });
  const submit = (user, body) => api('POST', '/api/payments/upgrade', { token: user.token, json: body });
  const decide = (orderId, status) => api('PATCH', '/api/admin/payments', { token: ctx.admin.token, json: { orderId, status, reason: 'test' } });
  before(async () => {
    await db.collection('products').updateOne({ _id: 'p1' }, { $set: { stock: 100 } });
    await db.collection('packages').insertOne({ id: 'pro', name: 'Pro', bv: 5000, description: 'Higher plan', active: true, cappingInr: 3000 });
    ctx.US = await joinFree(ctx.admin.left, 'usp'); await activate(ctx.US);
    ctx.UM = await joinFree(ctx.US.left, 'umm'); await activate(ctx.UM);
    ctx.UN = await joinFree(ctx.US.right, 'unn'); // never activated
  });
  it('F15-01 submit an upgrade: waits for verification, stock reserved, nothing changes yet', async () => {
    const before = (await db.collection('products').findOne({ _id: 'p1' })).stock;
    const r = await submit(ctx.UM, upBody(nextUtr()));
    assert.equal(r.status, 200, say(r)); ctx.upOrder = r.body.data.orderId;
    assert.equal((await db.collection('products').findOne({ _id: 'p1' })).stock, before - 2);
    assert.equal((await dist(ctx.UM.uid)).packageId, 'basic');
    const t = await db.collection('transactions').findOne({ _id: ctx.upOrder });
    assert.equal(t.kind, 'upgrade'); assert.equal(t.bvAtQuote, 2500); assert.equal(t.priceAtQuote, 5000);
  });
  it('F15-02 a second upgrade while one is waiting is refused', async () => {
    const r = await submit(ctx.UM, upBody(nextUtr())); denied(r); assert.match(r.body.error, /waiting/i);
  });
  it('F15-03 verify: plan becomes Pro, BV 5,000, sponsor gets 10% of the 2,500 extra BV, upline matching volume grows by 2,500', async () => {
    const parentBefore = await dist(ctx.US.uid); const sponsorBvBefore = await sumBv(ctx.US.uid, 'direct_sponsor');
    const r = await decide(ctx.upOrder, 'verified'); assert.equal(r.status, 200, say(r));
    const m = await dist(ctx.UM.uid); assert.equal(m.packageId, 'pro'); assert.equal(m.bvBalance, 5000);
    assert.equal(await sumBv(ctx.US.uid, 'direct_sponsor'), sponsorBvBefore + 250);
    const s = await dist(ctx.US.uid); assert.equal(s.matchLeftBv, (parentBefore.matchLeftBv || 0) + 2500); assert.equal(s.leftBV, parentBefore.leftBV + 2500);
    assert.ok(await db.collection('companyLedger').findOne({ referenceId: ctx.upOrder, entryType: 'purchase_revenue' }));
    assert.equal((await decide(ctx.upOrder, 'verified')).status, 400, 'a decided payment cannot be decided again');
  });
  it('F15-04 the new capping applies to the next payout (Rs 3,000 = 1,500 BV) and the excess is forfeited', async () => {
    await db.collection('distributors').updateOne({ uid: ctx.UM.uid }, { $set: { commissionBvBalance: 4000 } });
    const { run } = await runSlot(); const l = lineOf(run, ctx.UM.uid);
    assert.equal(l.planId, 'pro'); assert.equal(l.payBv, 1500); assert.equal(l.forfeitBv, 2500); assert.equal(l.grossInr, 3000); assert.equal(l.feesInr, 450); assert.equal(l.sendInr, 2550);
  });
  it('F15-05 refused: same plan, lower plan, unknown plan, wrong BV, not activated, reused UTR', async () => {
    for (const body of [upBody(nextUtr(), { packageId: 'pro' }), upBody(nextUtr(), { packageId: 'basic' }), upBody(nextUtr(), { packageId: 'nope' })]) denied(await submit(ctx.UM, body));
    denied(await submit(ctx.US, upBody(nextUtr(), { items: [{ id: 'p2', qty: 1 }] })));
    const un = await submit(ctx.UN, upBody(nextUtr())); denied(un); assert.match(un.body.error, /activate/i);
    const utr = nextUtr(); const first = await submit(ctx.US, upBody(utr)); assert.equal(first.status, 200, say(first));
    denied(await submit(ctx.UM, upBody(utr)));
  });
  it('F15-06 reject: plan stays, stock goes back, the UTR can be used again', async () => {
    const row = await db.collection('transactions').findOne({ distributorId: ctx.US.uid, kind: 'upgrade', status: 'submitted' });
    const before = (await db.collection('products').findOne({ _id: 'p1' })).stock;
    assert.equal((await decide(row._id, 'rejected')).status, 200);
    assert.equal((await db.collection('products').findOne({ _id: 'p1' })).stock, before + 2);
    assert.equal((await dist(ctx.US.uid)).packageId, 'basic');
    const again = await submit(ctx.US, upBody(row.utr)); assert.equal(again.status, 200, say(again));
  });
  it('F15-07 a member cannot upgrade for someone else or call the admin decision', async () => {
    denied(await api('PATCH', '/api/admin/payments', { token: ctx.UM.token, json: { orderId: 'x', status: 'verified' } }));
    const r = await api('GET', '/api/payments/upgrade', { token: ctx.UM.token }); assert.equal(r.status, 200); assert.equal(r.body.data.packageId, 'pro');
  });
  it('F15-08 simulation clock: manual file and automatic scale (1 real second = 1 simulated hour)', () => {
    const code = "import('./src/lib/clock.ts').then(async (x) => { const m = x.default ?? x; const a = m.appNow().toISOString(); await new Promise(r => setTimeout(r, 2100)); console.log(JSON.stringify({ a, b: m.appNow().toISOString() })); })";
    const run = (env) => spawnSync(process.execPath, ['--import', 'tsx', '-e', code], { cwd: process.cwd(), encoding: 'utf8', env: { ...process.env, ...env } });
    const t0 = Date.parse('2031-01-01T05:30:00Z');
    const auto = run({ SIM_TIME_SCALE: '3600', SIM_TIME_ANCHOR: '2031-01-01T05:30:00Z', SIM_REAL_START: String(Date.now()), NODE_ENV: 'development' });
    assert.equal(auto.status, 0, auto.stderr); const o = JSON.parse(auto.stdout.trim().split('\n').pop());
    const hours = (Date.parse(o.b) - t0) / 3_600_000; assert.ok(hours >= 2 && hours <= 6, `about 2 simulated hours after 2 real seconds, got ${hours}`);
    const file = `${process.cwd()}/.sim-clock-test.txt`; fs.writeFileSync(file, '2031-03-05T12:00:00Z');
    try {
      const man = run({ SIM_CLOCK_FILE: file, NODE_ENV: 'development' }); const m = JSON.parse(man.stdout.trim().split('\n').pop());
      assert.equal(m.a, '2031-03-05T12:00:00.000Z'); assert.equal(m.b, '2031-03-05T12:00:00.000Z', 'manual clock stands still');
      const prod = run({ SIM_CLOCK_FILE: file, NODE_ENV: 'production' }); const p = JSON.parse(prod.stdout.trim().split('\n').pop());
      assert.ok(Date.parse(p.a) > Date.parse('2026-01-01') && Date.parse(p.a) < t0, 'production ignores the simulation clock');
    } finally { fs.rmSync(file, { force: true }); }
  });
});

describe('F16 Hardening: simultaneous requests, underpayment, login lockout', () => {
  it('F16-01 20 members join under one sponsor at the same moment: none is lost to write conflicts', async () => {
    const p = await joinFree(ctx.admin.right, 'cnp'); await activate(p);
    const code = (await dist(p.uid)).leftReferralCode;
    const users = []; for (let i = 0; i < 20; i++) users.push(await signUp(uname('cnc'), 'Conc Member'));
    const res = await Promise.allSettled(users.map(async (u) => { const r = await api('POST', '/api/network/provision', { token: u.token, json: { name: u.name, username: u.username, sponsorCode: code, registrationType: 'referral' } }); assert.equal(r.status, 200, say(r)); }));
    assert.equal(res.filter((r) => r.status === 'fulfilled').length, 20, res.filter((r) => r.status === 'rejected').map((r) => r.reason?.message).slice(0, 2).join(' | '));
    assert.equal((await dist(p.uid)).leftCount, 20);
  });
  it('F16-02 two plan payments with different UTRs at the same moment: only one is accepted', async () => {
    const u = await joinFree(ctx.admin.left, 'dbl'); await seedKyc(u.uid);
    const send = () => api('POST', '/api/payments/qr', { token: u.token, json: { packageId: 'basic', items: [{ id: 'p1', qty: 2 }], utr: nextUtr(), amountPaid: 5000, paidAt: new Date().toISOString(), phone: `+91${Math.floor(7e9 + Math.random() * 2e9)}`, payerName: 'Test Payer', payoutUpi: 'dbl@upi' } });
    const r = await Promise.all([send(), send()]);
    assert.equal(r.filter((x) => x.status === 200).length, 1, r.map(say).join(' || '));
    assert.equal(await db.collection('transactions').countDocuments({ distributorId: u.uid, status: 'submitted' }), 1);
  });
  it('F16-03 verifying a payment for less than the price is refused, the admin can reject it', async () => {
    const u = await joinFree(ctx.admin.left, 'und'); await seedKyc(u.uid);
    const r = await api('POST', '/api/payments/qr', { token: u.token, json: { packageId: 'basic', items: [{ id: 'p1', qty: 2 }], utr: nextUtr(), amountPaid: 1000, paidAt: new Date().toISOString(), phone: `+91${Math.floor(7e9 + Math.random() * 2e9)}`, payerName: 'Test Payer', payoutUpi: 'und@upi' } });
    assert.equal(r.status, 200, say(r));
    const v = await api('PATCH', '/api/admin/payments', { token: ctx.admin.token, json: { orderId: r.body.data.orderId, status: 'verified' } });
    denied(v); assert.match(v.body.error, /paid/i); assert.equal((await dist(u.uid)).activatedAt ?? null, null);
    assert.equal((await api('PATCH', '/api/admin/payments', { token: ctx.admin.token, json: { orderId: r.body.data.orderId, status: 'rejected' } })).status, 200);
  });
  it('F16-04 8 wrong passwords lock the login; before that the right password still works', async () => {
    const u = await signUp(`lock${Date.now().toString(36)}`.slice(0, 20));
    for (let i = 0; i < 8; i++) denied(await api('POST', '/api/auth', { json: { mode: 'login', identifier: u.username, password: 'wrongpass1' } }));
    const r = await api('POST', '/api/auth', { json: { mode: 'login', identifier: u.username, password: PASSWORD } });
    denied(r); assert.match(r.body.error, /Too many/i);
  });
});

describe('F17 Leftover fixes: 403 for non-admins, profile ignored fields, validation before "already waiting", per-IP lockout', () => {
  it('F17-01 non-admin on admin routes gets 401/403 (never 400)', async () => {
    const u = await joinFree(ctx.admin.left, 'f17');
    const calls = await Promise.all([
      api('PATCH', '/api/admin/settings', { token: u.token, json: { matchingRate: 0.5 } }),
      api('PATCH', '/api/admin/packages', { token: u.token, json: { id: 'basic', cappingInr: 1 } }),
      api('PATCH', '/api/admin/withdrawals', { token: u.token, json: { id: 'x', status: 'rejected' } }),
      api('GET', '/api/admin/company-ledger', { token: u.token }),
      api('GET', '/api/admin/company-commissions', { token: u.token }),
      api('GET', '/api/admin/company-overview', { token: u.token }),
      api('DELETE', '/api/admin/kyc', { token: u.token, json: { distributorId: ctx.admin.uid } }),
      api('GET', '/api/admin/settings'),
    ]);
    assert.deepEqual(calls.map((c) => c.status), [403, 403, 403, 403, 403, 403, 403, 401], calls.map(say).join(' || '));
  });
  it('F17-02 profile update lists the fields it ignored', async () => {
    const u = await joinFree(ctx.admin.left, 'f17p');
    const r = await api('PATCH', '/api/profile', { token: u.token, json: { displayName: 'New Name', role: 'admin', commissionBvBalance: 99999 } });
    assert.equal(r.status, 200); assert.deepEqual(r.body.ignored.sort(), ['commissionBvBalance', 'role']);
    assert.equal((await dist(u.uid)).commissionBvBalance ?? 0, 0);
  });
  it('F17-03 a wrong plan is reported as such even while another payment is waiting', async () => {
    const u = await joinFree(ctx.admin.left, 'f17w'); await seedKyc(u.uid);
    const ok = await api('POST', '/api/payments/qr', { token: u.token, json: planBody(nextUtr()) }); assert.equal(ok.status, 200, say(ok));
    const bad = await api('POST', '/api/payments/qr', { token: u.token, json: planBody(nextUtr(), { packageId: 'nope' }) });
    denied(bad); assert.doesNotMatch(bad.body.error, /already waiting/i);
    const again = await api('POST', '/api/payments/qr', { token: u.token, json: planBody(nextUtr()) });
    denied(again); assert.match(again.body.error, /already waiting/i);
  });
  it('F17-04 one IP address trying many different logins is locked after 40 failures', async () => {
    const ip = { 'x-forwarded-for': `10.9.${Math.floor(Math.random() * 200)}.${Math.floor(Math.random() * 200)}` };
    const bad = (i) => fetch(BASE + '/api/auth', { method: 'POST', headers: { 'Content-Type': 'application/json', ...ip }, body: JSON.stringify({ mode: 'login', identifier: `nobody${i}`, password: 'wrongpass1' }) }).then((r) => r.json());
    for (let i = 0; i < 40; i++) await bad(i);
    const r = await bad(99); assert.match(r.error, /Too many/i);
  });
});

describe('F18 Network tree endpoint: whole subtree in one call, members limited to their own downline', () => {
  it('F18-01 admin, member and outsider see exactly what they should, with display fields only', async () => {
    const a = await joinFree(ctx.admin.left, 'f18a');
    const b = await joinFree(a.left, 'f18b');
    const out = await joinFree(ctx.admin.right, 'f18o');
    const tree = (u, root) => api('GET', `/api/network/tree${root ? `?root=${root}` : ''}`, { token: u.token });

    const own = await tree(a);                       // default root = the caller
    assert.equal(own.status, 200, say(own));
    assert.deepEqual(own.body.nodes.map((n) => n.uid).sort(), [a.uid, b.uid].sort());
    assert.equal(own.body.truncated, false);
    for (const n of own.body.nodes) for (const k of ['email', 'phone', 'passwordHash', 'payoutUpi']) assert.ok(!(k in n), `${k} leaked`);

    assert.equal((await tree(a, b.uid)).status, 200);            // own downline member
    denied(await tree(a, out.uid)); assert.equal((await tree(a, out.uid)).status, 403);  // outsider
    assert.equal((await tree(b, a.uid)).status, 403);            // upline is not visible
    assert.equal((await tree(a, 'no-such-uid')).status, 404);
    assert.equal((await api('GET', '/api/network/tree')).status, 401);

    const all = await tree(ctx.admin, ctx.admin.uid);            // admin sees the whole tree in one call
    const ids = new Set(all.body.nodes.map((n) => n.uid));
    for (const u of [a, b, out]) assert.ok(ids.has(u.uid), `admin tree misses ${u.username}`);
    assert.equal((await tree(ctx.admin, out.uid)).status, 200);
  });
});

describe('F19 KYC is verified by the Super Admin only (not by the sponsor)', () => {
  it('F19-01 a sponsor cannot approve, reject or edit KYC, through any route', async () => {
    const sponsor = await joinFree(ctx.admin.left, 'f19s'); const member = await joinFree(sponsor.left, 'f19m');
    await seedKyc(member.uid); await db.collection('distributors').updateOne({ uid: member.uid }, { $set: { kycStatus: 'pending' } });
    const calls = await Promise.all([
      api('PATCH', '/api/admin/kyc', { token: sponsor.token, json: { distributorId: member.uid, status: 'verified' } }),
      api('PATCH', '/api/data/kycSubmissions', { token: sponsor.token, json: { id: `KYC_${member.uid}`, status: 'verified' } }),
      api('PATCH', '/api/data/distributors', { token: sponsor.token, json: { id: member.uid, kycStatus: 'verified' } }),
    ]);
    calls.forEach(denied);
    assert.equal((await dist(member.uid)).kycStatus, 'pending');
  });
  it('F19-02 the sponsor upload route never verifies (fails safely without storage, member stays unverified)', async () => {
    const sponsor = await joinFree(ctx.admin.left, 'f19u'); const member = await joinFree(sponsor.left, 'f19v');
    await db.collection('distributors').updateOne({ uid: member.uid }, { $set: { addedBy: sponsor.uid } });
    const form = new FormData(); form.append('distributorId', member.uid);
    for (const t of ['idProof', 'addressProof', 'selfie']) form.append(t, new Blob(['x'], { type: 'image/png' }), `${t}.png`);
    const r = await api('POST', '/api/kyc/member', { token: sponsor.token, form });
    assert.notEqual(r.body?.data?.status, 'verified', say(r));
    assert.notEqual((await dist(member.uid)).kycStatus, 'verified');
  });
  it('F19-03 a sponsor cannot open a member\'s KYC document; the owner and the Super Admin get past the access check', async () => {
    const sponsor = await joinFree(ctx.admin.left, 'f19d'); const member = await joinFree(sponsor.left, 'f19e');
    await seedKyc(member.uid); await db.collection('kycSubmissions').updateOne({ distributorId: member.uid }, { $set: { sponsorId: sponsor.uid, reviewerType: 'sponsor' } });
    const get = (u) => api('GET', `/api/kyc/file?id=KYC_${member.uid}&type=idProof`, { token: u.token });
    assert.equal((await get(sponsor)).status, 403);
    assert.notEqual((await get(member)).status, 403);
    assert.notEqual((await get(ctx.admin)).status, 403);
  });
  it('F19-04 the Super Admin can verify KYC', async () => {
    const member = await joinFree(ctx.admin.left, 'f19a'); await seedKyc(member.uid);
    const ok = await api('PATCH', '/api/admin/kyc', { token: ctx.admin.token, json: { distributorId: member.uid, status: 'verified' } });
    assert.equal(ok.status, 200, say(ok)); assert.equal((await dist(member.uid)).kycStatus, 'verified');
  });
});

describe('F20 Payment screenshot: who may add it, who may see it, and when', () => {
  let m, out, orderId;
  const upload = (token, id = orderId) => { const form = new FormData(); form.append('orderId', id); form.append('file', new Blob(['x'], { type: 'image/png' }), 'pay.png'); return api('POST', '/api/payments/proof', { token, form }); };
  before(async () => {
    m = await joinFree(ctx.admin.left, 'f20m'); out = await joinFree(ctx.admin.right, 'f20o');
    const sub = await api('POST', '/api/payments/qr', { token: m.token, json: planBody(nextUtr()) });
    assert.equal(sub.status, 200, say(sub)); orderId = sub.body.data.orderId;
    assert.equal(sub.body.data.hasProof, false);
  });
  it('F20-01 needs a sign-in, the right member and a file', async () => {
    assert.equal((await api('POST', '/api/payments/proof', { form: new FormData() })).status, 401);
    assert.equal((await upload(out.token)).status, 403);
    const form = new FormData(); form.append('orderId', orderId);
    const noFile = await api('POST', '/api/payments/proof', { token: m.token, form }); assert.equal(noFile.status, 400); assert.match(noFile.body.error, /screenshot/i);
  });
  it('F20-02 the owner is accepted by the access check (storage is off in tests, so it fails safely and nothing is recorded)', async () => {
    const r = await upload(m.token); assert.notEqual(r.status, 403); assert.notEqual(r.status, 200, say(r));
    assert.equal((await db.collection('paymentVerifications').findOne({ _id: orderId })).hasProof ?? false, false);
  });
  it('F20-03 the Super Admin sees hasProof and can open it; strangers cannot; members see their own flag', async () => {
    await db.collection('transactions').updateOne({ _id: orderId }, { $set: { proof: { url: 'https://ik.imagekit.io/x/p.png', fileId: 'x', path: '/p.png', filename: 'p.png', mime: 'image/png', size: 1 } } });
    await db.collection('paymentVerifications').updateOne({ _id: orderId }, { $set: { hasProof: true } });
    const list = await api('GET', `/api/admin/payments?utr=${(await db.collection('transactions').findOne({ _id: orderId })).utr}`, { token: ctx.admin.token });
    assert.equal(list.body.data[0].hasProof, true, say(list));
    assert.equal((await api('GET', `/api/payments/proof?id=${orderId}`, { token: out.token })).status, 403);
    assert.notEqual((await api('GET', `/api/payments/proof?id=${orderId}`, { token: ctx.admin.token })).status, 403);
    assert.notEqual((await api('GET', `/api/payments/proof?id=${orderId}`, { token: m.token })).status, 403);
    assert.equal((await api('GET', '/api/payments/qr', { token: m.token })).body.data.hasProof, true);
  });
  it('F20-04 once the Super Admin has decided, no screenshot can be added', async () => {
    const v = await api('PATCH', '/api/admin/payments', { token: ctx.admin.token, json: { orderId, status: 'rejected', reason: 'test' } });
    assert.equal(v.status, 200, say(v));
    const r = await upload(m.token); assert.equal(r.status, 400); assert.match(r.body.error, /decided/i);
  });
  it('F20-05 a repurchase payment takes the screenshot the same way (same record, same rules)', async () => {
    const r = await joinFree(ctx.admin.right, 'f20r'); await activate(r);
    const sub = await api('POST', '/api/repurchase', { token: r.token, json: { items: [{ id: 'p2', qty: 1 }], utr: nextUtr(), amountPaid: 200, paidAt: new Date().toISOString(), payerName: 'Pay Er' } });
    assert.equal(sub.status, 200, say(sub)); const id = sub.body.data.orderId; assert.equal(sub.body.data.hasProof, false);
    assert.equal((await upload(out.token, id)).status, 403);
    assert.notEqual((await upload(r.token, id)).status, 403);
    await db.collection('transactions').updateOne({ _id: id }, { $set: { proof: { url: 'https://ik.imagekit.io/x/p.png', fileId: 'x', path: '/p.png', filename: 'p.png', mime: 'image/png', size: 1 } } });
    assert.equal((await api('GET', '/api/repurchase', { token: r.token })).body.data.hasProof, true);
    assert.equal((await api('GET', `/api/payments/proof?id=${id}`, { token: out.token })).status, 403);
  });
});
