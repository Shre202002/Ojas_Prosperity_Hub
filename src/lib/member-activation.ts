import { getMongoClient, getMongoDb, startRetrySession } from './mongodb';
import { getPackageConfig } from './package-config';
import { addMatchingVolume } from './matching';
import { isActivated } from './activation';
import { creditDirectSponsor, rollUpBv } from './network-activation';
import { recordWalletTransaction, purchaseEntries } from './wallet-transactions';
import { notify } from './notifications';
import type { ClientSession, Db } from 'mongodb';

export class ActivationError extends Error { constructor(public status: number, message: string) { super(message); } }
export const MAX_ACCOUNTS_PER_PHONE = 5;
export const PHONE_PATTERN = /^\+\d{8,15}$/;

/** Activates a member: sets their plan and phone, adds their BV up the line, creates the matching lot, pays the sponsor bonus. One transaction. */
export async function activateMember({ uid, phone, paymentOrderId, packageId }: { uid: string; phone: string; paymentOrderId: string; packageId: string }) {
  if (!PHONE_PATTERN.test(phone)) throw new ActivationError(400, 'A valid phone number is required.');
  const pkg = await getPackageConfig(packageId);
  if (!pkg) throw new ActivationError(400, 'A valid package is required.');
  if (!paymentOrderId) throw new ActivationError(400, 'A verified payment is required.');

  const db = await getMongoDb();
  const session = await startRetrySession();
  try {
    await session.withTransaction(async () => {
      const distributors = db.collection<any>('distributors');
      const me = await distributors.findOne({ uid }, { session });
      if (!me) throw new ActivationError(400, 'Member profile not found.');
      if (isActivated(me)) throw new ActivationError(400, 'Your account is already activated.');
      if (await distributors.countDocuments({ phone, uid: { $ne: uid } }, { session }) >= MAX_ACCOUNTS_PER_PHONE) throw new ActivationError(400, `This phone number already has ${MAX_ACCOUNTS_PER_PHONE} accounts. Please use a different number.`);

      const payment: any = await db.collection('transactions').findOne({ _id: paymentOrderId as any }, { session });
      if (!payment || payment.status !== 'paid') throw new ActivationError(400, 'Payment has not been verified.');
      if (payment.packageId !== packageId) throw new ActivationError(400, 'Payment package does not match.');
      if (payment.distributorId !== uid) throw new ActivationError(400, 'This payment belongs to another account.');

      const kyc: any = await db.collection('kycSubmissions').findOne({ distributorId: uid }, { sort: { submittedAt: -1 }, session });
      if (!kyc?.idProof || !kyc?.addressProof || !kyc?.selfie) throw new ActivationError(400, 'Please upload all 3 KYC documents first.');

      const now = new Date();
      await distributors.updateOne({ uid }, { $set: { packageId, bvBalance: pkg.bv, phone, activatedAt: now, updatedAt: now, ...(payment.payoutUpi ? { payoutUpi: payment.payoutUpi } : {}) } }, { session });
      for (const entry of purchaseEntries({ userId: uid, orderId: paymentOrderId, paymentId: payment.razorpayPaymentId ?? payment.utr, packageId, priceInr: Number(payment.priceAtPurchase ?? payment.priceAtQuote ?? Number(payment.amount || 0) / 100), bv: pkg.bv, rate: payment.rateAtPurchase ?? payment.rateAtQuote, at: payment.capturedAt || now })) await recordWalletTransaction(entry, session);
      // Signup already counted this member in the upline's team size; activation adds their BV and starts the income flows.
      await rollUpBv(db, session, me, pkg.bv);
      // Every ancestor within the matching depth is paid as soon as their left and right legs match; no manual redeem.
      await addMatchingVolume({ db, session, buyer: me, bv: pkg.bv, now });
      if (me.sponsorId) await creditDirectSponsor({ db, session, sponsorId: me.sponsorId, buyerId: uid, paymentOrderId, packageId, bv: pkg.bv, bvRate: Number(pkg.bvRate || 1), now });
    });
  } finally { await session.endSession(); }
}

/**
 * Activates a member automatically as soon as everything is in place: a payment the Super Admin verified, the phone number given
 * with that payment, and all 3 KYC documents. Safe to call from several places (payment verified, documents uploaded): it does
 * nothing until all three are there, and never throws.
 */
export async function tryAutoActivate(uid: string): Promise<boolean> {
  try {
    const db = await getMongoDb();
    const me = await db.collection<any>('distributors').findOne({ uid });
    if (!me || isActivated(me)) return false;
    const payment: any = await db.collection('transactions').find({ distributorId: uid, method: 'manual_qr', kind: { $ne: 'repurchase' }, status: 'paid' }).sort({ capturedAt: -1 }).limit(1).next();
    if (!payment || !PHONE_PATTERN.test(String(payment.activationPhone || ''))) return false;
    const kyc: any = await db.collection('kycSubmissions').findOne({ distributorId: uid }, { sort: { submittedAt: -1 } });
    if (!kyc?.idProof || !kyc?.addressProof || !kyc?.selfie) return false;
    try {
      await activateMember({ uid, phone: payment.activationPhone, paymentOrderId: String(payment._id), packageId: payment.packageId });
    } catch (error: any) {
      if (error instanceof ActivationError && /already has/.test(error.message)) await notify(uid, { type: 'activation_blocked', title: 'Activation needs a different phone number', body: error.message, link: '/dashboard/activate' });
      else if (!(error instanceof ActivationError && /already activated/.test(error.message))) console.error('[auto-activate]', uid, error?.message);
      return false;
    }
    await notify(uid, { type: 'account_activated', title: 'Your account is activated', body: 'Your payment was verified and your documents are in. Any earnings that were on hold are now available to convert and withdraw.', link: '/dashboard' });
    return true;
  } catch (error: any) { console.error('[auto-activate]', uid, error?.message); return false; }
}

/**
 * Applies a verified plan-upgrade payment inside the verification transaction: the member moves to the higher plan (so the new capping
 * applies from the next payout), and the extra BV counts like a purchase of that BV: team BV up the line, matching volume, direct sponsor bonus.
 */
export async function applyUpgrade({ db, session, t, now }: { db: Db; session: ClientSession; t: any; now: Date }) {
  const distributors = db.collection<any>('distributors');
  const uid = String(t.distributorId);
  const me = await distributors.findOne({ uid }, { session });
  if (!me || !isActivated(me)) throw new Error('The member is not activated.');
  if (me.packageId !== t.fromPackageId) throw new Error('The member\'s plan changed after this payment was submitted. Reject it and ask them to submit again.');
  const target = await getPackageConfig(String(t.packageId));
  if (!target) throw new Error('The target plan is no longer available.');
  const diff = Number(t.bvAtQuote);
  await distributors.updateOne({ uid }, { $set: { packageId: target.id, bvBalance: target.bv, upgradedAt: now, updatedAt: now } }, { session });
  for (const entry of purchaseEntries({ userId: uid, orderId: String(t._id), paymentId: t.utr, packageId: target.id, priceInr: Number(t.priceAtQuote), bv: diff, rate: t.rateAtQuote, at: now })) await recordWalletTransaction(entry, session);
  await rollUpBv(db, session, me, diff);
  await addMatchingVolume({ db, session, buyer: me, bv: diff, now });
  if (me.sponsorId) await creditDirectSponsor({ db, session, sponsorId: me.sponsorId, buyerId: uid, paymentOrderId: String(t._id), packageId: target.id, bv: diff, bvRate: Number(target.bvRate || 1), now });
  return { uid, planName: target.name || target.id, capInr: Number((target as any).cappingInr) || 0 };
}
