// Starts the app for the simulation: local port 9006, isolated database "ojas_simulation", simulation clock file.
// Usage:  node tests/sim/server.mjs            (keeps running; stop it with Ctrl+C or by killing the process)
// It warms every route up first (so later timings are not distorted by first-request compiling), then re-seeds a clean database.
import fs from 'node:fs';
import { spawn, spawnSync } from 'node:child_process';
import { MongoClient } from 'mongodb';
import { ROOT, SIM_DIR, PORT, BASE, DB_NAME, ADMIN_EMAIL, CRON_SECRET, CLOCK_FILE, RATE, sleep, api, db, closeDb, register, join, activate, submitUpgrade, submitRepurchase, decide, adminToken, cron, clockSet, istDate, seedKyc } from './kit.mjs';

async function seed() {
  const mongo = new MongoClient(process.env.MONGODB_URI); await mongo.connect();
  const d = mongo.db(DB_NAME); if (d.databaseName !== 'ojas_simulation') throw new Error('wrong database');
  await d.dropDatabase();
  await d.collection('bv_rate').insertOne({ rate: RATE, currency: 'INR', isActive: true, effectiveFrom: new Date() });
  await d.collection('settings').insertOne({ _id: 'platform', bvRate: RATE, withdrawalLimit12h: 2500, minWithdrawal: 100, matchingRate: 0.15, matchingLevels: 10 });
  await d.collection('packages').insertMany([
    { id: 'starter', name: 'Starter', bv: 1250, description: 'Rs 2,500 plan', active: true, cappingInr: 1500 },
    { id: 'growth', name: 'Growth DS', bv: 2500, description: 'Rs 5,000 plan', active: true, cappingInr: 2500 },
    { id: 'middle', name: 'Middle', bv: 5000, description: 'Rs 10,000 plan', active: true, cappingInr: 5000 },
    { id: 'business', name: 'Business Growth', bv: 10000, description: 'Rs 20,000 plan', active: true, cappingInr: 10000 },
  ]);
  await d.collection('products').insertMany([
    { _id: 'pA', name: 'Plan Product (1250 BV)', status: 'active', price: 2500, bvValue: 1250, stock: 100000, category: 'Sim', createdAt: new Date() },
    { _id: 'pB', name: 'Repurchase Product (100 BV)', status: 'active', price: 200, bvValue: 100, stock: 100000, category: 'Sim', createdAt: new Date() },
  ]);
  await mongo.close();
  fs.rmSync(`${SIM_DIR}/users`, { recursive: true, force: true }); fs.mkdirSync(`${SIM_DIR}/users`, { recursive: true });
  fs.rmSync(`${SIM_DIR}/admin.json`, { force: true }); fs.rmSync(`${SIM_DIR}/results`, { recursive: true, force: true }); fs.mkdirSync(`${SIM_DIR}/results`, { recursive: true });
}

await seed();
clockSet(istDate('2031-01-01 10:00'));
const env = { ...process.env, MONGODB_DB: DB_NAME, SUPER_ADMIN_EMAIL: ADMIN_EMAIL, SUPERADMIN_EMAIL: ADMIN_EMAIL, Imagekit_PRIVATE_KEY: '', SMTP_USER: '', SMTP_PASS: '', RAZORPAYX_ACCOUNT_NUMBER: '', RAZORPAYX_KEY_ID: '', RAZORPAYX_KEY_SECRET: '', APP_URL: BASE, CRON_SECRET, PAYOUT_CHECK_MS: '3600000000', SIM_CLOCK_FILE: CLOCK_FILE, NODE_ENV: 'development' };
let log = '';
const server = spawn(process.execPath, ['node_modules/next/dist/bin/next', 'dev', '--turbopack', '-p', String(PORT)], { env, cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'] });
const logFile = `${SIM_DIR}/next.log`; fs.writeFileSync(logFile, '');
const onData = (x) => { log += x; fs.appendFileSync(logFile, x); }; server.stdout.on('data', onData); server.stderr.on('data', onData);
const stop = () => { if (server.pid) { if (process.platform === 'win32') spawnSync('taskkill', ['/pid', String(server.pid), '/T', '/F']); else server.kill('SIGTERM'); } process.exit(0); };
process.on('SIGINT', stop); process.on('SIGTERM', stop);
const t0 = Date.now();
while (!/Ready in/.test(log)) { if (server.exitCode !== null) throw new Error(`Next exited:\n${log}`); if (Date.now() - t0 > 240_000) throw new Error('Next did not start'); await sleep(500); }

// Warm-up: touch every route the simulation uses, then start from a clean database again.
console.log('warming up routes ...');
try {
  const admin = await adminToken();
  const a = await join('warm_a', admin.left); await activate(a, 'starter');
  const b = await join('warm_b', a.left); const oB = await activate(b, 'starter');
  const up = await submitUpgrade(b, 'starter', 'growth'); await decide(up, 'verified');
  const rp = await submitRepurchase(b, 1); await decide(rp, 'verified');
  for (const u of [a, b]) { await api('GET', '/api/wallet', { token: u.token }); await api('GET', '/api/matching', { token: u.token }); }
  await api('GET', '/api/admin/payout-runs', { token: admin.token }); await api('GET', '/api/admin/payments', { token: admin.token });
  await cron(); await cron('wrong');
} catch (e) { console.log('warm-up warning:', e.message); }
await closeDb();
await seed(); clockSet(istDate('2031-01-01 10:00'));
{ const a = await adminToken(); const r = await api('POST', '/api/mongo/bootstrap', { token: a.token }); console.log('indexes:', r.status); }
fs.writeFileSync(`${SIM_DIR}/state.json`, JSON.stringify({ base: BASE, db: DB_NAME, startedAt: new Date().toISOString() }));
console.log(`SIM SERVER READY ${BASE} db=${DB_NAME} clock=${CLOCK_FILE}`);
setInterval(() => {}, 1 << 30);
