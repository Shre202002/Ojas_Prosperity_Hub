import { NextRequest, NextResponse } from 'next/server';
import { requireUser } from '@/lib/server-auth';
import { collection } from '@/lib/mongodb';
import { isActivated } from '@/lib/activation';
import { createRazorpayOrder } from '@/lib/razorpay-actions';

export const runtime = 'nodejs';

/** Creates the activation payment order for the signed-in member; the server, not the client, decides who the payment belongs to. */
export async function POST(request: NextRequest) {
  try {
    const token = await requireUser(request);
    const me = await (await collection<any>('distributors')).findOne({ uid: token.uid });
    if (!me) return NextResponse.json({ error: 'Member profile not found.' }, { status: 400 });
    if (isActivated(me)) return NextResponse.json({ error: 'Your account is already activated.' }, { status: 400 });
    const { packageId, items } = await request.json();
    const order = await createRazorpayOrder({ packageId, items, distributorId: token.uid });
    return NextResponse.json(order, { status: order.success ? 200 : 400 });
  } catch (error: any) {
    return NextResponse.json({ error: error?.message || 'Could not create the payment order.' }, { status: error?.message?.includes('Authentication') ? 401 : 400 });
  }
}
