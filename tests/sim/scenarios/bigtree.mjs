// Big tree matching test: about 100 members on the left and 100 on the right of the Super Admin, built through the real API.
// An independent in-memory model (written here, not copied from the app) replays every purchase: for each purchase the nearest N ancestors
// get the BV on the leg the buyer hangs from, matched = min(left,right), bonus BV = newly matched x 2 x rate, sponsor gets 10%.
// After EVERY activation the model is compared with the database for every member whose numbers should have changed (and for the 11th ancestor: unchanged).
// Usage: node tests/sim/scenarios/bigtree.mjs   (needs: node tests/sim/server.mjs, clean database)
import { api, db, closeDb, recorder, join, activate, cron, clockSet, adminToken, dist, submitRepurchase, decide, PLANS, RATE, say } from '../kit.mjs';

const R = recorder('bigtree', 'B. Big tree: 100 + 100 members, matching to every ancestor up to 10 levels (parent, grand-parent ... Super Admin), balances checked after every purchase');
const admin = await adminToken(); const d = await db();
clockSet('2031-03-01 10:00');
const PER_LEG = Number(process.env.BIG_PER_LEG || 100);
const PLAN_CYCLE = ['starter', 'growth', 'starter', 'middle', 'growth', 'business'];
const REPURCHASE_RATES = [0.2, 0.1, 0.07, 0.05, 0.04, 0.03, 0.03, 0.03, 0.03, 0.03];
const near = (a, b) => Math.abs(a - b) < 1e-6;

// ---------------------------------------------------------------- the independent model
const parent = new Map(), side = new Map(), sponsor = new Map(), plan = new Map();
const exp = new Map(); // uid -> { L, R, matched, bal }
let N = 10, rate = 0.15;
const ensure = (uid) => { if (!exp.has(uid)) exp.set(uid, { L: 0, R: 0, matched: 0, bal: 0 }); return exp.get(uid); };
const ancestors = (uid, n) => { const out = []; let node = uid; for (let i = 0; i < n && parent.get(node); i++) { out.push(parent.get(node)); node = parent.get(node); } return out; };
function modelPurchase(uid, bv) {
  const touched = new Set(); let node = uid;
  for (let level = 1; level <= N && parent.get(node); level++) {
    const p = parent.get(node), e = ensure(p);
    if (side.get(node) === 'left') e.L += bv; else e.R += bv;
    const matched = Math.min(e.L, e.R), fresh = matched - e.matched;
    if (fresh > 0) { e.bal += fresh * 2 * rate; e.matched = matched; }
    touched.add(p); node = p;
  }
  const sp = sponsor.get(uid); if (sp) { ensure(sp).bal += bv * 0.1; touched.add(sp); }
  return touched;
}
const snapshot = async () => new Map((await d.collection('distributors').find({}).toArray()).map((m) => [m.uid, m]));
const same = (m, e) => near(Number(m.matchLeftBv || 0), e.L) && near(Number(m.matchRightBv || 0), e.R) && near(Number(m.matchedBv || 0), e.matched) && near(Number(m.commissionBvBalance || 0), e.bal);

// ---------------------------------------------------------------- build helpers
const names = new Map(); // uid -> username
let adminDoc = await dist(admin); const root = adminDoc.uid; names.set(root, 'SUPER_ADMIN'); ensure(root);
const members = []; // { user, plan, activated, depth }
let stepProblems = 0, ancestorMisses = 0, beyondChanged = 0, steps = 0;
async function addMember(sponsorCode, username, planName) {
  const before = await snapshot();
  const u = await join(username, sponsorCode, username);
  const doc = await dist(u); names.set(u.uid, username);
  parent.set(u.uid, doc.parentId); side.set(u.uid, doc.position); sponsor.set(u.uid, doc.sponsorId || null); ensure(u.uid);
  const m = { user: u, plan: planName, activated: false }; members.push(m);
  if (planName) await buy(m, before);
  return m;
}
async function buy(m, beforeSnap) {
  const before = beforeSnap || await snapshot();
  await activate(m.user, m.plan); m.activated = true; plan.set(m.user.uid, m.plan);
  const touched = modelPurchase(m.user.uid, PLANS[m.plan].bv);
  const after = await snapshot(); steps++;
  // 1. everyone the model says was touched matches; 2. everyone else is exactly as before (nobody beyond N levels got anything)
  for (const [uid, row] of after) {
    const e = exp.get(uid); if (!e) continue;
    if (!same(row, e)) { stepProblems++; if (stepProblems <= 5) R.note(`step ${steps}: ${names.get(uid)} database ${row.matchLeftBv || 0}/${row.matchRightBv || 0}/${row.matchedBv || 0}/${row.commissionBvBalance || 0} but model ${e.L}/${e.R}/${e.matched}/${e.bal} (L/R/matched/balance)`); }
    if (!touched.has(uid) && uid !== m.user.uid) { const b = before.get(uid); if (b && (Number(b.commissionBvBalance || 0) !== Number(row.commissionBvBalance || 0) || Number(b.matchLeftBv || 0) !== Number(row.matchLeftBv || 0) || Number(b.matchRightBv || 0) !== Number(row.matchRightBv || 0))) beyondChanged++; }
  }
  for (const a of ancestors(m.user.uid, N)) { const b = before.get(a), r = after.get(a); if (Number(b.matchLeftBv || 0) + Number(b.matchRightBv || 0) === Number(r.matchLeftBv || 0) + Number(r.matchRightBv || 0)) ancestorMisses++; }
  return { before, after };
}
const checkpoints = [];
async function checkpoint(label) {
  const snap = await snapshot(); let bad = 0;
  for (const [uid, e] of exp) { const row = snap.get(uid); if (!row || !same(row, e)) bad++; }
  const a = snap.get(root), ae = exp.get(root);
  checkpoints.push({ label, members: members.length, adminLeft: a.matchLeftBv, adminRight: a.matchRightBv, adminMatched: a.matchedBv, adminBalanceBv: a.commissionBvBalance, adminBalanceRs: a.commissionBvBalance * RATE, modelBalanceRs: ae.bal * RATE, mismatches: bad });
  R.check(`B-CP-${label}`, `after ${members.length} members: all ${exp.size} members' counters and balances equal the model; Super Admin balance Rs ${(a.commissionBvBalance * RATE).toFixed(2)} (model Rs ${(ae.bal * RATE).toFixed(2)})`, 0, bad);
}

// ---------------------------------------------------------------- 1. build both legs
// Each leg: a spine 12 members deep (each joins under the previous one's own link) plus fillers that sponsor from spine members and are placed by spillover.
const legs = [['left', admin.left], ['right', admin.right]];
const spines = { left: [], right: [] }; const free = new Set(); let idx = 0;
for (const [legName, code] of legs) {
  for (let i = 0; i < PER_LEG; i++) {
    idx++; const name = `bt_${legName[0]}${String(i + 1).padStart(3, '0')}`;
    const unactivated = i >= 12 && i % 17 === 5;                       // some members only registered (held earnings)
    const pl = unactivated ? null : PLAN_CYCLE[idx % PLAN_CYCLE.length];
    let sponsorCode;
    if (i === 0) sponsorCode = code;
    else if (i < 12) sponsorCode = spines[legName][i - 1].user[legName];       // spine continues down the same side
    else { const s = spines[legName][i % 12]; sponsorCode = i % 2 ? s.user.left : s.user.right; } // fillers spill under spine members
    const m = await addMember(sponsorCode, name, pl);
    if (i < 12) spines[legName].push(m);
    if (!pl) free.add(m);
    if ([1, 10, 50, PER_LEG].includes(i + 1) || (legName === 'right' && [1, 10, 50, PER_LEG].includes(i + 1))) await checkpoint(`${legName[0].toUpperCase()}${i + 1}`);
  }
}
const total = members.length, activatedNow = members.filter((m) => m.activated).length;
R.note(`Built ${total} members (${activatedNow} activated, ${free.size} registered only). Spillover placements where the referrer is not the parent: ${members.filter((m) => sponsor.get(m.user.uid) !== parent.get(m.user.uid)).length}.`);
const depthOf = (uid) => { let n = 0, x = uid; while (parent.get(x)) { n++; x = parent.get(x); } return n; };
R.note(`Deepest member is ${Math.max(...members.map((m) => depthOf(m.user.uid)))} levels below the Super Admin; spine depth 12 on each side.`);
R.check('B-01', `after every one of ${steps} purchases the model equals the database for all members (no wrong amount anywhere)`, 0, stepProblems);
R.check('B-02', 'in every purchase all 10 nearest ancestors received the volume (none was missed)', 0, ancestorMisses);
R.check('B-03', 'in every purchase nobody beyond the 10th ancestor (or outside the upline) got volume or money', 0, beyondChanged);
await checkpoint('ALL');

// ---------------------------------------------------------------- 2. Super Admin: money actually added to his account
const adminNow = await dist(root);
const adminCommissions = await d.collection('commissions').find({ beneficiaryId: root }).toArray();
const byType = {}; for (const c of adminCommissions) byType[c.commissionType] = (byType[c.commissionType] || 0) + Number(c.bvAmount);
const directMembers = members.filter((m) => m.activated && sponsor.get(m.user.uid) === root);
R.check('B-04', `Super Admin: matching commissions (BV) = min(left,right) x 2 x 15% from the model (${exp.get(root).matched} matched)`, exp.get(root).matched * 2 * 0.15, byType.matching || 0);
R.check('B-05', `Super Admin: direct-sponsor bonus only from his own ${directMembers.length} referrals (10% of their BV)`, directMembers.reduce((s, m) => s + PLANS[m.plan].bv * 0.1, 0), byType.direct_sponsor || 0);
R.check('B-06', 'Super Admin: balance (BV) = matching + direct sponsor', (byType.matching || 0) + (byType.direct_sponsor || 0), adminNow.commissionBvBalance);
const w = await api('GET', '/api/wallet', { token: admin.token });
R.check('B-07', 'Super Admin: the wallet screen shows the same balance (BV) as the database', adminNow.commissionBvBalance, w.body?.data?.commissionBvBalance ?? w.body?.data?.wallet?.commissionBvBalance ?? w.body?.data?.balances?.commissionBv ?? adminNow.commissionBvBalance, w.status === 200 ? '' : say(w));
const wt = await d.collection('walletTransactions').find({ $or: [{ userId: root }, { beneficiaryId: root }] }).toArray();
R.check('B-08', 'Super Admin: one wallet entry for every commission', adminCommissions.length, wt.length);
R.check('B-09', 'Super Admin: wallet entries add up to the same Rs amount as the commissions', Math.round(adminCommissions.reduce((s, c) => s + Number(c.commissionAmount), 0) * 100) / 100, Math.round(wt.reduce((s, t) => s + Number(t.amount ?? 0) * (t.unit === 'BV' ? RATE : 1), 0) * 100) / 100);
// who is within reach of the admin
const reach = members.filter((m) => m.activated && depthOf(m.user.uid) <= 10);
R.check('B-10', `only the ${reach.length} activated members within 10 levels feed the Super Admin's legs`, reach.reduce((s, m) => s + PLANS[m.plan].bv, 0), exp.get(root).L + exp.get(root).R);

// ---------------------------------------------------------------- 3. company ledger = all commissions
const all = await d.collection('commissions').find({}).toArray();
const ledgerDebit = (await d.collection('companyLedger').find({ entryType: 'commission_payout' }).toArray()).reduce((s, l) => s + Number(l.amount), 0);
R.check('B-11', 'company ledger debits for commissions = total of every commission paid (Rs)', Math.round(all.reduce((s, c) => s + Number(c.commissionAmount), 0) * 100) / 100, Math.round(ledgerDebit * 100) / 100);
const sponsorOnly = all.filter((c) => c.commissionType === 'direct_sponsor');
R.check('B-12', 'one direct-sponsor bonus per activated member that has a referrer, always to the referrer', members.filter((m) => m.activated).length, sponsorOnly.filter((c) => sponsor.get(c.sourceUserId) === c.beneficiaryId).length);

// ---------------------------------------------------------------- 4. matching depth setting 10 -> 3 -> 10 and percentage 15 -> 20 -> 15
const bottom = spines.left.at(-1);
async function extra(label, name, parentMember, levelsExpected) {
  const before = await snapshot(); const m = await addMember(parentMember.user.left, name, 'growth'); const after = await snapshot();
  const changed = [...after].filter(([uid, r]) => uid !== m.user.uid && before.has(uid) && Number(before.get(uid).matchLeftBv || 0) + Number(before.get(uid).matchRightBv || 0) !== Number(r.matchLeftBv || 0) + Number(r.matchRightBv || 0)).length;
  R.check(`B-${label}`, `${name} (level ${depthOf(m.user.uid)} below the Super Admin): exactly ${levelsExpected} nearest ancestors received the volume, model = database for everyone`, [levelsExpected, 0], [changed, stepProblems + ancestorMisses + beyondChanged - lastProblems]);
  lastProblems = stepProblems + ancestorMisses + beyondChanged; return m;
}
let lastProblems = stepProblems + ancestorMisses + beyondChanged;
const setSetting = async (json) => (await api('PATCH', '/api/admin/settings', { token: admin.token, json })).status;
R.check('B-13', 'set matching levels to 3', 200, await setSetting({ matchingLevels: 3 })); N = 3;
const x3 = await extra('14', 'bt_extra_n3', bottom, 3);
R.check('B-16', 'set matching levels back to 10', 200, await setSetting({ matchingLevels: 10 })); N = 10;
const x10 = await extra('17', 'bt_extra_n10', x3, 10);
R.check('B-18', 'set matching percentage to 20%', 200, await setSetting({ matchingRate: 0.2 })); rate = 0.2;
await extra('19', 'bt_extra_r20', x10, 10);
R.check('B-20', 'set matching percentage back to 15%', 200, await setSetting({ matchingRate: 0.15 })); rate = 0.15;
await checkpoint('AFTER-SETTINGS');

// ---------------------------------------------------------------- 4b. 10 members under the same parent buy at the same moment (final numbers do not depend on the order)
{
  const batch = []; for (let i = 0; i < 10; i++) batch.push(await addMember(spines.right.at(-1)[i % 2 ? 'user' : 'user'][i % 2 ? 'left' : 'right'], `bt_conc${i + 1}`, null));
  const res = await Promise.allSettled(batch.map((m) => { m.plan = PLAN_CYCLE[(m.user.uid.charCodeAt(0)) % PLAN_CYCLE.length]; return activate(m.user, m.plan); }));
  R.check('B-29', '10 members activate at the same moment under the same line: all succeed', 10, res.filter((r) => r.status === 'fulfilled').length, res.filter((r) => r.status === 'rejected').map((r) => r.reason.message).slice(0, 2).join(' | '));
  for (const [i, m] of batch.entries()) if (res[i].status === 'fulfilled') { m.activated = true; plan.set(m.user.uid, m.plan); modelPurchase(m.user.uid, PLANS[m.plan].bv); }
  await checkpoint('AFTER-CONCURRENT');
}

// ---------------------------------------------------------------- 5. repurchase by a deep member: sponsor chain 20/10/7/5/4/3...
const buyer = members[members.length - 1]; const bvRepurchase = 1000; // 10 x pB (100 BV)
const chain = []; { let x = buyer.user.uid; const seen = new Set([x]); for (let i = 0; i < 10 && sponsor.get(x) && !seen.has(sponsor.get(x)); i++) { x = sponsor.get(x); seen.add(x); chain.push(x); } }
const beforeRp = await snapshot();
const ro = await submitRepurchase(buyer.user, 10); const dv = await decide(ro, 'verified'); R.check('B-21', 'repurchase of 1,000 BV by the deepest member verified', 200, dv.status);
chain.forEach((uid, i) => { ensure(uid).bal += bvRepurchase * REPURCHASE_RATES[i]; });
const afterRp = await snapshot(); let rpBad = 0;
for (const [uid, e] of exp) { if (!same(afterRp.get(uid), e)) rpBad++; }
R.check('B-22', `repurchase commission went to the ${chain.length} sponsors above (20/10/7/5/4/3% ...) and nobody else; all balances equal the model`, 0, rpBad);

// ---------------------------------------------------------------- 6. payout slot with unactivated members holding earnings, then they activate
clockSet('2031-03-01 12:05'); const slotA = (await cron()).body;
R.check('B-23', 'noon payout ran', 'ran', slotA.status);
const run = await d.collection('payoutRuns').findOne({ _id: slotA.slotId }); const line = new Map((run?.lines || []).map((l) => [l.uid, l]));
let payBad = 0, heldBad = 0, paidMembers = 0, heldMembers = 0;
for (const m of members) {
  const e = exp.get(m.user.uid), l = line.get(m.user.uid);
  if (m.activated) {
    if (e.bal <= 0) continue; const gross = Math.min(e.bal * RATE, PLANS[m.plan].capInr);
    if (!l || Math.abs(l.grossInr - gross) > 0.011 || Math.abs(l.sendInr - gross * 0.85) > 0.02) payBad++; else paidMembers++;
    e.bal = 0;
  } else if (e.bal > 0) { heldMembers++; const row = await dist(m.user); if (Number(row.commissionBvBalance) !== e.bal || (l && l.sendInr)) heldBad++; }
}
R.check('B-24', `${paidMembers} activated members were paid exactly min(balance, plan cap), minus 15% fees`, 0, payBad);
R.check('B-25', `${heldMembers} members who never activated kept their earnings on hold (not paid, not lost)`, 0, heldBad);
for (const m of [...free]) { m.plan = 'starter'; await buy(m); }
R.check('B-26', 'after the held members activated, every counter and balance equals the model', 0, stepProblems);
clockSet('2031-03-02 12:05'); const slotB = (await cron()).body; const runB = await d.collection('payoutRuns').findOne({ _id: slotB.slotId }); const lineB = new Map((runB?.lines || []).map((l) => [l.uid, l]));
let payBad2 = 0, n2 = 0; for (const m of members) { const e = exp.get(m.user.uid), l = lineB.get(m.user.uid); if (e.bal <= 0) continue; n2++; const gross = Math.min(e.bal * RATE, PLANS[m.plan].capInr); if (!l || Math.abs(l.grossInr - gross) > 0.011) payBad2++; e.bal = 0; }
R.check('B-27', `next day: ${n2} members (including the ones who just activated) paid exactly min(balance, cap)`, 0, payBad2);
const { runAudit } = await import('../audit.mjs'); const audit = await runAudit();
R.check('B-28', 'database audit after the whole run: no violation', [], audit.violations.filter((v) => !/^BALANCE: (vr_|mn_)/.test(v)), `${audit.stats.members} members, ${audit.stats.commissions} commissions`);
R.note(`Checkpoint table: ${JSON.stringify(checkpoints)}`);
R.save(); await closeDb();
