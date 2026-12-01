import { NextRequest, NextResponse } from 'next/server';
import { requireUser } from '@/lib/server-auth';
import { resolveTarget } from '@/lib/member-target';
import { activateMember, ActivationError } from '@/lib/member-activation';

export const runtime = 'nodejs';

/** Manual fallback: activation normally happens automatically once the payment is verified and the documents are in (see tryAutoActivate). */
export async function POST(request: NextRequest) {
  try {
    const token = await requireUser(request);
    const body = await request.json();
    const uid = await resolveTarget(token.uid, body.memberId);
    await activateMember({ uid, phone: String(body.phone || '').trim(), paymentOrderId: String(body.paymentOrderId || ''), packageId: String(body.packageId || '') });
    return NextResponse.json({ success: true });
  } catch (error: any) {
    if (error instanceof ActivationError) return NextResponse.json({ error: error.message, }, { status: error.status });
    return NextResponse.json({ error: error?.message || 'Could not activate your account.' }, { status: error?.message?.includes('Authentication') ? 401 : 500 });
  }
}
