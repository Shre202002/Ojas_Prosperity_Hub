// Scenario T: the "11:00 to midnight" story on the fast clock (1 real second = 1 simulated hour), with the hourly check running as a poller.
//   M activates on Starter (cap Rs 1,500) at 11:00. At 11:59 C1 joins under M. The noon check pays M for that.
//   Until midnight M gets 5 more members (Growth DS) and then upgrades Starter -> Growth DS (cap Rs 2,500). The midnight check settles M at the NEW cap.
// Usage: node tests/sim/scenarios/timeline.mjs   (needs: node tests/sim/server.mjs)
import { api, db, closeDb, sleep, recorder, join, activate, submitPlan, seedKyc, decide, submitUpgrade, cron, clockSet, clockNow, clockStartAuto, clockFreeze, istDate, istText, waitUntilSim, adminToken, dist, sumBv, RATE, loadUser } from '../kit.mjs';

const R = recorder('timeline', 'T. Member M: join at 11:00, child at 11:59, noon payout, 5 members, upgrade, midnight payout at the new cap (fast clock 1 s = 1 h)');
const admin = await adminToken(); const d = await db();
const D1 = '2031-01-01', D2 = '2031-01-02';
const line = async (slot, uid) => (await d.collection('payoutRuns').findOne({ _id: slot }))?.lines?.find((l) => l.uid === uid);

// --- before the story: the midnight check of day 1 already ran (empty), like the real hourly loop would have
clockSet(`${D1} 00:30`); await cron();
// --- 09:00 setup: Z (M's sponsor) is active on Growth DS; M registers under Z's left link
clockSet(`${D1} 09:00`);
const Z = await join('tl_z', admin.left, 'Z sponsor of M'); await activate(Z, 'growth');
const M = await join('tl_m', Z.left, 'M member'); // sponsor and parent = Z
// --- 11:00 M activates on Starter
clockSet(`${D1} 11:00`); await activate(M, 'starter');
R.check('T-01', 'M is active on Starter at 11:00 with capping Rs 1,500', 'starter', (await dist(M)).packageId);
// --- 11:59 C1 joins under M (left) and activates on Starter
clockSet(`${D1} 11:59`);
const C1 = await join('tl_c1', M.left, 'C1 first child'); await activate(C1, 'starter');
R.check('T-02', 'M earned 10% direct sponsor on C1 (125 BV) at 11:59, nothing else yet', 125, (await dist(M)).commissionBvBalance);
// --- pre-stage the five new members (free sign-up, payment submitted, documents in) and M's upgrade payment, all still waiting for the admin
const left = (await d.collection('distributors').findOne({ uid: M.uid })).leftReferralCode, right = (await d.collection('distributors').findOne({ uid: M.uid })).rightReferralCode;
const sides = [right, left, right, left, right]; const N = []; const orders = [];
for (let i = 0; i < 5; i++) { const n = await join(`tl_n${i + 1}`, sides[i], `N${i + 1} new member`); await seedKyc(n.uid); orders.push(await submitPlan(n, 'growth')); N.push(n); }
const upOrder = await submitUpgrade(M, 'starter', 'growth');
R.note('Pre-staged before the clock starts: 5 pending Growth DS payments and 1 pending upgrade payment (the admin verifies them in the window).');

// --- start the fast clock at 11:59 IST; the poller plays the hourly GitHub check (one call every real second = every simulated hour)
const polls = [];
clockStartAuto(`${D1} 11:59`, 3600);
let polling = true;
const poller = (async () => { while (polling) { const r = await cron(); polls.push({ sim: istText(clockNow()), slot: r.body.slotId, status: r.body.status }); await sleep(1000); } })();
const realStart = Date.now();
const waitFor = async (fn, ms = 60_000) => { const t = Date.now(); while (Date.now() - t < ms) { const v = await fn(); if (v) return v; await sleep(100); } return null; };
const noonLine = await waitFor(() => line(`${D1}T12`, M.uid));        // the first hourly check after noon
clockFreeze(); // an admin step takes longer than a simulated hour on this clock, so time stands still while the admin works (the poller keeps asking)
R.check('T-03', 'noon payout: M gross Rs 250 (125 BV)', 250, noonLine?.grossInr);
R.check('T-04', 'noon payout: fees 15% = Rs 37.50', 37.5, noonLine?.feesInr);
R.check('T-05', 'noon payout: transfer request to M = Rs 212.50', 212.5, noonLine?.sendInr);
R.note(`The noon payout was created by the first check after 12:00, at simulated ${istText(clockNow())}.`);
// --- admin works through the payments in the window
const tVerify = Date.now();
for (const o of orders) { const r = await decide(o, 'verified'); if (r.status !== 200) R.note(`verify failed ${o}: ${r.status}`); }
const m1 = await dist(M);
R.note(`Verifying 5 members took ${((Date.now() - tVerify) / 1000).toFixed(1)} real seconds (about ${((Date.now() - tVerify) / 1000 / 5).toFixed(1)} s each); with the clock running that would be ${((Date.now() - tVerify) / 1000).toFixed(0)} simulated hours, which is why the clock is paused for admin work.`);
const earnedBeforeUpgrade = m1.commissionBvBalance;
R.check('T-06', 'M earned 5 x 250 BV sponsor + matching 6,250 matched x 2 x 15% = 1,875 BV  (total 3,125 BV = Rs 6,250)', 3125, earnedBeforeUpgrade);
R.check('T-07', 'M matching counters: left 6,250 / right 7,500 / matched 6,250', [6250, 7500, 6250], [m1.matchLeftBv, m1.matchRightBv, m1.matchedBv]);
// --- upgrade verified before midnight
const zSponsorBefore = await sumBv(Z.uid, 'direct_sponsor'); const zLeftBefore = (await dist(Z)).matchLeftBv;
const up = await decide(upOrder, 'verified'); R.check('T-08', 'upgrade payment verified by admin', 200, up.status);
const m2 = await dist(M);
R.check('T-09', 'M is now on Growth DS, BV 2,500; earnings untouched by the upgrade itself', ['growth', 2500, earnedBeforeUpgrade], [m2.packageId, m2.bvBalance, m2.commissionBvBalance]);
R.check('T-10', 'M\'s sponsor Z gets 10% of the 1,250 extra BV = 125 BV', zSponsorBefore + 125, await sumBv(Z.uid, 'direct_sponsor'));
R.check('T-11', 'Z\'s left matching volume grows by the 1,250 extra BV', zLeftBefore + 1250, (await dist(Z)).matchLeftBv);
// --- clock runs again from just before midnight; the next check creates the midnight payout
clockStartAuto(`${D1} 23:30`, 3600);
const midLine = await waitFor(() => line(`${D2}T00`, M.uid));
clockFreeze();
R.check('T-12', 'midnight payout is capped at the NEW plan: gross Rs 2,500', 2500, midLine?.grossInr);
R.check('T-13', 'deductions 15% = Rs 375', 375, midLine?.feesInr);
R.check('T-14', 'amount settled to M = Rs 2,125', 2125, midLine?.sendInr);
R.check('T-15', 'Rs 3,750 above the cap is forfeited to the company (1,875 BV)', 1875, midLine?.forfeitBv);
R.check('T-16', 'M\'s earned balance is zero after the payout', 0, (await dist(M)).commissionBvBalance);
const w = await d.collection('withdrawals').find({ userId: M.uid, auto: true }).sort({ createdAt: 1 }).toArray();
R.check('T-17', 'M has exactly two transfer requests: Rs 212.50 and Rs 2,125, both to his UPI', [[212.5, 2125], true], [w.map((x) => x.amount), w.every((x) => x.accountDetails?.upi === 'tl_m@upi')]);
polling = false; await poller; clockFreeze();
const ran = polls.filter((p) => p.status === 'ran').map((p) => `${p.slot}@${p.sim}`);
R.check('T-18', 'the poller (hourly check) created exactly the two slots, each once', [`${D1}T12`, `${D2}T00`], polls.filter((p) => p.status === 'ran').map((p) => p.slot));
R.note(`Poller ticks: ${polls.length} in ${((Date.now() - realStart) / 1000).toFixed(1)} s real. Runs created: ${ran.join(', ')}. Statuses seen: ${[...new Set(polls.map((p) => p.status))].join(', ')}.`);
R.save(); await closeDb();
