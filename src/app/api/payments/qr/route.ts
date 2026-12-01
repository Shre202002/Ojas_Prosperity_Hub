import { NextRequest, NextResponse } from 'next/server';
import { requireUser } from '@/lib/server-auth';
import { collection } from '@/lib/mongodb';
import { isActivated } from '@/lib/activation';
import { buildPlanQuote } from '@/lib/plan-quote';
import { resolveTarget } from '@/lib/member-target';

export const runtime = 'nodejs';
const fail = (error: any, fallback: string) => NextResponse.json({ error: error?.message || fallback }, { status: /Authentication/.test(error?.message || '') ? 401 : /only act/.test(error?.message || '') ? 403 : 400 });

const publicView = (t: any) => t && { orderId: t._id, status: t.status, packageId: t.packageId, expectedAmount: t.priceAtQuote, amountPaid: t.amountPaid, utr: t.utr, submittedAt: t.submittedAt, rejectionReason: t.rejectionReason || null };

/** Latest QR payment for the caller (or a member they added). */
export async function GET(request: NextRequest) {
  try {
    const token = await requireUser(request);
    const target = await resolveTarget(token.uid, request.nextUrl.searchParams.get('memberId'));
    const latest = await (await collection<any>('transactions')).find({ distributorId: target, method: 'manual_qr' }).sort({ submittedAt: -1 }).limit(1).next();
    return NextResponse.json({ data: publicView(latest) });
  } catch (error) { return fail(error, 'Could not load payment status.'); }
}

/** The member paid the company QR outside the site and submits the transaction details for the Super Admin to verify. */
export async function POST(request: NextRequest) {
  try {
    const token = await requireUser(request);
    const body = await request.json();
    const target = await resolveTarget(token.uid, body.memberId);
    const transactions = await collection<any>('transactions');
    const member = await (await collection<any>('distributors')).findOne({ uid: target });
    if (!member) throw new Error('Member profile not found.');
    if (isActivated(member)) throw new Error('This account is already activated.');

    const utr = String(body.utr || '').trim().toUpperCase();
    if (!/^[A-Z0-9]{6,30}$/.test(utr)) throw new Error('Enter a valid Transaction ID / UTR (6-30 letters or digits).');
    const amountPaid = Number(body.amountPaid);
    if (!Number.isFinite(amountPaid) || amountPaid <= 0) throw new Error('Enter the amount you paid.');
    const paidAt = new Date(body.paidAt);
    if (Number.isNaN(paidAt.getTime()) || paidAt.getTime() > Date.now() + 5 * 60_000) throw new Error('Enter the date and time you paid.');
    const payerName = String(body.payerName || '').trim().slice(0, 80);
    if (payerName.length < 2) throw new Error('Enter the name or UPI ID you paid from.');

    if (await transactions.findOne({ distributorId: target, method: 'manual_qr', status: 'submitted' })) throw new Error('Your payment is already waiting for verification.');
    if (await transactions.findOne({ utr, status: { $ne: 'rejected' } })) throw new Error('This Transaction ID has already been submitted.');

    const quote = await buildPlanQuote(String(body.packageId || ''), body.items);
    const now = new Date();
    const doc = {
      _id: `QR-${target.slice(0, 8)}-${now.getTime()}`, method: 'manual_qr', status: 'submitted', distributorId: target, enrolledBy: token.uid,
      packageId: quote.pkg.id, items: quote.lines, itemsBv: quote.totalBv, bvAtQuote: quote.pkg.bv, rateAtQuote: quote.rateAtQuote, priceAtQuote: quote.priceAtQuote,
      amount: Math.round(quote.priceAtQuote * 100), currency: quote.pkg.currency || 'INR',
      utr, amountPaid, paidAt, payerName, submittedAt: now, createdAt: now,
    };
    await transactions.insertOne(doc as any);
    // Separate collection the Super Admin searches and decides on; member name/email are copied in so search needs no joins.
    await (await collection<any>('paymentVerifications')).insertOne({ _id: doc._id, transactionId: doc._id, utr, liveUtr: utr, memberId: target, memberName: String(member.name || ''), memberEmail: String(member.email || ''), submittedBy: token.uid, packageId: doc.packageId, bv: doc.bvAtQuote, expectedAmount: doc.priceAtQuote, amountPaid, payerName, paidAt, submittedAt: now, status: 'submitted', rejectionReason: null, verifiedBy: null, verifiedAt: null } as any).catch(async (e: any) => { await transactions.deleteOne({ _id: doc._id as any }); throw e?.code === 11000 ? new Error('This Transaction ID has already been submitted.') : e; });
    return NextResponse.json({ data: publicView(doc) });
  } catch (error) { return fail(error, 'Could not submit the payment.'); }
}
