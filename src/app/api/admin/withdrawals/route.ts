import { NextRequest, NextResponse } from 'next/server';
import { requireAdmin, errorStatus } from '@/lib/server-auth';
import { collection } from '@/lib/mongodb';
import { failWithdrawalAndRefund, startPayout, toWithdrawalId } from '@/lib/withdrawal-state';
import { notify } from '@/lib/notifications';

export const runtime = 'nodejs';

/** Transfer requests with the requester's details, waiting ones first. */
export async function GET(request: NextRequest) {
  try {
    await requireAdmin(request);
    const rows = await (await collection<any>('withdrawals')).find({}).sort({ createdAt: -1 }).limit(500).toArray();
    const ids = [...new Set(rows.map((r: any) => r.userId))];
    const members = await (await collection<any>('distributors')).find({ uid: { $in: ids } }, { projection: { uid: 1, name: 1, email: 1, phone: 1 } }).toArray();
    const byUid = new Map(members.map((m: any) => [m.uid, m]));
    const data = rows.map((r: any) => ({ ...r, _id: String(r._id), member: byUid.get(r.userId) || { uid: r.userId }, hasProof: Boolean(r.proof?.url), proof: undefined }));
    data.sort((a: any, b: any) => Number(['pending', 'approved', 'processing'].includes(b.status)) - Number(['pending', 'approved', 'processing'].includes(a.status)));
    return NextResponse.json({ data, pending: data.filter((d: any) => ['pending', 'approved', 'processing'].includes(d.status)).length });
  } catch (e: any) { return NextResponse.json({ error: e.message }, { status: errorStatus(e.message, 403) }); }
}

export async function PATCH(request: NextRequest) {
  try {
    const { token } = await requireAdmin(request);
    const { id, status, reason } = await request.json();
    if (!id || !['approved', 'rejected', 'retry'].includes(status)) throw new Error('Invalid withdrawal action. Use the Mark paid form to complete a transfer.');
    const withdrawals = await collection<any>('withdrawals');
    const _id = toWithdrawalId(String(id));
    const item = await withdrawals.findOne({ _id });
    if (!item) throw new Error('Withdrawal not found.');
    const review = { reviewedBy: token.uid, reviewedAt: new Date() };

    let changed: boolean;
    if (status === 'approved') {
      changed = Boolean((await withdrawals.updateOne({ _id, status: 'pending' }, { $set: { status: 'approved', ...review } })).modifiedCount);
    } else if (status === 'rejected') {
      const why = String(reason || 'Request could not be processed.').slice(0, 300);
      changed = await failWithdrawalAndRefund(String(id), 'rejected', { ...review, payoutError: why });
      if (changed) await notify(item.userId, { type: 'transfer_rejected', title: 'Transfer request rejected', body: `Your request for ₹${Number(item.amount).toLocaleString('en-IN')} was rejected: ${why} The amount was returned to your INR wallet.`, link: '/dashboard/wallet' });
    } else {
      // Retry is only for a payout that never reached RazorpayX; the idempotency key makes it safe to repeat.
      if (item.status !== 'processing' || item.payoutId) throw new Error('Only a payout that has not started can be retried.');
      const result = await startPayout(String(id));
      if (!result.started) throw new Error(result.reason || 'Payout could not be started.');
      changed = true;
    }
    if (!changed) throw new Error('Withdrawal is no longer in a state that allows this action.');
    return NextResponse.json({ success: true });
  } catch (e: any) { return NextResponse.json({ error: e.message || 'Withdrawal update failed.' }, { status: errorStatus(e.message) }); }
}
