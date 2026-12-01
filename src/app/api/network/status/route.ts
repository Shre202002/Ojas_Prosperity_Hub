import { NextRequest, NextResponse } from 'next/server';
import { requireUser } from '@/lib/server-auth';
import { collection } from '@/lib/mongodb';
import { isActivated } from '@/lib/activation';

export const runtime = 'nodejs';

// GET /api/network/status[?memberId=]: lightweight "is this account activated yet?" check the dashboard polls while it waits for verification.
export async function GET(request: NextRequest) {
  try {
    const session = await requireUser(request);
    const memberId = request.nextUrl.searchParams.get('memberId');
    const uid = memberId && memberId !== session.uid ? memberId : session.uid;
    const me = await (await collection<any>('distributors')).findOne({ uid, ...(uid !== session.uid ? { addedBy: session.uid } : {}) }, { projection: { rank: 1, activatedAt: 1, packageId: 1 } });
    return NextResponse.json({ activated: isActivated(me) }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error: any) { return NextResponse.json({ error: error?.message || 'Unavailable.' }, { status: 401 }); }
}
