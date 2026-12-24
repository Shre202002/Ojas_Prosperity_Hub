import type { ClientSession, Db } from 'mongodb';
import { getActiveBvRate } from './package-config';
import { collection } from './mongodb';
import { appendCompanyLedger } from './company-ledger';
import { recordWalletTransaction, matchingCommissionEntry } from './wallet-transactions';

export const MATCHING_RATE = 0.15; // default; Super Admin can override via settings.matchingRate
export const MATCHING_LEVELS = 10; // default; Super Admin can override via settings.matchingLevels
export const MAX_MATCHING_LEVELS = 50;

async function platformSettings() { return (await collection<any>('settings')).findOne({ _id: 'platform' }); }
export async function getMatchingRate() {
  const rate = Number((await platformSettings())?.matchingRate);
  return Number.isFinite(rate) && rate > 0 && rate <= 1 ? rate : MATCHING_RATE;
}
/** How many levels above a buyer still earn matching from that purchase. */
export async function getMatchingLevels() {
  const levels = Number((await platformSettings())?.matchingLevels);
  return Number.isInteger(levels) && levels >= 1 && levels <= MAX_MATCHING_LEVELS ? levels : MATCHING_LEVELS;
}
export type MatchingSide = 'left' | 'right';

/** Credits `fresh` newly matched BV (on each side) to one member. Returns null if that commission key was already credited. */
export async function creditMatching({ db, session, uid, fresh, matched, commissionKey, level, sourceUserIds, matchingRate, rateAtEarn, now }: { db: Db; session: ClientSession; uid: string; fresh: number; matched: number; commissionKey: string; level: number | null; sourceUserIds: string[]; matchingRate: number; rateAtEarn: number; now: Date }) {
  if (await db.collection('commissions').findOne({ commissionKey }, { session })) return null;
  const bonusBv = fresh * 2 * matchingRate;
  const commissionAmount = bonusBv * rateAtEarn;
  await db.collection('distributors').updateOne({ uid }, { $set: { matchedBv: matched, updatedAt: now }, $inc: { commissionBvBalance: bonusBv } }, { session });
  const commission = { commissionKey, commissionType: 'matching', matchingId: commissionKey, beneficiaryId: uid, sourceUserIds, level, matchedLeftBv: fresh, matchedRightBv: fresh, bvAmount: bonusBv, commissionRate: matchingRate, rateAtEarn, commissionAmount, status: 'credited', createdAt: now };
  await db.collection('commissions').insertOne(commission, { session });
  await recordWalletTransaction(matchingCommissionEntry({ beneficiaryId: uid, commissionKey, bv: bonusBv, rate: rateAtEarn, amountInr: commissionAmount, matchedBv: fresh * 2, sourceUserIds, at: now }), session);
  await appendCompanyLedger({ entryType: 'commission_payout', direction: 'debit', amount: commissionAmount, referenceCollection: 'commissions', referenceId: commissionKey, userId: uid, bv: bonusBv, description: `Matching bonus for ${fresh * 2} BV` }, session);
  return commission;
}

/**
 * Volume matching for the whole upline (call inside the buyer's transaction).
 * Each of the nearest N ancestors gets the buyer's BV added to the leg the buyer hangs from; whatever
 * volume is now matched on both legs (and not paid before) earns `matchingRate` on each side.
 * The bigger leg's extra stays as carry-forward. Idempotent per ancestor on `matching:{uid}:{matchedTotal}`.
 */
export async function addMatchingVolume({ db, session, buyer, bv, now = new Date() }: { db: Db; session: ClientSession; buyer: any; bv: number; now?: Date }) {
  if (!(bv > 0)) return [];
  const [levels, matchingRate, rateRecord] = await Promise.all([getMatchingLevels(), getMatchingRate(), getActiveBvRate()]);
  const rateAtEarn = Number(rateRecord.rate);
  const distributors = db.collection<any>('distributors');
  const made: any[] = [];
  let node = buyer;
  for (let level = 1; level <= levels && node?.parentId && node.position; level++) {
    const side: MatchingSide = node.position;
    const ancestor = await distributors.findOneAndUpdate({ uid: node.parentId }, { $inc: { [side === 'left' ? 'matchLeftBv' : 'matchRightBv']: bv } }, { returnDocument: 'after', session });
    if (!ancestor) break;
    const matched = Math.min(Number(ancestor.matchLeftBv || 0), Number(ancestor.matchRightBv || 0));
    const fresh = matched - Number(ancestor.matchedBv || 0);
    if (fresh > 0.000001) {
      const commission = await creditMatching({ db, session, uid: ancestor.uid, fresh, matched, commissionKey: `matching:${ancestor.uid}:${matched}`, level, sourceUserIds: [buyer.uid], matchingRate, rateAtEarn, now });
      if (commission) made.push(commission);
    }
    node = ancestor;
  }
  return made;
}

/** Undoes addMatchingVolume for a member who is being removed. Throws (so the transaction aborts) if that volume was already matched and paid. */
export async function removeMatchingVolume({ db, session, member, bv }: { db: Db; session: ClientSession; member: any; bv: number }) {
  if (!(bv > 0)) return;
  const levels = await getMatchingLevels();
  const distributors = db.collection<any>('distributors');
  let node = member;
  for (let level = 1; level <= levels && node?.parentId && node.position; level++) {
    const ancestor = await distributors.findOneAndUpdate({ uid: node.parentId }, { $inc: { [node.position === 'left' ? 'matchLeftBv' : 'matchRightBv']: -bv } }, { returnDocument: 'after', session });
    if (!ancestor) break;
    if (Number(ancestor.matchedBv || 0) > Math.min(Number(ancestor.matchLeftBv || 0), Number(ancestor.matchRightBv || 0)) + 0.000001) throw new Error('This member\'s BV was already matched, so they cannot be deleted.');
    node = ancestor;
  }
}

/** What a member sees: leg volumes inside the matching depth, what is matched, and what waits on the bigger leg. */
export function matchingSummary(distributor: any) {
  const left = Number(distributor?.matchLeftBv || 0), right = Number(distributor?.matchRightBv || 0), matched = Number(distributor?.matchedBv || 0);
  const carrySide: MatchingSide | null = left === right ? null : left > right ? 'left' : 'right';
  return { leftBv: left, rightBv: right, matchedBv: matched, carrySide, carryBv: Math.abs(left - right) };
}
