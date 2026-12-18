import { NextRequest, NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/server-auth';
import { getMongoDb } from '@/lib/mongodb';
import { randomBytes } from 'crypto';
import { hashPassword } from '@/lib/password-hash';

export const runtime = 'nodejs';

export async function GET(request: NextRequest) {
  try {
    await requireAdmin(request);
    const db = await getMongoDb();
    const [users, distributors, payments, kycs] = await Promise.all([
      db.collection('users').find({}, { projection: { passwordHash: 0 } }).sort({ createdAt: -1 }).toArray(),
      db.collection('distributors').find({ rank: { $ne: 'Admin' } }).toArray(),
      db.collection('transactions').find({ status: 'paid' }).sort({ capturedAt: -1, createdAt: -1 }).toArray(),
      db.collection('kycSubmissions').find({}).sort({ submittedAt: -1 }).toArray(),
    ]);
    const distributorByUid = new Map(distributors.map((item: any) => [item.uid, item]));
    const paymentByUid = new Map<string, any>();
    for (const payment of payments as any[]) if (payment.distributorId && !paymentByUid.has(payment.distributorId)) paymentByUid.set(payment.distributorId, payment);
    const kycByUid = new Map<string, any>();
    for (const kyc of kycs as any[]) if (kyc.distributorId && !kycByUid.has(kyc.distributorId)) kycByUid.set(kyc.distributorId, kyc);
    const data = (users as any[])
      .map(user => ({ user: { uid: user.uid, name: user.name, email: user.email, username: user.username, role: user.role, createdAt: user.createdAt }, distributor: distributorByUid.get(user.uid) || null, payment: paymentByUid.get(user.uid) || null, kyc: kycByUid.get(user.uid) || null }));
    return NextResponse.json({ data });
  } catch (error: any) {
    return NextResponse.json({ error: error.message || 'Could not load users.' }, { status: error.message?.includes('Authentication') ? 401 : 403 });
  }
}

/** Super Admin sets a temporary password for a member who cannot use an email reset link. Shown once. */
export async function PATCH(request: NextRequest) {
  try {
    await requireAdmin(request);
    const { uid } = await request.json().catch(() => ({}));
    const db = await getMongoDb();
    const target: any = typeof uid === 'string' ? await db.collection('users').findOne({ uid }) : null;
    if (!target) return NextResponse.json({ error: 'User not found.' }, { status: 404 });
    if (target.role === 'admin') return NextResponse.json({ error: 'Admin passwords cannot be reset here.' }, { status: 400 });
    const ALPHABET = 'abcdefghjkmnpqrstuvwxyz23456789';
    const temporaryPassword = Array.from(randomBytes(8), b => ALPHABET[b % ALPHABET.length]).join('');
    await db.collection('users').updateOne({ uid }, { $set: { passwordHash: hashPassword(temporaryPassword) } });
    await db.collection('sessions').deleteMany({ uid });
    return NextResponse.json({ temporaryPassword });
  } catch (error: any) {
    return NextResponse.json({ error: error.message || 'Could not reset password.' }, { status: error.message?.includes('Authentication') ? 401 : 403 });
  }
}
