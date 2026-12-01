import { NextRequest, NextResponse } from 'next/server';
import { createDecipheriv, createHash, timingSafeEqual } from 'crypto';
import { requireUser } from '@/lib/server-auth';
import { PAYMENT_QR_CIPHERTEXT, PAYMENT_QR_SHA256 } from '@/lib/payment-qr-blob';

export const runtime = 'nodejs';
const AAD = Buffer.from('sjapl-payment-qr-v1');

/** Decrypts the stored company QR. AES-GCM authentication fails if the ciphertext was altered, and the PNG's SHA-256 must match the pinned hash. */
function decryptQr() {
  const key = Buffer.from(process.env.PAYMENT_QR_KEY || '', 'base64');
  if (key.length !== 32) throw new Error('QR key is not configured.');
  const blob = Buffer.from(PAYMENT_QR_CIPHERTEXT, 'base64');
  const decipher = createDecipheriv('aes-256-gcm', key, blob.subarray(0, 12));
  decipher.setAAD(AAD);
  decipher.setAuthTag(blob.subarray(12, 28));
  const png = Buffer.concat([decipher.update(blob.subarray(28)), decipher.final()]);
  const digest = createHash('sha256').update(png).digest();
  if (!timingSafeEqual(digest, Buffer.from(PAYMENT_QR_SHA256, 'hex'))) throw new Error('QR integrity check failed.');
  return png;
}

// GET /api/payment-qr: the company payment QR for signed-in members and admins. Never cached or stored as a public file.
export async function GET(request: NextRequest) {
  try {
    await requireUser(request);
    const png = decryptQr();
    return new NextResponse(new Uint8Array(png), { headers: { 'Content-Type': 'image/png', 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff', 'Content-Disposition': 'inline; filename="payment-qr.png"', 'Referrer-Policy': 'no-referrer' } });
  } catch (error: any) {
    const message = error?.message || 'QR unavailable.';
    if (/Authentication/.test(message)) return NextResponse.json({ error: message }, { status: 401 });
    console.error('[payment-qr]', message);
    return NextResponse.json({ error: 'The payment QR is temporarily unavailable.' }, { status: 503 });
  }
}
