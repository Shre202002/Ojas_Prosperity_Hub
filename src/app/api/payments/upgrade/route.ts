import { NextRequest, NextResponse } from 'next/server';
import { requireUser } from '@/lib/server-auth';
import { collection, getMongoClient, getMongoDb, startRetrySession } from '@/lib/mongodb';
import { isActivated } from '@/lib/activation';
import { buildUpgradeQuote } from '@/lib/plan-quote';
import { reserveStock } from '@/lib/stock';
import { notifyAdmins } from '@/lib/notifications';

export const runtime = 'nodejs';
const fail = (error: any, fallback: string) => NextResponse.json({ error: error?.message || fallback }, { status: /Authentication/.test(error?.message || '') ? 401 : 400 });
const publicView = (t: any) => t && { orderId: t._id, status: t.status, fromPackageId: t.fromPackageId, packageId: t.packageId, amount: t.priceAtQuote, bv: t.bvAtQuote, amountPaid: t.amountPaid, utr: t.utr, submittedAt: t.submittedAt, rejectionReason: t.rejectionReason || null };

/** The member's latest upgrade payment (waiting / verified / rejected). */
export async function GET(request: NextRequest) {
  try {
    const session = await requireUser(request);
    const latest = await (await collection<any>('transactions')).find({ distributorId: session.uid, kind: 'upgrade' }).sort({ submittedAt: -1 }).limit(1).next();
    return NextResponse.json({ data: publicView(latest) }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) { return fail(error, 'Could not load your upgrade.'); }
}

/** An activated member pays the QR for the price difference to a higher plan and submits the Transaction ID; the Super Admin verifies it and the plan changes. */
export async function POST(request: NextRequest) {
  try {
    const token = await requireUser(request);
    const body = await request.json();
    const uid = token.uid;
    const transactions = await collection<any>('transactions');
    const member = await (await collection<any>('distributors')).findOne({ uid });
    if (!member || !isActivated(member)) throw new Error('Activate your account before you upgrade.');

    const utr = String(body.utr || '').trim().toUpperCase();
    if (!/^[A-Z0-9]{6,30}$/.test(utr)) throw new Error('Enter a valid Transaction ID / UTR (6-30 letters or digits).');
    const amountPaid = Number(body.amountPaid);
    if (!Number.isFinite(amountPaid) || amountPaid <= 0) throw new Error('Enter the amount you paid.');
    const paidAt = new Date(body.paidAt);
    if (Number.isNaN(paidAt.getTime()) || paidAt.getTime() > Date.now() + 5 * 60_000) throw new Error('Enter the date and time you paid.');
    const payerName = String(body.payerName || '').trim().slice(0, 80);
    if (payerName.length < 2) throw new Error('Enter the name or UPI ID you paid from.');
    if (await transactions.findOne({ distributorId: uid, kind: 'upgrade', status: 'submitted' })) throw new Error('Your last upgrade payment is still waiting for verification.');
    if (await transactions.findOne({ utr, status: { $ne: 'rejected' } })) throw new Error('This Transaction ID has already been submitted.');

    const quote = await buildUpgradeQuote(member.packageId, String(body.packageId || ''), body.items);
    const now = new Date();
    const doc = {
      _id: `UP-${uid.slice(0, 8)}-${now.getTime()}`, method: 'manual_qr', kind: 'upgrade', status: 'submitted', distributorId: uid, enrolledBy: uid, fromPackageId: quote.current.id, packageId: quote.target.id,
      items: quote.lines, itemsBv: quote.totalBv, bvAtQuote: quote.diffBv, rateAtQuote: quote.rateAtQuote, priceAtQuote: quote.priceAtQuote,
      amount: Math.round(quote.priceAtQuote * 100), currency: 'INR', utr, amountPaid, paidAt, payerName, submittedAt: now, createdAt: now,
    };
    const itemsText = quote.lines.map((l) => `${l.name} x${l.qty}`).join(', ').slice(0, 400);
    const db = await getMongoDb();
    const session = await startRetrySession();
    try {
      await session.withTransaction(async () => {
        // Lock the member's row so two quick submissions cannot both pass the "already waiting" check.
        await db.collection<any>('distributors').updateOne({ uid: uid }, { $set: { paymentLockAt: new Date() } }, { session });
        if (await db.collection<any>('transactions').findOne({ distributorId: uid, kind: 'upgrade', status: 'submitted' }, { session })) throw new Error('Your last upgrade payment is still waiting for verification.');
        const stockReserved = await reserveStock(db, session, quote.lines);
        await db.collection<any>('transactions').insertOne({ ...doc, stockReserved } as any, { session });
        await db.collection<any>('paymentVerifications').insertOne({ _id: doc._id, transactionId: doc._id, kind: 'upgrade', utr, liveUtr: utr, memberId: uid, memberName: String(member.name || ''), memberEmail: String(member.email || ''), memberUsername: String(member.username || ''), submittedBy: uid, packageId: quote.target.id, itemsText: `Upgrade ${quote.current.id} to ${quote.target.id}: ${itemsText}`.slice(0, 400), bv: quote.diffBv, expectedAmount: quote.priceAtQuote, amountPaid, payerName, paidAt, submittedAt: now, status: 'submitted', rejectionReason: null, verifiedBy: null, verifiedAt: null } as any, { session });
      });
    } catch (e: any) {
      throw e?.code === 11000 ? new Error('This Transaction ID has already been submitted.') : e;
    } finally { await session.endSession(); }
    await notifyAdmins({ type: 'payment_submitted', title: 'Plan upgrade to verify', body: `${member.name || 'A member'} submitted ₹${Number(amountPaid).toLocaleString('en-IN')} to upgrade ${quote.current.id} to ${quote.target.id} (Transaction ID ${utr}).`, link: '/dashboard/admin/payments' });
    return NextResponse.json({ data: publicView(doc) });
  } catch (error) { return fail(error, 'Could not submit the upgrade.'); }
}
