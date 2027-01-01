import { NextRequest, NextResponse } from 'next/server';
import { requireAdmin, errorStatus } from '@/lib/server-auth';
import { collection } from '@/lib/mongodb';
import { getActiveBvRate } from '@/lib/package-config';
import { getMatchingRate, getMatchingLevels, MAX_MATCHING_LEVELS } from '@/lib/matching';
export const runtime = 'nodejs';
export async function GET(request: NextRequest) { try { await requireAdmin(request); const settings = await (await collection<any>('settings')).findOne({ _id: 'platform' }); const current = await getActiveBvRate(); return NextResponse.json({ data: { bvRate: Number(current.rate), currency: current.currency || 'INR', withdrawalLimit12h: Number(settings?.withdrawalLimit12h || 2500), matchingRate: await getMatchingRate(), matchingLevels: await getMatchingLevels() } }, { headers: { 'Cache-Control': 'no-store' } }); } catch (e: any) { return NextResponse.json({ error: e.message }, { status: errorStatus(e.message, 403) }); } }
export async function PATCH(request: NextRequest) {
  try {
    const { token } = await requireAdmin(request);
    const body = await request.json();
    const store = await collection<any>('settings');
    const existing = await store.findOne({ _id: 'platform' });
    const withdrawalLimit12h = body.withdrawalLimit12h === undefined ? Number(existing?.withdrawalLimit12h ?? 2500) : Number(body.withdrawalLimit12h);
    if (!Number.isFinite(withdrawalLimit12h) || withdrawalLimit12h < 0) throw new Error('Enter a valid withdrawal limit.');
    const matchingRate = body.matchingRate === undefined ? undefined : Number(body.matchingRate);
    if (matchingRate !== undefined && !(matchingRate > 0 && matchingRate <= 1)) throw new Error('Matching rate must be between 0 and 100%.');
    const matchingLevels = body.matchingLevels === undefined ? undefined : Number(body.matchingLevels);
    if (matchingLevels !== undefined && !(Number.isInteger(matchingLevels) && matchingLevels >= 1 && matchingLevels <= MAX_MATCHING_LEVELS)) throw new Error(`Matching levels must be a whole number from 1 to ${MAX_MATCHING_LEVELS}.`);
    const now = new Date();
    const item = { _id: 'platform', ...(existing?.bvRate ? { bvRate: existing.bvRate } : {}), matchingRate: matchingRate ?? existing?.matchingRate, matchingLevels: matchingLevels ?? existing?.matchingLevels, withdrawalLimit12h, updatedAt: now, updatedBy: token.uid };
    // Payment details are developer-only now: purge any value an earlier version stored here.
    await store.updateOne({ _id: 'platform' }, { $set: item, $unset: { paymentQrUrl: '', upiId: '', payeeName: '' } }, { upsert: true });
    const current = await getActiveBvRate();
    return NextResponse.json({ data: { ...item, matchingRate: await getMatchingRate(), matchingLevels: await getMatchingLevels(), bvRate: current.rate, currency: current.currency || 'INR' } });
  } catch (e: any) { return NextResponse.json({ error: e.message }, { status: errorStatus(e.message) }); }
}
