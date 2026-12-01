import { NextRequest, NextResponse } from 'next/server';
import { requireAdmin, requireUser } from '@/lib/server-auth';
import { collection } from '@/lib/mongodb';
import { fetchStoredDocument } from '@/lib/imagekit';
import { toWithdrawalId } from '@/lib/withdrawal-state';

export const runtime = 'nodejs';

// GET /api/withdrawals/proof?id=<withdrawalId>: streams the transfer screenshot to the member who received the money or to an admin.
export async function GET(request: NextRequest) {
  try {
    const session = await requireUser(request);
    const id = new URL(request.url).searchParams.get('id') || '';
    const item = id ? await (await collection<any>('withdrawals')).findOne({ _id: toWithdrawalId(id) }) : null;
    if (!item?.proof?.url) return NextResponse.json({ error: 'Proof not found.' }, { status: 404 });
    const isAdmin = await requireAdmin(request).then(() => true, () => false);
    if (!isAdmin && item.userId !== session.uid) return NextResponse.json({ error: 'You do not have access to this file.' }, { status: 403 });
    const upstream = await fetchStoredDocument(item.proof);
    return new NextResponse(upstream.body, { headers: { 'Content-Type': item.proof.mime || upstream.headers.get('content-type') || 'application/octet-stream', 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff', 'Content-Disposition': 'inline', 'Referrer-Policy': 'no-referrer' } });
  } catch (error: any) {
    const message = error?.message || 'Could not load the file.';
    return NextResponse.json({ error: message }, { status: message.includes('Authentication') ? 401 : message.includes('not found') ? 404 : 500 });
  }
}
