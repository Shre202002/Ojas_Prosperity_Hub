// Independent invariant checks over the simulation database. Exit code 1 if anything is violated.
import { db, closeDb, RATE } from './kit.mjs';
import { pathToFileURL } from 'node:url';

const near = (a, b, eps = 0.011) => Math.abs(Number(a) - Number(b)) <= eps;

export async function runAudit() {
  const d = await db(); const bad = []; const stats = {};
  const members = await d.collection('distributors').find({}).toArray();
  const byId = new Map(members.map((m) => [m.uid, m]));
  const commissions = await d.collection('commissions').find({}).toArray();
  const ledger = await d.collection('companyLedger').find({}).toArray();
  const wallet = await d.collection('walletTransactions').find({}).toArray();
  const runs = await d.collection('payoutRuns').find({}).toArray();
  const withdrawals = await d.collection('withdrawals').find({}).toArray();
  const txns = await d.collection('transactions').find({}).toArray();
  Object.assign(stats, { members: members.length, commissions: commissions.length, payoutRuns: runs.length, withdrawals: withdrawals.length });

  // 1. tree counts and team BV roll-up equal the real subtree
  const sub = (uid, side) => { let count = 0, bv = 0; const walk = (id) => { const m = byId.get(id); if (!m) return; count++; bv += Number(m.bvBalance || 0); walk(m.leftChildId); walk(m.rightChildId); }; const root = byId.get(uid); walk(root?.[`${side}ChildId`]); return { count, bv }; };
  for (const m of members) for (const side of ['left', 'right']) {
    const s = sub(m.uid, side);
    if (Number(m[`${side}Count`] || 0) !== s.count) bad.push(`TREE: ${m.username || m.name} ${side}Count=${m[`${side}Count`]} but subtree has ${s.count}`);
    if (!near(m[`${side}BV`] || 0, s.bv)) bad.push(`TREE: ${m.username || m.name} ${side}BV=${m[`${side}BV`]} but subtree BV is ${s.bv}`);
    const child = byId.get(m[`${side}ChildId`]); if (child && (child.parentId !== m.uid || child.position !== side)) bad.push(`TREE: child link mismatch under ${m.username || m.name} (${side})`);
  }
  // 2. matching: counters, never paid beyond min(left,right), paid total equals matchedBv
  const matchedBy = new Map();
  for (const c of commissions.filter((x) => x.commissionType === 'matching')) matchedBy.set(c.beneficiaryId, (matchedBy.get(c.beneficiaryId) || 0) + Number(c.matchedLeftBv || 0));
  for (const m of members) {
    const l = Number(m.matchLeftBv || 0), r = Number(m.matchRightBv || 0), mb = Number(m.matchedBv || 0);
    if (mb > Math.min(l, r) + 1e-6) bad.push(`MATCH: ${m.username || m.name} matchedBv ${mb} > min(left ${l}, right ${r})`);
    if (!near(mb, matchedBy.get(m.uid) || 0, 1e-6)) bad.push(`MATCH: ${m.username || m.name} matchedBv ${mb} != matching commissions ${matchedBy.get(m.uid) || 0}`);
  }
  // 3. every commission has a company-ledger debit and a wallet entry, amounts agree with the rate
  const ledgerRefs = new Set(ledger.filter((l) => l.entryType === 'commission_payout').map((l) => l.referenceId));
  const walletRefs = new Set(wallet.map((w) => w.referenceId));
  for (const c of commissions) {
    const key = c.commissionKey || String(c._id);
    if (!ledgerRefs.has(key)) bad.push(`LEDGER: commission ${key} has no company-ledger debit`);
    if (!walletRefs.has(key)) bad.push(`WALLET: commission ${key} has no wallet transaction`);
    if (c.commissionAmount != null && !near(c.commissionAmount, Number(c.bvAmount) * Number(c.rateAtEarn || RATE))) bad.push(`AMOUNT: commission ${key} amount ${c.commissionAmount} != bv ${c.bvAmount} x rate`);
  }
  // 4. one direct-sponsor commission per verified activation / upgrade with the right size
  for (const t of txns.filter((x) => x.status === 'paid' && x.kind !== 'repurchase' && x.distributorId)) {
    const buyer = byId.get(t.distributorId); if (!buyer?.sponsorId) continue;
    const found = commissions.filter((c) => c.commissionType === 'direct_sponsor' && c.paymentOrderId === String(t._id));
    if (found.length !== 1) bad.push(`SPONSOR: order ${t._id} has ${found.length} direct-sponsor commissions (expected 1)`);
    else if (!near(found[0].bvAmount, Number(t.bvAtQuote) * 0.1)) bad.push(`SPONSOR: order ${t._id} paid ${found[0].bvAmount} BV, expected ${Number(t.bvAtQuote) * 0.1}`);
  }
  // 5. payouts: math, cap, fees, one per member per slot
  const seen = new Set(); let forfeitInr = 0;
  for (const run of runs.filter((r) => r.status === 'done')) for (const l of run.lines || []) {
    if (!l.withdrawalId && !l.payBv) continue;
    if (l.withdrawalId) { const k = `${run._id}:${l.uid}`; if (seen.has(k)) bad.push(`PAYOUT: ${l.name} paid twice in slot ${run._id}`); seen.add(k); }
    if (!near(l.grossInr, l.payBv * RATE)) bad.push(`PAYOUT: ${l.name} gross ${l.grossInr} != payBv ${l.payBv} x rate (${run._id})`);
    if (l.capBv != null && l.payBv > l.capBv + 1e-6) bad.push(`PAYOUT: ${l.name} paid ${l.payBv} BV above cap ${l.capBv} (${run._id})`);
    if (!near(l.feesInr, l.grossInr * 0.15, 0.02)) bad.push(`PAYOUT: ${l.name} fees ${l.feesInr} != 15% of ${l.grossInr} (${run._id})`);
    forfeitInr += Number(l.forfeitBv || 0) * RATE;
  }
  const forfeitLedger = ledger.filter((l) => l.entryType === 'capping_forfeit').reduce((s, l) => s + Number(l.amount || 0), 0);
  if (!near(forfeitInr, forfeitLedger, 0.05)) bad.push(`FORFEIT: payout lines forfeit Rs ${forfeitInr} but company ledger holds Rs ${forfeitLedger}`);
  for (const w of withdrawals.filter((x) => x.auto)) if (withdrawals.filter((x) => x.auto && x.userId === w.userId && x.runId === w.runId).length > 1) bad.push(`PAYOUT: duplicate transfer request for ${w.userId} in ${w.runId}`);
  // 6. BV conservation per member: earned = balance still held + paid out + forfeited
  const earned = new Map(); for (const c of commissions) earned.set(c.beneficiaryId, (earned.get(c.beneficiaryId) || 0) + Number(c.bvAmount || 0));
  const gone = new Map(); for (const run of runs.filter((r) => r.status === 'done')) for (const l of run.lines || []) if (l.withdrawalId) gone.set(l.uid, (gone.get(l.uid) || 0) + Number(l.payBv || 0) + Number(l.forfeitBv || 0));
  const converted = new Map(); for (const c of await d.collection('conversions').find({ source: { $ne: 'auto_payout' } }).toArray()) converted.set(c.userId, (converted.get(c.userId) || 0) + Number(c.bvAmount || 0));
  for (const m of members) {
    if (Number(m.commissionBvBalance || 0) < -1e-6) bad.push(`BALANCE: ${m.username || m.name} commission balance is negative (${m.commissionBvBalance})`);
    const expected = (earned.get(m.uid) || 0) - (gone.get(m.uid) || 0) - (converted.get(m.uid) || 0);
    if (!near(m.commissionBvBalance || 0, expected, 0.01)) bad.push(`BALANCE: ${m.username || m.name} balance ${m.commissionBvBalance} but earned - paid - forfeited = ${expected}`);
    if (Number(m.convertedIncentiveBalance || 0) < -0.005) bad.push(`BALANCE: ${m.username || m.name} rupee balance negative`);
  }
  // 7. one payment per live UTR
  const utrs = new Map(); for (const t of txns.filter((x) => x.utr && x.status !== 'rejected')) utrs.set(t.utr, (utrs.get(t.utr) || 0) + 1);
  for (const [u, n] of utrs) if (n > 1) bad.push(`UTR: ${u} used by ${n} live payments`);
  // 8. at most 5 accounts per phone
  const phones = new Map(); for (const m of members.filter((x) => x.phone)) phones.set(m.phone, (phones.get(m.phone) || 0) + 1);
  for (const [p, n] of phones) if (n > 5) bad.push(`PHONE: ${p} has ${n} accounts`);
  return { violations: bad, stats, ok: bad.length === 0 };
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const r = await runAudit(); console.log(JSON.stringify(r, null, 2)); await closeDb(); process.exit(r.ok ? 0 : 1);
}
