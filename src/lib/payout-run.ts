import { ObjectId } from 'mongodb';
import { getMongoClient, getMongoDb } from './mongodb';
import { getActiveBvRate } from './package-config';
import { isActivated } from './activation';
import { feeBreakdown } from './wallet-fees';
import { appendCompanyLedger } from './company-ledger';
import { recordWalletTransaction, conversionEntries, withdrawalEntry } from './wallet-transactions';
import { notify, notifyAdmins } from './notifications';

const HALF_DAY = 12 * 3_600_000, IST_OFFSET = 19_800_000;
const round2 = (v: number) => Math.round(v * 100) / 100;
const roundBv = (v: number) => Math.round(v * 1e6) / 1e6;
export const SLOT_PATTERN = /^\d{4}-\d{2}-\d{2}T(00|12)$/;

/** The payout slot a moment belongs to: IST date + "12" (noon run) or "00" (midnight run), e.g. 2026-12-18T12. */
export function slotIdFor(at = new Date()) {
  const ist = new Date(at.getTime() + IST_OFFSET);
  return `${ist.toISOString().slice(0, 10)}T${ist.getUTCHours() >= 12 ? '12' : '00'}`;
}
/** When the next automatic payout happens (the next IST noon or midnight). */
export const nextPayoutAt = (from = new Date()) => new Date((Math.floor((from.getTime() + IST_OFFSET) / HALF_DAY) + 1) * HALF_DAY - IST_OFFSET);

export type PayoutLine = { uid: string; name: string; upi: string | null; planId: string | null; balanceBv: number; capBv: number | null; payBv: number; forfeitBv: number; grossInr: number; feesInr: number; netInr: number; carriedInr: number; sendInr: number; withdrawalId: string | null; skipped?: string };

/**
 * Automatic payout for one slot. For every activated member with earned commission BV: pay up to the plan's capping (rupees per payout),
 * take the 15% deductions, create a transfer request to the member's UPI, and send everything above the cap to the company fund.
 * Safe to call again for the same slot: a member already paid in a slot is never paid twice.
 */
export async function runPayouts(slotId: string) {
  const db = await getMongoDb();
  const runs = db.collection<any>('payoutRuns');
  const existing = await runs.findOne({ _id: slotId as any });
  if (existing?.status === 'done') return { slotId, alreadyRun: true, run: existing };
  if (existing?.status === 'running' && Date.now() - new Date(existing.startedAt).getTime() < 10 * 60_000) return { slotId, busy: true, run: existing };
  const startedAt = new Date();
  await runs.updateOne({ _id: slotId as any }, { $set: { status: 'running', startedAt }, $setOnInsert: { createdAt: startedAt } }, { upsert: true });

  const rate = Number((await getActiveBvRate()).rate);
  const packages = new Map((await db.collection<any>('packages').find({}).toArray()).map((p: any) => [p.id, p]));
  const candidates = await db.collection<any>('distributors').find({ $or: [{ commissionBvBalance: { $gt: 0 } }, { convertedIncentiveBalance: { $gt: 0 } }] }).toArray();
  const lines: PayoutLine[] = [];
  const client = await getMongoClient();

  for (const d of candidates) {
    const base = { uid: d.uid, name: d.name || '', upi: d.payoutUpi || null, planId: d.packageId || null };
    const skip = (reason: string): PayoutLine => ({ ...base, balanceBv: Number(d.commissionBvBalance || 0), capBv: null, payBv: 0, forfeitBv: 0, grossInr: 0, feesInr: 0, netInr: 0, carriedInr: 0, sendInr: 0, withdrawalId: null, skipped: reason });
    if (d.rank === 'Admin') { continue; }
    if (!isActivated(d)) { lines.push(skip('not_activated')); continue; }
    if (!d.payoutUpi) { lines.push(skip('no_upi')); continue; }
    const payoutKey = `${slotId}:${d.uid}`;
    if (await db.collection('withdrawals').findOne({ payoutKey }, { projection: { _id: 1 } })) continue;

    const balanceBv = roundBv(Number(d.commissionBvBalance || 0));
    const carriedInr = round2(Number(d.convertedIncentiveBalance || 0)); // money returned by a rejected earlier transfer
    const capInr = Number(packages.get(d.packageId)?.cappingInr) > 0 ? Number(packages.get(d.packageId).cappingInr) : null;
    const capBv = capInr ? roundBv(capInr / rate) : null;
    const payBv = capBv === null ? balanceBv : Math.min(balanceBv, capBv);
    const forfeitBv = roundBv(balanceBv - payBv), forfeitInr = round2(forfeitBv * rate);
    const grossInr = round2(payBv * rate), fees = feeBreakdown(grossInr);
    const sendInr = round2(fees.net + carriedInr);
    if (sendInr <= 0 && forfeitBv <= 0) continue;

    const conversionId = new ObjectId(), withdrawalId = new ObjectId(), now = new Date();
    const session = client.startSession();
    try {
      await session.withTransaction(async () => {
        const debited = await db.collection<any>('distributors').updateOne(
          { uid: d.uid, commissionBvBalance: { $gte: balanceBv }, convertedIncentiveBalance: { $gte: carriedInr } },
          { $inc: { commissionBvBalance: -balanceBv, convertedIncentiveBalance: -carriedInr }, $set: { updatedAt: now } }, { session });
        if (!debited.modifiedCount) throw new Error('Balance changed during the run.');
        if (payBv > 0) {
          const [admin, tds, ebs] = ['admin', 'tds', 'ebs'].map((k) => fees.lines.find((l) => l.key === k)!.amount);
          await db.collection<any>('conversions').insertOne({ _id: conversionId, userId: d.uid, source: 'auto_payout', runId: slotId, bvAmount: payBv, rate, grossInr: fees.gross, adminFee: admin, tdsFee: tds, ebsFee: ebs, totalFee: fees.totalFee, netInr: fees.net, createdAt: now }, { session });
          for (const entry of conversionEntries({ userId: d.uid, conversionId: conversionId.toHexString(), bv: payBv, rate, rupees: fees.net, fees: { gross: fees.gross, admin, tds, ebs, totalFee: fees.totalFee }, at: now })) await recordWalletTransaction(entry, session);
          for (const [key, value] of [['admin', admin], ['tds', tds], ['ebs', ebs]] as const) if (value > 0) await appendCompanyLedger({ entryType: `conversion_fee_${key}` as any, direction: 'credit', amount: value, referenceCollection: 'conversions', referenceId: `${conversionId.toHexString()}:${key}`, userId: d.uid, description: `${key.toUpperCase()} deduction on automatic payout ${slotId}` }, session);
        }
        if (forfeitInr > 0) await appendCompanyLedger({ entryType: 'capping_forfeit', direction: 'credit', amount: forfeitInr, referenceCollection: 'payoutRuns', referenceId: payoutKey, userId: d.uid, bv: forfeitBv, description: `Earnings above the plan capping (${slotId})` }, session);
        if (sendInr > 0) {
          await db.collection<any>('withdrawals').insertOne({ _id: withdrawalId, userId: d.uid, amount: sendInr, method: 'upi', accountDetails: { upi: d.payoutUpi }, status: 'pending', createdAt: now, auto: true, runId: slotId, payoutKey, earnedBv: balanceBv, paidBv: payBv, forfeitBv, forfeitInr, capInr, grossInr, feesInr: fees.totalFee, netInr: fees.net, carriedInr }, { session });
          await recordWalletTransaction(withdrawalEntry({ userId: d.uid, withdrawalId: String(withdrawalId), amount: sendInr, upi: d.payoutUpi, method: 'upi', status: 'pending', at: now }), session);
        }
      });
    } catch (error: any) {
      lines.push(skip(`failed: ${error?.message || 'error'}`)); continue;
    } finally { await session.endSession(); }

    lines.push({ ...base, balanceBv, capBv, payBv, forfeitBv, grossInr, feesInr: fees.totalFee, netInr: fees.net, carriedInr, sendInr, withdrawalId: sendInr > 0 ? String(withdrawalId) : null });
    await notify(d.uid, { type: 'payout_created', title: 'Your payout is on its way', body: `₹${sendInr.toLocaleString('en-IN')} will be sent to ${d.payoutUpi}.${forfeitInr > 0 ? ` ₹${forfeitInr.toLocaleString('en-IN')} of your earnings was above your plan's capping and went to the company fund.` : ''}`, link: '/dashboard/wallet' });
  }

  const paid = lines.filter((l) => l.withdrawalId);
  const totals = { members: paid.length, grossInr: round2(paid.reduce((s, l) => s + l.grossInr, 0)), feesInr: round2(paid.reduce((s, l) => s + l.feesInr, 0)), sendInr: round2(paid.reduce((s, l) => s + l.sendInr, 0)), forfeitBv: roundBv(lines.reduce((s, l) => s + l.forfeitBv, 0)), forfeitInr: round2(lines.reduce((s, l) => s + l.forfeitBv * rate, 0)), skipped: lines.filter((l) => l.skipped).length };
  const run = { _id: slotId, status: 'done', startedAt, finishedAt: new Date(), rate, totals, lines };
  await runs.updateOne({ _id: slotId as any }, { $set: { status: 'done', finishedAt: run.finishedAt, rate, totals, lines } });
  if (paid.length) await notifyAdmins({ type: 'payouts_ready', title: 'Payouts to transfer', body: `${paid.length} member payout${paid.length > 1 ? 's' : ''} (₹${totals.sendInr.toLocaleString('en-IN')}) are waiting on the Withdrawals tab.`, link: '/dashboard/admin/withdrawals' });
  return { slotId, alreadyRun: false, run };
}
