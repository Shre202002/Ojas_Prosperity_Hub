import { NextRequest, NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/server-auth';
import { collection } from '@/lib/mongodb';
import { uploadPrivateFile } from '@/lib/imagekit';
import { markWithdrawalPaid, toWithdrawalId } from '@/lib/withdrawal-state';
import { notify } from '@/lib/notifications';
import { TRANSFER_LOCK_HOURS } from '@/lib/wallet-fees';

export const runtime = 'nodejs';

/** Super Admin completes a manual transfer: Transaction ID (required) and an optional screenshot of the transfer. */
export async function POST(request: NextRequest) {
  try {
    const { token } = await requireAdmin(request);
    const form = await request.formData();
    const id = String(form.get('id') || '');
    const transactionId = String(form.get('transactionId') || '').trim().slice(0, 60);
    const note = String(form.get('note') || '').trim().slice(0, 300);
    if (!id) throw new Error('Withdrawal ID is required.');
    if (transactionId.length < 4) throw new Error('Enter the Transaction ID / UTR of the transfer.');
    const item = await (await collection<any>('withdrawals')).findOne({ _id: toWithdrawalId(id) });
    if (!item) throw new Error('Withdrawal not found.');
    if (!['pending', 'approved', 'processing'].includes(item.status)) throw new Error('This request has already been decided.');

    const file = form.get('proof');
    const proof = file instanceof File && file.size ? await uploadPrivateFile(file, `/sjapl/withdrawals/${id}`, id, 'transfer-proof') : null;
    const done = await markWithdrawalPaid(id, { transactionId, ...(note ? { note } : {}), ...(proof ? { proof } : {}), paidBy: token.uid, reviewedBy: token.uid, reviewedAt: new Date() });
    if (!done) throw new Error('Withdrawal is no longer in a state that allows this action.');

    const next = new Date(Date.now() + TRANSFER_LOCK_HOURS * 3_600_000).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' });
    await notify(item.userId, { type: 'transfer_paid', title: 'Transfer completed', body: `₹${Number(item.amount).toLocaleString('en-IN')} was transferred to your ${item.method === 'bank' ? 'bank account' : 'UPI ID'}. Transaction ID: ${transactionId}. Your next transfer is available after ${next} IST.`, link: '/dashboard/wallet' });
    return NextResponse.json({ success: true });
  } catch (e: any) { return NextResponse.json({ error: e.message || 'Could not mark the transfer as paid.' }, { status: /Authentication/.test(e?.message || '') ? 401 : 400 }); }
}
