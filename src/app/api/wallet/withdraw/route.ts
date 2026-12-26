import { NextRequest, NextResponse } from 'next/server';
import { isActivated } from '@/lib/activation';
import { ObjectId } from 'mongodb';
import { requireUser } from '@/lib/server-auth';
import { collection, getMongoClient, getMongoDb, startRetrySession } from '@/lib/mongodb';
import { getTransferLock, getWithdrawalSettings, round2, UPI_PATTERN } from '@/lib/withdrawal-limits';
import { recordWalletTransaction, withdrawalEntry } from '@/lib/wallet-transactions';
import { notifyAdmins } from '@/lib/notifications';

export const runtime = 'nodejs';

class WithdrawalError extends Error {}
const inr = (value: number) => `₹${value.toLocaleString('en-IN')}`;
const IFSC = /^[A-Z]{4}0[A-Z0-9]{6}$/;

/** Member's transfer requests and whether they can request another one right now. */
export async function GET(request: NextRequest) {
  try {
    const session = await requireUser(request);
    const { cap, min } = await getWithdrawalSettings();
    const [rows, lock] = await Promise.all([
      (await collection<any>('withdrawals')).find({ userId: session.uid }).sort({ createdAt: -1 }).limit(50).toArray(),
      getTransferLock(session.uid),
    ]);
    const data = rows.map((w: any) => ({ id: String(w._id), amount: w.amount, method: w.method || 'upi', accountDetails: w.accountDetails, status: w.status, createdAt: w.createdAt, paidAt: w.paidAt || null, transactionId: w.transactionId || null, hasProof: Boolean(w.proof?.url), auto: Boolean(w.auto), runId: w.runId || null, earnedBv: w.earnedBv ?? null, forfeitBv: w.forfeitBv ?? null, forfeitInr: w.forfeitInr ?? null, grossInr: w.grossInr ?? null, feesInr: w.feesInr ?? null, rejectionReason: w.status === 'rejected' || w.status === 'failed' ? (w.payoutError || null) : null }));
    return NextResponse.json({ data, limits: { max: cap, min, ...lock } });
  } catch (e: any) { return NextResponse.json({ error: e.message }, { status: 401 }); }
}

/** Creates a manual transfer request. The INR wallet is debited now (so it cannot be spent twice) and refunded if the request is rejected. */
export async function POST(request: NextRequest) {
  try {
    if (process.env.ALLOW_MANUAL_PAYOUTS !== '1') return NextResponse.json({ error: 'Payouts are automatic at 12 noon and 12 midnight. Nothing to do here.' }, { status: 403 });
    const session = await requireUser(request);
    const body = await request.json();
    const raw = Number(body.amount);
    const amount = round2(raw);
    if (!Number.isFinite(raw) || raw <= 0 || Math.abs(raw * 100 - Math.round(raw * 100)) > 1e-6) throw new WithdrawalError('Enter a valid amount with at most 2 decimals.');

    const method = body.method === 'bank' ? 'bank' : 'upi';
    let accountDetails: Record<string, string>;
    if (method === 'upi') {
      const upi = String(body.accountDetails?.upi || '').trim().toLowerCase();
      if (!UPI_PATTERN.test(upi)) throw new WithdrawalError('Enter a valid UPI ID, for example name@bank.');
      accountDetails = { upi };
    } else {
      const holderName = String(body.accountDetails?.holderName || '').trim().slice(0, 80);
      const accountNumber = String(body.accountDetails?.accountNumber || '').replace(/\s/g, '');
      const ifsc = String(body.accountDetails?.ifsc || '').trim().toUpperCase();
      if (holderName.length < 2) throw new WithdrawalError('Enter the account holder name.');
      if (!/^\d{9,18}$/.test(accountNumber)) throw new WithdrawalError('Enter a valid bank account number (9 to 18 digits).');
      if (!IFSC.test(ifsc)) throw new WithdrawalError('Enter a valid IFSC code, for example SBIN0001234.');
      accountDetails = { holderName, accountNumber, ifsc };
    }

    const { cap, min } = await getWithdrawalSettings();
    if (amount < min) throw new WithdrawalError(`The minimum transfer is ${inr(min)}.`);
    if (amount > cap) throw new WithdrawalError(`The maximum per transfer is ${inr(cap)}.`);

    const distributor = await (await collection<any>('distributors')).findOne({ uid: session.uid });
    if (!distributor) throw new WithdrawalError('Distributor profile not found.');
    if (!isActivated(distributor)) throw new WithdrawalError('Activate your account before withdrawing.');
    if (distributor.rank !== 'Admin' && distributor.kycStatus !== 'verified') throw new WithdrawalError('Verified KYC is required before withdrawal.');

    const withdrawal = { _id: new ObjectId(), userId: session.uid, amount, method, accountDetails, status: 'pending', createdAt: new Date() };
    const db = await getMongoDb();
    const mongoSession = await startRetrySession();
    try {
      await mongoSession.withTransaction(async () => {
        // Debit first: it write-locks this member's document, so two simultaneous requests are serialised and the second sees the first one's request.
        const debited = await db.collection<any>('distributors').updateOne(
          { uid: session.uid, convertedIncentiveBalance: { $gte: amount } },
          { $inc: { convertedIncentiveBalance: -amount }, $set: { updatedAt: new Date() } }, { session: mongoSession });
        if (!debited.modifiedCount) throw new WithdrawalError('Insufficient INR wallet balance. Use "Get money to rupee wallet" to convert your BV first.');

        const lock = await getTransferLock(session.uid, mongoSession);
        if (lock.hasOpenRequest) throw new WithdrawalError('You already have a transfer request waiting to be processed.');
        if (lock.locked) throw new WithdrawalError(`Transfers are locked for 12 hours after a completed transfer. Next transfer available at ${lock.lockedUntil?.toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })} IST.`);

        await db.collection<any>('withdrawals').insertOne(withdrawal, { session: mongoSession });
        await recordWalletTransaction(withdrawalEntry({ userId: session.uid, withdrawalId: String(withdrawal._id), amount, upi: accountDetails.upi ?? null, method, status: 'pending', at: withdrawal.createdAt }), mongoSession);
      });
    } finally { await mongoSession.endSession(); }

    await notifyAdmins({ type: 'transfer_request', title: 'New transfer request', body: `${distributor.name || 'A member'} requested ${inr(amount)} to ${method === 'bank' ? 'a bank account' : 'UPI'}.`, link: '/dashboard/admin/withdrawals' });
    return NextResponse.json({ data: { id: String(withdrawal._id), amount, method, status: 'pending' } }, { status: 201 });
  } catch (error: any) {
    return NextResponse.json({ error: error.message || 'Transfer request failed.' }, { status: error.message?.includes('Authentication') ? 401 : 400 });
  }
}
