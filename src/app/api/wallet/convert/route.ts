import { NextRequest, NextResponse } from 'next/server';
import { ObjectId } from 'mongodb';
import { requireUser } from '@/lib/server-auth';
import { collection, getMongoClient, getMongoDb, startRetrySession } from '@/lib/mongodb';
import { recordWalletTransaction, conversionEntries } from '@/lib/wallet-transactions';
import { appendCompanyLedger } from '@/lib/company-ledger';
import { feeBreakdown } from '@/lib/wallet-fees';
import { isActivated } from '@/lib/activation';

export const runtime = 'nodejs';

/** Converts earned commission BV to INR. The 15% deductions (admin 10%, TDS 2%, EBS 3%) are taken here; the member receives the net amount. */
export async function POST(request: NextRequest) {
  try {
    if (process.env.ALLOW_MANUAL_PAYOUTS !== '1') return NextResponse.json({ error: 'Payouts are automatic at 12 noon and 12 midnight. Nothing to do here.' }, { status: 403 });
    const user = await requireUser(request);
    const body = await request.json();
    const amount = Number(body.bvAmount);
    if (!Number.isFinite(amount) || amount <= 0) throw new Error('Enter a valid BV amount.');
    const me = await (await collection<any>('distributors')).findOne({ uid: user.uid });
    if (!isActivated(me)) throw new Error('Activate your account to convert your held commission to rupees.');
    const requestId = typeof body.requestId === 'string' ? body.requestId.slice(0, 64) : '';
    const conversions = await collection<any>('conversions');
    if (requestId) { // a double click or retry returns the first result instead of converting twice
      const done = await conversions.findOne({ userId: user.uid, requestId });
      if (done) return NextResponse.json({ success: true, bvAmount: done.bvAmount, rate: done.rate, grossInr: done.grossInr, totalFee: done.totalFee, rupeeAmount: done.netInr });
    }
    const settings = await (await collection<any>('settings')).findOne({ _id: 'platform' });
    const rate = Number(settings?.bvRate || 1);
    const fees = feeBreakdown(amount * rate);
    const [admin, tds, ebs] = ['admin', 'tds', 'ebs'].map((k) => fees.lines.find((l) => l.key === k)!.amount);
    const db = await getMongoDb(); const conversionId = new ObjectId(); const now = new Date();
    const session = await startRetrySession();
    try {
      // Balance change, conversion record and ledger rows commit together or not at all.
      await session.withTransaction(async () => {
        const result = await db.collection<any>('distributors').updateOne({ uid: user.uid, commissionBvBalance: { $gte: amount } }, { $inc: { commissionBvBalance: -amount, convertedIncentiveBalance: fees.net }, $set: { updatedAt: now } }, { session });
        if (!result.modifiedCount) throw new Error('Insufficient earned commission BV. Purchased / Product BV is not withdrawable.');
        await db.collection<any>('conversions').insertOne({ _id: conversionId, userId: user.uid, source: 'sponsor_commission', bvAmount: amount, rate, grossInr: fees.gross, adminFee: admin, tdsFee: tds, ebsFee: ebs, totalFee: fees.totalFee, netInr: fees.net, rupeeAmount: fees.net, ...(requestId ? { requestId } : {}), createdAt: now }, { session });
        for (const entry of conversionEntries({ userId: user.uid, conversionId: conversionId.toHexString(), bv: amount, rate, rupees: fees.net, fees: { gross: fees.gross, admin, tds, ebs, totalFee: fees.totalFee }, at: now })) await recordWalletTransaction(entry, session);
        // Bookkeeping for finance: what the company keeps (admin), holds for the tax department (TDS) and sets aside (EBS).
        for (const [key, value] of [['admin', admin], ['tds', tds], ['ebs', ebs]] as const) {
          if (value > 0) await appendCompanyLedger({ entryType: `conversion_fee_${key}`, direction: 'credit', amount: value, referenceCollection: 'conversions', referenceId: `${conversionId.toHexString()}:${key}`, userId: user.uid, description: `${key.toUpperCase()} deduction on ${amount} BV conversion` }, session);
        }
      });
    } finally { await session.endSession(); }
    return NextResponse.json({ success: true, bvAmount: amount, rate, grossInr: fees.gross, totalFee: fees.totalFee, rupeeAmount: fees.net });
  } catch (error: any) { return NextResponse.json({ error: error.message || 'Conversion failed.' }, { status: error.message?.includes('Authentication') ? 401 : 400 }); }
}
