import { NextRequest, NextResponse } from 'next/server';
import { requireUser } from '@/lib/server-auth';
import { collection } from '@/lib/mongodb';
import { UPI_PATTERN } from '@/lib/withdrawal-limits';

/** Updates the caller's own profile: display name / photo, and the UPI ID that automatic payouts are sent to. */
export async function PATCH(request: NextRequest) {
  try {
    const session = await requireUser(request);
    const body = await request.json();
    const user: Record<string, unknown> = { updatedAt: new Date() };
    if (body.displayName !== undefined) user.name = body.displayName;
    if (body.photoURL !== undefined) user.photoURL = body.photoURL;
    await (await collection('users')).updateOne({ uid: session.uid }, { $set: user });
    if (body.payoutUpi !== undefined) {
      const payoutUpi = String(body.payoutUpi).trim().toLowerCase();
      if (!UPI_PATTERN.test(payoutUpi)) return NextResponse.json({ error: 'Enter a valid UPI ID, for example name@bank.' }, { status: 400 });
      await (await collection('distributors')).updateOne({ uid: session.uid }, { $set: { payoutUpi, updatedAt: new Date() } });
    }
    const allowed = ['displayName', 'photoURL', 'payoutUpi'];
    return NextResponse.json({ success: true, ignored: Object.keys(body).filter((k) => !allowed.includes(k)) });
  } catch (error: any) { return NextResponse.json({ error: error.message }, { status: 401 }); }
}
