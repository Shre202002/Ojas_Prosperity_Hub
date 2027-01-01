import { NextRequest, NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/server-auth';
import { collection, getMongoClient, getMongoDb, startRetrySession } from '@/lib/mongodb';
import { appendCompanyLedger } from '@/lib/company-ledger';
import { releaseStock } from '@/lib/stock';
import { tryAutoActivate, applyUpgrade } from '@/lib/member-activation';
import { creditRepurchaseCommissions } from '@/lib/repurchase';
import { recordWalletTransaction, repurchaseEntry } from '@/lib/wallet-transactions';
import { notify } from '@/lib/notifications';

export const runtime = 'nodejs';
const PAGE_SIZE = 50;
const fail = (error: any, fallback: string) => NextResponse.json({ error: error?.message || fallback }, { status: /Authentication/.test(error?.message || '') ? 401 : /Administrator/.test(error?.message || '') ? 403 : 400 });
// User text is only ever matched literally: escape regex metacharacters before it reaches Mongo.
const literal = (value: string) => value.trim().slice(0, 80).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** QR payments from the `paymentVerifications` collection, searchable by Transaction ID and member name; waiting ones first. */
export async function GET(request: NextRequest) {
  try {
    await requireAdmin(request);
    const q = request.nextUrl.searchParams;
    const filter: Record<string, any> = {};
    const utr = literal(q.get('utr') || '');
    const name = literal(q.get('name') || '');
    const status = q.get('status') || '';
    if (utr) filter.utr = { $regex: utr.toUpperCase() };
    if (name) filter.$or = [{ memberName: { $regex: name, $options: 'i' } }, { memberUsername: { $regex: name, $options: 'i' } }];
    if (['submitted', 'verified', 'rejected'].includes(status)) filter.status = status;
    const page = Math.max(1, Math.floor(Number(q.get('page')) || 1));
    const store = await collection<any>('paymentVerifications');
    const [rows, total, pending] = await Promise.all([
      store.aggregate([{ $match: filter }, { $addFields: { _p: { $cond: [{ $eq: ['$status', 'submitted'] }, 0, 1] } } }, { $sort: { _p: 1, submittedAt: -1 } }, { $skip: (page - 1) * PAGE_SIZE }, { $limit: PAGE_SIZE }]).toArray(),
      store.countDocuments(filter),
      store.countDocuments({ status: 'submitted' }),
    ]);
    const data = rows.map((r: any) => ({ orderId: r._id, status: r.status, member: { uid: r.memberId, name: r.memberName, email: r.memberEmail, username: r.memberUsername }, packageId: r.packageId, kind: r.kind || 'activation', itemsText: r.itemsText || '', bv: r.bv, expectedAmount: r.expectedAmount, amountPaid: r.amountPaid, utr: r.utr, payerName: r.payerName, paidAt: r.paidAt, submittedAt: r.submittedAt, rejectionReason: r.rejectionReason || null, hasProof: Boolean(r.hasProof), addedBy: r.submittedBy !== r.memberId ? r.submittedBy : null }));
    return NextResponse.json({ data, total, pending, page, pageSize: PAGE_SIZE });
  } catch (error) { return fail(error, 'Could not load payments.'); }
}

export async function PATCH(request: NextRequest) {
  try {
    const { token } = await requireAdmin(request);
    const { orderId, status, reason } = await request.json();
    if (typeof orderId !== 'string' || !['verified', 'rejected'].includes(status)) throw new Error('A valid decision is required.');
    const db = await getMongoDb();
    const session = await startRetrySession();
    type RepurchaseDone = { buyerId: string; amount: number; bv: number; paid: { beneficiaryId: string; level: number; bv: number; amountInr: number }[] };
    let verifiedMember = '', repurchaseResult: RepurchaseDone | null = null, upgradeResult: { uid: string; planName: string; capInr: number } | null = null;
    try {
      await session.withTransaction(async () => {
        const transactions = db.collection<any>('transactions');
        const records = db.collection<any>('paymentVerifications');
        const t = await transactions.findOne({ _id: orderId as any, method: 'manual_qr' }, { session });
        const record = await records.findOne({ _id: orderId as any }, { session });
        if (!t || !record) throw new Error('Payment not found.');
        if (t.status !== 'submitted' || record.status !== 'submitted') throw new Error('This payment has already been decided.');
        const now = new Date();
        if (status === 'rejected') {
          const rejectionReason = String(reason || 'Payment could not be verified.').slice(0, 300);
          await transactions.updateOne({ _id: orderId as any }, { $set: { status: 'rejected', rejectionReason, verifiedBy: token.uid, updatedAt: now } }, { session });
          // Dropping liveUtr frees the Transaction ID so a corrected resubmission is allowed.
          await records.updateOne({ _id: orderId as any }, { $set: { status: 'rejected', rejectionReason, verifiedBy: token.uid, verifiedAt: now }, $unset: { liveUtr: '' } }, { session });
          // The units reserved at submission go back on the shelf.
          await releaseStock(db, session, t.stockReserved);
          return;
        }
        if (Number(t.amountPaid) + 0.5 < Number(t.priceAtQuote)) throw new Error(`The member paid ₹${t.amountPaid} but the price is ₹${t.priceAtQuote}. Reject this payment (the member can pay again) or ask for the balance.`);
        await transactions.updateOne({ _id: orderId as any }, { $set: { status: 'paid', capturedAt: now, bvAtPurchase: t.bvAtQuote, rateAtPurchase: t.rateAtQuote, priceAtPurchase: t.priceAtQuote, verifiedBy: token.uid, verifiedAt: now, updatedAt: now } }, { session });
        await records.updateOne({ _id: orderId as any }, { $set: { status: 'verified', verifiedBy: token.uid, verifiedAt: now } }, { session });
        if (t.kind === 'repurchase') {
          // Repurchase: pay the 10-level sponsor-line commission now, inside the same transaction as the verification.
          await recordWalletTransaction(repurchaseEntry({ userId: String(t.distributorId), orderId, priceInr: Number(t.priceAtQuote), bv: Number(t.bvAtQuote), at: now }), session);
          const paid = await creditRepurchaseCommissions({ db, session, buyerId: String(t.distributorId), orderId, bv: Number(t.bvAtQuote), now });
          repurchaseResult = { buyerId: String(t.distributorId), amount: Number(t.priceAtQuote), bv: Number(t.bvAtQuote), paid };
        } else if (t.kind === 'upgrade') upgradeResult = await applyUpgrade({ db, session, t, now });
        else verifiedMember = String(t.distributorId || '');
        await appendCompanyLedger({ entryType: 'purchase_revenue', direction: 'credit', amount: Number(t.priceAtQuote), referenceCollection: 'transactions', referenceId: orderId, userId: String(t.distributorId || ''), packageId: t.packageId || null, bv: t.bvAtQuote || null, description: t.kind === 'repurchase' ? `Repurchase (QR ${t.utr}): ${t.bvAtQuote} BV` : t.kind === 'upgrade' ? `Plan upgrade (QR ${t.utr}): ${t.fromPackageId} to ${t.packageId}` : `Purchase (QR ${t.utr}): ${t.packageId || 'package'}` }, session);
      });
    } finally { await session.endSession(); }
    // Payment verified: activate the member now if their phone and documents are already in (otherwise it happens when the documents arrive).
    if (verifiedMember) await tryAutoActivate(verifiedMember);
    const up = upgradeResult as { uid: string; planName: string; capInr: number } | null;
    if (up) await notify(up.uid, { type: 'plan_upgraded', title: 'Plan upgraded', body: `Your plan is now ${up.planName}${up.capInr ? ` (payout capping ₹${up.capInr.toLocaleString('en-IN')})` : ''}. The new capping applies from the next payout.`, link: '/dashboard/wallet' });
    const done = repurchaseResult as RepurchaseDone | null;
    if (done) {
      await notify(done.buyerId, { type: 'repurchase_verified', title: 'Repurchase verified', body: `Your repurchase of ${done.bv} BV (₹${done.amount.toLocaleString('en-IN')}) was verified.`, link: '/dashboard/repurchase' });
      for (const p of done.paid) await notify(p.beneficiaryId, { type: 'repurchase_commission', title: 'Repurchase commission earned', body: `You earned ${p.bv} BV (about ₹${p.amountInr.toLocaleString('en-IN')}) as level ${p.level} repurchase commission.`, link: '/dashboard/wallet' });
    }
    return NextResponse.json({ success: true });
  } catch (error) { return fail(error, 'Could not update the payment.'); }
}
