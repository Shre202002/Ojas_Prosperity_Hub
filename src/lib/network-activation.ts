import type { ClientSession, Db } from 'mongodb';
import { appendCompanyLedger } from './company-ledger';
import { recordWalletTransaction, directCommissionEntry } from './wallet-transactions';

/** Adds `bv` to the `${position}BV` of every ancestor of `member`, on the side the branch hangs from (counts are handled separately). */
export async function rollUpBv(db: Db, session: ClientSession, member: any, bv: number) {
  const distributors = db.collection<any>('distributors');
  let node = member;
  while (node?.parentId && node.position) {
    await distributors.updateOne({ uid: node.parentId }, { $inc: { [`${node.position}BV`]: bv } }, { session });
    node = await distributors.findOne({ uid: node.parentId }, { session });
  }
}

/** Direct sponsor bonus (10% of package BV). Idempotent on `${paymentOrderId}:direct-sponsor`. */
export async function creditDirectSponsor({ db, session, sponsorId, buyerId, paymentOrderId, packageId, bv, bvRate, now }: {
  db: Db; session: ClientSession; sponsorId: string; buyerId: string; paymentOrderId: string; packageId: string; bv: number; bvRate: number; now: Date;
}) {
  const commissionKey = `${paymentOrderId}:direct-sponsor`;
  if (await db.collection('commissions').findOne({ commissionKey }, { session })) return;
  const commissionBV = bv * 0.1;
  const rateAtEarn = Number(bvRate || 1);
  const commissionAmount = commissionBV * rateAtEarn;
  await db.collection('distributors').updateOne({ uid: sponsorId }, { $inc: { commissionBvBalance: commissionBV }, $set: { updatedAt: now } }, { session });
  await db.collection('commissions').insertOne({ commissionKey, commissionType: 'direct_sponsor', beneficiaryId: sponsorId, sourceUserId: buyerId, paymentOrderId, packageId, bv: commissionBV, bvAmount: commissionBV, commissionRate: 0.1, rateAtEarn, commissionAmount, status: 'credited', createdAt: now }, { session });
  await recordWalletTransaction(directCommissionEntry({ beneficiaryId: sponsorId, buyerId, commissionKey, bv: commissionBV, rate: rateAtEarn, amountInr: commissionAmount, packageId, orderId: paymentOrderId, at: now }), session);
  await appendCompanyLedger({ entryType: 'commission_payout', direction: 'debit', amount: commissionAmount, referenceCollection: 'commissions', referenceId: commissionKey, userId: sponsorId, packageId, bv: commissionBV, description: `Commission payout for ${packageId}` }, session);
}
