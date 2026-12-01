import { NextRequest, NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/server-auth';
import { collection } from '@/lib/mongodb';
import { getActiveBvRate } from '@/lib/package-config';
import { getMatchingRate } from '@/lib/matching';
export const runtime = 'nodejs';
export async function GET(request: NextRequest) { try { await requireAdmin(request); const settings = await (await collection<any>('settings')).findOne({ _id: 'platform' }); const current = await getActiveBvRate(); return NextResponse.json({ data: { bvRate: Number(current.rate), currency: current.currency || 'INR', withdrawalLimit12h: Number(settings?.withdrawalLimit12h || 10000), matchingRate: await getMatchingRate(), paymentQrUrl: settings?.paymentQrUrl || '', upiId: settings?.upiId || '', payeeName: settings?.payeeName || '' } }, { headers: { 'Cache-Control': 'no-store' } }); } catch (e: any) { return NextResponse.json({ error: e.message }, { status: 403 }); } }
export async function PATCH(request: NextRequest) {
  try {
    const { token } = await requireAdmin(request);
    const body = await request.json();
    const store = await collection<any>('settings');
    const existing = await store.findOne({ _id: 'platform' });
    const withdrawalLimit12h = body.withdrawalLimit12h === undefined ? Number(existing?.withdrawalLimit12h ?? 10000) : Number(body.withdrawalLimit12h);
    if (!Number.isFinite(withdrawalLimit12h) || withdrawalLimit12h < 0) throw new Error('Enter a valid withdrawal limit.');
    const matchingRate = body.matchingRate === undefined ? undefined : Number(body.matchingRate);
    if (matchingRate !== undefined && !(matchingRate > 0 && matchingRate <= 1)) throw new Error('Matching rate must be between 0 and 100%.');
    const text = (key: string, max: number) => (body[key] === undefined ? existing?.[key] : String(body[key]).trim().slice(0, max));
    const paymentQrUrl = text('paymentQrUrl', 500);
    if (paymentQrUrl && !/^https:\/\//.test(paymentQrUrl)) throw new Error('The QR image must be an https link.');
    const now = new Date();
    const item = { _id: 'platform', ...(existing?.bvRate ? { bvRate: existing.bvRate } : {}), matchingRate: matchingRate ?? existing?.matchingRate, withdrawalLimit12h, paymentQrUrl, upiId: text('upiId', 80), payeeName: text('payeeName', 80), updatedAt: now, updatedBy: token.uid };
    await store.updateOne({ _id: 'platform' }, { $set: item }, { upsert: true });
    const current = await getActiveBvRate();
    return NextResponse.json({ data: { ...item, matchingRate: await getMatchingRate(), bvRate: current.rate, currency: current.currency || 'INR' } });
  } catch (e: any) { return NextResponse.json({ error: e.message }, { status: 400 }); }
}
