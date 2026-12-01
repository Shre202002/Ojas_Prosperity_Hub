import { NextRequest, NextResponse } from 'next/server';
import { getMongoClient, getMongoDb } from '@/lib/mongodb';
import { requireUser } from '@/lib/server-auth';
import { getPackageConfig } from '@/lib/package-config';
import { autoMatchForOwner, createMatchingLots } from '@/lib/matching';
import { isActivated } from '@/lib/activation';
import { creditDirectSponsor, rollUpBv } from '@/lib/network-activation';
import { recordWalletTransaction, purchaseEntries } from '@/lib/wallet-transactions';
import { resolveTarget } from '@/lib/member-target';

export const runtime = 'nodejs';
class HttpError extends Error { constructor(public status: number, message: string) { super(message); } }
const MAX_ACCOUNTS_PER_PHONE = 5;

/** Activates a free-signup member once they have a phone number, a paid plan and all 3 KYC documents on file. */
export async function POST(request: NextRequest) {
  try {
    const token = await requireUser(request);
    const body = await request.json();
    const uid = await resolveTarget(token.uid, body.memberId);
    const phone = String(body.phone || '').trim();
    const paymentOrderId = String(body.paymentOrderId || '');
    const packageId = String(body.packageId || '');
    if (!/^\+\d{8,15}$/.test(phone)) throw new HttpError(400, 'A valid phone number is required.');
    const pkg = await getPackageConfig(packageId);
    if (!pkg) throw new HttpError(400, 'A valid package is required.');
    if (!paymentOrderId) throw new HttpError(400, 'A verified payment is required.');

    const db = await getMongoDb();
    const session = (await getMongoClient()).startSession();
    try {
      await session.withTransaction(async () => {
        const distributors = db.collection<any>('distributors');
        const me = await distributors.findOne({ uid }, { session });
        if (!me) throw new HttpError(400, 'Member profile not found.');
        if (isActivated(me)) throw new HttpError(400, 'Your account is already activated.');
        if (await distributors.countDocuments({ phone, uid: { $ne: uid } }, { session }) >= MAX_ACCOUNTS_PER_PHONE) throw new HttpError(400, `This phone number already has ${MAX_ACCOUNTS_PER_PHONE} accounts. Please use a different number.`);

        const payment: any = await db.collection('transactions').findOne({ _id: paymentOrderId as any }, { session });
        if (!payment || payment.status !== 'paid') throw new HttpError(400, 'Payment has not been verified.');
        if (payment.packageId !== packageId) throw new HttpError(400, 'Payment package does not match.');
        if (payment.distributorId !== uid) throw new HttpError(400, 'This payment belongs to another account.');

        const kyc: any = await db.collection('kycSubmissions').findOne({ distributorId: uid }, { sort: { submittedAt: -1 }, session });
        if (!kyc?.idProof || !kyc?.addressProof || !kyc?.selfie) throw new HttpError(400, 'Please upload all 3 KYC documents first.');

        const now = new Date();
        await distributors.updateOne({ uid }, { $set: { packageId, bvBalance: pkg.bv, phone, activatedAt: now, updatedAt: now } }, { session });
        for (const entry of purchaseEntries({ userId: uid, orderId: paymentOrderId, paymentId: payment.razorpayPaymentId ?? payment.utr, packageId, priceInr: Number(payment.priceAtPurchase ?? payment.priceAtQuote ?? Number(payment.amount || 0) / 100), bv: pkg.bv, rate: payment.rateAtPurchase ?? payment.rateAtQuote, at: payment.capturedAt || now })) await recordWalletTransaction(entry, session);
        // Signup already counted this member in the upline's team size; activation adds their BV and starts the income flows.
        await rollUpBv(db, session, me, pkg.bv);
        if (me.parentId && me.position) await createMatchingLots({ db, session, ownerIds: [me.parentId], side: me.position, sourceUserId: uid, sourceTransactionId: paymentOrderId, packageId, bvAmount: pkg.bv, createdAt: now });
        // The parent is paid the matching bonus the moment an equal left/right pair exists; no manual redeem.
        if (me.parentId) await autoMatchForOwner({ db, session, ownerId: me.parentId });
        if (me.sponsorId) await creditDirectSponsor({ db, session, sponsorId: me.sponsorId, buyerId: uid, paymentOrderId, packageId, bv: pkg.bv, bvRate: Number(pkg.bvRate || 1), now });
      });
    } finally { await session.endSession(); }
    return NextResponse.json({ success: true });
  } catch (error: any) {
    if (error instanceof HttpError) return NextResponse.json({ error: error.message }, { status: error.status });
    return NextResponse.json({ error: error?.message || 'Could not activate your account.' }, { status: error?.message?.includes('Authentication') ? 401 : 500 });
  }
}
