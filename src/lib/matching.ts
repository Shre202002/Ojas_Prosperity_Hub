import type { ClientSession, Db, ObjectId } from 'mongodb';
import { ObjectId as MongoObjectId } from 'mongodb';
import { getActiveBvRate } from './package-config';
import { collection, getMongoClient, getMongoDb } from './mongodb';
import { appendCompanyLedger } from './company-ledger';
import { recordWalletTransaction, matchingCommissionEntry } from './wallet-transactions';

export const MATCHING_RATE = 0.15; // default; Super Admin can override via settings.matchingRate
export async function getMatchingRate() {
  const settings = await (await collection<any>('settings')).findOne({ _id: 'platform' });
  const rate = Number(settings?.matchingRate);
  return Number.isFinite(rate) && rate > 0 && rate <= 1 ? rate : MATCHING_RATE;
}
export type MatchingSide = 'left' | 'right';

export type MatchingLot = {
  _id: ObjectId;
  ownerId: string;
  side: MatchingSide;
  sourceUserId: string;
  sourceTransactionId: string;
  packageId: string;
  bvAmount: number;
  status: 'available' | 'consumed';
  createdAt: Date;
  consumedAt?: Date;
  matchingId?: string;
};

export async function createMatchingLots({ db, session, ownerIds, side, sourceUserId, sourceTransactionId, packageId, bvAmount, createdAt }: {
  db: Db; session: ClientSession; ownerIds: string[]; side: MatchingSide; sourceUserId: string; sourceTransactionId: string; packageId: string; bvAmount: number; createdAt: Date;
}) {
  const lots = db.collection<MatchingLot>('matchingLots');
  for (const ownerId of [...new Set(ownerIds)]) {
    await lots.updateOne(
      { ownerId, sourceTransactionId, side },
      { $setOnInsert: { ownerId, side, sourceUserId, sourceTransactionId, packageId, bvAmount, status: 'available', createdAt } },
      { upsert: true, session },
    );
  }
}

export function parseLotIds(values: unknown) {
  if (!Array.isArray(values) || values.length === 0 || values.length > 100) throw new Error('Select at least one and no more than 100 lots per side.');
  const ids = values.map(value => String(value));
  if (ids.some(id => !MongoObjectId.isValid(id)) || new Set(ids).size !== ids.length) throw new Error('Invalid or duplicate matching lot selection.');
  return ids.map(id => new MongoObjectId(id));
}

export async function createMatchingCommission({ db, session, beneficiaryId, leftLotIds, rightLotIds }: {
  db: Db; session: ClientSession; beneficiaryId: string; leftLotIds: ObjectId[]; rightLotIds: ObjectId[];
}) {
  const lots = db.collection<MatchingLot>('matchingLots');
  const allIds = [...leftLotIds, ...rightLotIds];
  const selected = await lots.find({ _id: { $in: allIds }, ownerId: beneficiaryId, status: 'available' }, { session }).toArray();
  if (selected.length !== allIds.length) throw new Error('One or more selected lots are unavailable or do not belong to you.');
  const left = selected.filter(lot => leftLotIds.some(id => id.equals(lot._id)));
  const right = selected.filter(lot => rightLotIds.some(id => id.equals(lot._id)));
  const leftBv = left.reduce((sum, lot) => sum + Number(lot.bvAmount || 0), 0);
  const rightBv = right.reduce((sum, lot) => sum + Number(lot.bvAmount || 0), 0);
  if (!leftBv || Math.abs(leftBv - rightBv) > 0.000001) throw new Error('Selected left and right lots must have exactly equal BV. Packages cannot be split.');
  const matchingId = `matching:${beneficiaryId}:${allIds.map(id => id.toHexString()).sort().join(',')}`;
  const existing = await db.collection('commissions').findOne({ commissionKey: matchingId }, { session });
  if (existing) return existing;
  const now = new Date();
  const consumed = await lots.updateMany({ _id: { $in: allIds }, ownerId: beneficiaryId, status: 'available' }, { $set: { status: 'consumed', consumedAt: now, matchingId } }, { session });
  if (consumed.modifiedCount !== allIds.length) throw new Error('Matching lots changed. Please refresh and retry.');
  const rateRecord = await getActiveBvRate();
  const rateAtEarn = Number(rateRecord.rate);
  const matchedBv = leftBv + rightBv;
  const matchingRate = await getMatchingRate();
  const commissionAmount = matchedBv * matchingRate * rateAtEarn;
  const sourceUserIds = [...new Set(selected.map(lot => lot.sourceUserId))];
  await db.collection('distributors').updateOne({ uid: beneficiaryId }, { $inc: { commissionBvBalance: matchedBv * matchingRate }, $set: { updatedAt: now } }, { session });
  const commission = { commissionKey: matchingId, commissionType: 'matching', matchingId, beneficiaryId, sourceUserIds, leftLotIds: leftLotIds.map(id => id.toHexString()), rightLotIds: rightLotIds.map(id => id.toHexString()), matchedLeftBv: leftBv, matchedRightBv: rightBv, bvAmount: matchedBv * matchingRate, commissionRate: matchingRate, rateAtEarn, commissionAmount, status: 'credited', createdAt: now };
  await db.collection('commissions').insertOne(commission, { session });
  await recordWalletTransaction(matchingCommissionEntry({ beneficiaryId, commissionKey: matchingId, bv: commission.bvAmount, rate: rateAtEarn, amountInr: commissionAmount, matchedBv, sourceUserIds, at: now }), session);
  await appendCompanyLedger({ entryType: 'commission_payout', direction: 'debit', amount: commissionAmount, referenceCollection: 'commissions', referenceId: matchingId, userId: beneficiaryId, bv: commission.bvAmount, description: `Matching bonus for ${matchedBv} BV` }, session);
  return commission;
}

/** Equal-BV left/right pairs among a member's available lots, oldest first (whole lots only, no splitting). */
function equalPairs(lots: MatchingLot[]) {
  const rights = lots.filter(lot => lot.side === 'right');
  const used = new Set<string>();
  const pairs: { left: MatchingLot; right: MatchingLot }[] = [];
  for (const left of lots.filter(lot => lot.side === 'left')) {
    const match = rights.find(right => !used.has(String(right._id)) && Number(right.bvAmount) === Number(left.bvAmount));
    if (!match) continue;
    used.add(String(match._id));
    pairs.push({ left, right: match });
  }
  return pairs;
}

/** Credits the matching bonus for every equal left/right pair the member has (call inside a transaction). Each pair reuses createMatchingCommission, so it is idempotent. */
export async function autoMatchForOwner({ db, session, ownerId }: { db: Db; session: ClientSession; ownerId: string }) {
  const lots = await db.collection<MatchingLot>('matchingLots').find({ ownerId, status: 'available' }, { session, sort: { createdAt: 1, _id: 1 }, limit: 500 }).toArray();
  const made: any[] = [];
  for (const { left, right } of equalPairs(lots)) made.push(await createMatchingCommission({ db, session, beneficiaryId: ownerId, leftLotIds: [left._id as any], rightLotIds: [right._id as any] }));
  return made;
}

/** Catch-up for lots created before automatic matching existed: only opens a transaction when an equal pair is actually waiting. */
export async function autoMatchWithTransaction(ownerId: string) {
  const db = await getMongoDb();
  const lots = await db.collection<MatchingLot>('matchingLots').find({ ownerId, status: 'available' }, { sort: { createdAt: 1, _id: 1 }, limit: 500 }).toArray();
  if (!equalPairs(lots).length) return [];
  const session = (await getMongoClient()).startSession();
  let made: any[] = [];
  try { await session.withTransaction(async () => { made = await autoMatchForOwner({ db, session, ownerId }); }); } finally { await session.endSession(); }
  return made;
}
