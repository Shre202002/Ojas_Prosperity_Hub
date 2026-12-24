import { NextRequest, NextResponse } from 'next/server';
import { getMongoDb } from '@/lib/mongodb';
import { requireUser } from '@/lib/server-auth';
import { getMatchingLevels, matchingSummary } from '@/lib/matching';

export const runtime = 'nodejs';

/** Matching is automatic: this only reports the member's left/right volume, what is matched and what is carried forward. */
export async function GET(request: NextRequest) {
  try {
    const session = await requireUser(request);
    const db = await getMongoDb();
    const me = await db.collection('distributors').findOne({ uid: session.uid });
    return NextResponse.json({ data: { ...matchingSummary(me), levels: await getMatchingLevels() } });
  } catch (error: any) { return NextResponse.json({ error: error.message || 'Could not load matching.' }, { status: error.message?.includes('Authentication') ? 401 : 400 }); }
}
