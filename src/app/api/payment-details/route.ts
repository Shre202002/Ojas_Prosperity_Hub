import { NextRequest, NextResponse } from 'next/server';
import { requireUser } from '@/lib/server-auth';
import { getCompanyPayment } from '@/lib/payment-details';

export const runtime = 'nodejs';

// GET /api/payment-details: the company's bank/UPI details (from environment variables) for signed-in members and admins.
export async function GET(request: NextRequest) {
  try {
    await requireUser(request);
    return NextResponse.json({ data: getCompanyPayment() }, { headers: { 'Cache-Control': 'private, no-store' } });
  } catch (error: any) { return NextResponse.json({ error: error?.message || 'Unavailable.' }, { status: 401 }); }
}
