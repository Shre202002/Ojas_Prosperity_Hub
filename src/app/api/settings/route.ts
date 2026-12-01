import { NextResponse } from 'next/server';
import { collection } from '@/lib/mongodb';
import { getMatchingRate } from '@/lib/matching';
import { COMPANY_PAYMENT } from '@/lib/payment-details';
export const runtime = 'nodejs';
export async function GET() { const settings = await (await collection<any>('settings')).findOne({ _id: 'platform' }); return NextResponse.json({ data: { bvRate: Number(settings?.bvRate || 1), withdrawalLimit12h: Number(settings?.withdrawalLimit12h ?? 2500), matchingRate: await getMatchingRate(), paymentQrUrl: settings?.paymentQrUrl || COMPANY_PAYMENT.qrImage, upiId: settings?.upiId || COMPANY_PAYMENT.upiId, payeeName: settings?.payeeName || COMPANY_PAYMENT.payeeName, bank: COMPANY_PAYMENT.bank } }); }
