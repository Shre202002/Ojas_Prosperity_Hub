import { NextRequest, NextResponse } from 'next/server';
import { timingSafeEqual } from 'crypto';
import { runPayouts, slotIdFor, istLabel } from '@/lib/payout-run';

export const runtime = 'nodejs';
export const maxDuration = 300;

const same = (a: string, b: string) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));

/** The hourly check (GitHub Actions workflow .github/workflows/payout-check.yml, or any scheduler): runs the current 12 noon / 12 midnight IST slot if it is not done yet. Needs `Authorization: Bearer $CRON_SECRET`. */
export async function GET(request: NextRequest) {
  const secret = process.env.CRON_SECRET;
  const given = request.headers.get('authorization') || '';
  if (!secret || !same(given, `Bearer ${secret}`)) return NextResponse.json({ error: 'Not authorised.' }, { status: 401 });
  try {
    const result = await runPayouts(slotIdFor());
    const r = result as any;
    return NextResponse.json({ istNow: istLabel(), slotId: result.slotId, status: r.busy ? 'busy' : r.alreadyRun ? 'already_done' : 'ran', totals: r.run?.totals });
  } catch (error: any) { return NextResponse.json({ error: error?.message || 'Payout run failed.' }, { status: 500 }); }
}
