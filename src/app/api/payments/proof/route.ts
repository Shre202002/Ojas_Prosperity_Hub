import { NextRequest, NextResponse } from 'next/server';
import { requireAdmin, requireUser } from '@/lib/server-auth';
import { collection } from '@/lib/mongodb';
import { fetchStoredDocument, uploadPrivateFile } from '@/lib/imagekit';

export const runtime = 'nodejs';
const fail = (error: any, fallback: string) => NextResponse.json({ error: error?.message || fallback }, { status: /Authentication/.test(error?.message || '') ? 401 : /access/.test(error?.message || '') ? 403 : /not found/.test(error?.message || '') ? 404 : 400 });

/** The member the payment is for, or the person who submitted it for them. */
const mayUse = (txn: any, uid: string) => txn.distributorId === uid || txn.enrolledBy === uid;

/** POST (multipart: orderId, file): attach or replace the payment screenshot while the payment still waits for the Super Admin. */
export async function POST(request: NextRequest) {
  try {
    const session = await requireUser(request);
    const form = await request.formData();
    const orderId = String(form.get('orderId') || '');
    const file = form.get('file');
    const transactions = await collection<any>('transactions');
    const txn = orderId ? await transactions.findOne({ _id: orderId, method: 'manual_qr' }) : null;
    if (!txn || !mayUse(txn, session.uid)) throw new Error('You do not have access to this payment.');
    if (txn.status !== 'submitted') throw new Error('This payment has already been decided; a screenshot can no longer be added.');
    if (!(file instanceof File) || !file.size) throw new Error('Choose the screenshot to upload.');
    const proof = await uploadPrivateFile(file, `/sjapl/payments/${orderId}`, session.uid, 'payment-proof');
    await transactions.updateOne({ _id: orderId }, { $set: { proof } });
    await (await collection<any>('paymentVerifications')).updateOne({ _id: orderId }, { $set: { hasProof: true } });
    return NextResponse.json({ success: true });
  } catch (error) { return fail(error, 'Could not upload the screenshot.'); }
}

/** GET ?id=<orderId>: streams the screenshot to the Super Admin, the member or the person who submitted the payment. */
export async function GET(request: NextRequest) {
  try {
    const session = await requireUser(request);
    const id = new URL(request.url).searchParams.get('id') || '';
    const txn = id ? await (await collection<any>('transactions')).findOne({ _id: id }) : null;
    if (!txn?.proof?.url) return NextResponse.json({ error: 'Screenshot not found.' }, { status: 404 });
    const isAdmin = await requireAdmin(request).then(() => true, () => false);
    if (!isAdmin && !mayUse(txn, session.uid)) return NextResponse.json({ error: 'You do not have access to this file.' }, { status: 403 });
    const upstream = await fetchStoredDocument(txn.proof);
    return new NextResponse(upstream.body, { headers: { 'Content-Type': txn.proof.mime || upstream.headers.get('content-type') || 'application/octet-stream', 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff', 'Content-Disposition': 'inline', 'Referrer-Policy': 'no-referrer' } });
  } catch (error: any) {
    const message = error?.message || 'Could not load the file.';
    return NextResponse.json({ error: message }, { status: message.includes('Authentication') ? 401 : message.includes('not found') ? 404 : 500 });
  }
}
