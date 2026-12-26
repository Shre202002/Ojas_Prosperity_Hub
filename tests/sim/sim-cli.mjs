// Command line "hands" for the role-playing agents. Every command prints plain JSON / text.
// Run:  node tests/sim/sim-cli.mjs <command> [args]       (the simulation server must be running: node tests/sim/server.mjs)
import { api, say, db, closeDb, register, join, loadUser, listUsers, adminToken, activate, submitPlan, submitUpgrade, submitRepurchase, decide, seedKyc, cron, clockNow, clockSet, clockAdvance, istText, istDate, PLANS, RATE, saveUser } from './kit.mjs';

const [cmd, ...args] = process.argv.slice(2);
const out = (v) => console.log(typeof v === 'string' ? v : JSON.stringify(v, null, 2));
const need = (n) => { if (args.length < n) throw new Error(`usage: ${HELP[cmd] || cmd}`); };
const HELP = {
  'register': 'register <username> [name]                     create an account (no sponsor yet)',
  'join': 'join <username> <referral-code> [name]          register + place under a sponsor link (free member, not yet active)',
  'links': 'links <username>                               show the member\'s left / right referral links',
  'pay': 'pay <username> <starter|growth|middle|business>   pay the plan QR and submit the UTR (waits for admin)',
  'kyc': 'kyc <username>                                 upload the 3 KYC documents (simulated)',
  'activate': 'activate <username> <plan>                     pay + KYC + admin verification in one go',
  'upgrade': 'upgrade <username> <from> <to>                pay the difference to a higher plan (waits for admin)',
  'repurchase': 'repurchase <username> [qty]                   buy products again (100 BV each, Rs 200)',
  'wallet': 'wallet <username>                              the member\'s wallet numbers and payout info',
  'matching': 'matching <username>                            left / right volume, matched, carry forward',
  'payouts-of': 'payouts-of <username>                          the member\'s transfer requests',
  'tree': 'tree [username]                                 print the tree below a member (default Super Admin)',
  'admin-pending': 'admin-pending                                  payments waiting for the Super Admin',
  'admin-verify': 'admin-verify <orderId>                         Super Admin verifies a payment',
  'admin-reject': 'admin-reject <orderId> [reason]                Super Admin rejects a payment',
  'admin-payouts': 'admin-payouts                                 list payout runs',
  'run-slot': 'run-slot                                       the hourly check: run the current 12 noon / midnight slot if due',
  'reject-payout': 'reject-payout <withdrawalId>                    Super Admin rejects a transfer request (money returns to the member)',
  'ledger': 'ledger                                         company ledger summary',
  'clock': 'clock now | advance <hours> | set "YYYY-MM-DD HH:MM" (IST)',
  'audit': 'audit                                          run the invariant checks on the whole database',
};
async function walletOf(u) {
  const d = await (await db()).collection('distributors').findOne({ uid: u.uid });
  const pk = d?.packageId ? await (await db()).collection('packages').findOne({ id: d.packageId }) : null;
  const commissions = await (await db()).collection('commissions').aggregate([{ $match: { beneficiaryId: u.uid } }, { $group: { _id: '$commissionType', bv: { $sum: '$bvAmount' }, n: { $sum: 1 } } }]).toArray();
  return { username: u.username, activated: !!d?.activatedAt, plan: d?.packageId || null, capInr: pk?.cappingInr || null, commissionBvBalance: d?.commissionBvBalance || 0, balanceInr: (d?.commissionBvBalance || 0) * RATE, earnedByType: Object.fromEntries(commissions.map((c) => [c._id, { bv: c.bv, count: c.n }])), payoutUpi: d?.payoutUpi || null, teamLeftBV: d?.leftBV || 0, teamRightBV: d?.rightBV || 0, simTime: istText(clockNow()) + ' IST' };
}
async function printTree(uid, depth = 0, seen = new Set()) {
  const d = await (await db()).collection('distributors').findOne({ uid }); if (!d || seen.has(uid) || depth > 40) return; seen.add(uid);
  out(`${'  '.repeat(depth)}${d.username || d.name} [${d.activatedAt || d.rank === 'Admin' ? d.packageId || 'active' : 'not active'}] L=${d.leftCount} R=${d.rightCount}`);
  for (const side of ['leftChildId', 'rightChildId']) if (d[side]) { out(`${'  '.repeat(depth + 1)}(${side === 'leftChildId' ? 'left' : 'right'})`); await printTree(d[side], depth + 2, seen); }
}

try {
  switch (cmd) {
    case 'register': need(1); out(await register(args[0], args[1] || args[0])); break;
    case 'join': need(2); out(await join(args[0], args[1], args[2] || args[0])); break;
    case 'links': { need(1); const u = loadUser(args[0]); out({ left: u.left, right: u.right }); break; }
    case 'pay': need(2); out({ orderId: await submitPlan(loadUser(args[0]), args[1]) }); break;
    case 'kyc': { need(1); await seedKyc(loadUser(args[0]).uid); out('KYC documents uploaded'); break; }
    case 'activate': need(2); out({ orderId: await activate(loadUser(args[0]), args[1]) }); break;
    case 'upgrade': need(3); out({ orderId: await submitUpgrade(loadUser(args[0]), args[1], args[2]) }); break;
    case 'repurchase': need(1); out({ orderId: await submitRepurchase(loadUser(args[0]), Number(args[1] || 1)) }); break;
    case 'wallet': need(1); out(await walletOf(loadUser(args[0]))); break;
    case 'matching': { need(1); const u = loadUser(args[0]); const r = await api('GET', '/api/matching', { token: u.token }); out(r.body.data ?? r.body); break; }
    case 'payouts-of': { need(1); const u = loadUser(args[0]); out(await (await db()).collection('withdrawals').find({ userId: u.uid }).sort({ createdAt: 1 }).project({ amount: 1, status: 1, auto: 1, runId: 1, 'accountDetails.upi': 1 }).toArray()); break; }
    case 'tree': { const a = await adminToken(); await printTree(args[0] ? loadUser(args[0]).uid : a.uid); break; }
    case 'admin-pending': { const a = await adminToken(); const r = await api('GET', '/api/admin/payments?status=submitted', { token: a.token }); out((r.body.data || []).map((p) => ({ orderId: p.orderId, kind: p.kind, member: p.member?.username, plan: p.packageId, bv: p.bv, expectedAmount: p.expectedAmount, amountPaid: p.amountPaid, utr: p.utr, status: p.status }))); break; }
    case 'admin-verify': need(1); { const r = await decide(args[0], 'verified'); out(say(r)); break; }
    case 'admin-reject': need(1); { const r = await decide(args[0], 'rejected', args[1] || 'rejected in simulation'); out(say(r)); break; }
    case 'admin-payouts': { const a = await adminToken(); const r = await api('GET', '/api/admin/payout-runs', { token: a.token }); out((r.body.data || []).map((x) => ({ slot: x._id, status: x.status, totals: x.totals }))); break; }
    case 'run-slot': { const r = await cron(); out(r.body); break; }
    case 'reject-payout': { need(1); const a = await adminToken(); const r = await api('PATCH', '/api/admin/withdrawals', { token: a.token, json: { id: args[0], status: 'rejected', reason: 'rejected in simulation' } }); out(say(r)); break; }
    case 'ledger': out(await (await db()).collection('companyLedger').aggregate([{ $group: { _id: { type: '$entryType', dir: '$direction' }, inr: { $sum: '$amount' }, n: { $sum: 1 } } }]).toArray()); break;
    case 'clock': {
      if (args[0] === 'advance') clockAdvance(Number(args[1])); else if (args[0] === 'set') clockSet(istDate(args[1]));
      out(`simulated time: ${istText(clockNow())} IST`); break;
    }
    case 'audit': { const { runAudit } = await import('./audit.mjs'); const r = await runAudit(); out(r); break; }
    case 'users': out(listUsers()); break;
    default: out(`Commands:\n${Object.values(HELP).join('\n')}`);
  }
} catch (e) { console.error('ERROR:', e.message); process.exitCode = 1; } finally { await closeDb(); }
