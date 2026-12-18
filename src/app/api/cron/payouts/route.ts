import { NextRequest, NextResponse } from 'next/server';
import { timingSafeEqual } from 'crypto';
import { runPayouts, slotIdFor } from '@/lib/payout-run';

export const runtime = 'nodejs';
export const maxDuration = 300;

const same = (a: string, b: string) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));

/** Called by the scheduler at 12:00 and 00:00 IST (see vercel.json). Needs `Authorization: Bearer $CRON_SECRET`; works from any external scheduler too. */
export async function GET(request: NextRequest) {
  const secret = process.env.CRON_SECRET;
  const given = request.headers.get('authorization') || '';
  if (!secret || !same(given, `Bearer ${secret}`)) return NextResponse.json({ error: 'Not authorised.' }, { status: 401 });
  try {
    const result = await runPayouts(slotIdFor());
    return NextResponse.json({ slotId: result.slotId, alreadyRun: Boolean((result as any).alreadyRun), busy: Boolean((result as any).busy), totals: (result as any).run?.totals });
  } catch (error: any) { return NextResponse.json({ error: error?.message || 'Payout run failed.' }, { status: 500 }); }
}
