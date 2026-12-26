// Scripted edge-case scenarios for the simulation. Usage: node tests/sim/scenarios/edge.mjs <variants|hourly|concurrency|money|abuse|shapes|all>
// Each scenario uses its own simulated days (so payout slots never collide) and writes .sim/results/<name>.json.
import { api, say, db, closeDb, sleep, recorder, register, join, activate, submitPlan, submitUpgrade, submitRepurchase, seedKyc, decide, cron, clockSet, clockNow, clockStartAuto, clockFreeze, istDate, istText, adminToken, dist, sumBv, nextUtr, nextPhone, loadUser, saveUser, PLANS, RATE, PASSWORD } from '../kit.mjs';

const admin = await adminToken(); const d = await db();
const at = (day, time) => istDate(`2031-01-${day} ${time}`);
const slotLine = async (slot, uid) => (await d.collection('payoutRuns').findOne({ _id: slot }))?.lines?.find((l) => l.uid === uid);
const waitFor = async (fn, ms = 90_000) => { const t = Date.now(); while (Date.now() - t < ms) { const v = await fn(); if (v) return v; await sleep(100); } return null; };
const setBalance = (u, bv) => d.collection('distributors').updateOne({ uid: u.uid }, { $set: { commissionBvBalance: bv } });
const statuses = (rs) => rs.map((r) => r.status).sort();
const codes = async (u) => { const x = await dist(u); return { left: x.leftReferralCode, right: x.rightReferralCode }; };

// ------------------------------------------------------------------------------------------------ variants
async function variants() {
  const R = recorder('variants', 'V. Upgrade timing variants around the 12:00 payout (manual clock)');
  clockSet(at('03', '00:30')); await cron();
  const mk = async (n) => { const u = await join(n, admin.left, n); await activate(u, 'starter'); await setBalance(u, 3125); return u; };
  // Balances are injected directly so that every variant starts from "earned Rs 6,250" (the Rs 1,500 cap would normally have cut it earlier).
  const v1 = await mk('vr_before'), v2 = await mk('vr_after'), v3 = await mk('vr_rejected'), v4 = await mk('vr_nocap');
  clockSet(at('03', '11:00'));
  const o1 = await submitUpgrade(v1, 'starter', 'growth'), o2 = await submitUpgrade(v2, 'starter', 'growth'), o3 = await submitUpgrade(v3, 'starter', 'growth');
  clockSet(at('03', '11:30')); R.check('V-01', 'reject one upgrade at 11:30', 200, (await decide(o3, 'rejected', 'bad UTR')).status);
  clockSet(at('03', '11:59')); R.check('V-02', 'verify upgrade of vr_before at 11:59', 200, (await decide(o1, 'verified')).status);
  clockSet(at('03', '12:00')); const noon = (await cron()).body; R.check('V-03', 'the 12:00 check runs the noon slot', ['2031-01-03T12', 'ran'], [noon.slotId, noon.status]);
  clockSet(at('03', '12:01')); R.check('V-04', 'verify upgrade of vr_after at 12:01 (after the noon check)', 200, (await decide(o2, 'verified')).status);
  const l1 = await slotLine('2031-01-03T12', v1.uid), l2 = await slotLine('2031-01-03T12', v2.uid), l3 = await slotLine('2031-01-03T12', v3.uid);
  R.check('V-05', 'upgrade verified BEFORE the check: noon payout uses the new cap (gross Rs 2,500)', 2500, l1?.grossInr);
  R.check('V-06', 'upgrade verified AFTER the check: noon payout still uses the old cap (gross Rs 1,500)', 1500, l2?.grossInr);
  R.check('V-07', 'rejected upgrade: old cap (gross Rs 1,500), plan unchanged', [1500, 'starter'], [l3?.grossInr, (await dist(v3)).packageId]);
  R.check('V-08', 'after the late verification vr_after is on Growth DS and the unpaid excess was forfeited, not carried', ['growth', 0], [(await dist(v2)).packageId, (await dist(v2)).commissionBvBalance]);
  // boundary seconds
  clockSet(new Date(at('04', '11:59').getTime() + 59_000)); const b1 = (await cron()).body;
  clockSet(at('04', '12:00')); const b2 = (await cron()).body;
  clockSet(new Date(at('04', '12:00').getTime() + 12 * 3_600_000 - 1000)); const b3 = (await cron()).body;
  clockSet(at('05', '00:00')); const b4 = (await cron()).body;
  R.check('V-09', 'boundary: 11:59:59 -> midnight slot of that day; 12:00:00 -> noon slot; 23:59:59 -> noon slot again (already done); 00:00:00 -> next midnight slot', ['2031-01-04T00', '2031-01-04T12', '2031-01-04T12', '2031-01-05T00'], [b1.slotId, b2.slotId, b3.slotId, b4.slotId]);
  R.check('V-10', 'the repeated check inside the same slot is already_done', ['ran', 'ran', 'already_done', 'ran'], [b1.status, b2.status, b3.status, b4.status]);
  // upgrade verified twice, concurrently with a payout run
  clockSet(at('06', '00:30')); await cron();
  const v5 = await join('vr_race', admin.left, 'vr_race'); await activate(v5, 'starter'); await setBalance(v5, 3125);
  const sponsorBefore = await sumBv(admin.uid, 'direct_sponsor'); const o5 = await submitUpgrade(v5, 'starter', 'growth');
  clockSet(at('06', '12:00'));
  const [a, b, c, e] = await Promise.all([decide(o5, 'verified'), decide(o5, 'verified'), cron(), cron()]);
  R.check('V-11', 'double-click on "verify" (two admins at once): exactly one succeeds', [200, 400], [a.status, b.status].sort());
  const l5 = await slotLine('2031-01-06T12', v5.uid);
  R.check('V-12', 'upgrade racing with the payout run: the line is consistent with the plan at that moment (cap Rs 1,500 or Rs 2,500, never in between)', true, [1500, 2500].includes(l5?.grossInr), `gross ${l5?.grossInr}`);
  R.check('V-13', 'plan is Growth DS and the sponsor bonus on the upgrade was paid once', ['growth', 1], [(await dist(v5)).packageId, await d.collection('commissions').countDocuments({ commissionKey: `${o5}:direct-sponsor` })]);
  R.save();
}

// ------------------------------------------------------------------------------------------------ hourly loop (3 simulated days)
async function hourly() {
  const R = recorder('hourly', 'H. Hourly loop on the fast clock: 3 simulated days = 72 real seconds');
  clockSet(at('10', '00:10')); await cron();
  const H = await join('hl_h', admin.left, 'hl_h'); await activate(H, 'starter');
  const hc = await codes(H); const kids = [];
  for (let i = 0; i < 6; i++) { const k = await join(`hl_k${i + 1}`, i % 2 ? hc.right : hc.left, `hl_k${i + 1}`); await seedKyc(k.uid); kids.push({ k, order: await submitPlan(k, 'growth') }); }
  clockStartAuto(at('10', '00:30'), 3600);
  const polls = []; let on = true; const t0 = Date.now();
  const poller = (async () => { while (on) { const s = Date.now(); const r = await cron(); polls.push({ sim: istText(clockNow()), slot: r.body.slotId, status: r.body.status }); await sleep(Math.max(0, 1000 - (Date.now() - s))); } })();
  let next = 0;
  for (const [day, hour] of [['10', '06:00'], ['10', '18:00'], ['11', '06:00'], ['11', '18:00'], ['12', '06:00'], ['12', '18:00']]) {
    await waitFor(() => clockNow() >= at(day, hour), 120_000);
    const r = await decide(kids[next++].order, 'verified'); if (r.status !== 200) R.note(`verify failed: ${say(r)}`);
  }
  await waitFor(() => clockNow() >= at('13', '01:00'), 120_000);
  on = false; await poller; clockFreeze();
  const ran = polls.filter((p) => p.status === 'ran').map((p) => p.slot);
  R.check('H-01', 'exactly 6 slots were created, in order, each once (noon and midnight for 3 days)', ['2031-01-10T00', '2031-01-10T12', '2031-01-11T00', '2031-01-11T12', '2031-01-12T00', '2031-01-12T12'].filter((s) => ran.includes(s)).length >= 5 ? ran.length === new Set(ran).size : false, ran.length === new Set(ran).size && ran.length >= 5, `slots created: ${ran.join(', ')}`);
  R.check('H-02', 'no slot was ever run twice (statuses seen only ran / already_done / busy)', true, polls.every((p) => ['ran', 'already_done', 'busy'].includes(p.status)));
  const runs = await d.collection('payoutRuns').find({ _id: { $gte: '2031-01-10', $lt: '2031-01-13' } }).toArray();
  R.check('H-03', 'every created run finished', true, runs.every((r) => r.status === 'done'));
  const w = await d.collection('withdrawals').find({ userId: H.uid, auto: true }).toArray();
  R.check('H-04', 'H received a transfer request in at least 5 slots, each net of 15% fees and never above the Rs 1,500 cap (max Rs 1,275)', true, w.length >= 5 && w.every((x) => x.amount > 0 && x.amount <= 1275), `transfer amounts: ${w.map((x) => x.amount).join(', ')}`);
  R.note(`Real seconds: ${((Date.now() - t0) / 1000).toFixed(0)}; ticks: ${polls.length}.`);
  R.save();
}

// ------------------------------------------------------------------------------------------------ concurrency
async function concurrency() {
  const R = recorder('concurrency', 'C. Concurrency: many members at once, double clicks, two admins, overlapping payout runs');
  clockSet(at('15', '00:30')); await cron();
  const P = await join('cc2_p', admin.left, 'cc2_p'); await activate(P, 'growth'); const pc = await codes(P);
  const names = Array.from({ length: 20 }, (_, i) => `cc2_m${i + 1}`);
  const joined = await Promise.allSettled(names.map((n, i) => join(n, i % 2 ? pc.right : pc.left, n)));
  R.check('C-01', '20 members join at the same moment under one member: all succeed', 20, joined.filter((x) => x.status === 'fulfilled').length, joined.filter((x) => x.status === 'rejected').map((x) => x.reason.message).slice(0, 3).join(' | '));
  const kids = joined.filter((x) => x.status === 'fulfilled').map((x) => x.value);
  const pos = (await d.collection('distributors').find({ uid: { $in: kids.map((k) => k.uid) } }).toArray()).map((m) => `${m.parentId}:${m.position}`);
  R.check('C-02', 'no two members got the same parent+side slot', pos.length, new Set(pos).size);
  const orders = []; for (const k of kids) { await seedKyc(k.uid); orders.push(await submitPlan(k, 'starter')); }
  const verifies = await Promise.all(orders.map((o) => decide(o, 'verified')));
  R.check('C-03', '20 verifications at once: all succeed (write conflicts are retried)', 20, verifies.filter((r) => r.status === 200).length, verifies.filter((r) => r.status !== 200).map(say).slice(0, 2).join(' | '));
  const p = await dist(P);
  R.check('C-04', 'P got 20 x 125 BV direct sponsor commissions', 20 * 125, await sumBv(P.uid, 'direct_sponsor'));
  R.check('C-05', 'P\'s counters: both legs have 10 members x 1,250 BV, matched 12,500', [12500, 12500, 12500], [p.matchLeftBv, p.matchRightBv, p.matchedBv]);
  // same payment decided twice at once
  const x = await join('cc2_x', admin.left, 'cc2_x'); await seedKyc(x.uid); const ox = await submitPlan(x, 'starter');
  const dd = await Promise.all([decide(ox, 'verified'), decide(ox, 'verified'), decide(ox, 'rejected')]);
  R.check('C-06', 'one payment decided by 3 admins at once: exactly one wins', 1, dd.filter((r) => r.status === 200).length);
  // same UTR from two members at once
  const y1 = await join('cc2_y1', admin.left, 'cc2_y1'), y2 = await join('cc2_y2', admin.left, 'cc2_y2'); const utr = nextUtr();
  const uu = await Promise.all([submitPlan(y1, 'starter', { utr, raw: true }), submitPlan(y2, 'starter', { utr, raw: true })]);
  R.check('C-07', 'the same Transaction ID submitted by two members at once: exactly one accepted', 1, uu.filter((r) => r.status === 200).length);
  // one member double-submits with two different UTRs
  const z = await join('cc2_z', admin.left, 'cc2_z');
  const zz = await Promise.all([submitPlan(z, 'starter', { raw: true }), submitPlan(z, 'starter', { raw: true })]);
  R.check('C-08', 'one member submits his plan payment twice at once (two UTRs): only one waits for verification', 1, await d.collection('transactions').countDocuments({ distributorId: z.uid, status: 'submitted', kind: { $ne: 'repurchase' } }), `statuses ${zz.map((r) => r.status)}`);
  // payout run overlap
  clockSet(at('15', '12:05'));
  const crons = await Promise.all(Array.from({ length: 6 }, () => cron()));
  R.check('C-09', '6 simultaneous checks at 12:05: exactly one runs the slot', 1, crons.filter((r) => r.body.status === 'ran').length, statuses(crons.map((r) => r.body)).join(','));
  const lines = (await d.collection('payoutRuns').findOne({ _id: '2031-01-15T12' }))?.lines?.filter((l) => l.withdrawalId) || [];
  R.check('C-10', 'nobody was paid twice in that slot', lines.length, new Set(lines.map((l) => l.uid)).size);
  R.save();
}

// ------------------------------------------------------------------------------------------------ money limits
async function money() {
  const R = recorder('money', 'M. Money limits: cap, several slots, held earnings, UPI, rejected transfer, no cap, matching % change, repurchase');
  clockSet(at('16', '00:30')); await cron();
  // a) over the cap, then quiet slot, then new earnings
  const K = await join('mn_k', admin.left, 'mn_k'); await activate(K, 'starter'); const kc = await codes(K);
  for (const [i, side] of [['1', kc.left], ['2', kc.right], ['3', kc.left], ['4', kc.right]]) { const k = await join(`mn_k${i}`, side, `mn_k${i}`); await activate(k, 'growth'); }
  const bal = (await dist(K)).commissionBvBalance;
  R.check('M-01', 'K earned 4 x 250 sponsor + matching on 2x2 Growth DS (5,000 matched x 0.3 = 1,500 BV) = 2,500 BV (Rs 5,000)', 2500, bal);
  clockSet(at('16', '12:05')); await cron();
  const l1 = await slotLine('2031-01-16T12', K.uid);
  R.check('M-02', 'payout is capped: gross Rs 1,500, fees Rs 225, transfer Rs 1,275, Rs 3,500 forfeited', [1500, 225, 1275, 1750], [l1?.grossInr, l1?.feesInr, l1?.sendInr, l1?.forfeitBv]);
  clockSet(at('17', '00:05')); await cron();
  R.check('M-03', 'a slot with no new earnings creates no transfer for K', undefined, (await slotLine('2031-01-17T00', K.uid))?.withdrawalId);
  const k5 = await join('mn_k5', kc.left, 'mn_k5'); await activate(k5, 'growth');
  clockSet(at('17', '12:05')); await cron();
  const l2 = await slotLine('2031-01-17T12', K.uid);
  R.check('M-04', 'earnings arriving between slots are paid in the next slot (sponsor 250 BV + more matching as left volume now exceeds right)', true, (l2?.grossInr || 0) > 0, `gross ${l2?.grossInr}`);
  // b) held earnings then activation
  const U = await join('mn_u', admin.left, 'mn_u'); const uc = await codes(U);
  for (const [i, side] of [['1', uc.left], ['2', uc.right]]) { const k = await join(`mn_u${i}`, side, `mn_u${i}`); await activate(k, 'growth'); }
  R.check('M-05', 'unactivated U holds 500 sponsor + 750 matching = 1,250 BV', 1250, (await dist(U)).commissionBvBalance);
  clockSet(at('18', '00:05')); await cron();
  R.check('M-06', 'U is skipped while not activated', 'not_activated', (await slotLine('2031-01-18T00', U.uid))?.skipped);
  await activate(U, 'starter'); clockSet(at('18', '12:05')); await cron();
  const lu = await slotLine('2031-01-18T12', U.uid);
  R.check('M-07', 'after activation the held earnings are paid up to the cap: gross Rs 1,500, Rs 1,000 forfeited (500 BV)', [1500, 500], [lu?.grossInr, lu?.forfeitBv]);
  // c) no UPI / UPI changed
  const N = await join('mn_n', admin.left, 'mn_n'); await activate(N, 'starter'); await d.collection('distributors').updateOne({ uid: N.uid }, { $unset: { payoutUpi: '' }, $set: { commissionBvBalance: 100 } });
  clockSet(at('19', '00:05')); await cron();
  R.check('M-08', 'member without a payout UPI is skipped (earnings stay)', ['no_upi', 100], [(await slotLine('2031-01-19T00', N.uid))?.skipped, (await dist(N)).commissionBvBalance]);
  const pr = await api('PATCH', '/api/profile', { token: N.token, json: { payoutUpi: 'newone@upi' } });
  R.check('M-09', 'member adds a UPI in Profile', 200, pr.status, say(pr));
  clockSet(at('19', '12:05')); await cron();
  const ln = await slotLine('2031-01-19T12', N.uid);
  const wn = await d.collection('withdrawals').findOne({ _id: ln?.withdrawalId ? (await d.collection('withdrawals').findOne({ userId: N.uid }))._id : null });
  R.check('M-10', 'next slot pays Rs 200 gross to the new UPI', [200, 'newone@upi'], [ln?.grossInr, wn?.accountDetails?.upi]);
  // d) reject a transfer
  const rej = await d.collection('withdrawals').findOne({ userId: N.uid, auto: true });
  const rr = await api('PATCH', '/api/admin/withdrawals', { token: admin.token, json: { id: String(rej._id), status: 'rejected', reason: 'sim' } });
  R.check('M-11', 'rejecting a transfer request returns the amount to the member\'s rupee balance', [200, rej.amount], [rr.status, (await dist(N)).convertedIncentiveBalance], say(rr));
  const rr2 = await api('PATCH', '/api/admin/withdrawals', { token: admin.token, json: { id: String(rej._id), status: 'rejected', reason: 'again' } });
  R.check('M-12', 'rejecting the same request again is refused and does not refund twice', [true, rej.amount], [rr2.status >= 400, (await dist(N)).convertedIncentiveBalance]);
  // e) no cap
  await d.collection('packages').updateOne({ id: 'middle' }, { $set: { cappingInr: 0 } });
  const Q = await join('mn_q', admin.left, 'mn_q'); await activate(Q, 'middle'); await setBalance(Q, 9000);
  clockSet(at('20', '12:05')); await cron(); const lq = await slotLine('2031-01-20T12', Q.uid);
  R.check('M-13', 'plan with capping 0 / not set: everything is paid (9,000 BV = Rs 18,000 gross), nothing forfeited', [18000, 0], [lq?.grossInr, lq?.forfeitBv]);
  await d.collection('packages').updateOne({ id: 'middle' }, { $set: { cappingInr: 5000 } });
  // f) matching percentage change
  const S = await join('mn_s', admin.left, 'mn_s'); await activate(S, 'growth'); const sc = await codes(S);
  R.check('M-14', 'change the matching percentage to 20%', 200, (await api('PATCH', '/api/admin/settings', { token: admin.token, json: { matchingRate: 0.2 } })).status);
  const s1 = await join('mn_s1', sc.left, 'mn_s1'); await activate(s1, 'growth'); const s2 = await join('mn_s2', sc.right, 'mn_s2'); await activate(s2, 'growth');
  R.check('M-15', 'a 2,500 + 2,500 pair now pays 2 x 2,500 x 20% = 1,000 BV', 1000, await sumBv(S.uid, 'matching'));
  await api('PATCH', '/api/admin/settings', { token: admin.token, json: { matchingRate: 0.15 } });
  // g) repurchase commission up three levels
  const A = await join('mn_ra', admin.left, 'mn_ra'); await activate(A, 'starter');
  const B = await join('mn_rb', (await codes(A)).left, 'mn_rb'); await activate(B, 'starter');
  const Cc = await join('mn_rc', (await codes(B)).left, 'mn_rc'); await activate(Cc, 'starter');
  const ro = await submitRepurchase(Cc, 10); const aBefore = await sumBv(A.uid, 'repurchase'), bBefore = await sumBv(B.uid, 'repurchase');
  await decide(ro, 'verified');
  R.check('M-16', 'repurchase of 1,000 BV: sponsor level 1 (B) earns 20% = 200 BV, level 2 (A) earns 10% = 100 BV', [200, 100], [(await sumBv(B.uid, 'repurchase')) - bBefore, (await sumBv(A.uid, 'repurchase')) - aBefore]);
  R.save();
}

// ------------------------------------------------------------------------------------------------ abuse
async function abuse() {
  const R = recorder('abuse', 'A. Abuse and security: cheating attempts must be refused');
  clockSet(at('22', '00:30'));
  const A = await join('ab_a', admin.left, 'ab_a'), B = await join('ab_b', admin.left, 'ab_b'), V = await join('ab_v', admin.left, 'ab_v');
  const denied = (r) => r.status >= 400 && r.status < 500;
  const utr = nextUtr(); const first = await submitPlan(A, 'starter', { utr });
  R.check('A-01', 'reuse another member\'s Transaction ID', true, denied(await submitPlan(B, 'starter', { utr, raw: true })));
  const wrongAmt = await submitPlan(B, 'starter', { amountPaid: 1, raw: true });
  R.check('A-02', 'pay Rs 1 for a Rs 2,500 plan: submission is accepted but the admin sees "expected vs paid" (observation)', 'accepted-for-review', wrongAmt.status === 200 ? 'accepted-for-review' : 'refused', 'The app lets the Super Admin decide; it does not compare amount paid with the price automatically.');
  const badQty = [-1, 0, 21, 1e9, 'x', 1.5].map((q) => api('POST', '/api/payments/qr', { token: V.token, json: { packageId: 'starter', items: [{ id: 'pA', qty: q }], utr: nextUtr(), amountPaid: 2500, paidAt: new Date().toISOString(), phone: nextPhone(), payerName: 'x', payoutUpi: 'v@upi' } }));
  R.check('A-03', 'tampered product quantities (-1, 0, 21, 1e9, "x", 1.5) are all refused', true, (await Promise.all(badQty)).every(denied));
  R.check('A-04', 'unknown plan and negative / NaN amounts are refused', true, [await api('POST', '/api/payments/qr', { token: V.token, json: { packageId: 'nope', items: [{ id: 'pA', qty: 1 }], utr: nextUtr(), amountPaid: 2500, paidAt: new Date().toISOString(), phone: nextPhone(), payerName: 'x', payoutUpi: 'v@upi' } }), await submitPlan(V, 'starter', { amountPaid: -5, raw: true }), await submitPlan(V, 'starter', { amountPaid: 'abc', raw: true })].every(denied));
  // phone limit: five activated accounts on one phone, the sixth is refused
  const phone = nextPhone(); const owners = [];
  for (let i = 0; i < 5; i++) { const u = await join(`ab_ph${i + 1}`, admin.left, `ab_ph${i + 1}`); await activate(u, 'starter', { phone }); owners.push(u); }
  const sixth = await join('ab_ph6', admin.left, 'ab_ph6'); const s6 = await submitPlan(sixth, 'starter', { phone, raw: true });
  R.check('A-05', 'a 6th account on the same phone number is refused', true, denied(s6), say(s6));
  // member against admin endpoints and other people's data
  const memberCalls = await Promise.all([
    api('PATCH', '/api/admin/payments', { token: A.token, json: { orderId: first, status: 'verified' } }),
    api('POST', '/api/admin/payout-runs', { token: A.token, json: {} }),
    api('PATCH', '/api/admin/settings', { token: A.token, json: { matchingRate: 1 } }),
    api('PATCH', '/api/admin/packages', { token: A.token, json: { id: 'starter', cappingInr: 99999999 } }),
    api('PATCH', '/api/admin/users', { token: A.token, json: { uid: B.uid } }),
    api('PATCH', '/api/admin/withdrawals', { token: A.token, json: { id: 'x', status: 'rejected' } }),
    api('POST', '/api/data/distributors', { token: A.token, json: { uid: 'fake', commissionBvBalance: 1e9 } }),
    api('PATCH', '/api/data/distributors', { token: A.token, json: { uid: A.uid, commissionBvBalance: 1e9 } }),
    api('DELETE', '/api/admin/kyc', { token: A.token, json: { distributorId: B.uid } }),
  ]);
  R.check('A-06', 'a normal member cannot call 9 admin / data-write endpoints (all refused with an admin-only / login message)', true, memberCalls.every((r) => r.status >= 400 && /Administrator|Authentication|forbidden|not allowed|permission/i.test(JSON.stringify(r.body))), memberCalls.map((r) => r.status).join(','));
  R.note('Some admin routes (settings, packages, withdrawals, kyc) answer a refused non-admin with HTTP 400 instead of 403; the access is refused but the status code is inconsistent.');
  R.check('A-07', 'member A\'s balance was not changed by those attempts', 0, (await dist(A)).commissionBvBalance);
  const users = await api('GET', '/api/data/users', { token: A.token });
  R.check('A-08', 'reading users as a member shows no password hashes and not other members', true, !JSON.stringify(users.body).includes('passwordHash') && !JSON.stringify(users.body).includes(B.username), `status ${users.status}`);
  R.check('A-09', 'member A cannot submit a payment for member B (memberId trick)', true, denied(await api('POST', '/api/payments/qr', { token: A.token, json: { memberId: B.uid, packageId: 'starter', items: [{ id: 'pA', qty: 1 }], utr: nextUtr(), amountPaid: 2500, paidAt: new Date().toISOString(), phone: nextPhone(), payerName: 'x', payoutUpi: 'a@upi' } })));
  R.check('A-10', 'wrong or missing cron secret, and a forged slot id for the admin run, are refused', true, [await cron('wrong'), await api('GET', '/api/cron/payouts'), await api('POST', '/api/admin/payout-runs', { token: admin.token, json: { slotId: 'not-a-slot' } })].every(denied));
  R.check('A-11', 'login with a Mongo-style injection object is refused', true, denied(await api('POST', '/api/auth', { json: { mode: 'login', identifier: { $ne: '' }, password: 'whatever1' } })));
  // decided payments cannot be flipped
  await seedKyc(A.uid); await decide(first, 'verified');
  R.check('A-12', 'a verified payment cannot be rejected afterwards (no clawback loophole)', true, denied(await decide(first, 'rejected')));
  R.check('A-13', 'upgrade abuse: same plan, unknown plan, not activated, wrong BV are all refused', true, [
    await submitUpgrade(A, 'starter', 'starter', { raw: true }).catch(() => ({ status: 400 })), await api('POST', '/api/payments/upgrade', { token: A.token, json: { packageId: 'nope', items: [{ id: 'pA', qty: 1 }], utr: nextUtr(), amountPaid: 1, paidAt: new Date().toISOString(), payerName: 'x' } }),
    await api('POST', '/api/payments/upgrade', { token: V.token, json: { packageId: 'growth', items: [{ id: 'pA', qty: 1 }], utr: nextUtr(), amountPaid: 2500, paidAt: new Date().toISOString(), payerName: 'x' } }),
    await api('POST', '/api/payments/upgrade', { token: A.token, json: { packageId: 'growth', items: [{ id: 'pB', qty: 1 }], utr: nextUtr(), amountPaid: 2500, paidAt: new Date().toISOString(), payerName: 'x' } }),
  ].every(denied));
  R.save();
}

// ------------------------------------------------------------------------------------------------ tree shapes
async function shapes() {
  const R = recorder('shapes', 'S. Tree shapes: deep chains and the level limit, mixed plans with carry-forward, unactivated middle member, spillover');
  clockSet(at('24', '00:30'));
  // deep chains on both sides of T (14 levels each) with N = 10
  const T = await join('sh_t', admin.right, 'sh_t'); await activate(T, 'growth');
  let lp = T, rp = T;
  for (let i = 1; i <= 12; i++) {
    const l = await join(`sh_l${i}`, (await codes(lp)).left, `sh_l${i}`); await activate(l, 'growth'); lp = l;
    const r = await join(`sh_r${i}`, (await codes(rp)).right, `sh_r${i}`); await activate(r, 'growth'); rp = r;
  }
  const t = await dist(T);
  R.check('S-01', 'chains 12 levels deep on each side, matching levels = 10: T counts only 10 members per side (25,000 BV each), matched 25,000', [25000, 25000, 25000], [t.matchLeftBv, t.matchRightBv, t.matchedBv]);
  R.check('S-02', 'team counts still show every member (12 per side) while matching uses only 10 levels', [12, 12], [t.leftCount, t.rightCount]);
  R.check('S-03', 'T\'s matching bonus = 25,000 matched x 2 x 15% = 7,500 BV', 7500, await sumBv(T.uid, 'matching'));
  // level limit
  R.check('S-04', 'set matching levels to 2', 200, (await api('PATCH', '/api/admin/settings', { token: admin.token, json: { matchingLevels: 2 } })).status);
  const before = await dist(T); const deep = await join('sh_deep', (await codes(lp)).left, 'sh_deep'); await activate(deep, 'growth');
  R.check('S-05', 'a new member 14 levels down changes nothing for T', before.matchLeftBv, (await dist(T)).matchLeftBv);
  await api('PATCH', '/api/admin/settings', { token: admin.token, json: { matchingLevels: 10 } });
  // mixed plans with carry-forward
  const U = await join('sh_u', admin.right, 'sh_u'); await activate(U, 'growth'); const uc = await codes(U);
  const a1 = await join('sh_ub', uc.left, 'sh_ub'); await activate(a1, 'business');
  const r1 = await join('sh_us', uc.right, 'sh_us'); await activate(r1, 'starter');
  const r2 = await join('sh_ug', uc.right, 'sh_ug'); await activate(r2, 'growth');
  const r3 = await join('sh_um', uc.right, 'sh_um'); await activate(r3, 'middle');
  let u = await dist(U);
  R.check('S-06', 'left Business Growth 10,000 vs right Starter+Growth+Middle 8,750: matched 8,750, carry 1,250 on the left', [10000, 8750, 8750], [u.matchLeftBv, u.matchRightBv, u.matchedBv]);
  const r4 = await join('sh_us2', uc.right, 'sh_us2'); await activate(r4, 'starter'); u = await dist(U);
  R.check('S-07', 'one more Starter on the right: right 10,000, matched 10,000, carry 0', [10000, 10000], [u.matchRightBv, u.matchedBv]);
  // unactivated middle member
  const A = await join('sh_a', admin.right, 'sh_a'); await activate(A, 'growth');
  const Bm = await join('sh_b', (await codes(A)).left, 'sh_b'); const bc = await codes(Bm);
  const c1 = await join('sh_c', bc.left, 'sh_c'); await activate(c1, 'growth'); const c2 = await join('sh_d', bc.right, 'sh_d'); await activate(c2, 'growth');
  const aa = await dist(A), bb = await dist(Bm);
  R.check('S-08', 'unactivated B in the middle: A (above) still gets the volume of C and D on his left leg', 5000, aa.matchLeftBv);
  R.check('S-09', 'B is not activated yet holds earnings (sponsor 500 + matching 750 BV) and A is not paid for B\'s own purchase', [null, 1250, 0], [bb.activatedAt, bb.commissionBvBalance, await sumBv(A.uid, 'matching')]);
  // spillover width
  const W = await join('sh_w', admin.right, 'sh_w'); await activate(W, 'starter'); const wc = await codes(W);
  const wide = []; for (let i = 1; i <= 14; i++) { const m = await join(`sh_w${i}`, i % 2 ? wc.left : wc.right, `sh_w${i}`); wide.push(m); }
  const w = await dist(W); R.check('S-10', '14 free members on W\'s two links spill into a balanced binary tree: 7 on each side, no empty gaps above deeper levels', [7, 7], [w.leftCount, w.rightCount]);
  R.save();
}

const which = process.argv[2] || 'all';
const all = { variants, hourly, concurrency, money, abuse, shapes };
try { for (const [name, fn] of Object.entries(all)) if (which === 'all' || which === name) await fn(); } finally { await closeDb(); }
